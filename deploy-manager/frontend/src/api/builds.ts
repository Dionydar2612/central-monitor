import { apiFetch, apiUpload } from './client';

export interface BuildJob {
  id: number;
  targetId: number;
  buildProfileId: number;
  userId: number;
  tag: string;
  sourceName: string;
  status: 'running' | 'success' | 'failed';
  exitCode: number | null;
  log: string;
  startedAt: string;
  finishedAt: string | null;
  buildProfile?: { label: string; scriptPath: string };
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
