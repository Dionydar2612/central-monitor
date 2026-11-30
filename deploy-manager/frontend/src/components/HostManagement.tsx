import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createTarget, deleteTarget, fetchTargets, updateTarget } from '../api/targets';
import type { Target } from '../api/targets';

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
    <div style={{ maxWidth: 900, margin: '40px auto', fontFamily: 'sans-serif' }}>
      <h2>Host Management</h2>
      {error && <p style={{ color: 'red' }}>{error}</p>}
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
            <tr style={{ textAlign: 'left', borderBottom: '1px solid #ccc' }}>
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
              <tr key={t.id} style={{ borderBottom: '1px solid #eee' }}>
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
                      {t.composeFilePath || <span style={{ color: '#999' }}>(ยังไม่ตั้งค่า)</span>}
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
