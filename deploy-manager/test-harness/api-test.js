// Deploy Manager v1.1-v1.7 API tests against fake SSH (run.sh first)
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');
const H = __dirname;
const BASE = 'http://localhost:3999';
const b64u = (b) => Buffer.from(b).toString('base64url');
function jwt(p) {
  const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ ...p, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 }));
  const sig = crypto.createHmac('sha256', 'testsecret').update(`${h}.${body}`).digest('base64url');
  return `${h}.${body}.${sig}`;
}
const ALL = ['build', 'terminal', 'containers', 'images', 'error-logs', 'hosts', 'ssh-key', 'config-files', 'log-folders', 'audit-log', 'services', 'scripts'];
const ADMIN = jwt({ sub: 1, email: 'admin@x', username: 'admin', role: 'ADMIN', access: ALL, machines: null });
const STAFF = jwt({ sub: 2, email: 'staff@x', username: 'staff', role: 'STAFF', access: ALL, machines: null });
const STAFF2 = jwt({ sub: 3, email: 'staff2@x', username: 'staff2', role: 'STAFF', access: ['services', 'scripts'], machines: ['T2'] });
let pass = 0, fail = 0;
const results = [];
function ok(cond, name, extra) {
  if (cond) { pass++; results.push(`PASS ${name}`); } else { fail++; results.push(`FAIL ${name} ${extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''}`); }
}
async function api(tok, method, path, body, raw) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, { method, headers: { Authorization: `Bearer ${tok}`, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, body: json, ms: Date.now() - t0, headers: res.headers };
}
const sudo = (user, mode) => fs.writeFileSync(`${H}/sudo-${user}`, mode);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const key = fs.readFileSync(`${H}/user.pem`, 'utf8');
const W = `${H}/work`; fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });

