import { apiFetch } from './client';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:3000';

// ผู้ใช้ = บัญชีของ Central Monitor · access = หน้า Deploy Manager ที่ admin ให้สิทธิ์ (Central > User Management)
export interface LoginResponse {
  accessToken: string;
  user: {
    id: number;
    email: string;
    username: string;
    displayName: string | null;
    role: string;
    access: string[];
    machines?: string[] | null;
  };
}

async function post(path: string, body: unknown): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    const message = Array.isArray(b.message) ? b.message.join(', ') : b.message;
    throw new Error(message || `Login failed (${res.status})`);
  }
  return res.json();
}

export function login(username: string, password: string): Promise<LoginResponse> {
  return post('/auth/login', { username, password });
}

// ticket จาก Central (/deploy/sso -> #sso=...)
export function ssoLogin(ticket: string): Promise<LoginResponse> {
  return post('/auth/sso', { ticket });
}

// สิทธิ์ล่าสุดจาก Central (token ใหม่)
export function refreshMe(): Promise<LoginResponse> {
  return apiFetch('/auth/me');
}

export function logout(): Promise<unknown> {
  return apiFetch('/auth/logout', { method: 'POST' }).catch(() => undefined);
}

export function logView(page: string): Promise<unknown> {
  return apiFetch('/auth/view', { method: 'POST', body: JSON.stringify({ page }) }).catch(() => undefined);
}

// ปุ่ม "เข้าสู่ระบบผ่าน Central Monitor": <central>/deploy/sso
export async function centralSsoUrl(): Promise<string> {
  const m = await fetch(`${API_BASE_URL}/auth/central`).then((r) => r.json()).catch(() => ({ url: '', port: 8090 }));
  const base = (m.url || `${location.protocol}//${location.hostname}:${m.port || 8090}`).replace(/\/$/, '');
  return `${base}/deploy/sso`;
}
