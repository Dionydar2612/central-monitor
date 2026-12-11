import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import FolderBrowser from './FolderBrowser';
import {
  listLogFolders,
  removeLogFolder,
  upsertLogFolder,
  type LogFolder,
} from '../api/logFolders';

interface Target {
  id: number;
  name: string;
  host: string;
}

function LogFolderSettings() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [folders, setFolders] = useState<LogFolder[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [label, setLabel] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [pattern, setPattern] = useState('');
  const [browsing, setBrowsing] = useState(false);

  useEffect(() => {
    apiFetch('/targets').then((data: Target[]) => {
      setTargets(data);
      if (data.length > 0) setTargetId(pickTarget(data));
    });
  }, []);

  useEffect(() => {
    if (targetId !== null) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);

  async function refresh() {
    if (targetId === null) return;
    setLoading(true);
    setError('');
    try {
      const data = await listLogFolders(targetId);
      setFolders(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleAdd() {
    if (targetId === null || !label.trim() || !folderPath.trim()) return;
    setError('');
    try {
      await upsertLogFolder(targetId, label.trim(), folderPath.trim(), pattern.trim() || undefined);
      setLabel('');
      setFolderPath('');
      setPattern('');
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleRemove(l: string) {
    if (targetId === null) return;
    if (!window.confirm(`ลบ log folder "${l}"?`)) return;
    setError('');
    try {
      await removeLogFolder(targetId, l);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="card dm-view">
      <h2>Log Folders</h2>

      <div style={{ display: 'flex', gap: 12, marginBottom: 20, alignItems: 'center' }}>
        <select value={targetId ?? ''} onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
        <button onClick={refresh} disabled={loading}>
          {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
        </button>
      </div>

      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}

      <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 16 }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
            <th style={{ padding: 6 }}>Label</th>
            <th style={{ padding: 6 }}>Folder path</th>
            <th style={{ padding: 6 }}>Filename pattern</th>
            <th style={{ padding: 6 }}></th>
          </tr>
        </thead>
        <tbody>
          {folders.map((f) => (
            <tr key={f.id} style={{ borderBottom: '1px solid var(--line)' }}>
              <td style={{ padding: 6 }}>{f.label}</td>
              <td style={{ padding: 6, fontFamily: 'monospace', fontSize: 13 }}>{f.folderPath}</td>
              <td style={{ padding: 6, fontFamily: 'monospace', fontSize: 13 }}>
                {f.filenamePattern || <span style={{ color: 'var(--mut)' }}>(ทุกไฟล์)</span>}
              </td>
              <td style={{ padding: 6 }}>
                <button onClick={() => handleRemove(f.label)}>ลบ</button>
              </td>
            </tr>
          ))}
          {folders.length === 0 && (
            <tr>
              <td colSpan={4} style={{ padding: 6, color: 'var(--mut)' }}>
                ยังไม่มี log folder
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <div style={{ border: '1px dashed var(--soft)', borderRadius: 6, padding: 16 }}>
        <strong>เพิ่ม Log Folder</strong>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <input placeholder="Label เช่น Backend Logs" value={label} onChange={(e) => setLabel(e.target.value)} />
          <input
            placeholder="Folder path เต็ม เช่น /var/log/tqinsight"
            style={{ minWidth: 260 }}
            value={folderPath}
            onChange={(e) => setFolderPath(e.target.value)}
          />
          <button type="button" onClick={() => setBrowsing(true)} disabled={targetId === null}>
            เลือกโฟลเดอร์...
          </button>
          <input
            placeholder="Filename pattern (optional) เช่น web-frontend-*.log"
            style={{ minWidth: 240 }}
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
          />
          <button onClick={handleAdd}>+ เพิ่ม</button>
        </div>
      </div>
      {browsing && targetId !== null && (
        <FolderBrowser
          targetId={targetId}
          start={folderPath.trim() || undefined}
          onClose={() => setBrowsing(false)}
          onPick={(folder, file) => {
            setFolderPath(folder);
            if (file) setPattern(file);
            if (!label.trim()) setLabel(folder.split('/').filter(Boolean).pop() || folder);
            setBrowsing(false);
          }}
        />
      )}
    </div>
  );
}

export default LogFolderSettings;