(async () => {
  // ---------- setup targets
  const t1 = (await api(ADMIN, 'POST', '/targets', { name: 'T1', host: '127.0.0.1', port: 2222, sshUsername: 'hp', composeFilePath: '/opt/app/docker-compose.yml' })).body;
  const t2 = (await api(ADMIN, 'POST', '/targets', { name: 'T2', host: '127.0.0.1', port: 2222, sshUsername: 'hq' })).body;
  const t3 = (await api(ADMIN, 'POST', '/targets', { name: 'T3', host: '127.0.0.1', port: 2299, sshUsername: 'x' })).body;
  ok(t1.id && t2.id && t3.id, 'create targets', [t1, t2, t3]);

  // ---------- v1.6 / v1.4 / v1.5.1 SSH user + sudo
  let r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}`, { privateKey: key, remoteUser: '-oProxyCommand=x', sudoMode: 'none' });
  ok(r.status === 400, 'ssh user starting with - rejected', r.body);
  sudo('hp', 'password:pw1'); sudo('hq', 'password:pw2');
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}`, { privateKey: key, remoteUser: 'hp', sudoMode: 'password', sudoPassword: 'pw1' });
  ok(r.status === 201 && r.body.remoteUser === 'hp', 'add key T1 user hp', r.body);
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t2.id}`, { privateKey: key, remoteUser: 'hq', sudoMode: 'password', sudoPassword: 'pw2' });
  ok(r.status === 201, 'add key T2 user hq (same key, other sudo pw)');
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}/test`);
  ok(r.body.ok === true, 'test T1 ssh+sudo ok', r.body);
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t2.id}/test`);
  ok(r.body.ok === true, 'test T2 ssh+sudo ok (passwords per machine not mixed)', r.body);
  r = await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'password', sudoPassword: 'WRONG' });
  ok(r.status === 200, 'settings change without new key');
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}/test`);
  const sudoStep = r.body.steps?.find((s) => s.step === 'sudo');
  ok(sudoStep && !sudoStep.ok && /รหัส sudo ไม่ถูกต้อง/.test(sudoStep.message) && r.ms < 8000, 'wrong sudo password -> clear message fast', { ms: r.ms, s: sudoStep });
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t2.id}/test`);
  ok(r.body.ok === true, 'T2 still ok after T1 password change');
  await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'nopasswd' });
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}/test`);
  ok(/sudo mode ของเครื่องนี้เป็น password/.test(r.body.steps?.[1]?.message), 'nopasswd on password machine -> tells to set password', r.body);
  sudo('hp', 'requiretty');
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}/test`);
  ok(/!requiretty/.test(r.body.steps?.[1]?.message), 'requiretty message', r.body);
  sudo('hp', 'none');
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}/test`);
  ok(/ไม่มีสิทธิ์ sudo/.test(r.body.steps?.[1]?.message), 'no sudo rights message', r.body);
  sudo('hp', 'pam:Password for hp@CORP.LOCAL: |pw1');
  await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'password', sudoPassword: 'pw1' });
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t1.id}/test`);
  ok(r.body.ok === true, 'PAM custom prompt (Password for user@CORP.LOCAL:) works', r.body);
  sudo('hp', 'password:pw1');
  fs.writeFileSync(`${H}/deny-hq`, '');
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t2.id}/test`);
  ok(/SSH login ไม่สำเร็จ/.test(r.body.steps?.[0]?.message), 'ssh auth failed message', r.body);
  fs.unlinkSync(`${H}/deny-hq`);
  await api(STAFF, 'POST', `/ssh-keys/me/${t3.id}`, { privateKey: key, remoteUser: 'x', sudoMode: 'none' });
  r = await api(STAFF, 'POST', `/ssh-keys/me/${t3.id}/test`);
  ok(/ECONNREFUSED/.test(r.body.steps?.[0]?.message) && /2299/.test(r.body.steps?.[0]?.message), 'closed port -> host:port + ECONNREFUSED', r.body);
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=sshkey.update');
  ok(r.body.items?.length >= 2 && !JSON.stringify(r.body).includes('pw1') && !JSON.stringify(r.body).includes('WRONG'), 'sshkey.update audited without passwords', r.body.items?.map((i) => i.detail));
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=sshkey.create');
  ok(r.body.total === 3 && /ssh user: hp/.test(JSON.stringify(r.body)), 'sshkey.create audited', r.body.total);

  // ---------- v1.1 Service Control
  const flag = `${W}/svc-up`;
  r = await api(STAFF, 'POST', `/targets/${t1.id}/services`, { name: 'web', startCommand: 'true' });
  ok(r.status === 403, 'staff cannot create service (403)', r.status);
  r = await api(ADMIN, 'POST', `/targets/${t1.id}/services`, { name: 'x', description: 'none' });
  ok(r.status === 400, 'service needs >= 1 command', r.body);
  r = await api(ADMIN, 'POST', `/targets/${t1.id}/services`, { name: 'bad', startCommand: 'a\nb' });
  ok(r.status === 400, 'multi-line command rejected', r.body);
  const svc = (await api(ADMIN, 'POST', `/targets/${t1.id}/services`, {
    name: 'web-api', description: 'systemd-like', startCommand: `touch ${flag}`, stopCommand: `rm -f ${flag}`, restartCommand: `sleep 2; touch ${flag}`,
    statusCommand: `test -f ${flag}`, useSudo: true, timeoutSec: 30 })).body;
  ok(svc.id, 'admin creates service', svc);
  r = await api(ADMIN, 'POST', `/targets/${t1.id}/services`, { name: 'web-api', startCommand: 'true' });
  ok(r.status === 409, 'duplicate service name 409', r.status);
  const nostatus = (await api(ADMIN, 'POST', `/targets/${t1.id}/services`, { name: 'pm2-app', startCommand: 'echo started', useSudo: false })).body;
  r = await api(STAFF, 'GET', `/targets/${t1.id}/services/status`);
  const st = Object.fromEntries(r.body.map((x) => [x.id, x.status]));
  ok(st[svc.id] === 'stopped' && st[nostatus.id] === 'unknown', 'status: stopped / no status cmd = unknown', r.body);
  r = await api(STAFF, 'POST', `/services/${svc.id}/start`, {});
  ok(r.status === 400, 'action requires cmTicket', r.status);
  r = await api(STAFF, 'POST', `/services/${svc.id}/start`, { cmTicket: 'CM-100' });
  ok(r.body.ok === true && r.body.status?.status === 'running' && r.body.exitCode === 0, 'start -> running (auto status re-check)', r.body);
  const p1 = api(STAFF, 'POST', `/services/${svc.id}/restart`, { cmTicket: 'CM-101' });
  await sleep(300);
  r = await api(STAFF, 'POST', `/services/${svc.id}/stop`, { cmTicket: 'CM-102' });
  ok(r.status === 409, 'concurrent action on same service rejected (409)', r.body);
  r = await p1; ok(r.body.ok === true, 'restart ok');
  r = await api(STAFF, 'POST', `/services/${svc.id}/stop`, { cmTicket: 'CM-103' });
  ok(r.body.ok && r.body.status.status === 'stopped', 'stop -> stopped', r.body);
  await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'password', sudoPassword: 'WRONG' });
  r = await api(STAFF, 'GET', `/targets/${t1.id}/services/status`);
  ok(r.body.find((x) => x.id === svc.id)?.status === 'unknown' && /รหัส sudo/.test(r.body.find((x) => x.id === svc.id)?.message), 'sudo failure -> status unknown + reason', r.body);
  await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'none' });
  r = await api(STAFF, 'POST', `/services/${svc.id}/start`, { cmTicket: 'CM-104' });
  ok(r.status === 400 && /My SSH Keys/.test(r.body.message), 'useSudo + sudo mode none -> refused with reason', r.body);
  await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'password', sudoPassword: 'pw1' });
  r = await api(ADMIN, 'GET', `/targets/${t1.id}/services`);
  ok(r.body.access?.ok === false && /My SSH Keys/.test(r.body.access?.reason), 'user without key: buttons disabled with reason', r.body.access);
  r = await api(STAFF2, 'GET', `/targets/${t1.id}/services`);
  ok(r.status === 403, 'machine-scoped user: other machine services 403', r.status);
  r = await api(STAFF2, 'POST', `/services/${svc.id}/start`, { cmTicket: 'x' });
  ok(r.status === 403, 'machine-scoped user: /services/:id of other machine 403', r.status);
  r = await api(ADMIN, 'PUT', `/services/${svc.id}`, { name: 'web-api', startCommand: `touch ${flag}`, stopCommand: `rm -f ${flag}`, statusCommand: `test -f ${flag}`, useSudo: true, timeoutSec: 45 });
  ok(r.status === 200 && r.body.timeoutSec === 45, 'admin updates service');
  r = await api(ADMIN, 'GET', `/audit-logs?q=CM-100`);
  ok(r.body.items?.[0]?.operationType === 'service.start' && r.body.items[0].result === 'success', 'service.start audited with CM ticket', r.body.items?.[0]);
  r = await api(ADMIN, 'GET', `/audit-logs?operationType=service.config.update`);
  ok(/timeoutSec: 30 -> 45/.test(r.body.items?.[0]?.detail) && /restartCommand: sleep 2; touch .* -> -/.test(r.body.items?.[0]?.detail), 'service.config.update old -> new', r.body.items?.[0]?.detail);

  // ---------- v1.1 Script Runner
  const sp = `${W}/deploy.sh`;
  fs.writeFileSync(sp, '#!/bin/sh\necho "start in $(pwd)"\nfor i in 1 2 3; do echo "line $i"; sleep 1; done\nid -un\n'); fs.chmodSync(sp, 0o755);
  const sf = `${W}/fail.sh`; fs.writeFileSync(sf, '#!/bin/sh\necho oops >&2\nexit 3\n'); fs.chmodSync(sf, 0o755);
  r = await api(ADMIN, 'POST', `/targets/${t1.id}/scripts`, { label: 'rel', scriptPath: 'deploy.sh' });
  ok(r.status === 400, 'relative script path rejected', r.body);
  const sc = (await api(ADMIN, 'POST', `/targets/${t1.id}/scripts`, { label: 'deploy', description: 'demo', scriptPath: sp, workingDir: W, useSudo: true, timeoutMin: 5 })).body;
  const sc2 = (await api(ADMIN, 'POST', `/targets/${t1.id}/scripts`, { label: 'fail', scriptPath: sf })).body;
  ok(sc.id && sc2.id, 'admin creates scripts', [sc, sc2]);
  r = await api(STAFF, 'POST', `/scripts/${sc.id}/run`, { cmTicket: 'CM-200' });
  const jobId = r.body.jobId; ok(jobId, 'run script -> job id', r.body);
  r = await api(STAFF, 'POST', `/scripts/${sc.id}/run`, { cmTicket: 'CM-201' });
  ok(r.status === 409, 'concurrent run of same script rejected', r.status);
  await sleep(1800);
  r = await api(STAFF, 'GET', `/script-jobs/${jobId}`);
  ok(r.body.status === 'running' && /line 1/.test(r.body.log), 'log visible while running', r.body);
  for (let i = 0; i < 20; i++) { r = await api(STAFF, 'GET', `/script-jobs/${jobId}`); if (r.body.status !== 'running') break; await sleep(500); }
  ok(r.body.status === 'success' && r.body.exitCode === 0 && /line 3/.test(r.body.log) && /root/.test(r.body.log) && r.body.log.includes(`start in ${W}`), 'script success, sudo + working dir', r.body);
  r = await api(STAFF, 'POST', `/scripts/${sc2.id}/run`, { cmTicket: 'CM-202' });
  for (let i = 0; i < 20; i++) { r = await api(STAFF, 'GET', `/script-jobs/${r.body.jobId ?? r.body.id}`); if (r.body.status !== 'running') break; await sleep(300); }
  ok(r.body.status === 'failed' && r.body.exitCode === 3 && /oops/.test(r.body.log), 'failing script -> failed exit 3', r.body);
  r = await api(STAFF, 'GET', `/scripts/${sc.id}/jobs`);
  ok(r.body.length === 1 && r.body[0].cmTicket === 'CM-200', 'script run history', r.body);
  r = await api(STAFF, 'GET', `/targets/${t1.id}/scripts`);
  ok(r.body.items.find((x) => x.id === sc.id)?.lastJob?.status === 'success', 'script list has last job');

  // ---------- v1.3 config files of service / script + v1.2 file audit
  const cf = `${W}/app.env`; fs.writeFileSync(cf, 'A=1\n');
  r = await api(ADMIN, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files`, { label: 'app.env', filePath: cf });
  ok(r.status === 201, 'admin adds config file to service', r.body);
  r = await api(ADMIN, 'POST', `/service-configs/${t2.id}/${encodeURIComponent(`managed:${svc.id}`)}/files`, { label: 'x', filePath: cf });
  ok(r.status === 400, 'service id of other machine rejected', r.body);
  r = await api(STAFF, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files/app.env/content`, { content: 'A=2\n', cmTicket: 'CM-300' });
  ok(r.status === 201 && fs.readFileSync(cf, 'utf8') === 'A=2\n' && r.body.backupPath, 'staff edits service config file', r.body);
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=config.write');
  const d = r.body.items?.[0]?.detail ?? '';
  ok(/^config: service "web-api"\/app.env/.test(d) && /file: .*app.env/.test(d) && /before: 4 bytes sha256:[0-9a-f]{12}/.test(d) && /after: 4 bytes sha256:/.test(d) && /previous version saved as: .*app.env.bak./.test(d), 'config.write detail (path / backup / size / sha256)', d);
  await api(STAFF, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files/app.env/content`, { content: 'A=2\n', cmTicket: 'CM-301' });
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=config.write');
  ok(/\(content unchanged\)/.test(r.body.items?.[0]?.detail), 'unchanged content noted', r.body.items?.[0]?.detail);
  const nb = `${W}/nobackup.env`; fs.writeFileSync(nb, 'B=1\n');
  await api(ADMIN, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`script:${sc.id}`)}/files`, { label: 'nb', filePath: nb });
  r = await api(STAFF, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`script:${sc.id}`)}/files/nb/content`, { content: 'B=2\n', cmTicket: 'CM-302' });
  ok(r.status === 400 && fs.readFileSync(nb, 'utf8') === 'B=1\n', 'backup fails -> file NOT overwritten', r.body);
  r = await api(ADMIN, 'GET', '/audit-logs?q=CM-302');
  ok(r.body.items?.[0]?.result === 'failed' && /script "deploy"\/nb/.test(r.body.items[0].detail) && /backup: ล้มเหลว/.test(r.body.items[0].detail), 'failed write audited with reason', r.body.items?.[0]);
  const bl = (await api(STAFF, 'GET', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files/app.env/backups`)).body;
  r = await api(STAFF, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files/app.env/restore`, { backupPath: bl[bl.length - 1].backupPath, cmTicket: 'CM-303' });
  ok(r.status === 201 && fs.readFileSync(cf, 'utf8') === 'A=1\n', 'restore from backup', r.body);
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=config.restore');
  ok(/restored from: .*app.env.bak/.test(r.body.items?.[0]?.detail), 'restore audit has restored from', r.body.items?.[0]?.detail);
  r = await api(STAFF, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files/app.env/backups/delete`, { backupPath: bl[0].backupPath });
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=config.backup.delete');
  ok(r.body.total === 1, 'config.backup.delete audited');
  r = await api(ADMIN, 'POST', `/service-configs/${t1.id}/${encodeURIComponent(`managed:${svc.id}`)}/files`, { label: 'app.env', filePath: `${W}/app2.env` });
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=config.file.add');
  ok(/path: .*app.env -> .*app2.env/.test(r.body.items?.[0]?.detail), 'config.file.add shows old -> new path', r.body.items?.[0]?.detail);
  r = await api(STAFF, 'GET', `/targets/${t1.id}/services`);
  ok(r.body.items.find((x) => x.id === svc.id)?.configFiles === 1, 'service list shows config file count');

  // ---------- Hosts counts / no compose
  r = await api(ADMIN, 'GET', '/targets');
  const h1 = r.body.find((x) => x.id === t1.id), h2 = r.body.find((x) => x.id === t2.id);
  ok(h1.hasCompose && h1.serviceCount === 2 && h1.scriptCount === 2 && !h2.hasCompose && h2.serviceCount === 0, 'Hosts: compose / service / script counts', [h1, h2]);
  r = await api(STAFF, 'GET', `/containers/${t2.id}`);
  ok(r.status === 400 && /ไม่ได้ตั้งค่า docker compose/.test(r.body.message), 'no compose -> clear message not 404', r.body);
  r = await api(ADMIN, 'PATCH', `/targets/${t2.id}`, { composeFilePath: '/srv/x/compose.yml' });
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=target.update');
  ok(/composeFilePath: - -> \/srv\/x\/compose.yml/.test(r.body.items?.[0]?.detail), 'target.update shows changed field only', r.body.items?.[0]?.detail);
  await api(ADMIN, 'PATCH', `/targets/${t2.id}`, { composeFilePath: '' });

  // ---------- v1.7 up / down all
  fs.mkdirSync('/opt/app', { recursive: true });
  fs.mkdirSync(`${H}/docker-state`, { recursive: true });
  await api(STAFF, 'PATCH', `/ssh-keys/me/${t1.id}/settings`, { sudoMode: 'nopasswd' });
  sudo('hp', 'nopasswd');
  fs.writeFileSync(`${H}/docker-state/db-crash`, '');
  r = await api(STAFF, 'POST', `/containers/${t1.id}/up-all`, { cmTicket: 'CM-400' });
  ok(r.body.running === 2 && r.body.total === 3 && r.body.unhealthy?.[0]?.service === 'db', 'up-all reports running 2/3 + db not ok', r.body);
  fs.unlinkSync(`${H}/docker-state/db-crash`);
  r = await api(STAFF, 'POST', `/containers/${t1.id}/down-all`, { cmTicket: 'CM-401', confirmName: 'wrong' });
  ok(r.status === 400, 'down-all needs exact machine name', r.body);
  fs.writeFileSync(`${H}/docker-state/slow`, '');
  const pd = api(STAFF, 'POST', `/containers/${t1.id}/down-all`, { cmTicket: 'CM-402', confirmName: 'T1' });
  await sleep(700);
  r = await api(STAFF, 'POST', `/containers/${t1.id}/up`, { service: 'web', cmTicket: 'CM-403' });
  ok(r.status === 409, 'per-service up blocked during down-all (409)', r.body);
  r = await api(STAFF, 'POST', `/containers/${t1.id}/up-all`, { cmTicket: 'CM-404' });
  ok(r.status === 409, 'stack op blocked during stack op (409)', r.body);
  r = await pd;
  fs.unlinkSync(`${H}/docker-state/slow`);
  ok(r.body.removed?.length === 3 && r.body.remaining?.length === 0, 'down-all removes all', r.body);
  fs.writeFileSync(`${H}/docker-state/fail-up`, '');
  r = await api(STAFF, 'POST', `/containers/${t1.id}/up`, { service: 'web', cmTicket: 'CM-405' });
  ok(r.status === 400 && /pull access denied/.test(r.body.message), 'per-service up checks exit code', r.body);
  fs.unlinkSync(`${H}/docker-state/fail-up`);
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=compose.up.all');
  ok(/running 2\/3/.test(r.body.items?.[0]?.detail) && /ไม่ปกติ: db/.test(r.body.items?.[0]?.detail), 'compose.up.all audited running x/y', r.body.items?.[0]?.detail);

  // ---------- v1.5 image import
  r = await api(ADMIN, 'POST', `/build-profiles/${t1.id}`, { label: 'web-be', kind: 'import', imageName: 'Bad Name' });
  ok(r.status === 400, 'invalid image name rejected', r.body);
  r = await api(ADMIN, 'POST', `/build-profiles/${t1.id}`, { label: 'web-be', kind: 'import', imageName: 'tqinsight_web_be' });
  const prof = r.body; ok(prof.kind === 'import', 'import profile created', r.body);
  await api(ADMIN, 'POST', `/build-profiles/${t1.id}`, { label: 'web-build', scriptPath: '/opt/app/build.sh' });
  const profs = (await api(STAFF, 'GET', `/build-profiles/${t1.id}`)).body;
  const bprof = profs.find((p) => p.label === 'web-build');
  const upload = async (name, content, extra = {}) => {
    const fd = new FormData();
    fd.set('tag', extra.tag ?? '1.2.3'); fd.set('buildProfileId', String(extra.profile ?? prof.id)); fd.set('cmTicket', 'CM-500');
    fd.set('image', new Blob([content]), name);
    return api(STAFF, 'POST', `/builds/${t1.id}/import`, fd, true);
  };
  const waitJob = async (id) => { for (let i = 0; i < 40; i++) { const j = await api(STAFF, 'GET', `/builds/${t1.id}/${id}`); if (j.body.status !== 'running') return j.body; await sleep(300); } };
  r = await upload('img.tar', 'IMAGE myorg/web:9\n' + 'x'.repeat(1000), { tag: 'bad tag!' });
  ok(r.status === 400, 'bad tag rejected', r.body);
  r = await upload('img.zip', 'IMAGE a\n');
  ok(r.status === 400, 'wrong extension rejected', r.body);
  r = await upload('img.tar', 'IMAGE a\n', { profile: bprof.id });
  ok(r.status === 400 && /ประเภท Build/.test(r.body.message), 'build profile cannot import', r.body);
  r = await upload('img.tar.gz', zlib.gzipSync('IMAGE myorg/web:9\n' + 'y'.repeat(5000)));
  let j = await waitJob(r.body.id);
  ok(j?.status === 'success' && j.kind === 'import' && /tqinsight_web_be:1.2.3/.test(j.log), 'import .tar.gz success', j);
  ok(fs.existsSync(`${H}/docker-state/images/tqinsight_web_be_1.2.3`), 'image tagged <imageName>:<tag>');
  ok(!fs.readdirSync('/tmp').some((f) => f.startsWith('idm-import.')) && fs.readdirSync(`${H}/uploads`).length === 0, 'temp files removed on both sides', [fs.readdirSync('/tmp').filter((f) => f.startsWith('idm-')), fs.readdirSync(`${H}/uploads`)]);
  r = await api(ADMIN, 'GET', '/audit-logs?operationType=image.import');
  const id0 = r.body.items?.[0]?.detail ?? '';
  ok(/sha256: [0-9a-f]{64}/.test(id0) && /image in file: myorg\/web:9/.test(id0) && /image id: sha256:/.test(id0) && /size: \d+ bytes/.test(id0), 'image.import audit detail', id0);
  r = await upload('multi.tar', 'IMAGE a:1\nIMAGE b:2\n');
  j = await waitJob(r.body.id);
  ok(j?.status === 'failed' && /หลาย image/.test(j.log) && /a:1/.test(j.log) && /b:2/.test(j.log), 'multi-image file -> failed with names', j);
  r = await upload('bad.tar', 'not an image');
  j = await waitJob(r.body.id);
  ok(j?.status === 'failed' && /docker load ล้มเหลว/.test(j.log), 'corrupt file -> failed', j?.log);
  r = await upload('big.tar', Buffer.alloc(6 * 1024 * 1024));
  ok(r.status === 413, 'file over IMAGE_IMPORT_MAX_MB -> 413', [r.status, r.body]);
  const fd = new FormData(); fd.set('tag', 'x'); fd.set('buildProfileId', String(prof.id)); fd.set('cmTicket', 'c'); fd.set('source', new Blob(['x']), 's.zip');
  r = await api(STAFF, 'POST', `/builds/${t1.id}`, fd, true);
  ok(r.status === 400 && /Import image/.test(r.body.message), 'import profile cannot build', r.body);
  r = await api(ADMIN, 'GET', `/audit-logs?operationType=buildprofile.upsert`);
  ok(r.body.total === 2, 'buildprofile.upsert audited', r.body.total);

  // ---------- v1.2 audit page API
  r = await api(ADMIN, 'GET', '/audit-logs?take=5');
  ok(Array.isArray(r.body.items) && r.body.items.length === 5 && r.body.total > 5 && r.body.take === 5, 'audit pagination {items,total,skip,take}', [r.body.total]);
  const total = r.body.total;
  r = await api(ADMIN, 'GET', `/audit-logs?take=5&skip=${total - 2}`);
  ok(r.body.items.length === 2, 'audit skip');
  r = await api(ADMIN, 'GET', '/audit-logs?category=file&take=500');
  ok(r.body.items.length > 0 && r.body.items.every((i) => /^(compose\.(write|restore|backup)|config\.)/.test(i.operationType)), 'category file filter', [...new Set(r.body.items.map((i) => i.operationType))]);
  r = await api(ADMIN, 'GET', '/audit-logs/operation-types');
  ok(r.body.operations.includes('image.import') && r.body.categories.length === 3, 'operation types from DB', r.body);
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  r = await api(ADMIN, 'GET', `/audit-logs?from=${today}&to=${today}&user=staff@x&take=1`);
  ok(r.body.total > 0, 'filter date (Thai) + user', r.body.total);
  r = await api(ADMIN, 'GET', `/audit-logs?from=2000-01-01&to=2000-01-02`);
  ok(r.body.total === 0, 'date range excludes');
  const csvRes = await fetch(`${BASE}/audit-logs/export.csv?category=file`, { headers: { Authorization: `Bearer ${ADMIN}` } });
  const csv = Buffer.from(await csvRes.arrayBuffer());
  ok(csv[0] === 0xef && csv[1] === 0xbb && csv[2] === 0xbf && /รายละเอียด/.test(csv.toString()) && /config\.write/.test(csv.toString()), 'CSV export with BOM (Excel Thai)', csv.toString().slice(0, 200));
  r = await api(STAFF2, 'GET', '/audit-logs?take=500');
  ok(r.status === 403, 'audit page needs audit-log access');

  // ---------- delete script removes its config list
  r = await api(ADMIN, 'DELETE', `/scripts/${sc.id}`);
  const cfgs = (await api(ADMIN, 'GET', `/service-configs/${t1.id}`)).body;
  ok(r.status === 200 && !cfgs.some((c) => c.serviceName === `script:${sc.id}`), 'delete script removes its config file list');
  r = await api(STAFF, 'GET', '/nonexistent-route');
  ok(r.status === 404 && r.body.message, 'errors return JSON message');

  console.log(results.join('\n'));
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log(results.join('\n')); console.error(e); process.exit(2); });
