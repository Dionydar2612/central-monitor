import { useEffect, useState } from 'react';
import {
  createUser,
  deleteUser,
  listUsers,
  resetUserPassword,
  unlockUser,
  updateUser,
  type UserEntry,
} from '../api/users';

const emptyNewUser = {
  email: '',
  displayName: '',
  role: 'STAFF' as 'ADMIN' | 'STAFF',
  password: '',
  ms365LinkedEmail: '',
};

function LoginBadge({ enabled, label }: { enabled: boolean; label: string }) {
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '2px 8px',
        borderRadius: 4,
        fontSize: 12,
        fontWeight: 600,
        marginRight: 6,
        background: enabled ? '#dcfce7' : '#f3f4f6',
        color: enabled ? '#166534' : '#6b7280',
      }}
    >
      {label}: {enabled ? 'เปิด' : 'ปิด'}
    </span>
  );
}

export default function UserManagementView() {
  const [users, setUsers] = useState<UserEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [newUser, setNewUser] = useState(emptyNewUser);
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<{
    displayName: string;
    role: 'ADMIN' | 'STAFF';
    localLoginEnabled: boolean;
    ms365LoginEnabled: boolean;
    ms365LinkedEmail: string;
  } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await listUsers();
      setUsers(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreate() {
    if (!newUser.email.trim() || !newUser.password.trim()) return;
    setCreating(true);
    setError('');
    try {
      await createUser({
        email: newUser.email.trim(),
        displayName: newUser.displayName.trim() || undefined,
        role: newUser.role,
        password: newUser.password,
        ms365LinkedEmail: newUser.ms365LinkedEmail.trim() || undefined,
      });
      setNewUser(emptyNewUser);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreating(false);
    }
  }

  function startEdit(u: UserEntry) {
    setEditingId(u.id);
    setEditDraft({
      displayName: u.displayName ?? '',
      role: u.role,
      localLoginEnabled: u.localLoginEnabled,
      ms365LoginEnabled: u.ms365LoginEnabled,
      ms365LinkedEmail: u.ms365LinkedEmail ?? '',
    });
  }

  async function saveEdit(id: number) {
    if (!editDraft) return;
    setBusyId(id);
    setError('');
    try {
      await updateUser(id, {
        displayName: editDraft.displayName.trim() || undefined,
        role: editDraft.role,
        localLoginEnabled: editDraft.localLoginEnabled,
        ms365LoginEnabled: editDraft.ms365LoginEnabled,
        ms365LinkedEmail: editDraft.ms365LinkedEmail.trim() || null,
      });
      setEditingId(null);
      setEditDraft(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleResetPassword(id: number, email: string) {
    const newPassword = window.prompt(`ตั้งรหัสผ่านใหม่สำหรับ ${email} (อย่างน้อย 8 ตัวอักษร):`);
    if (!newPassword) return;
    if (newPassword.length < 8) {
      window.alert('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร');
      return;
    }
    setBusyId(id);
    setError('');
    try {
      await resetUserPassword(id, newPassword);
      window.alert('ตั้งรหัสผ่านใหม่เรียบร้อย');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleUnlock(id: number) {
    setBusyId(id);
    setError('');
    try {
      await unlockUser(id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(u: UserEntry) {
    if (!window.confirm(`ยืนยันลบผู้ใช้ "${u.email}" ถาวร?`)) return;
    setBusyId(u.id);
    setError('');
    try {
      await deleteUser(u.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div style={{ maxWidth: 1000, margin: '32px auto', padding: '0 16px', textAlign: 'left' }}>
      <h2>User Management</h2>
      {error && <div style={{ color: 'crimson', marginBottom: 12 }}>{error}</div>}

      <div style={{ border: '1px dashed #bbb', borderRadius: 6, padding: 12, marginBottom: 20 }}>
        <strong style={{ fontSize: 13 }}>เพิ่มผู้ใช้ใหม่ (Local)</strong>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            placeholder="Email"
            value={newUser.email}
            onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
          />
          <input
            placeholder="ชื่อที่แสดง"
            value={newUser.displayName}
            onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })}
          />
          <select
            value={newUser.role}
            onChange={(e) => setNewUser({ ...newUser, role: e.target.value as 'ADMIN' | 'STAFF' })}
          >
            <option value="STAFF">STAFF</option>
            <option value="ADMIN">ADMIN</option>
          </select>
          <input
            placeholder="รหัสผ่านเริ่มต้น (8+ ตัว)"
            type="password"
            value={newUser.password}
            onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
          />
          <input
            placeholder="MS365 email ที่จะ link (ถ้ามี, ยังไม่ใช้งานจริง)"
            style={{ minWidth: 240 }}
            value={newUser.ms365LinkedEmail}
            onChange={(e) => setNewUser({ ...newUser, ms365LinkedEmail: e.target.value })}
          />
          <button
            onClick={handleCreate}
            disabled={creating || !newUser.email.trim() || newUser.password.trim().length < 8}
          >
            {creating ? 'กำลังเพิ่ม...' : '+ เพิ่มผู้ใช้'}
          </button>
        </div>
      </div>

      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
        <thead>
          <tr style={{ textAlign: 'left', borderBottom: '2px solid #ccc' }}>
            <th style={{ padding: '6px 8px' }}>Email</th>
            <th style={{ padding: '6px 8px' }}>ชื่อที่แสดง</th>
            <th style={{ padding: '6px 8px' }}>Role</th>
            <th style={{ padding: '6px 8px' }}>Login methods</th>
            <th style={{ padding: '6px 8px' }}>MS365 linked</th>
            <th style={{ padding: '6px 8px' }}>สถานะ</th>
            <th style={{ padding: '6px 8px' }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const isEditing = editingId === u.id;
            const locked = !!u.lockedUntil && new Date(u.lockedUntil) > new Date();
            return (
              <tr key={u.id} style={{ borderBottom: '1px solid #eee', verticalAlign: 'top' }}>
                <td style={{ padding: '6px 8px' }}>{u.email}</td>
                <td style={{ padding: '6px 8px' }}>
                  {isEditing ? (
                    <input
                      value={editDraft?.displayName ?? ''}
                      onChange={(e) =>
                        setEditDraft((d) => (d ? { ...d, displayName: e.target.value } : d))
                      }
                    />
                  ) : (
                    u.displayName ?? '-'
                  )}
                </td>
                <td style={{ padding: '6px 8px' }}>
                  {isEditing ? (
                    <select
                      value={editDraft?.role ?? u.role}
                      onChange={(e) =>
                        setEditDraft((d) =>
                          d ? { ...d, role: e.target.value as 'ADMIN' | 'STAFF' } : d,
                        )
                      }
                    >
                      <option value="STAFF">STAFF</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  ) : (
                    u.role
                  )}
                </td>
                <td style={{ padding: '6px 8px' }}>
                  {isEditing ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <label>
                        <input
                          type="checkbox"
                          checked={editDraft?.localLoginEnabled ?? true}
                          onChange={(e) =>
                            setEditDraft((d) =>
                              d ? { ...d, localLoginEnabled: e.target.checked } : d,
                            )
                          }
                        />{' '}
                        Local login
                      </label>
                      <label title="ยังไม่เปิดใช้งานจริงในเวอร์ชันนี้ (รอการอนุมัติเชื่อมต่อ MS365)">
                        <input
                          type="checkbox"
                          checked={editDraft?.ms365LoginEnabled ?? false}
                          onChange={(e) =>
                            setEditDraft((d) =>
                              d ? { ...d, ms365LoginEnabled: e.target.checked } : d,
                            )
                          }
                        />{' '}
                        MS365 login (เตรียมไว้)
                      </label>
                    </div>
                  ) : (
                    <>
                      <LoginBadge enabled={u.localLoginEnabled} label="Local" />
                      <LoginBadge enabled={u.ms365LoginEnabled} label="MS365" />
                    </>
                  )}
                </td>
                <td style={{ padding: '6px 8px' }}>
                  {isEditing ? (
                    <input
                      placeholder="ms365 email"
                      value={editDraft?.ms365LinkedEmail ?? ''}
                      onChange={(e) =>
                        setEditDraft((d) => (d ? { ...d, ms365LinkedEmail: e.target.value } : d))
                      }
                    />
                  ) : (
                    u.ms365LinkedEmail ?? '-'
                  )}
                </td>
                <td style={{ padding: '6px 8px' }}>
                  {locked ? (
                    <span style={{ color: '#991b1b' }}>ล็อกจนถึง {new Date(u.lockedUntil!).toLocaleString()}</span>
                  ) : (
                    <span style={{ color: '#166534' }}>ปกติ</span>
                  )}
                </td>
                <td style={{ padding: '6px 8px' }}>
                  {isEditing ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button onClick={() => saveEdit(u.id)} disabled={busyId === u.id}>
                        บันทึก
                      </button>
                      <button
                        onClick={() => {
                          setEditingId(null);
                          setEditDraft(null);
                        }}
                      >
                        ยกเลิก
                      </button>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button onClick={() => startEdit(u)}>แก้ไข</button>
                      <button onClick={() => handleResetPassword(u.id, u.email)} disabled={busyId === u.id}>
                        ตั้งรหัสผ่านใหม่
                      </button>
                      {locked && (
                        <button onClick={() => handleUnlock(u.id)} disabled={busyId === u.id}>
                          ปลดล็อก
                        </button>
                      )}
                      <button onClick={() => handleDelete(u)} disabled={busyId === u.id}>
                        ลบ
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
          {users.length === 0 && !loading && (
            <tr>
              <td colSpan={7} style={{ padding: 16, textAlign: 'center', color: '#666' }}>
                ไม่มีข้อมูล
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
