import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createTarget, deleteTarget, fetchCentralHosts, fetchTargets, updateTarget } from '../api/targets';
import type { CentralHost, Target } from '../api/targets';

interface HostManagementProps {
  isAdmin: boolean;
}

export default function HostManagement({ isAdmin }: HostManagementProps) {
  const [targets, setTargets] = useState<Target[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [sshUsername, setSshUsername] = useState('');
  const [composeFilePath, setComposeFilePath] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editComposePath, setEditComposePath] = useState('');
  const [savingCompose, setSavingCompose] = useState(false);

  // นำเข้าจาก Central Monitor
  const [central, setCentral] = useState<CentralHost[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);

  async function openImport() {
    setError(null);
    setImportMsg(null);
    try {
      const rows = await fetchCentralHosts();
      setCentral(rows);
      setPicked(new Set(rows.filter((r) => !r.exists).map((r) => r.name)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'อ่านรายชื่อจาก Central Monitor ไม่ได้');
    }
  }

  function togglePick(name: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });
  }

  async function doImport() {
    if (!central) return;
    setImporting(true);
    setError(null);
    const fails: string[] = [];
    let ok = 0;
    for (const r of central.filter((x) => !x.exists && picked.has(x.name))) {
      try {
        await createTarget({ name: r.name, host: r.host, port: r.port, sshUsername: r.user || 'root' });
        ok++;
      } catch (err) {
        fails.push(`${r.name}: ${err instanceof Error ? err.message : err}`);
      }
    }
    setImporting(false);
    setCentral(null);
    setImportMsg(`นำเข้าแล้ว ${ok} เครื่อง` + (fails.length ? ` · ไม่สำเร็จ ${fails.join(', ')}` : ''));
    load();
  }

  function load() {
    setLoading(true);
    setError(null);
    fetchTargets()
      .then(setTargets)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await createTarget({
        name,
        host,
        port: Number(port) || 22,
        sshUsername,
        composeFilePath: composeFilePath || undefined,
      });
      setName('');
      setHost('');
      setPort('22');
      setSshUsername('');
      setComposeFilePath('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create host');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: number) {
    if (!confirm('Delete this host?')) return;
    try {
      await deleteTarget(id);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete host');
    }
  }

  function startEditCompose(t: Target) {
    setEditingId(t.id);
    setEditComposePath(t.composeFilePath ?? '');
  }

  async function saveCompose(id: number) {
    setSavingCompose(true);
    setError(null);
    try {
      await updateTarget(id, { composeFilePath: editComposePath });
      setEditingId(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save composeFilePath');
    } finally {
      setSavingCompose(false);
    }
  }

  return (
    <div className="card dm-view">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h2>Host Management</h2>
        {isAdmin && central === null && (
          <button onClick={openImport}>นำเข้าจาก Central Monitor</button>
        )}
      </div>
      {error && <p style={{ color: '#e5484d' }}>{error}</p>}
      {importMsg && <p style={{ color: '#0a9a60' }}>{importMsg}</p>}
      {isAdmin && central !== null && (
        <div style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 14, marginBottom: 20, background: 'var(--chip)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <b>เครื่อง Linux ใน Central Monitor</b>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="submit"
                onClick={doImport}
                disabled={importing || !central.some((x) => !x.exists && picked.has(x.name))}
              >
                {importing ? 'กำลังนำเข้า...' : `นำเข้า ${central.filter((x) => !x.exists && picked.has(x.name)).length} เครื่อง`}
              </button>
              <button onClick={() => setCentral(null)}>ยกเลิก</button>
            </div>
          </div>
          {central.length === 0 ? (
            <p style={{ color: 'var(--mut)' }}>ไม่มีเครื่อง Linux (SSH) ใน Central Monitor</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th></th>
                  <th>Name</th>
                  <th>Host</th>
                  <th>Port</th>
                  <th>SSH User</th>
                  <th>Group</th>
                </tr>
              </thead>
              <tbody>
                {central.map((r) => (
                  <tr key={r.name} style={r.exists ? { color: 'var(--mut)' } : undefined}>
                    <td>
                      <input
                        type="checkbox"
                        disabled={r.exists}
                        checked={!r.exists && picked.has(r.name)}
                        onChange={() => togglePick(r.name)}
                      />
                    </td>
                    <td>
                      {r.name}
                      {r.exists && <span className="role">มีแล้ว</span>}
                    </td>
                    <td>{r.host}</td>
                    <td>{r.port}</td>
                    <td>{r.user}</td>
                    <td>{r.group}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {isAdmin && (
        <form
          onSubmit={handleSubmit}
          style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap', alignItems: 'flex-end' }}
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
          <div>
            <label style={{ display: 'block', fontSize: 12 }}>Compose file path (optional)</label>
            <input
              value={composeFilePath}
              onChange={(e) => setComposeFilePath(e.target.value)}
              placeholder="/opt/app/docker-compose.yml"
              style={{ width: 260 }}
            />
          </div>
          <button type="submit" disabled={submitting}>
            {submitting ? 'Adding...' : 'Add Host'}
          </button>
        </form>
      )}
      {loading ? (
        <p>Loading...</p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
              <th style={{ padding: 8 }}>Name</th>
              <th style={{ padding: 8 }}>Host</th>
              <th style={{ padding: 8 }}>Port</th>
              <th style={{ padding: 8 }}>SSH User</th>
              <th style={{ padding: 8 }}>Compose file path</th>
              {isAdmin && <th style={{ padding: 8 }}></th>}
            </tr>
          </thead>
          <tbody>
            {targets.map((t) => (
              <tr key={t.id} style={{ borderBottom: '1px solid var(--line)' }}>
                <td style={{ padding: 8 }}>{t.name}</td>
                <td style={{ padding: 8 }}>{t.host}</td>
                <td style={{ padding: 8 }}>{t.port}</td>
                <td style={{ padding: 8 }}>{t.sshUsername}</td>
                <td style={{ padding: 8, fontFamily: 'monospace', fontSize: 13 }}>
                  {editingId === t.id ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        value={editComposePath}
                        onChange={(e) => setEditComposePath(e.target.value)}
                        style={{ width: 240 }}
                        placeholder="/opt/app/docker-compose.yml"
                      />
                      <button onClick={() => saveCompose(t.id)} disabled={savingCompose}>
                        {savingCompose ? '...' : 'บันทึก'}
                      </button>
                      <button onClick={() => setEditingId(null)}>ยกเลิก</button>
                    </div>
                  ) : (
                    <>
                      {t.composeFilePath || <span style={{ color: 'var(--mut)' }}>(ยังไม่ตั้งค่า)</span>}
                      {isAdmin && (
                        <button style={{ marginLeft: 8 }} onClick={() => startEditCompose(t)}>
                          แก้ไข
                        </button>
                      )}
                    </>
                  )}
                </td>
                {isAdmin && (
                  <td style={{ padding: 8 }}>
                    <button onClick={() => handleDelete(t.id)}>Delete</button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
