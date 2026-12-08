import { apiDownload, apiFetch } from './client';

export interface Counts {
  total: number;
  success: number;
  noResult: number;
  failed: number;
  denied: number;
  unknown: number;
  successRate: number | null;
}
export interface UserRef {
  userKey: string;
  identity: 'VERIFIED' | 'ESTIMATED_IP';
  name: string;
  email: string | null;
}
export interface KeywordRow extends Counts {
  category: string;
  keyword: string;
  uniqueUsers?: number;
  lastSearch?: string;
}
export interface Overview {
  range: { from: string; to: string };
  totals: Counts & { activeUsers: number; avgPerUser: number | null };
  suggest: Counts;
  daily: (Counts & { day: string; users: number })[];
  monthly: (Counts & { month: string })[];
  byCategory: (Counts & { category: string; kind: string })[];
  topUsers: (UserRef & Counts & { activeDays: number })[];
  topKeywords: KeywordRow[];
}
export interface UserRow extends UserRef, Counts {
  suggest: number;
  activeDays: number;
  lastSearch: string | null;
  lastActive: string | null;
}
export interface UsersPage {
  range: { from: string; to: string };
  page: number;
  pageSize: number;
  totalRows: number;
  rows: UserRow[];
}
export interface UserDetail {
  range: { from: string; to: string };
  user: UserRef & { firstDay: string; lastActive: string };
  totals: Counts & { activeDays: number; lastSearch: string | null };
  daily: (Counts & { day: string })[];
  monthly: (Counts & { month: string; activeDays: number })[];
  clients: { browser: string | null; os: string | null; count: number }[];
  keywords: KeywordRow[];
}
export interface HistoryRow {
  searchedAt: string;
  category: string;
  kind: string;
  keyword: string | null;
  httpStatus: number;
  searchStatus: string;
  responseSize: number | null;
  browser: string | null;
  os: string | null;
}
export interface MonthRow extends Counts {
  month: string;
  activeUsers: number;
  change: number | null;
}
export interface MonthDetail {
  month: string;
  summary: MonthRow;
  previous: MonthRow | null;
  users: (UserRef & Counts & { activeDays: number; lastSearch: string })[];
  keywords: KeywordRow[];
  byCategory: (Counts & { category: string; kind: string })[];
  daily: (Counts & { day: string })[];
}
export interface SyncStatus {
  enabled: boolean;
  running: boolean;
  intervalMinutes: number;
  retentionDays: number;
  timezone: string;
  files: string[];
  nextRunAt: string | null;
  lastRun: {
    status: string;
    startedAt: string;
    finishedAt: string | null;
    linesRead: number;
    eventsAdded: number;
    daysAggregated: number;
    rawDeleted: number;
    error: string | null;
  } | null;
  lastSuccessAt: string | null;
  stale: boolean;
  dataFrom: string | null;
  dataTo: string | null;
  rawFrom: string | null;
  rawEvents: number;
}

const qs = (o: Record<string, string | number | undefined>) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join('&');

export const analyticsApi = {
  overview: (from: string, to: string): Promise<Overview> => apiFetch(`/analytics/overview?${qs({ from, to })}`),
  users: (p: { from: string; to: string; search?: string; sort?: string; page?: number; pageSize?: number }): Promise<UsersPage> =>
    apiFetch(`/analytics/users?${qs(p)}`),
  user: (key: string, from: string, to: string): Promise<UserDetail> =>
    apiFetch(`/analytics/users/${encodeURIComponent(key)}?${qs({ from, to })}`),
  userKeywords: (key: string, from: string, to: string, page = 1): Promise<KeywordRow[]> =>
    apiFetch(`/analytics/users/${encodeURIComponent(key)}/keywords?${qs({ from, to, page, pageSize: 50 })}`),
  history: (key: string, page = 1, kind = 'search'): Promise<{ retentionDays: number; page: number; pageSize: number; totalRows: number; rows: HistoryRow[] }> =>
    apiFetch(`/analytics/users/${encodeURIComponent(key)}/history?${qs({ page, pageSize: 50, kind })}`),
  months: (): Promise<MonthRow[]> => apiFetch('/analytics/monthly'),
  month: (m: string, page = 1): Promise<MonthDetail> => apiFetch(`/analytics/monthly/${m}?${qs({ page, pageSize: 50 })}`),
  status: (): Promise<SyncStatus> => apiFetch('/analytics/sync/status'),
  sync: (): Promise<{ started: boolean }> => apiFetch('/analytics/sync', { method: 'POST' }),
  exportUsers: (from: string, to: string) => apiDownload(`/analytics/export/users?${qs({ from, to })}`, `user-activity_${from}_${to}.csv`),
  exportMonthly: (m: string) => apiDownload(`/analytics/export/monthly?${qs({ month: m })}`, `search-monthly_${m}.csv`),
};

export const CATEGORY_LABEL: Record<string, string> = {
  company: 'บริษัท',
  person: 'บุคคล',
  procurement: 'จัดซื้อจัดจ้าง',
  news: 'ข่าว',
  sales_leads: 'Sales leads',
  company_suggest: 'Autocomplete บริษัท',
  person_suggest: 'Autocomplete บุคคล',
};
export const catLabel = (c: string) => CATEGORY_LABEL[c] ?? c;
