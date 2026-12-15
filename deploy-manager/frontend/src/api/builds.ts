import { apiFetch, apiUpload, apiUploadWithProgress } from './client';

export interface BuildJob {
  id: number;
  targetId: number;
  buildProfileId: number;
  userId: number;
  tag: string;
  sourceName: string;
  kind?: 'build' | 'import';
  status: 'running' | 'success' | 'failed';
  exitCode: number | null;
  log: string;
  startedAt: string;
  finishedAt: string | null;
  buildProfile?: { label: string; scriptPath: string; kind?: string; imageName?: string | null };
}

export function startBuild(
  targetId: number,
  buildProfileId: number,
  tag: string,
  file: File,
  cmTicket: string,
): Promise<BuildJob> {
  const formData = new FormData();
  formData.append('buildProfileId', String(buildProfileId));
  formData.append('tag', tag);
  formData.append('cmTicket', cmTicket);
  formData.append('source', file);
  return apiUpload(`/builds/${targetId}`, formData);
}

export function getJob(targetId: number, jobId: number): Promise<BuildJob> {
  return apiFetch(`/builds/${targetId}/${jobId}`);
}

export function listJobsForTarget(targetId: number): Promise<BuildJob[]> {
  return apiFetch(`/builds/${targetId}`);
}

// Import image สำเร็จรูป (ไฟล์จาก docker save) -> docker load + tag เป็น <imageName>:<tag> ของ profile
export function startImport(
  targetId: number,
  buildProfileId: number,
  tag: string,
  file: File,
  cmTicket: string,
  onProgress: (pct: number) => void,
): Promise<BuildJob> {
  const formData = new FormData();
  formData.append('buildProfileId', String(buildProfileId));
  formData.append('tag', tag);
  formData.append('cmTicket', cmTicket);
  formData.append('image', file);
  return apiUploadWithProgress(`/builds/${targetId}/import`, formData, onProgress);
}

export function importLimits(): Promise<{ maxMb: number }> {
  return apiFetch('/builds/import/limits');
}
