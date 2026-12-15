import { apiFetch } from './client';

export interface BuildProfile {
  id: number;
  targetId: number;
  label: string;
  // build = รัน build script · import = docker load ไฟล์ image สำเร็จรูป แล้ว tag เป็น <imageName>:<tag>
  kind: 'build' | 'import';
  scriptPath: string;
  imageName: string | null;
}

export function listBuildProfiles(targetId: number): Promise<BuildProfile[]> {
  return apiFetch(`/build-profiles/${targetId}`);
}

export function upsertBuildProfile(
  targetId: number,
  label: string,
  data: { kind: 'build'; scriptPath: string } | { kind: 'import'; imageName: string },
) {
  return apiFetch(`/build-profiles/${targetId}`, {
    method: 'POST',
    body: JSON.stringify({ label, ...data }),
  });
}

export function removeBuildProfile(targetId: number, label: string) {
  return apiFetch(`/build-profiles/${targetId}/${encodeURIComponent(label)}`, {
    method: 'DELETE',
  });
}
