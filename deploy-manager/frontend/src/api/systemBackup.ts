import { apiFetch } from './client';

export interface SystemBackupEntry {
  fileName: string;
  timestamp: string;
  label: string | null;
  sizeBytes: number;
  createdAt: string;
}

export function listSystemBackups(): Promise<SystemBackupEntry[]> {
  return apiFetch('/system-backup');
}

export function createSystemBackup(label?: string) {
  return apiFetch('/system-backup', { method: 'POST', body: JSON.stringify({ label }) });
}

export function restoreSystemBackup(fileName: string, cmTicket: string) {
  return apiFetch('/system-backup/restore', {
    method: 'POST',
    body: JSON.stringify({ fileName, cmTicket }),
  });
}

export function deleteSystemBackup(fileName: string) {
  return apiFetch('/system-backup', {
    method: 'DELETE',
    body: JSON.stringify({ fileName }),
  });
}
