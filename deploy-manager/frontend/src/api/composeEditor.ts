import { apiFetch } from './client';

export interface BackupEntry {
  backupPath: string;
  timestamp: string;
}

export function readComposeContent(
  targetId: number,
): Promise<{ filePath: string; content: string }> {
  return apiFetch(`/compose-editor/${targetId}/content`);
}

export function writeComposeContent(targetId: number, content: string, cmTicket: string) {
  return apiFetch(`/compose-editor/${targetId}/content`, {
    method: 'POST',
    body: JSON.stringify({ content, cmTicket }),
  });
}

export function listComposeBackups(targetId: number): Promise<BackupEntry[]> {
  return apiFetch(`/compose-editor/${targetId}/backups`);
}

export function previewComposeBackup(
  targetId: number,
  backupPath: string,
): Promise<{ backupPath: string; content: string }> {
  return apiFetch(`/compose-editor/${targetId}/backups/preview`, {
    method: 'POST',
    body: JSON.stringify({ backupPath }),
  });
}

export function restoreComposeBackup(targetId: number, backupPath: string, cmTicket: string) {
  return apiFetch(`/compose-editor/${targetId}/backups/restore`, {
    method: 'POST',
    body: JSON.stringify({ backupPath, cmTicket }),
  });
}

export function deleteComposeBackup(targetId: number, backupPath: string) {
  return apiFetch(`/compose-editor/${targetId}/backups/delete`, {
    method: 'POST',
    body: JSON.stringify({ backupPath }),
  });
}
