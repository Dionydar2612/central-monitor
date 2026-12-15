import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api/client';
import {
  listBuildProfiles,
  removeBuildProfile,
  upsertBuildProfile,
  type BuildProfile,
} from '../api/buildProfiles';
import { getJob, importLimits, listJobsForTarget, startBuild, startImport, type BuildJob } from '../api/builds';
interface Target {
  id: number;
  name: string;
  host: string;
}
interface Props {
  isAdmin: boolean;
}
function statusLabel(status: BuildJob['status'], kind?: string): string {
  if (status === 'running') return kind === 'import' ? 'กำลัง import...' : 'กำลัง build...';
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
  // ประเภท profile: build (รัน build script) / import (docker load ไฟล์ image สำเร็จรูป)
  const [newProfileKind, setNewProfileKind] = useState<'build' | 'import'>('build');
  const [newImageName, setNewImageName] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [maxMb, setMaxMb] = useState<number | null>(null);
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
    importLimits()
      .then((r) => setMaxMb(r.maxMb))
      .catch(() => undefined);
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
    const value = newProfileKind === 'build' ? newProfilePath.trim() : newImageName.trim();
    if (targetId === null || !newProfileLabel.trim() || !value) return;
    setError('');
    try {
      await upsertBuildProfile(
        targetId,
        newProfileLabel.trim(),
        newProfileKind === 'build' ? { kind: 'build', scriptPath: value } : { kind: 'import', imageName: value },
      );
      setNewProfileLabel('');
      setNewProfilePath('');
      setNewImageName('');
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
  const profile = profiles.find((p) => p.id === profileId) ?? null;
  const isImport = profile?.kind === 'import';
  async function handleSubmit() {
    if (targetId === null || profileId === null || !tag.trim() || !file || !cmTicket.trim()) return;
    if (isImport) {
      if (maxMb && file.size > maxMb * 1048576) {
        setError(`ไฟล์ใหญ่เกิน ${maxMb} MB (IMAGE_IMPORT_MAX_MB)`);
        return;
      }
      if (!window.confirm(`ยืนยัน import image เป็น "${profile?.imageName}:${tag.trim()}" บนเครื่องนี้? (CM ticket: ${cmTicket.trim()})`)) return;
    } else if (!window.confirm(`ยืนยัน build image ด้วย tag "${tag}" บนเครื่องนี้? (CM ticket: ${cmTicket.trim()})`))
      return;
    setSubmitting(true);
    setError('');
    try {
      const job = isImport
        ? await startImport(targetId, profileId, tag.trim(), file, cmTicket.trim(), setProgress)
        : await startBuild(targetId, profileId, tag.trim(), file, cmTicket.trim());
      setCurrentJob(job);
      pollJob(job.id);
      setCmTicket('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
      setProgress(null);
    }
  }
  return (
    <div className="card dm-view">
      <h2>Build / Import Docker Image</h2>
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
                  <td style={{ padding: 4 }}>
                    <span className="dm-badge">{p.kind === 'import' ? 'Import image' : 'Build'}</span>
                  </td>
                  <td style={{ padding: 4, fontFamily: 'monospace', fontSize: 12 }}>
                    {p.kind === 'import' ? `${p.imageName}:<tag>` : p.scriptPath}
                  </td>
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
            <select value={newProfileKind} onChange={(e) => setNewProfileKind(e.target.value as 'build' | 'import')}>
              <option value="build">Build (รัน build script)</option>
              <option value="import">Import image สำเร็จรูป</option>
            </select>
            {newProfileKind === 'build' ? (
              <input
                placeholder="Script path เต็ม เช่น /opt/app/build_web_images.sh"
                style={{ minWidth: 280 }}
                value={newProfilePath}
                onChange={(e) => setNewProfilePath(e.target.value)}
              />
            ) : (
              <input
                placeholder="ชื่อ image ปลายทาง (ไม่ใส่ tag) เช่น tqinsight_web_be"
                style={{ minWidth: 280, fontFamily: 'monospace' }}
                value={newImageName}
                onChange={(e) => setNewImageName(e.target.value)}
              />
            )}
            <button onClick={handleAddProfile}>+ เพิ่ม profile</button>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <select value={profileId ?? ''} onChange={(e) => setProfileId(Number(e.target.value))}>
          {profiles.length === 0 && <option value="">(ยังไม่มี build profile)</option>}
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label} {p.kind === 'import' ? '(Import image)' : '(Build)'}
            </option>
          ))}
        </select>
        <input placeholder="tag เช่น v1.2.3" value={tag} onChange={(e) => setTag(e.target.value)} />
        <input
          type="file"
          accept={isImport ? '.tar,.tar.gz,.tgz' : '.zip,.tar.gz,.tgz'}
          title={isImport ? `ไฟล์จาก docker save ที่มี image เดียว (สูงสุด ${maxMb ?? '-'} MB)` : 'source code'}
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
          {submitting ? 'กำลังอัปโหลด...' : isImport ? 'เริ่ม Import' : 'เริ่ม Build'}
        </button>
        {progress !== null && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className="dm-progress">
              <i style={{ width: `${progress}%` }} />
            </span>
            <small>{progress}%</small>
          </span>
        )}
      </div>
      {isImport && profile && (
        <div className="dm-note" style={{ marginBottom: 12 }}>
          → <span className="dm-mono">{profile.imageName}:{tag.trim() || '<tag>'}</span>
        </div>
      )}
      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}
      {currentJob && (
        <div style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 16, marginBottom: 16 }}>
          <strong>
            Job #{currentJob.id} — {currentJob.kind === 'import' ? 'Import' : 'Build'} tag {currentJob.tag} —{' '}
            {statusLabel(currentJob.status, currentJob.kind)}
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
      <h3>ประวัติ Build / Import ล่าสุด</h3>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
            <th style={{ padding: 6 }}>Profile</th>
            <th style={{ padding: 6 }}>ประเภท</th>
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
              <td style={{ padding: 6 }}>{job.kind === 'import' ? 'Import' : 'Build'}</td>
              <td style={{ padding: 6, fontFamily: 'monospace' }}>{job.tag}</td>
              <td style={{ padding: 6 }}>{job.sourceName}</td>
              <td style={{ padding: 6 }}>{statusLabel(job.status, job.kind)}</td>
              <td style={{ padding: 6 }}>{new Date(job.startedAt).toLocaleString()}</td>
              <td style={{ padding: 6 }}>
                <button onClick={() => setCurrentJob(job)}>ดู log</button>
              </td>
            </tr>
          ))}
          {history.length === 0 && (
            <tr>
              <td colSpan={7} style={{ padding: 6, color: 'var(--mut)' }}>
                ยังไม่มีประวัติ build / import
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
export default BuildView;
