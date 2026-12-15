import { useEffect, useState } from 'react';
import LoginPage from './components/LoginPage';
import TerminalView from './components/TerminalView';
import HostManagement from './components/HostManagement';
import SshKeyManagement from './components/SshKeyManagement';
import ContainerStatusView from './components/ContainerStatusView';
import ConfigFileSettings from './components/ConfigFileSettings';
import DockerImageView from './components/DockerImageView';
import BuildView from './components/BuildView';
import LogFolderSettings from './components/LogFolderSettings';
import ErrorLogsView from './components/ErrorLogsView';
import AuditLogView from './components/AuditLogView';
import SystemBackupView from './components/SystemBackupView';
import ServiceControlView from './components/ServiceControlView';
import ScriptRunnerView from './components/ScriptRunnerView';
import type { LoginResponse } from './api/auth';
import { logout, logView, refreshMe, ssoLogin } from './api/auth';
import { centralLink, rememberTargetName } from './api/targets';
const STORAGE_KEY = 'auth';
type View =
  | 'dashboard'
  | 'terminal'
  | 'hosts'
  | 'ssh-key'
  | 'containers'
  | 'services'
  | 'scripts'
  | 'config-files'
  | 'images'
  | 'build'
  | 'log-folders'
  | 'error-logs'
  | 'audit-log'
  | 'system-backup';
