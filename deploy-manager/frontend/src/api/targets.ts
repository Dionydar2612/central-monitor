import { apiFetch } from './client';

export interface Target {
  id: number;
  name: string;
  host: string;
  port: number;
  sshUsername: string;
  composeFilePath?: string | null;
  createdAt?: string;
  source?: 'manual' | 'central';
  inCentral?: boolean | null;
  centralGroup?: string | null;
  // หน้า Hosts: มี compose ไหม · service / script ที่ตั้งไว้กี่รายการ
  hasCompose?: boolean;
  serviceCount?: number;
  scriptCount?: number;
  // ผู้ใช้คนนี้เข้าเครื่องด้วย user / key อะไร (ตั้งที่ My SSH Keys)
  myAccess?: {
    loginAs: string;
    key: 'own' | 'central' | 'user' | 'none';
    owner: string | null;
    fingerprint: string | null;
    custom: boolean;
  } | null;
}

/* เครื่องที่เลือกล่าสุด ใช้ร่วมกันทุกหน้า (และลิงก์ Deploy ↗ จาก Central: #host=<ชื่อ>) */
const PICK_KEY = 'dm.target';
export function rememberTarget(id: number): number {
  try {
    sessionStorage.setItem(PICK_KEY, String(id));
  } catch {
    /* ไม่จำ */
  }
  return id;
}
export function rememberTargetName(name: string) {
  try {
    sessionStorage.setItem(PICK_KEY, 'name:' + name);
  } catch {
    /* ไม่จำ */
  }
}
export function pickTarget<T extends { id: number; name: string }>(list: T[]): number {
  let v = '';
  try {
    v = sessionStorage.getItem(PICK_KEY) || '';
  } catch {
    v = '';
  }
  const hit = v.startsWith('name:')
    ? list.find((t) => t.name === v.slice(5))
    : list.find((t) => String(t.id) === v);
  return (hit ?? list[0]).id;
}

export function fetchTargets(): Promise<Target[]> {
  return apiFetch('/targets');
}

export function createTarget(data: {
  name: string;
  host: string;
  port?: number;
  sshUsername: string;
  composeFilePath?: string;
}): Promise<Target> {
  return apiFetch('/targets', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function updateTarget(
  id: number,
  data: Partial<{
    name: string;
    host: string;
    port: number;
    sshUsername: string;
    composeFilePath: string;
  }>,
): Promise<Target> {
  return apiFetch(`/targets/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export interface SyncStatus {
  configured: boolean;
  ok: boolean;
  at: string | null;
  error: string | null;
  count: number;
}
export function fetchSyncStatus(): Promise<SyncStatus> {
  return apiFetch('/targets/sync-status');
}
export function syncNow(): Promise<SyncStatus> {
  return apiFetch('/targets/sync', { method: 'POST' });
}

export interface HostCheck {
  target: string;
  composeFilePath?: string | null;
  logCandidates: { label: string; folderPath: string; filenamePattern: string }[];
  ssh: { ok: boolean; user?: string; groups?: string; error?: string };
  docker?: { ok: boolean; version: string | null; error: string | null };
  compose?: string | null;
  projects?: { name: string; status: string; file: string }[];
}
export function checkTarget(id: number): Promise<HostCheck> {
  return apiFetch(`/targets/${id}/check`, { method: 'POST' });
}
export function addCentralLogs(id: number): Promise<{ added: number }> {
  return apiFetch(`/targets/${id}/central-logs`, { method: 'POST' });
}

let metaCache: Promise<{ centralUrl: string; centralPort: number }> | null = null;
/* ลิงก์ไปหน้าเครื่องใน Central Monitor */
export async function centralLink(name?: string): Promise<string> {
  metaCache = metaCache ?? apiFetch('/targets/meta');
  const m = await metaCache.catch(() => ({ centralUrl: '', centralPort: 8090 }));
  const base = (m.centralUrl || `${location.protocol}//${location.hostname}:${m.centralPort || 8090}`).replace(/\/$/, '');
  return name ? `${base}/?web=${encodeURIComponent(name)}` : `${base}/`;
}

export function deleteTarget(id: number): Promise<void> {
  return apiFetch(`/targets/${id}`, { method: 'DELETE' });
}
