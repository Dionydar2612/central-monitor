import { Injectable } from '@nestjs/common';
import { Client } from 'ssh2';

interface ConnParams {
  host: string;
  port: number;
  username: string;
  privateKey: string;
}

@Injectable()
export class SftpService {
  private connect(params: ConnParams): Promise<{ conn: Client; sftp: any }> {
    return new Promise((resolve, reject) => {
      const conn = new Client();
      conn
        .on('ready', () => {
          conn.sftp((err, sftp) => {
            if (err) {
              conn.end();
              return reject(err);
            }
            resolve({ conn, sftp });
          });
        })
        .on('error', reject)
        .connect(params);
    });
  }

  async readFile(params: ConnParams & { path: string }): Promise<string> {
    const { conn, sftp } = await this.connect(params);
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      const stream = sftp.createReadStream(params.path);
      stream.on('data', (d: Buffer) => chunks.push(d));
      stream.on('end', () => {
        conn.end();
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      stream.on('error', (err: Error) => {
        conn.end();
        reject(err);
      });
    });
  }

  async writeFile(params: ConnParams & { path: string; content: string }): Promise<void> {
    const { conn, sftp } = await this.connect(params);
    return new Promise((resolve, reject) => {
      const stream = sftp.createWriteStream(params.path);
      stream.on('close', () => {
        conn.end();
        resolve();
      });
      stream.on('error', (err: Error) => {
        conn.end();
        reject(err);
      });
      stream.end(params.content, 'utf8');
    });
  }
}
