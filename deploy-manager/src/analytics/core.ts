// =====================================================================
// analytics/core.ts - แยกบรรทัด Nginx access log -> เหตุการณ์ค้นหา (ไม่มี Nest / Prisma ทดสอบแยกได้)
// =====================================================================
// รูปแบบ log (combined ของ nginx ตามไฟล์จริง intellex_access.log):
//   <ip> - <remote_user> [13/May/2026:03:31:16 +0000] "GET /api/... HTTP/1.1" 200 1378 "<referer>" "<user-agent>"
//   ช่องท้ายเพิ่มเติม (ถ้าแอป / nginx ใส่ในอนาคต) เช่น  user=<id> results=<n> rid=<request_id>  จะถูกอ่านด้วย
// ไม่มี user id ใน log ปัจจุบัน -> ผู้ใช้ = IP (identity ESTIMATED_IP) ห้ามถือว่าเป็นตัวตนจริง

export type SearchStatus = 'SUCCESS' | 'NO_RESULT' | 'ERROR' | 'DENIED' | 'UNKNOWN';
export type SearchKind = 'search' | 'suggest';

export interface AccessRecord {
  ip: string;
  remoteUser: string | null;
  time: Date;
  method: string;
  uri: string;
  path: string;
  params: URLSearchParams;
  status: number;
  size: number | null;
  referer: string | null;
  userAgent: string | null;
  extra: Record<string, string>;
}

export interface EndpointRule {
  path: string; // path ตรงตัว (ไม่รวม query)
  category: string; // ชื่อกลุ่มที่แสดงในหน้าเว็บ
  kind: SearchKind; // search = กดค้นหา · suggest = autocomplete ระหว่างพิมพ์
  keywordParam: string; // ชื่อ query parameter ของคำค้น
}

// endpoint ค้นหาที่ใช้จริงในแอป Intellex (จากไฟล์ log จริง) · เพิ่ม / แก้ได้ด้วย SEARCH_ENDPOINT_RULES (JSON)
export const DEFAULT_RULES: EndpointRule[] = [
  { path: '/api/company/search-juristicpersoninfo', category: 'company', kind: 'search', keywordParam: 'q' },
  { path: '/api/people/search-personinfo', category: 'person', kind: 'search', keywordParam: 'q' },
  { path: '/api/procurement/search', category: 'procurement', kind: 'search', keywordParam: 'q' },
  { path: '/api/news/search', category: 'news', kind: 'search', keywordParam: 'q' },
  { path: '/api/sales-leads/search', category: 'sales_leads', kind: 'search', keywordParam: 'q' },
  { path: '/api/company/search-suggest', category: 'company_suggest', kind: 'suggest', keywordParam: 'q' },
  { path: '/api/people/search-suggest', category: 'person_suggest', kind: 'suggest', keywordParam: 'name' },
];

export function loadRules(json?: string): EndpointRule[] {
  if (!json || !json.trim()) return DEFAULT_RULES;
  const list = JSON.parse(json) as EndpointRule[];
  if (!Array.isArray(list)) throw new Error('SEARCH_ENDPOINT_RULES ต้องเป็น JSON array');
  return list.map((r) => ({
    path: String(r.path),
    category: String(r.category),
    kind: r.kind === 'suggest' ? 'suggest' : 'search',
    keywordParam: String(r.keywordParam || 'q'),
  }));
}

const MONTHS: Record<string, number> = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};
const LINE =
  /^(\S+) \S+ (\S+) \[(\d{2})\/(\w{3})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-]\d{4})\] "(\S+) (\S+)(?: [^"]*)?" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?(.*)$/;

// 1 บรรทัด -> AccessRecord (บรรทัดที่ไม่ใช่รูปแบบนี้ -> null)
export function parseLine(line: string): AccessRecord | null {
  const m = LINE.exec(line);
  if (!m) return null;
  const mon = MONTHS[m[4]];
  if (mon === undefined) return null;
  const tz = m[9];
  const offMin = (tz[0] === '-' ? -1 : 1) * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(3, 5)));
  const time = new Date(
    Date.UTC(Number(m[5]), mon, Number(m[3]), Number(m[6]), Number(m[7]), Number(m[8])) - offMin * 60000,
  );
  const uri = m[11];
  const q = uri.indexOf('?');
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(q >= 0 ? uri.slice(q + 1) : '');
  } catch {
    params = new URLSearchParams();
  }
  const extra: Record<string, string> = {};
  for (const kv of (m[16] || '').trim().split(/\s+/)) {
    const i = kv.indexOf('=');
    if (i > 0) extra[kv.slice(0, i)] = kv.slice(i + 1).replace(/^"|"$/g, '');
  }
  return {
    ip: m[1],
    remoteUser: m[2] === '-' ? null : m[2],
    time,
    method: m[10],
    uri,
    path: q >= 0 ? uri.slice(0, q) : uri,
    params,
    status: Number(m[12]),
    size: m[13] === '-' ? null : Number(m[13]),
    referer: m[14] && m[14] !== '-' ? m[14] : null,
    userAgent: m[15] && m[15] !== '-' ? m[15] : null,
    extra,
  };
}

