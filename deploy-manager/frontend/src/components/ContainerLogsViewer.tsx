import { useEffect, useState } from 'react';
import { getContainerLogs } from '../api/containers';

const TIMESTAMP_RE = /(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z)/;

// docker's `-t` timestamps are always UTC (RFC3339Nano). Convert each line's
// timestamp to the host machine's local time (Asia/Bangkok, UTC+7) for
// display, leaving the rest of the line untouched.
function toBangkokTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
  return `${parts.replace(' ', 'T')}+07:00`;
}

function convertLogLine(line: string): string {
  const match = line.match(TIMESTAMP_RE);
  if (!match) return line;
  return line.replace(match[1], toBangkokTime(match[1]));
}

function convertLogs(text: string): string {
  return text
    .split('\n')
    .map(convertLogLine)
    .join('\n');
}

interface Props {
  targetId: number;
  service: string;
  onClose: () => void;
}

const TAIL_OPTIONS = [100, 200, 500, 1000, 2000];

function ContainerLogsViewer({ targetId, service, onClose }: Props) {
  const [tail, setTail] = useState(200);
  const [logs, setLogs] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tail]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await getContainerLogs(targetId, service, tail);
      setLogs(result.logs);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(8,14,28,.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
    >
      <div
        style={{
          background: 'var(--card)',
          width: 800,
          maxWidth: '92vw',
          maxHeight: '85vh',
          borderRadius: 8,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
          <strong>Logs — {service}</strong>
          <select value={tail} onChange={(e) => setTail(Number(e.target.value))} style={{ marginLeft: 12 }}>
            {TAIL_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n} บรรทัดล่าสุด
              </option>
            ))}
          </select>
          <button onClick={load} disabled={loading}>
            {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
          </button>
          <button style={{ marginLeft: 'auto' }} onClick={onClose}>
            ปิด
          </button>
        </div>

        {error && <div style={{ color: '#e5484d', marginBottom: 8 }}>{error}</div>}

        <pre
          style={{
            flex: 1,
            minHeight: 400,
            maxHeight: '65vh',
            overflowY: 'auto',
            background: '#111',
            color: '#e0e0e0',
            padding: 12,
            fontSize: 12,
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-all',
            margin: 0,
          }}
        >
          {logs ? convertLogs(logs) : loading ? 'กำลังโหลด...' : '(ไม่มี log)'}
        </pre>
      </div>
    </div>
  );
}

export default ContainerLogsViewer;
