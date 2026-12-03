import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { listLogFiles, listLogFolders, type LogFile, type LogFolder } from '../api/logFolders';
import LogFileTailViewer from './LogFileTailViewer';

interface Target {
  id: number;
  name: string;
  host: string;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function ErrorLogsView() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);

  const [folders, setFolders] = useState<LogFolder[]>([]);
  const [label, setLabel] = useState<string | null>(null);

  const [files, setFiles] = useState<LogFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [viewingFile, setViewingFile] = useState<string | null>(null);

  useEffect(() => {
    apiFetch('/targets').then((data: Target[]) => {
      setTargets(data);
      if (data.length > 0) setTargetId(pickTarget(data));
    });
  }, []);

  useEffect(() => {
    if (targetId !== null) loadFolders();
    setFiles([]);
    setLabel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);

  useEffect(() => {
    if (targetId !== null && label !== null) loadFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label]);

  async function loadFolders() {
    if (targetId === null) return;
    setError('');
    try {
      const list = await listLogFolders(targetId);
      setFolders(list);
      setLabel(list.length > 0 ? list[0].label : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function loadFiles() {
    if (targetId === null || label === null) return;
    setLoading(true);
    setError('');
    try {
      const list = await listLogFiles(targetId, label);
      setFiles(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card dm-view">
      <h2>Error Logs</h2>

      <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <select value={targetId ?? ''} onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
        <select value={label ?? ''} onChange={(e) => setLabel(e.target.value)}>
          {folders.length === 0 && <option value="">(ยังไม่มี log folder)</option>}
          {folders.map((f) => (
            <option key={f.id} value={f.label}>
              {f.label}
            </option>
          ))}
        </select>
        <button onClick={loadFiles} disabled={loading || label === null}>
          {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
        </button>
      </div>

      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}

      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
            <th style={{ padding: 6 }}>Filename</th>
            <th style={{ padding: 6 }}>ขนาด</th>
            <th style={{ padding: 6 }}>แก้ไขล่าสุด</th>
            <th style={{ padding: 6 }}></th>
          </tr>
        </thead>
        <tbody>
          {files.map((f) => (
            <tr key={f.name} style={{ borderBottom: '1px solid var(--line)' }}>
              <td style={{ padding: 6, fontFamily: 'monospace' }}>{f.name}</td>
              <td style={{ padding: 6 }}>{formatSize(f.size)}</td>
              <td style={{ padding: 6 }}>{new Date(f.modifiedAt).toLocaleString()}</td>
              <td style={{ padding: 6 }}>
                <button onClick={() => setViewingFile(f.name)}>ดู log</button>
              </td>
            </tr>
          ))}
          {files.length === 0 && !loading && (
            <tr>
              <td colSpan={4} style={{ padding: 6, color: 'var(--mut)' }}>
                ไม่มีไฟล์ในโฟลเดอร์นี้
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {viewingFile && targetId !== null && label !== null && (
        <LogFileTailViewer
          targetId={targetId}
          label={label}
          filename={viewingFile}
          onClose={() => setViewingFile(null)}
        />
      )}
    </div>
  );
}

export default ErrorLogsView;
