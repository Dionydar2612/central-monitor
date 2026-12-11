import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { fetchTargets, pickTarget, rememberTarget } from '../api/targets';
import type { Target } from '../api/targets';
import { deleteOwnKeyForTarget, getCentralKeyInfo, getKeySources, getRemoteUsers, listKeyChoices, listOwnKeys, setKeyChoice, submitOwnKeyForTarget } from '../api/sshKeys';
import type { KeyChoice, KeySources, OwnSshKeySummary, RemoteUsers, SudoMode } from '../api/sshKeys';

export default function SshKeyManagement() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [keys, setKeys] = useState<OwnSshKeySummary[]>([]);
  const [selectedTargetId, setSelectedTargetId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [sudoMode, setSudoMode] = useState<SudoMode>('none');
  const [sudoPassword, setSudoPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [centralKey, setCentralKey] = useState<{ enabled: boolean; fingerprint?: string }>({ enabled: false });
  const [choices, setChoices] = useState<KeyChoice[]>([]);
  const [sources, setSources] = useState<KeySources | null>(null);
  const [remote, setRemote] = useState<RemoteUsers | null>(null);
  const [remoteErr, setRemoteErr] = useState('');
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [loginUser, setLoginUser] = useState('');
  const [keyUser, setKeyUser] = useState('');

  function load() {
    setLoading(true);
    setError(null);
    Promise.all([fetchTargets(), listOwnKeys(), listKeyChoices()])
      .then(([t, k, c]) => {
        setTargets(t);
        setKeys(k);
        setChoices(c);
        setSelectedTargetId((prev) => prev ?? (t.length > 0 ? pickTarget(t) : null));
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load();
    getCentralKeyInfo().then(setCentralKey).catch(() => undefined);
  }, []);

  const keyForSelected = keys.find((k) => k.targetId === selectedTargetId);

  useEffect(() => {
    setSources(null);
    if (selectedTargetId != null)
      getKeySources(selectedTargetId)
        .then((s) => {
          setSources(s);
          setLoginUser(s.choice.remoteUser ?? '');
        })
        .catch(() => undefined);
  }, [selectedTargetId, keys]);

  // user ที่มีบนเครื่องปลายทาง: อ่านอัตโนมัติเมื่อเลือกเครื่อง (ต่อไม่ได้ -> พิมพ์เอง)
  function loadRemoteUsers() {
    if (selectedTargetId == null) return;
    setRemote(null);
    setRemoteErr('');
    setRemoteLoading(true);
    getRemoteUsers(selectedTargetId)
      .then(setRemote)
      .catch((e) => setRemoteErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setRemoteLoading(false));
  }
  useEffect(() => {
    loadRemoteUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTargetId]);

  async function saveLoginUser(value: string) {
    if (selectedTargetId == null || !sources) return;
    setError(null);
    try {
      const s = await setKeyChoice(selectedTargetId, sources.choice.source, sources.choice.userId, value.trim() || null);
      setSources(s);
      setLoginUser(s.choice.remoteUser ?? '');
      setChoices(await listKeyChoices());
      loadRemoteUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change user');
    }
  }

  const userLabel = (u: RemoteUsers['users'][number]) =>
    `${u.name} (uid ${u.uid}${u.groups.length ? ` · ${u.groups.join(', ')}` : ''})`;

  async function changeSource(value: string) {
    if (selectedTargetId == null) return;
    setError(null);
    const [source, uid] = value.split(':');
    try {
      setSources(await setKeyChoice(selectedTargetId, source as 'own' | 'central' | 'user', uid ? Number(uid) : undefined, loginUser || null));
      setChoices(await listKeyChoices());
      loadRemoteUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change key');
    }
  }

  useEffect(() => {
    setKeyUser(keyForSelected?.remoteUser ?? '');
    setSudoMode(keyForSelected ? keyForSelected.sudoMode : 'none');
    setSudoPassword('');
    setPrivateKey('');
    setPassphrase('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTargetId]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (selectedTargetId == null) return;
    setError(null);
    setSubmitting(true);
    try {
      await submitOwnKeyForTarget(
        selectedTargetId,
        privateKey,
        passphrase || undefined,
        sudoMode,
        sudoMode === 'password' ? sudoPassword || undefined : undefined,
        keyUser.trim(),
      );
      setPrivateKey('');
      setPassphrase('');
      setSudoPassword('');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save key');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete() {
    if (selectedTargetId == null) return;
    if (!confirm('Remove SSH key for this target?')) return;
    try {
      await deleteOwnKeyForTarget(selectedTargetId);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete key');
    }
  }

  return (
    <div className="card dm-view">
      <h2>My SSH Keys (แยกตาม target)</h2>
      <p style={{ color: 'var(--mut)', fontSize: 14 }}>
        ต้องมี private key แยกต่างหากสำหรับแต่ละ target ที่ต้องการสั่ง operation รวมถึงตั้งค่าว่าต้องใช้
        sudo หรือไม่เมื่อรันคำสั่งด้วย user นี้บนเครื่องนั้น ระบบเก็บ private key/sudo password แบบเข้ารหัส
        และจะไม่แสดงค่ากลับมาให้ดูอีกหลังบันทึกแล้ว
      </p>

      {error && <p style={{ color: '#e5484d' }}>{error}</p>}

      {loading ? (
        <p>Loading...</p>
      ) : (
        <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: 20 }}>
          <thead>
            <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
              <th style={{ padding: 8 }}></th>
              <th style={{ padding: 8 }}>Target</th>
              <th style={{ padding: 8 }}>Host</th>
              <th style={{ padding: 8 }}>Key Status</th>
              <th style={{ padding: 8 }}>Login เป็น</th>
              <th style={{ padding: 8 }}>Sudo</th>
            </tr>
          </thead>
          <tbody>
            {targets.map((t) => {
              const key = keys.find((k) => k.targetId === t.id);
              return (
                <tr
                  key={t.id}
                  onClick={() => setSelectedTargetId(rememberTarget(t.id))}
                  style={{
                    borderBottom: '1px solid var(--line)',
                    cursor: 'pointer',
                    background: selectedTargetId === t.id ? 'var(--fill)' : undefined,
                  }}
                >
                  <td style={{ padding: 8 }}>
                    <input type="radio" checked={selectedTargetId === t.id} readOnly />
                  </td>
                  <td style={{ padding: 8 }}>{t.name}</td>
                  <td style={{ padding: 8 }}>{t.host}</td>
                  <td style={{ padding: 8 }}>
                    {(() => {
                      const c = choices.find((x) => x.targetId === t.id);
                      if (c?.source === 'user') return <span style={{ color: 'var(--blue)' }}>ใช้ key ของ {c.name}</span>;
                      if (c?.source === 'central') return <span style={{ color: 'var(--blue)' }}>ใช้ key ของ Central Monitor</span>;
                      return null;
                    })() ?? (key ? (
                      <span style={{ color: '#0a9a60' }}>ตั้งค่าแล้ว ({key.fingerprint})</span>
                    ) : centralKey.enabled ? (
                      <span style={{ color: 'var(--blue)' }}>ใช้ key ของ Central Monitor</span>
                    ) : (
                      <span style={{ color: '#c27c00' }}>ยังไม่มี</span>
                    ))}
                  </td>
                  <td style={{ padding: 8, fontFamily: 'monospace' }}>
                    {(() => {
                      const c = choices.find((x) => x.targetId === t.id);
                      return c?.remoteUser || (c?.source !== 'central' && c?.source !== 'user' ? key?.remoteUser : null) || t.sshUsername;
                    })()}
                  </td>
                  <td style={{ padding: 8 }}>{key ? key.sudoMode : '-'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {selectedTargetId != null && (
        <div style={{ borderTop: '1px solid var(--line)', paddingTop: 16 }}>
          <h3>
            Key สำหรับ: {targets.find((t) => t.id === selectedTargetId)?.name ?? selectedTargetId}
          </h3>

          {sources && (
            <div className="dm-keysrc">
              <label>
                ใช้ key ของ
                <select
                  value={sources.choice.source === 'user' ? `user:${sources.choice.userId}` : sources.choice.source}
                  onChange={(e) => changeSource(e.target.value)}
                >
                  <option value="own">ของฉัน{keyForSelected ? ` (${keyForSelected.fingerprint})` : sources.central.enabled ? ' (ยังไม่มี -> ใช้ของ Central)' : ' (ยังไม่มี)'}</option>
                  {sources.central.enabled && <option value="central">Central Monitor ({sources.central.fingerprint})</option>}
                  {sources.keys
                    .filter((k) => !k.mine)
                    .map((k) => (
                      <option key={k.userId} value={`user:${k.userId}`}>
                        {k.name} ({k.fingerprint}) · sudo {k.sudoMode}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Login เป็น user
                <input
                  list="dm-remote-users"
                  value={loginUser}
                  placeholder={`ตาม key / เครื่อง (${sources.loginAs})`}
                  onChange={(e) => setLoginUser(e.target.value)}
                  spellCheck={false}
                  style={{ minWidth: 220, fontFamily: 'monospace' }}
                />
                <button type="button" onClick={() => saveLoginUser(loginUser)}>
                  ใช้ user นี้
                </button>
                {sources.choice.remoteUser && (
                  <button type="button" onClick={() => saveLoginUser('')}>
                    กลับเป็นค่าเดิม
                  </button>
                )}
              </label>
              <div className="dm-rusers">
                <b>user บนเครื่อง {remote ? `(${remote.host})` : ''}</b>{' '}
                <button type="button" className="linkbtn" onClick={loadRemoteUsers} disabled={remoteLoading}>
                  {remoteLoading ? 'กำลังอ่าน...' : 'อ่านใหม่'}
                </button>
                {remoteErr && <div style={{ color: '#e5484d' }}>{remoteErr}</div>}
                {remote && (
                  <div className="dm-ruser-list">
                    {remote.users.map((u) => (
                      <button
                        type="button"
                        key={u.name}
                        className={`dm-ruser${u.name === sources.loginAs ? ' on' : ''}`}
                        title={`${u.home} · ${u.shell}`}
                        onClick={() => setLoginUser(u.name)}
                      >
                        {u.name}
                        <small>
                          uid {u.uid}
                          {u.groups.length ? ` · ${u.groups.join(', ')}` : ''}
                          {u.name === remote.me ? ' · login อยู่' : ''}
                        </small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <datalist id="dm-remote-users">
                {remote?.users.map((u) => (
                  <option key={u.name} value={u.name} label={userLabel(u)} />
                ))}
              </datalist>
              <small>
                login เป็น: <b>{sources.loginAs}</b> · ตอนนี้ใช้:{' '}
                {sources.using.source === 'central'
                  ? 'key ของ Central Monitor'
                  : sources.using.source === 'own'
                    ? 'key ของฉัน'
                    : `key ของ ${sources.keys.find((k) => k.userId === sources.using.userId)?.name ?? '-'}`}
                {sources.using.fingerprint ? ` · ${sources.using.fingerprint}` : ''}
              </small>
            </div>
          )}

          {keyForSelected && (
            <div style={{ background: 'var(--chip)', padding: 16, borderRadius: 6, marginBottom: 16 }}>
              <p>
                <strong>Fingerprint:</strong> {keyForSelected.fingerprint}
              </p>
              <p style={{ wordBreak: 'break-all' }}>
                <strong>Public key:</strong> {keyForSelected.publicKey}
              </p>
              <p>
                <strong>Sudo:</strong> {keyForSelected.sudoMode}
              </p>
              <p>
                <strong>User บนเครื่อง:</strong> {keyForSelected.remoteUser || `ตามเครื่อง (${sources?.defaultUser ?? '-'})`}
              </p>
              <button onClick={handleDelete}>Remove key for this target</button>
            </div>
          )}

          <form onSubmit={handleSubmit}>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', marginBottom: 4 }}>
                Private Key ({keyForSelected ? 'แทนที่ key เดิม' : 'วางของคุณที่นี่'})
              </label>
              <textarea
                value={privateKey}
                onChange={(e) => setPrivateKey(e.target.value)}
                required
                rows={10}
                placeholder={'-----BEGIN OPENSSH PRIVATE KEY-----\n...\n-----END OPENSSH PRIVATE KEY-----'}
                style={{ width: '100%', fontFamily: 'monospace', fontSize: 12, boxSizing: 'border-box' }}
              />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', marginBottom: 4 }}>User บนเครื่องที่ key นี้ใช้ login</label>
              <input
                list="dm-remote-users"
                value={keyUser}
                onChange={(e) => setKeyUser(e.target.value)}
                placeholder={`ว่าง = ตามเครื่อง (${sources?.defaultUser ?? ''})`}
                spellCheck={false}
                style={{ width: '100%', padding: 6, boxSizing: 'border-box', fontFamily: 'monospace' }}
              />
            </div>
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', marginBottom: 4 }}>Passphrase (ถ้ามี)</label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
              />
            </div>

            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', marginBottom: 4 }}>Sudo</label>
              <select value={sudoMode} onChange={(e) => setSudoMode(e.target.value as SudoMode)}>
                <option value="none">ไม่ใช้ sudo</option>
                <option value="nopasswd">sudo แบบไม่ต้องใส่รหัส</option>
                <option value="password">sudo แบบต้องใส่รหัส</option>
              </select>
            </div>

            {sudoMode === 'password' && (
              <div style={{ marginBottom: 12 }}>
                <label style={{ display: 'block', marginBottom: 4 }}>
                  Sudo Password{' '}
                  {keyForSelected?.sudoMode === 'password' ? '(เว้นว่างถ้าไม่เปลี่ยน)' : ''}
                </label>
                <input
                  type="password"
                  value={sudoPassword}
                  onChange={(e) => setSudoPassword(e.target.value)}
                  style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                />
              </div>
            )}

            <button type="submit" disabled={submitting}>
              {submitting ? 'Saving...' : keyForSelected ? 'Replace Key' : 'Save Key'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
