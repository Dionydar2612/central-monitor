import { apiFetch } from './client';

export interface ContainerStatus {
  service: string;
  state: string;
  status: string;
  image: string;
  ports: string;
}

export function listContainers(targetId: number): Promise<ContainerStatus[]> {
  return apiFetch(`/containers/${targetId}`);
}

export function getContainerLogs(
  targetId: number,
  service: string,
  tail = 200,
): Promise<{ service: string; logs: string }> {
  return apiFetch(`/containers/${targetId}/${encodeURIComponent(service)}/logs?tail=${tail}`);
}

export function upService(targetId: number, service: string, cmTicket: string) {
  return apiFetch(`/containers/${targetId}/up`, {
    method: 'POST',
    body: JSON.stringify({ service, cmTicket }),
  });
}

export function downService(targetId: number, service: string, cmTicket: string) {
  return apiFetch(`/containers/${targetId}/down`, {
    method: 'POST',
    body: JSON.stringify({ service, cmTicket }),
  });
}
