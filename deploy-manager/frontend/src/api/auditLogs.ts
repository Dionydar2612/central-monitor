import { apiDownload, apiFetch } from './client';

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
  category?: string;
  operationType?: string;
  targetId?: number;
  user?: string;
  q?: string;
  from?: string; // YYYY-MM-DD (เวลาไทย)
  to?: string;
  result?: string;
  skip?: number;
  take?: number;
}

export interface AuditPage {
  items: AuditLogEntry[];
  total: number;
  skip: number;
  take: number;
}

function qs(filter: AuditLogFilter) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export function listAuditLogs(filter: AuditLogFilter = {}): Promise<AuditPage> {
  return apiFetch(`/audit-logs${qs(filter)}`);
}

export function auditOperationTypes(): Promise<{ operations: string[]; categories: { key: string; label: string }[] }> {
  return apiFetch('/audit-logs/operation-types');
}

// CSV ตามตัวกรอง (สูงสุด 10,000 รายการ)
export function exportAuditCsv(filter: AuditLogFilter) {
  const { skip: _s, take: _t, ...rest } = filter;
  return apiDownload(`/audit-logs/export.csv${qs(rest)}`, `audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
}
