// fake SSH server for Deploy Manager API tests: exec -> local bash (PATH has fakebin: sudo / docker)
const { Server } = require(process.env.DM + '/node_modules/ssh2');
const crypto = require('crypto');
const fs = require('fs');
const { spawn } = require('child_process');
const H = __dirname;
if (!fs.existsSync(H + '/host.pem')) {
  const k = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  fs.writeFileSync(H + '/host.pem', k.privateKey);
  const u = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  fs.writeFileSync(H + '/user.pem', u.privateKey);
}
const port = Number(process.argv[2] || 2222);
new Server({ hostKeys: [fs.readFileSync(H + '/host.pem')] }, (client) => {
  let user = '';
  client.on('authentication', (ctx) => {
    user = ctx.username;
    if (fs.existsSync(`${H}/deny-${user}`)) return ctx.reject();
    if (ctx.method === 'publickey' || ctx.method === 'none' && false) return ctx.accept();
    ctx.reject(['publickey']);
  }).on('ready', () => {
    client.on('session', (accept) => {
      const session = accept();
      session.on('exec', (acc, _rej, info) => {
        const stream = acc();
        fs.appendFileSync(H + '/commands.log', `${user}\t${info.command}\n`);
        const p = spawn('bash', ['-c', info.command], { env: { ...process.env, PATH: `${H}/fakebin:${process.env.PATH}`, FAKE_USER: user, HOME: H + '/home' } });
        stream.pipe(p.stdin);
        p.stdout.pipe(stream, { end: false });
        p.stderr.pipe(stream.stderr, { end: false });
        p.on('close', (code) => { stream.exit(code ?? 1); stream.end(); });
        stream.on('close', () => { try { p.kill(); } catch {} });
      });
    });
  }).on('error', () => {});
}).listen(port, '127.0.0.1', () => console.log('fake ssh on', port));
