import { apiFetch } from './client';

export interface BuildProfile {
  id: number;
  targetId: number;
  label: string;
  scriptPath: string;
}

export function listBuildProfiles(targetId: number): Promise<BuildProfile[]> {
  return apiFetch(`/build-profiles/${targetId}`);
}

export function upsertBuildProfile(targetId: number, label: string, scriptPath: string) {
  return apiFetch(`/build-profiles/${targetId}`, {
    method: 'POST',
    body: JSON.stringify({ label, scriptPath }),
  });
}

export function removeBuildProfile(targetId: number, label: string) {
  return apiFetch(`/build-profiles/${targetId}/${encodeURIComponent(label)}`, {
    method: 'DELETE',
  });
}
