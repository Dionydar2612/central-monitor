import { apiFetch } from './client';

export interface ServiceConfigFile {
  id: number;
  label: string;
  filePath: string;
}

export interface ServiceConfigData {
  id: number;
  targetId: number;
  serviceName: string;
  files: ServiceConfigFile[];
}

export function listServiceConfigsForTarget(targetId: number): Promise<ServiceConfigData[]> {
  return apiFetch(`/service-configs/${targetId}`);
}

export function getServiceConfig(
  targetId: number,
  serviceName: string,
): Promise<ServiceConfigData | null> {
  return apiFetch(`/service-configs/${targetId}/${encodeURIComponent(serviceName)}`);
}

export function addConfigFile(
  targetId: number,
  serviceName: string,
  label: string,
  filePath: string,
) {
  return apiFetch(`/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files`, {
    method: 'POST',
    body: JSON.stringify({ label, filePath }),
  });
}

export function removeConfigFile(targetId: number, serviceName: string, label: string) {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}`,
    { method: 'DELETE' },
  );
}

export function readFileContent(
  targetId: number,
  serviceName: string,
  label: string,
): Promise<{ label: string; filePath: string; content: string }> {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}/content`,
  );
}

export function writeFileContent(
  targetId: number,
  serviceName: string,
  label: string,
  content: string,
  cmTicket: string,
) {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}/content`,
    { method: 'POST', body: JSON.stringify({ content, cmTicket }) },
  );
}

export interface BackupEntry {
  backupPath: string;
  timestamp: string;
}

export function listBackups(
  targetId: number,
  serviceName: string,
  label: string,
): Promise<BackupEntry[]> {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}/backups`,
  );
}

export function previewBackup(
  targetId: number,
  serviceName: string,
  label: string,
  backupPath: string,
): Promise<{ backupPath: string; content: string }> {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}/backups/preview`,
    { method: 'POST', body: JSON.stringify({ backupPath }) },
  );
}

export function restoreBackup(
  targetId: number,
  serviceName: string,
  label: string,
  backupPath: string,
  cmTicket: string,
) {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}/restore`,
    { method: 'POST', body: JSON.stringify({ backupPath, cmTicket }) },
  );
}

export function deleteBackup(targetId: number, serviceName: string, label: string, backupPath: string) {
  return apiFetch(
    `/service-configs/${targetId}/${encodeURIComponent(serviceName)}/files/${encodeURIComponent(label)}/backups/delete`,
    { method: 'POST', body: JSON.stringify({ backupPath }) },
  );
}

// ดึงรายการไฟล์ config จาก compose ของเครื่อง (เครื่องซิงก์จาก Central Monitor · compose ที่เลือกในหน้า Hosts)
export function importFromCompose(targetId: number): Promise<{ services: number; added: number; compose: string }> {
  return apiFetch(`/service-configs/${targetId}/import-compose`, { method: 'POST' });
}
