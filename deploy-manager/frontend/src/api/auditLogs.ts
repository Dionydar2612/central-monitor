import { apiFetch } from './client';

export interface AuditLogEntry {
  id: number;
  userId: number;
  userEmail: string;
  authProvider: string;
  operationType: string;
  targetId: number | null;
  targetName: string | null;
  detail: string | null;
  cmTicket: string | null;
  result: 'running' | 'success' | 'failed';
  errorSummary: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface AuditLogFilter {
  targetId?: number;
  operationType?: string;
}

export function listAuditLogs(filter: AuditLogFilter = {}): Promise<AuditLogEntry[]> {
  const params = new URLSearchParams();
  if (filter.targetId) params.set('targetId', String(filter.targetId));
  if (filter.operationType) params.set('operationType', filter.operationType);
  const qs = params.toString();
  return apiFetch(`/audit-logs${qs ? `?${qs}` : ''}`);
}
