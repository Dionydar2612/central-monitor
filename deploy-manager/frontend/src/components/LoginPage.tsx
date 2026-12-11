import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { centralSsoUrl, login } from '../api/auth';
import type { LoginResponse } from '../api/auth';

interface LoginPageProps {
  onLoginSuccess: (data: LoginResponse) => void;
  initialError?: string | null;
}

// เข้าสู่ระบบด้วยบัญชีเดียวกับ Central Monitor (ผู้ใช้ / สิทธิ์จัดการที่ Central > User Management)
export default function LoginPage({ onLoginSuccess, initialError }: LoginPageProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [loading, setLoading] = useState(false);
  const [ssoHref, setSsoHref] = useState('');

  useEffect(() => {
    centralSsoUrl().then(setSsoHref);
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      onLoginSuccess(await login(username.trim(), password));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <div className="login-box">
        <h1>Deploy Manager</h1>
        <div className="subtitle">ใช้บัญชี Central Monitor</div>
        {error && <div className="error">{error}</div>}
        {ssoHref && (
          <a className="sso-btn" href={ssoHref}>
            เข้าสู่ระบบผ่าน Central Monitor
          </a>
        )}
        <div className="login-or">หรือ</div>
        <form onSubmit={handleSubmit}>
          <label>Username</label>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          <label>Password</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
          <button type="submit" disabled={loading}>
            {loading ? 'Signing in...' : 'Login'}
          </button>
        </form>
      </div>
    </div>
  );
}
