import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Client } from 'ssh2';

export interface SshExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

// prompt ของ sudo ที่ระบบกำหนดเอง (sudo -S -p ...) -> ส่งรหัสเฉพาะเมื่อ sudo ถามจริง
export const SUDO_PROMPT = '__IDM_SUDO_PROMPT__';
// เครื่องที่ PAM แสดง prompt ของตัวเอง (เช่น "Password for user@CORP.LOCAL:") แทน prompt ที่กำหนด
const PAM_PROMPT_RE = /(password|passwort|mot de passe|รหัสผ่าน)[^\n]{0,120}:\s*$/i;

// error ของ SSH / sudo ที่แปลเป็นข้อความบอกเครื่อง + วิธีแก้แล้ว (ตอบ 4xx/5xx พร้อมข้อความ ไม่ใช่ 500 เปล่า)
//   kind: connect | auth | timeout | sudo-password | sudo-wrong | sudo-tty | sudo-denied | key
export class SshExecError extends HttpException {
  constructor(
    message: string,
    public readonly kind: string,
    status: number = HttpStatus.BAD_GATEWAY,
  ) {
    super({ statusCode: status, message, error: kind }, status);
  }
}

export interface SshExecParams {
  host: string;
  port: number;
  username: string;
  privateKey: string;
  command: string;
  sudoPassword?: string;
  timeoutMs?: number;
  // ข้อมูลที่ส่งเข้า stdin ของคำสั่ง (หลังส่งรหัส sudo แล้ว ถ้ามี) เช่น อัปโหลดไฟล์ผ่าน "cat > file"
  stdin?: NodeJS.ReadableStream | Buffer | string;
  // ได้ output ระหว่างรัน (job ที่ใช้เวลานาน: build / script)
  onData?: (chunk: string, stream: 'stdout' | 'stderr') => void;
}

function connectError(err: NodeJS.ErrnoException & { level?: string }, p: SshExecParams): SshExecError {
  const where = `${p.username}@${p.host}:${p.port}`;
  const code = err.code ?? '';
  const msg = err.message || String(err);
  if (err.level === 'client-authentication' || /All configured authentication methods failed/i.test(msg)) {
    return new SshExecError(
      `SSH login ไม่สำเร็จ ${where} - key ไม่ตรงกับ authorized_keys ของ user "${p.username}" หรือ user ผิด (แก้ที่ My SSH Keys)`,
      'auth',
    );
  }
  if (/Cannot parse privateKey|Encrypted private key detected|Unsupported key format/i.test(msg)) {
    return new SshExecError(`private key ใช้ไม่ได้ (${msg}) - ใส่ key ใหม่ที่ My SSH Keys`, 'key', HttpStatus.BAD_REQUEST);
  }
  const reason: Record<string, string> = {
    ECONNREFUSED: 'พอร์ตปิด หรือ sshd ไม่ทำงาน',
    ETIMEDOUT: 'หมดเวลา - เครื่องดับ หรือ firewall บล็อก',
    EHOSTUNREACH: 'ไปไม่ถึงเครื่อง (network / route)',
    ENETUNREACH: 'ไปไม่ถึง network ของเครื่อง',
    ENOTFOUND: 'หาชื่อเครื่องไม่เจอ (DNS / ชื่อ host ผิด)',
    EAI_AGAIN: 'หาชื่อเครื่องไม่เจอ (DNS ไม่ตอบ)',
    ECONNRESET: 'เครื่องตัดการเชื่อมต่อ',
  };
  if (reason[code]) return new SshExecError(`ต่อ SSH ไปที่ ${p.host}:${p.port} ไม่ได้ (${code}: ${reason[code]})`, 'connect');
  if (/Timed out while waiting for handshake/i.test(msg)) {
    return new SshExecError(`ต่อ SSH ไปที่ ${p.host}:${p.port} ไม่ได้ (หมดเวลารอ handshake - เครื่องดับ / firewall / ไม่ใช่พอร์ต SSH)`, 'connect');
  }
  return new SshExecError(`ต่อ SSH ไปที่ ${where} ไม่ได้: ${msg}`, 'connect');
}

