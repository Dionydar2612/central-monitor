import { apiFetch } from './client';

export interface Access {
  ok: boolean;
  reason: string | null;
  sudoMode: string;
}

export interface ManagedService {
  id: number;
  targetId: number;
  name: string;
  description: string | null;
  startCommand: string | null;
  stopCommand: string | null;
  restartCommand: string | null;
  statusCommand: string | null;
  useSudo: boolean;
  timeoutSec: number;
  configKey: string;
  configFiles: number;
  busy: boolean;
}

export interface ServiceStatus {
  id: number;
  status: 'running' | 'stopped' | 'unknown';
  exitCode: number | null;
  checkedAt: string;
  message: string | null;
}

export interface ServiceActionResult {
  service: string;
  action: string;
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  status: ServiceStatus;
}

export type ServiceInput = Omit<ManagedService, 'id' | 'targetId' | 'configKey' | 'configFiles' | 'busy'>;

export function listServices(targetId: number): Promise<{ access: Access; items: ManagedService[] }> {
  return apiFetch(`/targets/${targetId}/services`);
}

export function serviceStatus(targetId: number): Promise<ServiceStatus[]> {
  return apiFetch(`/targets/${targetId}/services/status`);
}

export function serviceAction(id: number, action: 'start' | 'stop' | 'restart', cmTicket: string): Promise<ServiceActionResult> {
  return apiFetch(`/services/${id}/${action}`, { method: 'POST', body: JSON.stringify({ cmTicket }) });
}

export function createService(targetId: number, data: Partial<ServiceInput>): Promise<ManagedService> {
  return apiFetch(`/targets/${targetId}/services`, { method: 'POST', body: JSON.stringify(data) });
}

export function updateService(id: number, data: Partial<ServiceInput>): Promise<ManagedService> {
  return apiFetch(`/services/${id}`, { method: 'PUT', body: JSON.stringify(data) });
}

export function deleteService(id: number) {
  return apiFetch(`/services/${id}`, { method: 'DELETE' });
}
