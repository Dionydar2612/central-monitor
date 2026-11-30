import { useEffect, useMemo, useState } from 'react';
import { type AuditLogEntry, listAuditLogs } from '../api/auditLogs';
import { apiFetch } from '../api/client';

interface TargetOption {
  id: number;
  name: string;
}

function toBangkokTime(iso: string | null): string {
  if (!iso) return '-';
  try {
    return new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function resultBadgeStyle(result: string): React.CSSProperties {
  const base: React.CSSProperties = {
    display: 'inline-block',
    padding: '2px 8px',
    borderRadius: 4,
    fontSize: 12,
    fontWeight: 600,
  };
  if (result === 'success') return { ...base, background: '#dcfce7', color: '#166534' };
  if (result === 'failed') return { ...base, background: '#fee2e2', color: '#991b1b' };
  return { ...base, background: '#fef9c3', color: '#854d0e' };
}

export default function AuditLogView() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [targets, setTargets] = useState<TargetOption[]>([]);
  const [targetId, setTargetId] = useState<string>('');
  const [operationType, setOperationType] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch('/targets')
      .then((data: TargetOption[]) => setTargets(data))
      .catch(() => setTargets([]));
  }, []);

  const operationTypes = useMemo(() => {
    const set = new Set(logs.map((l) => l.operationType));
    return Array.from(set).sort();
  }, [logs]);

  const load = () => {
    setLoading(true);
    setError(null);
    listAuditLogs({
      targetId: targetId ? Number(targetId) : undefined,
      operationType: operationType || undefined,
    })
      .then((data) => setLogs(data))
      .catch((e) => setError(e.message || 'โหลด audit log ไม่สำเร็จ'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId, operationType]);

  return (
    <div className="card dm-view">
      <h2>Audit Log</h2>

      <div style={{ display: 'flex', gap: 12, marginBottom: 12, alignItems: 'center' }}>
        <label>
          Target:{' '}
          <select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {targets.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Operation:{' '}
          <select value={operationType} onChange={(e) => setOperationType(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {operationTypes.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
        </label>

        <button onClick={load} disabled={loading}>
          {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
        </button>
      </div>

      {error && <div style={{ color: '#991b1b', marginBottom: 12 }}>{error}</div>}

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
            <th style={{ padding: '6px 8px' }}>เวลาเริ่ม</th>
            <th style={{ padding: '6px 8px' }}>ผู้ทำรายการ</th>
            <th style={{ padding: '6px 8px' }}>Operation</th>
            <th style={{ padding: '6px 8px' }}>Target</th>
            <th style={{ padding: '6px 8px' }}>รายละเอียด</th>
            <th style={{ padding: '6px 8px' }}>CM Ticket</th>
            <th style={{ padding: '6px 8px' }}>ผลลัพธ์</th>
            <th style={{ padding: '6px 8px' }}>เวลาสิ้นสุด</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((log) => (
            <tr key={log.id} style={{ borderBottom: '1px solid var(--line)' }}>
              <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{toBangkokTime(log.startedAt)}</td>
              <td style={{ padding: '6px 8px' }}>{log.userEmail}</td>
              <td style={{ padding: '6px 8px' }}>{log.operationType}</td>
              <td style={{ padding: '6px 8px' }}>{log.targetName ?? '-'}</td>
              <td style={{ padding: '6px 8px', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {log.detail ?? '-'}
              </td>
              <td style={{ padding: '6px 8px' }}>{log.cmTicket ?? '-'}</td>
              <td style={{ padding: '6px 8px' }}>
                <span style={resultBadgeStyle(log.result)}>{log.result}</span>
                {log.result === 'failed' && log.errorSummary && (
                  <div style={{ color: '#991b1b', fontSize: 11, marginTop: 2 }}>{log.errorSummary}</div>
                )}
              </td>
              <td style={{ padding: '6px 8px', whiteSpace: 'nowrap' }}>{toBangkokTime(log.finishedAt)}</td>
            </tr>
          ))}
          {logs.length === 0 && !loading && (
            <tr>
              <td colSpan={8} style={{ padding: 16, textAlign: 'center', color: 'var(--mut)' }}>
                ไม่มีข้อมูล
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
