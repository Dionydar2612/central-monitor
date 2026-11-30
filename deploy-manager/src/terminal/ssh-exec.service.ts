import { Injectable } from '@nestjs/common';
import { Client } from 'ssh2';

export interface SshExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

@Injectable()
export class SshExecService {
  exec(params: {
    host: string;
    port: number;
    username: string;
    privateKey: string;
    command: string;
    sudoPassword?: string;
    timeoutMs?: number;
  }): Promise<SshExecResult> {
    const { host, port, username, privateKey, command, sudoPassword, timeoutMs = 15000 } = params;

    return new Promise((resolve, reject) => {
      const conn = new Client();
      let stdout = '';
      let stderr = '';

      const timer = setTimeout(() => {
        conn.end();
        reject(new Error('SSH command timed out'));
      }, timeoutMs);

      conn
        .on('ready', () => {
          conn.exec(command, (err, stream) => {
            if (err) {
              clearTimeout(timer);
              conn.end();
              return reject(err);
            }

            if (sudoPassword) {
              stream.write(`${sudoPassword}\n`);
            }

            stream
              .on('close', (code: number | null) => {
                clearTimeout(timer);
                conn.end();
                resolve({ stdout, stderr, code });
              })
              .on('data', (data: Buffer) => {
                stdout += data.toString();
              })
              .stderr.on('data', (data: Buffer) => {
                stderr += data.toString();
              });
          });
        })
        .on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        })
        .connect({ host, port, username, privateKey });
    });
  }
}
