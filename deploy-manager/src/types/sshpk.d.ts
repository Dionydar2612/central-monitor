declare module 'sshpk' {
  export function parsePrivateKey(data: string | Buffer, format?: string, options?: any): any;
  export function parseKey(data: string | Buffer, format?: string, options?: any): any;
}
