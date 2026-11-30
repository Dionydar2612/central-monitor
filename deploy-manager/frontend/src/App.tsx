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
import type { LoginResponse } from './api/auth';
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
  | 'system-backup';
function App() {
  const [auth, setAuth] = useState<LoginResponse | null>(null);
  const [view, setView] = useState<View>('dashboard');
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
  return (
    <div style={{ fontFamily: 'sans-serif' }}>
      <nav
        style={{
          display: 'flex',
          gap: 16,
          padding: 16,
          borderBottom: '1px solid #ddd',
          alignItems: 'center',
          flexWrap: 'wrap',
        }}
      >
        <strong>Intellex Deploy Manager</strong>
        <button onClick={() => setView('dashboard')}>Dashboard</button>
        <button onClick={() => setView('build')}>Build Image</button>
        <button onClick={() => setView('terminal')}>Terminal View</button>
        <button onClick={() => setView('containers')}>Container Status</button>
        <button onClick={() => setView('images')}>Docker Images</button>
        <button onClick={() => setView('error-logs')}>Error Logs</button>
        {isAdmin && <button onClick={() => setView('config-files')}>Config Files</button>}
        {isAdmin && <button onClick={() => setView('log-folders')}>Log Folders</button>}
        {isAdmin && <button onClick={() => setView('audit-log')}>Audit Log</button>}
        {isAdmin && <button onClick={() => setView('users')}>User Management</button>}
        {isAdmin && <button onClick={() => setView('ms365-settings')}>MS365 Settings</button>}
        {isAdmin && <button onClick={() => setView('system-backup')}>System Backup</button>}
        <button onClick={() => setView('hosts')}>Hosts</button>
        <button onClick={() => setView('ssh-key')}>My SSH Key</button>
        <span style={{ marginLeft: 'auto' }}>
          {auth.user.email} ({auth.user.role})
        </span>
        <button onClick={handleLogout}>Logout</button>
      </nav>
      {view === 'dashboard' && (
        <div style={{ maxWidth: 600, margin: '80px auto' }}>
          <p>
            Logged in as <strong>{auth.user.email}</strong> ({auth.user.role})
          </p>
        </div>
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
      {view === 'hosts' && <HostManagement isAdmin={isAdmin} />}
      {view === 'ssh-key' && <SshKeyManagement />}
    </div>
  );
}
export default App;
