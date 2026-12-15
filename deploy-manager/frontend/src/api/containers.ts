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

export interface UpAllResult {
  running: number;
  total: number;
  unhealthy: ContainerStatus[];
  rows: ContainerStatus[];
}

// Up ทั้งหมด: docker compose up -d --force-recreate ทุก service
export function upAll(targetId: number, cmTicket: string): Promise<UpAllResult> {
  return apiFetch(`/containers/${targetId}/up-all`, { method: 'POST', body: JSON.stringify({ cmTicket }) });
}

// Down ทั้งหมด: docker compose down (ต้องพิมพ์ชื่อเครื่องให้ตรง)
export function downAll(targetId: number, cmTicket: string, confirmName: string): Promise<{ removed: string[]; remaining: ContainerStatus[] }> {
  return apiFetch(`/containers/${targetId}/down-all`, { method: 'POST', body: JSON.stringify({ cmTicket, confirmName }) });
}
