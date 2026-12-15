import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {
  addCentralLogs,
  centralLink,
  checkTarget,
  createTarget,
  deleteTarget,
  fetchSyncStatus,
  fetchTargets,
  rememberTarget,
  syncNow,
  updateTarget,
} from '../api/targets';
import type { HostCheck, SyncStatus, Target } from '../api/targets';

interface HostManagementProps {
  isAdmin: boolean;
}

const ok = (v: boolean) => (
  <b style={{ color: v ? '#0a9a60' : '#e5484d', marginRight: 6 }}>{v ? '✓' : '✗'}</b>
);

export default function HostManagement({ isAdmin }: HostManagementProps) {
  const [targets, setTargets] = useState<Target[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [centralBase, setCentralBase] = useState('');

  // ฟอร์มเพิ่มเครื่องเอง (เครื่องที่ไม่อยู่ใน Central)
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [sshUsername, setSshUsername] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editComposePath, setEditComposePath] = useState('');
  const [savingCompose, setSavingCompose] = useState(false);

  // ผลตรวจเครื่อง
  const [checkFor, setCheckFor] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<HostCheck | null>(null);

  function load() {
    setLoading(true);
    setError(null);
    fetchTargets()
      .then(setTargets)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
    fetchSyncStatus().then(setSync).catch(() => undefined);
  }

  useEffect(() => {
    load();
    centralLink().then((u) => setCentralBase(u.replace(/\/$/, '')));
  }, []);

  async function doSync() {
    setSyncing(true);
    setError(null);
    setMsg(null);
    try {
      setSync(await syncNow());
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ซิงก์ไม่สำเร็จ');
      fetchSyncStatus().then(setSync).catch(() => undefined);
    } finally {
      setSyncing(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await createTarget({ name, host, port: Number(port) || 22, sshUsername });
      setName('');
      setHost('');
      setPort('22');
      setSshUsername('');
      setShowForm(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create host');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(t: Target) {
    if (!confirm(`ลบ ${t.name} ออกจาก Deploy Manager?`)) return;
    try {
      await deleteTarget(t.id);
      if (checkFor === t.id) setCheckFor(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete host');
    }
  }

  async function saveCompose(id: number, path: string) {
    setSavingCompose(true);
    setError(null);
    try {
      await updateTarget(id, { composeFilePath: path });
      setEditingId(null);
      setCheck((c) => (c ? { ...c, composeFilePath: path } : c));
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save composeFilePath');
    } finally {
      setSavingCompose(false);
    }
  }

  async function runCheck(t: Target) {
    rememberTarget(t.id);
    setCheckFor(t.id);
    setCheck(null);
    setChecking(true);
    setMsg(null);
    try {
      setCheck(await checkTarget(t.id));
    } catch (err) {
      setCheck({
        target: t.name,
        logCandidates: [],
        ssh: { ok: false, error: err instanceof Error ? err.message : String(err) },
      });
    } finally {
      setChecking(false);
    }
  }

  async function importLogs(id: number) {
    try {
      const r = await addCentralLogs(id);
      setMsg(`เพิ่ม Log Folders แล้ว ${r.added} รายการ`);
      setCheck((c) => (c ? { ...c, logCandidates: [] } : c));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เพิ่ม Log Folders ไม่สำเร็จ');
    }
  }

  const checked = targets.find((t) => t.id === checkFor);

  return (
    <div className="card dm-view">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2>Hosts</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {sync && (
            <span style={{ fontSize: 13, color: sync.ok ? 'var(--mut)' : '#e5484d' }}>
              {!sync.configured
                ? 'ยังไม่ได้เชื่อมกับ Central Monitor'
                : sync.ok
                  ? `ซิงก์จาก Central ${sync.count} เครื่อง · ${sync.at ? new Date(sync.at).toLocaleTimeString() : '-'}`
                  : `ซิงก์ไม่สำเร็จ: ${sync.error ?? ''}`}
            </span>
          )}
          {isAdmin && (
            <button onClick={doSync} disabled={syncing}>
              {syncing ? 'กำลังซิงก์...' : 'ซิงก์ตอนนี้'}
            </button>
          )}
          {isAdmin && !showForm && <button onClick={() => setShowForm(true)}>+ เพิ่มเครื่องเอง</button>}
        </div>
      </div>
      {error && <p style={{ color: '#e5484d' }}>{error}</p>}
      {msg && <p style={{ color: '#0a9a60' }}>{msg}</p>}

      {isAdmin && showForm && (
        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', gap: 8, margin: '4px 0 18px', flexWrap: 'wrap', alignItems: 'flex-end' }}
        >
          <div>
            <label style={{ display: 'block', fontSize: 12 }}>Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12 }}>Host</label>
            <input value={host} onChange={(e) => setHost(e.target.value)} required />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12 }}>Port</label>
            <input value={port} onChange={(e) => setPort(e.target.value)} style={{ width: 60 }} />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: 12 }}>SSH Username</label>
            <input value={sshUsername} onChange={(e) => setSshUsername(e.target.value)} required />
          </div>
          <button type="submit" disabled={submitting}>
            {submitting ? 'Adding...' : 'เพิ่ม'}
          </button>
          <button type="button" onClick={() => setShowForm(false)}>
            ยกเลิก
          </button>
        </form>
      )}

      {loading && !targets.length ? (
        <p>Loading...</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Host</th>
              <th>Login เป็น</th>
              <th>SSH Key</th>
              <th>Compose file</th>
              <th>Services / Scripts</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {targets.length === 0 && (
              <tr>
                <td colSpan={7} style={{ color: 'var(--mut)', textAlign: 'center' }}>
                  ยังไม่มีเครื่อง · เครื่อง Linux ใน Central Monitor จะขึ้นที่นี่เอง
                </td>
              </tr>
            )}
            {targets.map((t) => (
              <tr key={t.id} style={checkFor === t.id ? { background: 'var(--fill)' } : undefined}>
                <td>
                  <b>{t.name}</b>
                  {t.source === 'central' && t.inCentral !== false && <span className="role">Central</span>}
                  {t.source === 'central' && t.inCentral === false && (
                    <span className="role" style={{ color: '#c27c00' }}>
                      ไม่พบใน Central
                    </span>
                  )}
                  {t.centralGroup && <div style={{ fontSize: 12, color: 'var(--mut)' }}>{t.centralGroup}</div>}
                </td>
                <td>
                  {t.host}
                  {t.port !== 22 && <span style={{ color: 'var(--mut)' }}>:{t.port}</span>}
                </td>
                <td style={{ fontFamily: 'monospace' }}>
                  {t.myAccess?.loginAs ?? t.sshUsername}
                  {t.myAccess?.custom && t.myAccess.loginAs !== t.sshUsername && (
                    <div style={{ fontSize: 12, color: 'var(--mut)', fontFamily: 'inherit' }}>เครื่อง: {t.sshUsername}</div>
                  )}
                </td>
                <td style={{ fontSize: 13 }}>
                  {!t.myAccess || t.myAccess.key === 'none' ? (
                    <span style={{ color: '#c27c00' }}>ยังไม่มี</span>
                  ) : (
                    <>
                      {t.myAccess.key === 'own' ? 'ของฉัน' : t.myAccess.key === 'central' ? 'Central Monitor' : `ของ ${t.myAccess.owner}`}
                      {t.myAccess.fingerprint && (
                        <div style={{ fontSize: 11.5, color: 'var(--mut)', fontFamily: 'monospace' }}>{t.myAccess.fingerprint.slice(0, 26)}…</div>
                      )}
                    </>
                  )}
                </td>
                <td style={{ fontFamily: 'monospace', fontSize: 13 }}>
                  {editingId === t.id ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        value={editComposePath}
                        onChange={(e) => setEditComposePath(e.target.value)}
                        style={{ width: 240 }}
                        placeholder="/opt/app/docker-compose.yml"
                      />
                      <button onClick={() => saveCompose(t.id, editComposePath)} disabled={savingCompose}>
                        {savingCompose ? '...' : 'บันทึก'}
                      </button>
                      <button onClick={() => setEditingId(null)}>ยกเลิก</button>
                    </div>
                  ) : (
                    <>
                      {t.composeFilePath || <span style={{ color: 'var(--mut)' }}>-</span>}
                      {isAdmin && (
                        <button
                          style={{ marginLeft: 8 }}
                          onClick={() => {
                            setEditingId(t.id);
                            setEditComposePath(t.composeFilePath ?? '');
                          }}
                        >
                          แก้ไข
                        </button>
                      )}
                    </>
                  )}
                </td>
                <td style={{ fontSize: 13, whiteSpace: 'nowrap' }} title="ตั้งที่เมนู Services / Scripts">
                  <span className="dm-badge">{t.hasCompose ? 'compose' : 'ไม่มี compose'}</span>{' '}
                  {t.serviceCount ?? 0} service · {t.scriptCount ?? 0} script
                </td>
                <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                  <button onClick={() => runCheck(t)} disabled={checking && checkFor === t.id}>
                    {checking && checkFor === t.id ? 'กำลังตรวจ...' : 'ตรวจเครื่อง'}
                  </button>{' '}
                  {centralBase && t.source === 'central' && (
                    <a
                      className="st-nav"
                      href={`${centralBase}/?web=${encodeURIComponent(t.name)}`}
                      target="_blank"
                      rel="noopener"
                    >
                      Central ↗
                    </a>
                  )}{' '}
                  {isAdmin && (t.source !== 'central' || t.inCentral === false) && (
                    <button onClick={() => handleDelete(t)}>ลบ</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {checked && (check || checking) && (
        <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 14, marginTop: 16, background: 'var(--chip)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <b>ตรวจเครื่อง {checked.name}</b>
            <button onClick={() => setCheckFor(null)}>ปิด</button>
          </div>
          {checking && <p style={{ color: 'var(--mut)' }}>กำลังเชื่อมต่อ...</p>}
          {check && (
            <div style={{ display: 'grid', gap: 10, fontSize: 14 }}>
              <div>
                {ok(check.ssh.ok)}SSH{' '}
                {check.ssh.ok ? (
                  <span style={{ color: 'var(--mut)' }}>
                    เข้าได้ด้วย user <b>{check.ssh.user}</b>
                  </span>
                ) : (
                  <span style={{ color: '#e5484d' }}>{check.ssh.error}</span>
                )}
              </div>
              {check.ssh.ok && check.docker && (
                <div>
                  {ok(check.docker.ok)}Docker{' '}
                  {check.docker.ok ? (
                    <span style={{ color: 'var(--mut)' }}>
                      {check.docker.version}
                      {check.compose ? ` · compose ${check.compose}` : ' · ไม่มี docker compose plugin'}
                    </span>
                  ) : (
                    <span style={{ color: '#e5484d' }}>
                      {check.docker.error}
                      {/กลุ่ม docker/.test(check.docker.error ?? '') && (
                        <>
                          {' '}
                          — บนเครื่องนั้นรัน <code>sudo usermod -aG docker {check.ssh.user}</code>
                        </>
                      )}
                    </span>
                  )}
                </div>
              )}
              {check.ssh.ok && check.docker?.ok && (
                <div>
                  {ok(!!check.composeFilePath)}Compose file{' '}
                  {(check.projects ?? []).length === 0 ? (
                    <span style={{ color: 'var(--mut)' }}>ไม่พบ docker compose ที่รันอยู่บนเครื่องนี้ · ใส่ path เองที่ปุ่มแก้ไข</span>
                  ) : (
                    <table style={{ marginTop: 6 }}>
                      <thead>
                        <tr>
                          <th>Project</th>
                          <th>สถานะ</th>
                          <th>ไฟล์</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {(check.projects ?? []).map((p) => (
                          <tr key={p.name + p.file}>
                            <td>{p.name}</td>
                            <td>{p.status}</td>
                            <td style={{ fontFamily: 'monospace', fontSize: 13 }}>{p.file}</td>
                            <td style={{ textAlign: 'right' }}>
                              {check.composeFilePath === p.file ? (
                                <span className="role">ใช้อยู่</span>
                              ) : (
                                isAdmin &&
                                p.file && (
                                  <button onClick={() => saveCompose(checked.id, p.file)} disabled={savingCompose}>
                                    ใช้ไฟล์นี้
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
              {check.logCandidates.length > 0 && (
                <div>
                  <b style={{ color: 'var(--blue)', marginRight: 6 }}>+</b>Log ที่ Central ดึงอยู่ ยังไม่อยู่ใน Log Folders:{' '}
                  <span style={{ fontFamily: 'monospace', fontSize: 13 }}>
                    {check.logCandidates.map((l) => `${l.folderPath}/${l.filenamePattern}`).join(', ')}
                  </span>{' '}
                  {isAdmin && <button onClick={() => importLogs(checked.id)}>เพิ่มทั้งหมด</button>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
