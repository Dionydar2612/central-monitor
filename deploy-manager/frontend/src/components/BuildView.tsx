import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api/client';
import {
  listBuildProfiles,
  removeBuildProfile,
  upsertBuildProfile,
  type BuildProfile,
} from '../api/buildProfiles';
import { getJob, listJobsForTarget, startBuild, type BuildJob } from '../api/builds';
interface Target {
  id: number;
  name: string;
  host: string;
}
interface Props {
  isAdmin: boolean;
}
function statusLabel(status: BuildJob['status']): string {
  if (status === 'running') return 'กำลัง build...';
  if (status === 'success') return 'สำเร็จ';
  return 'ล้มเหลว';
}
function BuildView({ isAdmin }: Props) {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [profiles, setProfiles] = useState<BuildProfile[]>([]);
  const [profileId, setProfileId] = useState<number | null>(null);
  const [newProfileLabel, setNewProfileLabel] = useState('');
  const [newProfilePath, setNewProfilePath] = useState('');
  const [tag, setTag] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [cmTicket, setCmTicket] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [currentJob, setCurrentJob] = useState<BuildJob | null>(null);
  const [history, setHistory] = useState<BuildJob[]>([]);
  const pollRef = useRef<number | null>(null);
  useEffect(() => {
    apiFetch('/targets').then((data: Target[]) => {
      setTargets(data);
      if (data.length > 0) setTargetId(pickTarget(data));
    });
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);
  useEffect(() => {
    if (targetId !== null) {
      loadProfiles();
      loadHistory();
    }
    setCurrentJob(null);
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);
  async function loadProfiles() {
    if (targetId === null) return;
    try {
      const list = await listBuildProfiles(targetId);
      setProfiles(list);
      setProfileId(list.length > 0 ? list[0].id : null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function loadHistory() {
    if (targetId === null) return;
    try {
      const jobs = await listJobsForTarget(targetId);
      setHistory(jobs);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function handleAddProfile() {
    if (targetId === null || !newProfileLabel.trim() || !newProfilePath.trim()) return;
    setError('');
    try {
      await upsertBuildProfile(targetId, newProfileLabel.trim(), newProfilePath.trim());
      setNewProfileLabel('');
      setNewProfilePath('');
      await loadProfiles();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function handleRemoveProfile(label: string) {
    if (targetId === null) return;
    if (!window.confirm(`ลบ build profile "${label}"?`)) return;
    setError('');
    try {
      await removeBuildProfile(targetId, label);
      await loadProfiles();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  function pollJob(jid: number) {
    if (targetId === null) return;
    if (pollRef.current) window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      try {
        const job = await getJob(targetId, jid);
        setCurrentJob(job);
        if (job.status !== 'running') {
          if (pollRef.current) window.clearInterval(pollRef.current);
          pollRef.current = null;
          loadHistory();
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        if (pollRef.current) window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }, 3000);
  }
  async function handleSubmit() {
    if (targetId === null || profileId === null || !tag.trim() || !file || !cmTicket.trim()) return;
    if (!window.confirm(`ยืนยัน build image ด้วย tag "${tag}" บนเครื่องนี้? (CM ticket: ${cmTicket.trim()})`))
      return;
    setSubmitting(true);
    setError('');
    try {
      const job = await startBuild(targetId, profileId, tag.trim(), file, cmTicket.trim());
      setCurrentJob(job);
      pollJob(job.id);
      setCmTicket('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }
  return (
    <div className="card dm-view">
      <h2>Build Docker Image</h2>
      <div style={{ marginBottom: 16 }}>
        <select value={targetId ?? ''} onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
      </div>
      {isAdmin && (
        <div style={{ border: '1px dashed var(--soft)', borderRadius: 6, padding: 12, marginBottom: 16 }}>
          <strong style={{ fontSize: 13 }}>Build Profiles (admin)</strong>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <tbody>
              {profiles.map((p) => (
                <tr key={p.id}>
                  <td style={{ padding: 4, fontFamily: 'monospace' }}>{p.label}</td>
                  <td style={{ padding: 4, fontFamily: 'monospace', fontSize: 12 }}>{p.scriptPath}</td>
                  <td style={{ padding: 4 }}>
                    <button onClick={() => handleRemoveProfile(p.label)}>ลบ</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <input
              placeholder="Label เช่น web"
              value={newProfileLabel}
              onChange={(e) => setNewProfileLabel(e.target.value)}
            />
            <input
              placeholder="Script path เต็ม เช่น /opt/app/build_web_images.sh"
              style={{ minWidth: 280 }}
              value={newProfilePath}
              onChange={(e) => setNewProfilePath(e.target.value)}
            />
            <button onClick={handleAddProfile}>+ เพิ่ม profile</button>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <select value={profileId ?? ''} onChange={(e) => setProfileId(Number(e.target.value))}>
          {profiles.length === 0 && <option value="">(ยังไม่มี build profile)</option>}
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <input placeholder="tag เช่น v1.2.3" value={tag} onChange={(e) => setTag(e.target.value)} />
        <input
          type="file"
          accept=".zip,.tar.gz,.tgz"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <input
          placeholder="CM Ticket (จำเป็น)"
          value={cmTicket}
          onChange={(e) => setCmTicket(e.target.value)}
        />
        <button
          onClick={handleSubmit}
          disabled={submitting || !tag.trim() || !file || profileId === null || !cmTicket.trim()}
        >
          {submitting ? 'กำลังอัปโหลด...' : 'เริ่ม Build'}
        </button>
      </div>
      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}
      {currentJob && (
        <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 16, marginBottom: 16 }}>
          <strong>
            Job #{currentJob.id} — tag {currentJob.tag} — {statusLabel(currentJob.status)}
          </strong>
          <pre
            style={{
              marginTop: 8,
              maxHeight: 320,
              overflowY: 'auto',
              background: 'var(--chip)',
              color: 'var(--ink)',
              padding: 8,
              fontSize: 12,
              whiteSpace: 'pre-wrap',
            }}
          >
            {currentJob.log || '(รอผลลัพธ์...)'}
          </pre>
        </div>
      )}
      <h3>ประวัติ Build ล่าสุด</h3>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
            <th style={{ padding: 6 }}>Profile</th>
            <th style={{ padding: 6 }}>Tag</th>
            <th style={{ padding: 6 }}>Source</th>
            <th style={{ padding: 6 }}>สถานะ</th>
            <th style={{ padding: 6 }}>เริ่มเมื่อ</th>
            <th style={{ padding: 6 }}></th>
          </tr>
        </thead>
        <tbody>
          {history.map((job) => (
            <tr key={job.id} style={{ borderBottom: '1px solid var(--line)' }}>
              <td style={{ padding: 6 }}>{job.buildProfile?.label ?? '-'}</td>
              <td style={{ padding: 6, fontFamily: 'monospace' }}>{job.tag}</td>
              <td style={{ padding: 6 }}>{job.sourceName}</td>
              <td style={{ padding: 6 }}>{statusLabel(job.status)}</td>
              <td style={{ padding: 6 }}>{new Date(job.startedAt).toLocaleString()}</td>
              <td style={{ padding: 6 }}>
                <button onClick={() => setCurrentJob(job)}>ดู log</button>
              </td>
            </tr>
          ))}
          {history.length === 0 && (
            <tr>
              <td colSpan={6} style={{ padding: 6, color: 'var(--mut)' }}>
                ยังไม่มีประวัติ build
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
export default BuildView;
