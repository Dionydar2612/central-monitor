import { apiFetch } from './client';

export interface Target {
  id: number;
  name: string;
  host: string;
  port: number;
  sshUsername: string;
  composeFilePath?: string | null;
  createdAt?: string;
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

export interface CentralHost {
  name: string;
  host: string;
  port: number;
  user: string;
  group: string;
  exists: boolean;
}

export function fetchCentralHosts(): Promise<CentralHost[]> {
  return apiFetch('/targets/central');
}

export function deleteTarget(id: number): Promise<void> {
  return apiFetch(`/targets/${id}`, { method: 'DELETE' });
}
