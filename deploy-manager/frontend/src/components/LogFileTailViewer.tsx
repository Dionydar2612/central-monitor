import { useEffect, useState } from 'react';
import { tailLogFile } from '../api/logFolders';

interface Props {
  targetId: number;
  label: string;
  filename: string;
  onClose: () => void;
}

const TAIL_OPTIONS = [100, 200, 500, 1000, 2000, 5000];

function LogFileTailViewer({ targetId, label, filename, onClose }: Props) {
  const [lines, setLines] = useState(500);
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const result = await tailLogFile(targetId, label, filename, lines);
      setContent(result.content);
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
          <strong>{filename}</strong>
          <select value={lines} onChange={(e) => setLines(Number(e.target.value))} style={{ marginLeft: 12 }}>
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
            textAlign: 'left',
          }}
        >
          {content || (loading ? 'กำลังโหลด...' : '(ไม่มีเนื้อหา)')}
        </pre>
      </div>
    </div>
  );
}

export default LogFileTailViewer;
