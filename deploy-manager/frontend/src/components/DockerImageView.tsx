import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { deleteImage, listImages, type ServiceImageGroup } from '../api/dockerImages';
import { promptCmTicket } from '../utils/cmTicket';
interface Target {
  id: number;
  name: string;
  host: string;
  composeFilePath?: string | null;
}
function formatCreatedAt(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}
function DockerImageView() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [groups, setGroups] = useState<ServiceImageGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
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
    // เครื่องที่ไม่มี docker compose: แสดงข้อความแทน error
    if (!targets.find((t) => t.id === targetId)?.composeFilePath) {
      setGroups([]);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await listImages(targetId);
      setGroups(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }
  async function handleDelete(repository: string, tag: string) {
    if (targetId === null) return;
    const cmTicket = promptCmTicket(`ลบ image "${repository}:${tag}" ถาวร (กู้คืนไม่ได้)`);
    if (!cmTicket) return;
    const key = `${repository}:${tag}`;
    setDeletingKey(key);
    setError('');
    try {
      await deleteImage(targetId, repository, tag, cmTicket);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingKey(null);
    }
  }
  return (
    <div className="card dm-view">
      <h2>Docker Images</h2>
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
      {targetId !== null && !targets.find((t) => t.id === targetId)?.composeFilePath && (
        <div className="dm-note" style={{ marginBottom: 12 }}>
          เครื่องนี้ไม่ได้ตั้งค่า docker compose
        </div>
      )}
      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}
      {groups.map((group) => (
        <div key={group.serviceName} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 16, marginBottom: 16 }}>
          <strong>{group.serviceName}</strong>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
                <th style={{ padding: 6 }}>Tag</th>
                <th style={{ padding: 6 }}>Build เมื่อ</th>
                <th style={{ padding: 6 }}>ขนาด</th>
                <th style={{ padding: 6 }}>สถานะ</th>
                <th style={{ padding: 6 }}></th>
              </tr>
            </thead>
            <tbody>
              {group.images.map((img) => {
                const key = `${img.repository}:${img.tag}`;
                return (
                  <tr key={key} style={{ borderBottom: '1px solid var(--line)' }}>
                    <td style={{ padding: 6, fontFamily: 'monospace' }}>{img.tag}</td>
                    <td style={{ padding: 6 }}>{formatCreatedAt(img.createdAt)}</td>
                    <td style={{ padding: 6 }}>{img.size}</td>
                    <td style={{ padding: 6 }}>
                      {img.inUse ? (
                        <span>ใช้งานอยู่{img.usedByService ? ` (${img.usedByService})` : ''}</span>
                      ) : img.canDelete ? (
                        <span>เก่ากว่า 3 เวอร์ชันล่าสุด — ลบได้</span>
                      ) : (
                        <span>อยู่ใน 3 เวอร์ชันล่าสุด</span>
                      )}
                    </td>
                    <td style={{ padding: 6 }}>
                      <button
                        onClick={() => handleDelete(img.repository, img.tag)}
                        disabled={!img.canDelete || deletingKey === key}
                        title={img.reasonIfNotDeletable ?? ''}
                      >
                        {deletingKey === key ? 'กำลังลบ...' : 'ลบ'}
                      </button>
                    </td>
                  </tr>
                );
              })}
              {group.images.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ padding: 6, color: 'var(--mut)' }}>
                    ไม่พบ image สำหรับ service นี้
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ))}
      {groups.length === 0 && !loading && (
        <div style={{ color: 'var(--mut)' }}>ไม่มี service ให้แสดง (ตรวจสอบ composeFilePath ของ target นี้)</div>
      )}
    </div>
  );
}
export default DockerImageView;