// ข้อความ sudo ที่รู้จัก -> บอกวิธีแก้ (null = ไม่ใช่ปัญหาของ sudo)
export function sudoProblem(stderr: string, where: string): SshExecError | null {
  const s = stderr;
  if (/a (terminal|password) is required|no password was provided|a password is required/i.test(s)) {
    return new SshExecError(
      `เครื่อง ${where} ต้องใส่รหัส sudo - ไปที่ My SSH Keys ตั้ง sudo mode ของเครื่องนี้เป็น password แล้วใส่รหัส`,
      'sudo-password',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (/you must have a tty|requiretty/i.test(s)) {
    return new SshExecError(
      `sudo บน ${where} ตั้ง requiretty ไว้ - ให้ผู้ดูแลเครื่องเพิ่ม "Defaults:${where.split('@')[0]} !requiretty" ใน sudoers`,
      'sudo-tty',
      HttpStatus.BAD_REQUEST,
    );
  }
  if (/is not in the sudoers file|is not allowed to (execute|run sudo)|may not run sudo/i.test(s)) {
    return new SshExecError(`user ${where} ไม่มีสิทธิ์ sudo บนเครื่องนี้ (ให้ผู้ดูแลเครื่องเพิ่มสิทธิ์ หรือปิด sudo)`, 'sudo-denied', HttpStatus.BAD_REQUEST);
  }
  if (/incorrect password attempt|Sorry, try again/i.test(s)) {
    return new SshExecError(`รหัส sudo ไม่ถูกต้องสำหรับ ${where} (แก้ที่ My SSH Keys > Sudo ของเครื่องนี้)`, 'sudo-wrong', HttpStatus.BAD_REQUEST);
  }
  return null;
}

@Injectable()
export class SshExecService {
  exec(params: SshExecParams): Promise<SshExecResult> {
    const { host, port, username, privateKey, command, sudoPassword, timeoutMs = 15000, onData } = params;
    const where = `${username}@${host}`;

    return new Promise((resolve, reject) => {
      const conn = new Client();
      let stdout = '';
      let stderr = '';
      let settled = false;
      let prompts = 0;           // จำนวนครั้งที่ sudo ถามรหัส
      let wrongPassword = false;
      let errTail = '';           // ท้าย stderr ที่ยังไม่ขึ้นบรรทัดใหม่ (ดู prompt)
      let stdinSent = false;

      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        conn.end();
        fn();
      };

      const timer = setTimeout(() => {
        done(() =>
          reject(
            new SshExecError(
              `คำสั่งบน ${where} ใช้เวลาเกิน ${Math.round(timeoutMs / 1000)} วินาที - ตัดการเชื่อมต่อแล้ว` +
                (prompts > 0 || /password/i.test(errTail) ? ' (sudo อาจรอรหัสอยู่ ตรวจ sudo mode ที่ My SSH Keys)' : ''),
              'timeout',
              HttpStatus.GATEWAY_TIMEOUT,
            ),
          ),
        );
      }, timeoutMs);

      conn
        .on('ready', () => {
          conn.exec(command, (err, stream) => {
            if (err) return done(() => reject(connectError(err, params)));

            const sendStdin = () => {
              if (stdinSent) return;
              stdinSent = true;
              const input = params.stdin;
              if (input === undefined) {
                // ไม่มี input -> ปิด stdin (คำสั่งที่อ่าน stdin ได้ EOF ไม่ค้าง) · ใช้ sudo แบบใส่รหัส: ปิดหลังส่งรหัสแล้ว
                stream.end();
                return;
              }
              if (typeof input === 'string' || Buffer.isBuffer(input)) stream.end(input);
              else (input as NodeJS.ReadableStream).pipe(stream);
            };

            const onStderr = (data: Buffer) => {
              let text = data.toString();
              // prompt ของระบบไม่ต้องแสดงให้ผู้ใช้เห็น
              const markers = text.split(SUDO_PROMPT).length - 1;
              if (markers) text = text.split(SUDO_PROMPT).join('');
              errTail = (errTail + text).slice(-300);
              const pam = !markers && !!sudoPassword && PAM_PROMPT_RE.test(errTail) && !/\n\s*$/.test(errTail);
              const asked = markers + (pam ? 1 : 0);
              if (asked && sudoPassword) {
                prompts += asked;
                if (pam) errTail = '';
                if (prompts === 1) {
                  stream.write(`${sudoPassword}\n`);
                  sendStdin();
                } else {
                  // ถามซ้ำ = รหัสผิด -> ปิด stdin ทันที (ไม่ให้รหัส / ข้อมูลอื่นหลุดเข้าไปเป็น input ของคำสั่ง)
                  wrongPassword = true;
                  stream.end();
                  stream.close();
                }
              }
              stderr += text;
              if (text) onData?.(text, 'stderr');
            };

            stream
              .on('close', (code: number | null) => {
                done(() => {
                  if (wrongPassword) {
                    return reject(
                      new SshExecError(`รหัส sudo ไม่ถูกต้องสำหรับ ${where} (แก้ที่ My SSH Keys > Sudo ของเครื่องนี้)`, 'sudo-wrong', HttpStatus.BAD_REQUEST),
                    );
                  }
                  if (code !== 0) {
                    // บรรทัดของ sudo เท่านั้น (ไม่ตีความ error ของโปรแกรมที่รัน)
                    const sudoLines = stderr
                      .split('\n')
                      .filter((l) => /^sudo:|sudoers|Sorry, try again|must have a tty/i.test(l.trim()))
                      .join('\n');
                    const problem = sudoLines ? sudoProblem(sudoLines, where) : null;
                    if (problem) return reject(problem);
                  }
                  resolve({ stdout, stderr, code });
                });
              })
              .on('data', (data: Buffer) => {
                const text = data.toString();
                stdout += text;
                onData?.(text, 'stdout');
              });
            stream.stderr.on('data', onStderr);
            // ไม่ใช้ sudo แบบใส่รหัส -> ส่ง input (ถ้ามี) ได้เลย · ใช้ -> รอ sudo ถามก่อน (ถ้าไม่ถาม = credential cache / NOPASSWD)
            if (!sudoPassword) sendStdin();
            else if (params.stdin !== undefined && !/sudo\s/.test(command)) sendStdin();
            else if (params.stdin !== undefined) {
              // sudo ไม่ถามรหัสภายใน 3 วินาที (cache / NOPASSWD) -> ส่ง input ต่อ
              setTimeout(() => {
                if (!prompts) sendStdin();
              }, 3000);
            }
          });
        })
        .on('error', (err) => done(() => reject(connectError(err as NodeJS.ErrnoException, params))))
        .connect({ host, port, username, privateKey, readyTimeout: Math.min(20000, timeoutMs) });
    });
  }
}
