import { useEffect, useState } from 'react';
import {
  createSystemBackup,
  deleteSystemBackup,
  listSystemBackups,
  restoreSystemBackup,
  type SystemBackupEntry,
} from '../api/systemBackup';
import { promptCmTicket } from '../utils/cmTicket';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function SystemBackupView() {
  const [backups, setBackups] = useState<SystemBackupEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyFile, setBusyFile] = useState<string | null>(null);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await listSystemBackups();
      setBackups(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    setCreating(true);
    setError('');
    try {
      await createSystemBackup(label.trim() || undefined);
      setLabel('');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  }

  async function handleRestore(b: SystemBackupEntry) {
    if (
      !window.confirm(
        `คำเตือน: การกู้คืนจะแทนที่การตั้งค่าทั้งหมดของระบบ (users, hosts, ssh keys, config ฯลฯ) ด้วยข้อมูลจาก backup วันที่ ${b.timestamp} ทันที และต้อง restart backend เองหลังจากนี้\n\nยืนยันดำเนินการต่อ?`,
      )
    ) {
      return;
    }
    const cmTicket = promptCmTicket(`กู้คืนระบบจาก backup วันที่ ${b.timestamp}`);
    if (!cmTicket) return;
    setBusyFile(b.fileName);
    setError('');
    try {
      const result = await restoreSystemBackup(b.fileName, cmTicket);
      window.alert(result.note ?? 'กู้คืนเรียบร้อย — กรุณา restart backend');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyFile(null);
    }
  }

  async function handleDelete(b: SystemBackupEntry) {
    if (!window.confirm(`ลบ backup วันที่ ${b.timestamp} ทิ้งถาวร?`)) return;
    setBusyFile(b.fileName);
    setError('');
    try {
      await deleteSystemBackup(b.fileName);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyFile(null);
    }
  }

  return (
    <div style={{ maxWidth: 800, margin: '32px auto', padding: '0 16px', textAlign: 'left' }}>
      <h2>System Backup</h2>
      <p style={{ color: '#666', fontSize: 13 }}>
        สำรอง/กู้คืนการตั้งค่าทั้งหมดของระบบนี้เอง (users, hosts, ssh keys, config paths, build profiles ฯลฯ)
        เผื่อกรณีตั้งค่าผิดโดยไม่ตั้งใจ — ไม่เกี่ยวกับ config/compose file บนเครื่อง target ซึ่งมีระบบ backup แยกของตัวเองอยู่แล้ว
      </p>

      {error && <div style={{ color: 'crimson', marginBottom: 12 }}>{error}</div>}

      <div style={{ display: 'flex', gap: 8, marginBottom: 20, alignItems: 'center' }}>
        <input
          placeholder="ป้ายกำกับ (ไม่บังคับ) เช่น before-host-change"
          style={{ minWidth: 260 }}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <button onClick={handleCreate} disabled={creating}>
          {creating ? 'กำลัง backup...' : '+ Backup ตอนนี้'}
        </button>
        <button onClick={load} disabled={loading}>
          {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
        </button>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid #ccc' }}>
            <th style={{ padding: '6px 8px' }}>เวลา backup</th>
            <th style={{ padding: '6px 8px' }}>ป้ายกำกับ</th>
            <th style={{ padding: '6px 8px' }}>ขนาด</th>
            <th style={{ padding: '6px 8px' }}></th>
          </tr>
        </thead>
        <tbody>
          {backups.map((b) => (
            <tr key={b.fileName} style={{ borderBottom: '1px solid #eee' }}>
              <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{b.timestamp}</td>
              <td style={{ padding: '6px 8px' }}>{b.label ?? '-'}</td>
              <td style={{ padding: '6px 8px' }}>{formatSize(b.sizeBytes)}</td>
              <td style={{ padding: '6px 8px', display: 'flex', gap: 6 }}>
                <button onClick={() => handleRestore(b)} disabled={busyFile === b.fileName}>
                  {busyFile === b.fileName ? 'กำลังกู้คืน...' : 'Restore'}
                </button>
                <button onClick={() => handleDelete(b)} disabled={busyFile === b.fileName}>
                  ลบ
                </button>
              </td>
            </tr>
          ))}
          {backups.length === 0 && !loading && (
            <tr>
              <td colSpan={4} style={{ padding: 16, textAlign: 'center', color: '#666' }}>
                ยังไม่มี backup
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
