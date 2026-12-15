import { apiFetch } from './client';

export type SudoMode = 'none' | 'nopasswd' | 'password';

export interface OwnSshKeySummary {
  targetId: number;
  publicKey: string;
  fingerprint: string;
  sudoMode: SudoMode;
  remoteUser: string | null;
  createdAt: string;
  updatedAt: string;
}

export function getCentralKeyInfo(): Promise<{ enabled: boolean; fingerprint?: string }> {
  return apiFetch('/ssh-keys/central');
}

export function listOwnKeys(): Promise<OwnSshKeySummary[]> {
  return apiFetch('/ssh-keys/me');
}

export function submitOwnKeyForTarget(
  targetId: number,
  privateKey: string,
  passphrase?: string,
  sudoMode?: SudoMode,
  sudoPassword?: string,
  remoteUser?: string,
): Promise<OwnSshKeySummary> {
  return apiFetch(`/ssh-keys/me/${targetId}`, {
    method: 'POST',
    body: JSON.stringify({ privateKey, passphrase, sudoMode, sudoPassword, remoteUser: remoteUser ?? '' }),
  });
}

export function deleteOwnKeyForTarget(targetId: number): Promise<{ deleted: boolean }> {
  return apiFetch(`/ssh-keys/me/${targetId}`, { method: 'DELETE' });
}

// SSH user + sudo ของเครื่องนี้ (ไม่ต้องวาง private key ใหม่)
export function updateKeySettings(
  targetId: number,
  data: { remoteUser?: string; sudoMode?: SudoMode; sudoPassword?: string },
): Promise<OwnSshKeySummary> {
  return apiFetch(`/ssh-keys/me/${targetId}/settings`, { method: 'PATCH', body: JSON.stringify(data) });
}

export interface ConnectionTest {
  ok: boolean;
  target: string;
  where: string;
  steps: { step: 'key' | 'ssh' | 'sudo'; ok: boolean; message: string }[];
}

// ทดสอบการเชื่อมต่อ (SSH + sudo) ด้วย key / user / sudo ที่ใช้จริงกับเครื่องนี้
export function testConnection(targetId: number): Promise<ConnectionTest> {
  return apiFetch(`/ssh-keys/me/${targetId}/test`, { method: 'POST' });
}