// รวมคำค้นที่ต่างกันแค่ช่องว่าง / ตัวพิมพ์ใหญ่-เล็ก (ภาษาอังกฤษ) · ไม่ตัดคำ / ไม่เปลี่ยนความหมาย
export function normalizeKeyword(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const s = raw.normalize('NFKC').replace(/[​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
  return s ? s.toLowerCase() : null;
}

export function displayKeyword(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const s = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, 300) : null;
}

// HTTP 200 ไม่ได้แปลว่าเจอผล: log ไม่มีจำนวนผล -> 2xx / 304 = SUCCESS (ตอบสำเร็จ ไม่ทราบจำนวนผล)
// ถ้ามีช่อง results=<n> ท้ายบรรทัด (ในอนาคต) -> 0 = NO_RESULT
export function classifyStatus(status: number, resultCount: number | null): SearchStatus {
  if (status >= 500) return 'ERROR';
  if (status === 401 || status === 403 || status === 429) return 'DENIED';
  if (status >= 400) return 'ERROR';
  if ((status >= 200 && status < 300) || status === 304) {
    if (resultCount === 0) return 'NO_RESULT';
    return 'SUCCESS';
  }
  return 'UNKNOWN';
}

export function uaInfo(ua: string | null): { browser: string | null; os: string | null } {
  if (!ua) return { browser: null, os: null };
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : /bot|crawl|spider/i.test(ua)
              ? 'Bot'
              : 'Other';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad|iOS/.test(ua)
      ? 'iOS'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Other';
  return { browser, os };
}

// วันที่ / เดือน ตามเขตเวลาที่ตั้ง (ปริยาย Asia/Bangkok) -> 'YYYY-MM-DD'
const dayFmt = new Map<string, Intl.DateTimeFormat>();
export function localDay(d: Date, tz = 'Asia/Bangkok'): string {
  let f = dayFmt.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFmt.set(tz, f);
  }
  return f.format(d);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export interface SearchEventInput {
  sourceEventId: string;
  source: string;
  userKey: string;
  identity: 'VERIFIED' | 'ESTIMATED_IP';
  clientIp: string;
  endpoint: string;
  category: string;
  kind: SearchKind;
  originalQuery: string | null;
  normalizedQuery: string | null;
  jid: string | null;
  httpStatus: number;
  searchStatus: SearchStatus;
  resultCount: number | null;
  responseSize: number | null;
  browser: string | null;
  os: string | null;
  searchedAt: string;
  day: string;
}

// AccessRecord -> เหตุการณ์ค้นหา (request ที่ไม่ใช่ endpoint ค้นหา -> null)
// sourceEventId = hash ของทั้งบรรทัด: อ่านไฟล์ซ้ำ / ไฟล์ถูกแทนที่ -> ไม่นับซ้ำ (บรรทัดเหมือนกันทุกตัวอักษร = นับครั้งเดียว)
export function toSearchEvent(
  rec: AccessRecord,
  rules: EndpointRule[],
  opts: { source: string; lineHash: string; tz?: string },
): SearchEventInput | null {
  if (rec.method !== 'GET' && rec.method !== 'POST') return null;
  const rule = rules.find((r) => r.path === rec.path);
  if (!rule) return null;
  const original = rec.params.get(rule.keywordParam);
  const rc = rec.extra.results ?? rec.extra.result_count;
  const resultCount = rc !== undefined && /^\d+$/.test(rc) ? Number(rc) : null;
  const verifiedUser = rec.extra.user && rec.extra.user !== '-' ? rec.extra.user : null;
  const { browser, os } = uaInfo(rec.userAgent);
  const jid = rec.params.get('jid');
  return {
    sourceEventId: opts.lineHash,
    source: opts.source,
    userKey: verifiedUser ? `user:${verifiedUser}` : `ip:${rec.ip}`,
    identity: verifiedUser ? 'VERIFIED' : 'ESTIMATED_IP',
    clientIp: rec.ip,
    endpoint: rule.path,
    category: rule.category,
    kind: rule.kind,
    originalQuery: displayKeyword(original),
    normalizedQuery: normalizeKeyword(original)?.slice(0, 300) ?? null,
    jid: jid && /^[0-9A-Za-z-]{1,32}$/.test(jid) ? jid : null,
    httpStatus: rec.status,
    searchStatus: classifyStatus(rec.status, resultCount),
    resultCount,
    responseSize: rec.size,
    browser,
    os,
    searchedAt: rec.time.toISOString(),
    day: localDay(rec.time, opts.tz),
  };
}

// แสดง IP แบบปิดบางส่วน (รายการ) · เต็มเฉพาะหน้ารายละเอียด
export function maskIp(ip: string): string {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip.replace(/\.\d+\.\d+$/, '.x.x');
  if (ip.includes(':')) return ip.split(':').slice(0, 3).join(':') + ':…';
  return ip;
}
