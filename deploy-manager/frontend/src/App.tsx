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
import UserManagementView from './components/UserManagementView';
import Ms365SettingsView from './components/Ms365SettingsView';
import SystemBackupView from './components/SystemBackupView';
import AnalyticsView from './components/AnalyticsView';
import type { LoginResponse } from './api/auth';
import { centralLink, rememberTargetName } from './api/targets';
const STORAGE_KEY = 'auth';
type View =
  | 'dashboard'
  | 'terminal'
  | 'hosts'
  | 'ssh-key'
  | 'containers'
  | 'config-files'
  | 'images'
  | 'build'
  | 'log-folders'
  | 'error-logs'
  | 'audit-log'
  | 'users'
  | 'ms365-settings'
  | 'system-backup'
  | 'analytics';
function App() {
  const [auth, setAuth] = useState<LoginResponse | null>(null);
  const [view, setView] = useState<View>(() => {
    // ลิงก์ "Deploy ↗" จาก Central Monitor: #host=<ชื่อเครื่อง> -> เลือกเครื่องนั้น + เปิด Container Status
    const m = location.hash.match(/host=([^&]+)/);
    if (!m) return 'dashboard';
    rememberTargetName(decodeURIComponent(m[1]));
    history.replaceState(null, '', location.pathname);
    return 'containers';
  });
  const [centralHref, setCentralHref] = useState('');
  useEffect(() => {
    if (auth) centralLink().then(setCentralHref);
  }, [auth]);
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      setAuth(JSON.parse(stored));
    }
  }, []);
  function handleLoginSuccess(data: LoginResponse) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    setAuth(data);
  }
  function handleLogout() {
    localStorage.removeItem(STORAGE_KEY);
    setAuth(null);
  }
  if (!auth) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }
  const isAdmin = auth.user.role === 'ADMIN';
  // เมนู: [หน้า, ชื่อปุ่ม, คำอธิบายบนการ์ดหน้าแรก, เฉพาะ admin]
  const menu: [View, string, string, boolean][] = [
    ['build', 'Build Image', 'สร้าง Docker image จาก build profile', false],
    ['terminal', 'Terminal View', 'ดูสถานะเครื่องปลายทางแบบอ่านอย่างเดียว', false],
    ['containers', 'Container Status', 'สถานะ container · up / down / restart · log', false],
    ['images', 'Docker Images', 'image บนเครื่องปลายทาง', false],
    ['error-logs', 'Error Logs', 'log ที่มี error จากโฟลเดอร์ที่ตั้งไว้', false],
    ['hosts', 'Hosts', 'เครื่องจาก Central Monitor · ตรวจ SSH / docker · เลือก compose', false],
    ['ssh-key', 'My SSH Key', 'SSH key ของฉันแยกตามเครื่อง', false],
    ['config-files', 'Config Files', 'compose / config ของแต่ละ service', true],
    ['log-folders', 'Log Folders', 'โฟลเดอร์ log ที่ให้ดูได้', true],
    ['analytics', 'User Analytics', 'สถิติการค้นหาของผู้ใช้ Intellex (จาก access log)', true],
    ['audit-log', 'Audit Log', 'ใครทำอะไร เมื่อไร', true],
    ['users', 'User Management', 'ผู้ใช้และสิทธิ์', true],
    ['ms365-settings', 'MS365 Settings', 'login ด้วย Microsoft 365 / Entra ID', true],
    ['system-backup', 'System Backup', 'สำรอง / กู้คืนข้อมูลระบบ', true],
  ];
  const items = menu.filter((m) => !m[3] || isAdmin);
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
          <span>
            Logged in as <b>{auth.user.email}</b>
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
      {view === 'build' && <BuildView isAdmin={isAdmin} />}
      {view === 'terminal' && <TerminalView />}
      {view === 'containers' && <ContainerStatusView />}
      {view === 'images' && <DockerImageView />}
      {view === 'error-logs' && <ErrorLogsView />}
      {view === 'config-files' && isAdmin && <ConfigFileSettings />}
      {view === 'log-folders' && isAdmin && <LogFolderSettings />}
      {view === 'audit-log' && isAdmin && <AuditLogView />}
      {view === 'users' && isAdmin && <UserManagementView />}
      {view === 'ms365-settings' && isAdmin && <Ms365SettingsView />}
      {view === 'system-backup' && isAdmin && <SystemBackupView />}
      {view === 'analytics' && isAdmin && <AnalyticsView />}
      {view === 'hosts' && <HostManagement isAdmin={isAdmin} />}
      {view === 'ssh-key' && <SshKeyManagement />}
    </div>
  );
}
export default App;