function App() {
  const [auth, setAuth] = useState<LoginResponse | null>(null);
  const [ssoError, setSsoError] = useState<string | null>(null);
  const [view, setView] = useState<View>(() => {
    // ลิงก์ "Deploy ↗" จาก Central Monitor: #host=<ชื่อเครื่อง> -> เลือกเครื่องนั้น + เปิด Container Status
    const m = location.hash.match(/host=([^&]+)/);
    if (!m) return 'dashboard';
    rememberTargetName(decodeURIComponent(m[1]));
    return 'containers';
  });
  const [centralHref, setCentralHref] = useState('');
  useEffect(() => {
    if (auth) centralLink().then(setCentralHref);
  }, [auth]);
  useEffect(() => {
    // SSO จาก Central Monitor (/deploy/sso -> #sso=<ticket>) : ผู้ใช้คนเดียวกับที่ login Central อยู่
    const sso = location.hash.match(/sso=([^&]+)/);
    if (location.hash) history.replaceState(null, '', location.pathname);
    if (sso) {
      ssoLogin(decodeURIComponent(sso[1]))
        .then(handleLoginSuccess)
        .catch((e) => setSsoError(e instanceof Error ? e.message : 'SSO failed'));
      return;
    }
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return;
    setAuth(JSON.parse(stored));
    // สิทธิ์ล่าสุดจาก Central (admin ถอน / เปลี่ยนสิทธิ์ -> มีผลเมื่อเปิดหน้า)
    refreshMe()
      .then(handleLoginSuccess)
      .catch((e) => {
        if (/401|403|สิทธิ์|เข้าสู่ระบบ|ไม่พบผู้ใช้/.test(String(e?.message))) {
          localStorage.removeItem(STORAGE_KEY);
          setAuth(null);
        }
      });
  }, []);
  // log การเข้าใช้ (Central > User Management > การเข้าใช้)
  useEffect(() => {
    if (auth && view !== 'dashboard') logView(view);
  }, [auth?.user.id, view]);
  function handleLoginSuccess(data: LoginResponse) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    setAuth(data);
  }
  async function handleLogout() {
    await logout();
    localStorage.removeItem(STORAGE_KEY);
    setAuth(null);
  }
  if (!auth) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} initialError={ssoError} />;
  }
  const isAdmin = auth.user.role === 'ADMIN';
  const access = auth.user.access ?? [];
  const can = (v: View) => isAdmin || access.includes(v);
  // เมนู: [หน้า, ชื่อปุ่ม, คำอธิบายบนการ์ดหน้าแรก, เฉพาะ admin]
  const menu: [View, string, string, boolean][] = [
    ['build', 'Build / Import', 'สร้าง Docker image จาก build profile หรือ import image สำเร็จรูป', false],
    ['terminal', 'Terminal View', 'ดูสถานะเครื่องปลายทางแบบอ่านอย่างเดียว', false],
    ['containers', 'Container Status', 'สถานะ container · up / down / restart · log', false],
    ['services', 'Services', 'start / stop / restart service (systemd / pm2 / docker / script)', false],
    ['scripts', 'Scripts', 'รัน script ที่ admin ตั้งไว้ · ดู log + ประวัติ', false],
    ['images', 'Docker Images', 'image บนเครื่องปลายทาง', false],
    ['error-logs', 'Error Logs', 'log ที่มี error จากโฟลเดอร์ที่ตั้งไว้', false],
    ['hosts', 'Hosts', 'เครื่องจาก Central Monitor · ตรวจ SSH / docker · เลือก compose', false],
    ['ssh-key', 'My SSH Keys', 'key · SSH user · sudo ของฉันต่อเครื่อง · ทดสอบการเชื่อมต่อ', false],
    ['config-files', 'Config Files', 'compose / config ของแต่ละ service', true],
    ['log-folders', 'Log Folders', 'โฟลเดอร์ log ที่ให้ดูได้', true],
    ['audit-log', 'Audit Log', 'ใครทำอะไร เมื่อไร', true],
    ['system-backup', 'System Backup', 'สำรอง / กู้คืนข้อมูลระบบ', true],
  ];
  // หน้าที่เห็น = สิทธิ์รายหน้าที่ admin ตั้งใน Central Monitor > User Management (ADMIN = ทุกหน้า)
  const items = menu.filter((m) => can(m[0]));
  return (
    <div className="wrap">
      <header>
        <div className="brand">
          <b>Deploy Manager</b>
          <span>Build · Compose · Config · Log ของเครื่องปลายทาง</span>
        </div>
        <div className="user">
          {centralHref && (
            <a className="st-nav" href={centralHref} target="_blank" rel="noopener">
              Central Monitor ↗
            </a>
          )}
          {centralHref && isAdmin && (
            <a className="st-nav" href={`${centralHref.replace(/\/$/, '')}/users`} target="_blank" rel="noopener">
              ผู้ใช้ / สิทธิ์ ↗
            </a>
          )}
          <span>
            Logged in as <b>{auth.user.displayName || auth.user.username || auth.user.email}</b>
            <span className="role">{auth.user.role}</span>
          </span>
          <button onClick={handleLogout}>Logout</button>
        </div>
      </header>
      <nav className="card dm-nav" aria-label="เมนู">
        <button aria-pressed={view === 'dashboard'} onClick={() => setView('dashboard')}>
          Dashboard
        </button>
        {items.map(([v, label]) => (
          <button key={v} aria-pressed={view === v} onClick={() => setView(v)}>
            {label}
          </button>
        ))}
      </nav>
      {view === 'dashboard' && (
        <nav className="card sttools" aria-label="หน้าอื่น">
          {items.map(([v, label, desc]) => (
            <button key={v} onClick={() => setView(v)}>
              <b>{label}</b>
              <small>{desc}</small>
            </button>
          ))}
        </nav>
      )}
      {view === 'build' && can('build') && <BuildView isAdmin={isAdmin} />}
      {view === 'terminal' && can('terminal') && <TerminalView />}
      {view === 'containers' && can('containers') && <ContainerStatusView />}
      {view === 'images' && can('images') && <DockerImageView />}
      {view === 'services' && can('services') && <ServiceControlView isAdmin={isAdmin} />}
      {view === 'scripts' && can('scripts') && <ScriptRunnerView isAdmin={isAdmin} />}
      {view === 'error-logs' && can('error-logs') && <ErrorLogsView />}
      {view === 'config-files' && can('config-files') && <ConfigFileSettings />}
      {view === 'log-folders' && can('log-folders') && <LogFolderSettings />}
      {view === 'audit-log' && can('audit-log') && <AuditLogView />}
      {view === 'system-backup' && can('system-backup') && <SystemBackupView />}
      {view === 'hosts' && can('hosts') && <HostManagement isAdmin={isAdmin} />}
      {view === 'ssh-key' && can('ssh-key') && <SshKeyManagement />}
    </div>
  );
}
export default App;
