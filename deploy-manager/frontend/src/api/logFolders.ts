import { apiFetch } from './client';

export interface LogFolder {
  id: number;
  targetId: number;
  label: string;
  folderPath: string;
  filenamePattern: string | null;
}

export interface LogFile {
  name: string;
  size: number;
  modifiedAt: string;
}

export function listLogFolders(targetId: number): Promise<LogFolder[]> {
  return apiFetch(`/log-folders/${targetId}`);
}

export function upsertLogFolder(
  targetId: number,
  label: string,
  folderPath: string,
  filenamePattern?: string,
) {
  return apiFetch(`/log-folders/${targetId}`, {
    method: 'POST',
    body: JSON.stringify({ label, folderPath, filenamePattern: filenamePattern || undefined }),
  });
}

export function removeLogFolder(targetId: number, label: string) {
  return apiFetch(`/log-folders/${targetId}/${encodeURIComponent(label)}`, { method: 'DELETE' });
}

export function listLogFiles(targetId: number, label: string): Promise<LogFile[]> {
  return apiFetch(`/log-folders/${targetId}/${encodeURIComponent(label)}/files`);
}

export function tailLogFile(
  targetId: number,
  label: string,
  filename: string,
  lines = 500,
): Promise<{ filename: string; content: string }> {
  return apiFetch(
    `/log-folders/${targetId}/${encodeURIComponent(label)}/files/${encodeURIComponent(filename)}/tail?lines=${lines}`,
  );
}

// เลือกโฟลเดอร์ log บนเครื่องปลายทาง (ผ่าน SSH ด้วย key ที่เลือกใน My SSH Keys)
export interface BrowseResult {
  path: string;
  parent: string | null;
  dirs: { name: string }[];
  files: LogFile[];
}

export function browseFolder(targetId: number, path?: string): Promise<BrowseResult> {
  return apiFetch(`/log-folders/browse/${targetId}${path ? `?path=${encodeURIComponent(path)}` : ''}`);
}
