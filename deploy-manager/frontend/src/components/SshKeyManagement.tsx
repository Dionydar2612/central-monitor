import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { fetchTargets, pickTarget, rememberTarget } from '../api/targets';
import type { Target } from '../api/targets';
import {
  deleteOwnKeyForTarget,
  getCentralKeyInfo,
  listOwnKeys,
  submitOwnKeyForTarget,
  testConnection,
  updateKeySettings,
} from '../api/sshKeys';
import type { ConnectionTest, OwnSshKeySummary, SudoMode } from '../api/sshKeys';

// ช่องรหัส sudo / passphrase: ไม่ให้ browser / password manager จำเป็น "รหัสของเว็บนี้" แล้วเติมให้เครื่องอื่นเอง
const NO_SAVE = {
  autoComplete: 'new-password',
  'data-lpignore': 'true',
  'data-1p-ignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const;
const fmt = (t?: string) => (t ? new Date(t).toLocaleString('th-TH') : '-');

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
  const [keyUser, setKeyUser] = useState('');
  // ฟอร์ม "SSH user และ sudo ของเครื่องนี้" (ไม่ต้องวาง key ใหม่)
  const [sUser, setSUser] = useState('');
  const [sMode, setSMode] = useState<SudoMode>('none');
  const [sPw, setSPw] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<ConnectionTest | null>(null);

  function load() {
    setLoading(true);
    setError(null);
    Promise.all([fetchTargets(), listOwnKeys()])
      .then(([t, k]) => {
        setTargets(t);
        setKeys(k);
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
    setKeyUser(keyForSelected?.remoteUser ?? '');
    setSudoMode(keyForSelected ? keyForSelected.sudoMode : 'none');
    setSudoPassword('');
    setPrivateKey('');
    setPassphrase('');
    setSUser(keyForSelected?.remoteUser ?? '');
    setSMode(keyForSelected ? keyForSelected.sudoMode : 'none');
    setSPw('');
    setTest(null);
    setMsg(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTargetId]);

  const selected = targets.find((t) => t.id === selectedTargetId);
  // ยืนยันก่อนเปลี่ยนรหัส sudo: บอกชื่อเครื่อง + user@host ว่าเปลี่ยนเฉพาะเครื่องนี้
  function confirmSudoPassword(user: string) {
    return window.confirm(
      `เปลี่ยนรหัส sudo เฉพาะเครื่อง "${selected?.name}" (${user}@${selected?.host})\nเครื่องอื่นไม่ถูกเปลี่ยน · ยืนยัน?`,
    );
  }

  async function handleSettings(e: FormEvent) {
    e.preventDefault();
    if (selectedTargetId == null) return;
    if (sMode === 'password' && sPw && !confirmSudoPassword(sUser.trim())) return;
    setError(null);
    setMsg(null);
    setSavingSettings(true);
    try {
      await updateKeySettings(selectedTargetId, {
        remoteUser: sUser.trim(),
        sudoMode: sMode,
        sudoPassword: sMode === 'password' ? sPw || undefined : undefined,
      });
      setSPw('');
      setMsg('บันทึกแล้ว - กด "ทดสอบการเชื่อมต่อ" เพื่อตรวจ');
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleTest() {
    if (selectedTargetId == null) return;
    setTesting(true);
    setTest(null);
    setError(null);
    try {
      setTest(await testConnection(selectedTargetId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ทดสอบไม่สำเร็จ');
    } finally {
      setTesting(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (selectedTargetId == null) return;
    if (sudoMode === 'password' && sudoPassword && !confirmSudoPassword(keyUser.trim())) return;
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
              <th style={{ padding: 8 }}>แก้ไขล่าสุด</th>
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
                    {key ? (
                      <span style={{ color: '#0a9a60' }}>ตั้งค่าแล้ว ({key.fingerprint})</span>
                    ) : centralKey.enabled ? (
                      <span style={{ color: 'var(--blue)' }}>ใช้ key ของ Central Monitor</span>
                    ) : (
                      <span style={{ color: '#c27c00' }}>ยังไม่มี</span>
                    )}
                  </td>
                  <td style={{ padding: 8, fontFamily: 'monospace' }}>
                    {t.myAccess?.loginAs ?? t.sshUsername}
                  </td>
                  <td style={{ padding: 8 }}>{key ? key.sudoMode : '-'}</td>
                  <td style={{ padding: 8, color: 'var(--mut)', fontSize: 13 }}>{fmt(key?.updatedAt)}</td>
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

          {(() => {
            /* สถานะปัจจุบัน: key ของฉัน (user ตาม key) / key ของ Central (user ของเครื่อง) / ยังไม่มี */
            const t = targets.find((x) => x.id === selectedTargetId);
            const a = t?.myAccess;
            if (!a) return null;
            return (
              <div className="dm-keysrc">
                <small>
                  {a.key === 'own'
                    ? `ใช้ key ของฉัน · login เป็น ${a.loginAs}`
                    : a.key === 'central'
                      ? `ยังไม่มี key ของฉัน -> ใช้ key ของ Central Monitor · login เป็น ${a.loginAs} (user ของเครื่อง)`
                      : 'ยังไม่มี key สำหรับเครื่องนี้ (ใส่ key + user ด้านล่าง)'}
                  {a.fingerprint ? ` · ${a.fingerprint}` : ''}
                </small>
              </div>
            );
          })()}

          <div className="dm-bar">
            <button type="button" onClick={handleTest} disabled={testing}>
              {testing ? 'กำลังทดสอบ...' : 'ทดสอบการเชื่อมต่อ (SSH + sudo)'}
            </button>
            {test && (
              <span className={test.ok ? 'dm-ok' : 'dm-err'} style={{ margin: 0 }}>
                {test.ok ? 'ใช้งานได้' : 'มีปัญหา'} · {test.where}
              </span>
            )}
          </div>
          {test && (
            <div className="dm-box">
              {test.steps.map((st) => (
                <div key={st.step} className={st.ok ? 'dm-ok' : 'dm-err'} style={{ margin: '2px 0' }}>
                  {st.ok ? '✓' : '✗'} {st.step.toUpperCase()}: {st.message}
                </div>
              ))}
            </div>
          )}
          {msg && <p className="dm-ok">{msg}</p>}

          {keyForSelected && (
            <form onSubmit={handleSettings} className="dm-box" autoComplete="off">
              <b>SSH user และ sudo ของเครื่องนี้</b>
              <div className="dm-form">
                <label>
                  SSH user *
                  <input
                    className="mono"
                    value={sUser}
                    onChange={(e) => setSUser(e.target.value)}
                    required
                    spellCheck={false}
                    autoComplete="off"
                    name={`ssh-user-${selectedTargetId}`}
                  />
                </label>
                <label>
                  Sudo
                  <select value={sMode} onChange={(e) => setSMode(e.target.value as SudoMode)}>
                    <option value="none">ไม่ใช้ sudo</option>
                    <option value="nopasswd">sudo แบบไม่ต้องใส่รหัส</option>
                    <option value="password">sudo แบบต้องใส่รหัส</option>
                  </select>
                </label>
                {sMode === 'password' && (
                  <label>
                    รหัส sudo ของเครื่องนี้ {keyForSelected.sudoMode === 'password' ? '(เว้นว่าง = ใช้รหัสเดิม)' : '*'}
                    <input
                      type="password"
                      value={sPw}
                      onChange={(e) => setSPw(e.target.value)}
                      name={`sudo-pw-${selectedTargetId}`}
                      {...NO_SAVE}
                    />
                  </label>
                )}
              </div>
              <button type="submit" disabled={savingSettings || !sUser.trim()}>
                {savingSettings ? 'กำลังบันทึก...' : 'บันทึก SSH user / sudo'}
              </button>
            </form>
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
                <strong>User บนเครื่อง:</strong> {keyForSelected.remoteUser || '-'}
              </p>
              <button onClick={handleDelete}>Remove key for this target</button>
            </div>
          )}

          <form onSubmit={handleSubmit} autoComplete="off">
            <div style={{ marginBottom: 12 }}>
              <label style={{ display: 'block', marginBottom: 4 }}>User บนเครื่องที่ key นี้ใช้ login *</label>
              <input
                value={keyUser}
                onChange={(e) => setKeyUser(e.target.value)}
                placeholder="เช่น deploy หรือ user@CORP.LOCAL"
                required
                spellCheck={false}
                autoComplete="off"
                style={{ width: '100%', padding: 6, boxSizing: 'border-box', fontFamily: 'monospace' }}
              />
            </div>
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
              <label style={{ display: 'block', marginBottom: 4 }}>Passphrase (ถ้ามี)</label>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                style={{ width: '100%', padding: 6, boxSizing: 'border-box' }}
                name={`key-passphrase-${selectedTargetId}`}
                {...NO_SAVE}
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
                  name={`sudo-pw-new-${selectedTargetId}`}
                  {...NO_SAVE}
                />
              </div>
            )}

            <button type="submit" disabled={submitting || !keyUser.trim()}>
              {submitting ? 'Saving...' : keyForSelected ? 'Replace Key' : 'Save Key'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
