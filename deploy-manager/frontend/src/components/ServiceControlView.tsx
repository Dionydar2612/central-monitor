import { useEffect, useState } from 'react';
import { fetchTargets, pickTarget, rememberTarget, type Target } from '../api/targets';
import {
  createService,
  deleteService,
  listServices,
  serviceAction,
  serviceStatus,
  updateService,
  type Access,
  type ManagedService,
  type ServiceActionResult,
  type ServiceInput,
  type ServiceStatus,
} from '../api/services';
import { promptCmTicket } from '../utils/cmTicket';
import ServiceConfigEditor from './ServiceConfigEditor';

type Form = { id: number | null } & Record<keyof ServiceInput, string | boolean>;
const EMPTY: Form = {
  id: null,
  name: '',
  description: '',
  startCommand: '',
  stopCommand: '',
  restartCommand: '',
  statusCommand: '',
  useSudo: false,
  timeoutSec: '60',
};
const EXAMPLES: [string, string, string][] = [
  ['systemd', 'systemctl start nginx', 'systemctl is-active --quiet nginx'],
  ['pm2', 'pm2 start web-api', 'pm2 describe web-api'],
  ['docker', 'docker start redis', "docker inspect -f '{{.State.Running}}' redis | grep -q true"],
];

const fmt = (t?: string | null) => (t ? new Date(t).toLocaleString('th-TH') : '-');

// Services: start / stop / restart ตามคำสั่งที่ admin ตั้งไว้ (systemd / pm2 / docker / script ใดก็ได้)
export default function ServiceControlView({ isAdmin }: { isAdmin: boolean }) {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [items, setItems] = useState<ManagedService[]>([]);
  const [access, setAccess] = useState<Access | null>(null);
  const [status, setStatus] = useState<Record<number, ServiceStatus>>({});
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ServiceActionResult | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<ManagedService | null>(null);

  useEffect(() => {
    fetchTargets()
      .then((t) => {
        setTargets(t);
        if (t.length) setTargetId(pickTarget(t));
      })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => {
    if (targetId !== null) load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);

  async function load(withStatus = false) {
    if (targetId === null) return;
    setError('');
    try {
      const r = await listServices(targetId);
      setItems(r.items);
      setAccess(r.access);
      if (withStatus) checkStatus(r.items.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function checkStatus(count = items.length) {
    if (targetId === null || !count) return;
    setChecking(true);
    try {
      const rows = await serviceStatus(targetId);
      setStatus(Object.fromEntries(rows.map((r) => [r.id, r])));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setChecking(false);
    }
  }

  async function act(s: ManagedService, action: 'start' | 'stop' | 'restart') {
    const cmTicket = promptCmTicket(`${action} service "${s.name}" บน ${targets.find((t) => t.id === targetId)?.name}`);
    if (!cmTicket) return;
    setBusy(s.id);
    setError('');
    setResult(null);
    try {
      const r = await serviceAction(s.id, action, cmTicket);
      setResult(r);
      setStatus((old) => ({ ...old, [s.id]: r.status }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  function edit(s?: ManagedService) {
    setForm(
      s
        ? {
            id: s.id,
            name: s.name,
            description: s.description ?? '',
            startCommand: s.startCommand ?? '',
            stopCommand: s.stopCommand ?? '',
            restartCommand: s.restartCommand ?? '',
            statusCommand: s.statusCommand ?? '',
            useSudo: s.useSudo,
            timeoutSec: String(s.timeoutSec),
          }
        : { ...EMPTY },
    );
  }

  async function save() {
    if (!form || targetId === null) return;
    setSaving(true);
    setError('');
    const data: Partial<ServiceInput> = {
      name: String(form.name).trim(),
      description: String(form.description),
      startCommand: String(form.startCommand),
      stopCommand: String(form.stopCommand),
      restartCommand: String(form.restartCommand),
      statusCommand: String(form.statusCommand),
      useSudo: !!form.useSudo,
      timeoutSec: Number(form.timeoutSec) || 60,
    };
    try {
      if (form.id) await updateService(form.id, data);
      else await createService(targetId, data);
      setForm(null);
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove(s: ManagedService) {
    if (!window.confirm(`ลบ service "${s.name}" ออกจากเครื่องนี้? (ไม่แตะโปรแกรมบนเครื่อง · รายการไฟล์ config ของ service นี้ถูกลบด้วย)`)) return;
    try {
      await deleteService(s.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const target = targets.find((t) => t.id === targetId);
  const disabled = !access?.ok;
  const field = (k: keyof ServiceInput, label: string, mono = false, wide = false) => (
    <label className={wide ? 'wide' : ''}>
      {label}
      <input
        className={mono ? 'mono' : ''}
        value={String(form?.[k] ?? '')}
        onChange={(e) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f))}
        autoComplete="off"
      />
    </label>
  );

  return (
    <div className="card dm-view">
      <h2>Services</h2>
      <div className="dm-bar">
        <select value={targetId ?? ''} onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
        <button onClick={() => checkStatus()} disabled={checking || !items.length || disabled}>
          {checking ? 'กำลังเช็ก...' : 'เช็กสถานะ'}
        </button>
        {isAdmin && targetId !== null && <button onClick={() => edit()}>+ เพิ่ม service</button>}
      </div>
      {access && !access.ok && <p className="dm-err">{access.reason}</p>}
      {error && <p className="dm-err">{error}</p>}

      {form && (
        <div className="dm-box">
          <b>{form.id ? `แก้ service "${form.name}"` : `เพิ่ม service บน ${target?.name}`}</b>
          <div className="dm-form">
            {field('name', 'ชื่อ service *')}
            {field('description', 'คำอธิบาย (Staff เห็น)', false, true)}
            {field('startCommand', 'คำสั่ง start', true, true)}
            {field('stopCommand', 'คำสั่ง stop', true, true)}
            {field('restartCommand', 'คำสั่ง restart', true, true)}
            {field('statusCommand', 'คำสั่ง status (exit 0 = running)', true, true)}
            <label>
              Timeout (วินาที)
              <input
                type="number"
                min={5}
                max={3600}
                value={String(form.timeoutSec)}
                onChange={(e) => setForm({ ...form, timeoutSec: e.target.value })}
              />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={!!form.useSudo} onChange={(e) => setForm({ ...form, useSudo: e.target.checked })} />
              ใช้ sudo (ตาม sudo ที่ผู้สั่งตั้งไว้กับ key ของเครื่องนี้)
            </label>
          </div>
          <div className="dm-note">
            เติมคำสั่งตัวอย่าง:{' '}
            {EXAMPLES.map(([k, start, st]) => (
              <button
                key={k}
                type="button"
                className="linkbtn"
                onClick={() => setForm({ ...form, startCommand: start, statusCommand: st })}
                style={{ background: 'none', border: 0, color: 'var(--blue)', cursor: 'pointer' }}
              >
                {k}
              </button>
            ))}
          </div>
          <div className="dm-acts" style={{ marginTop: 10 }}>
            <button onClick={save} disabled={saving}>
              {saving ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
            <button onClick={() => setForm(null)}>ยกเลิก</button>
          </div>
        </div>
      )}

      {result && (
        <div className="dm-box">
          <div className={result.ok ? 'dm-ok' : 'dm-err'} style={{ margin: 0 }}>
            {result.action} "{result.service}": {result.ok ? 'สำเร็จ' : 'ล้มเหลว'} (exit {String(result.exitCode)}) · สถานะตอนนี้{' '}
            <span className={`dm-badge ${result.status.status}`}>{result.status.status}</span>
          </div>
          {result.stdout && <pre className="dm-pre">{result.stdout}</pre>}
          {result.stderr && <pre className="dm-pre">{result.stderr}</pre>}
          <button onClick={() => setResult(null)}>ปิด</button>
        </div>
      )}

      <table className="dm-table">
        <thead>
          <tr>
            <th>Service</th>
            <th>สถานะ</th>
            <th>เช็กล่าสุด</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => {
            const st = status[s.id];
            return (
              <tr key={s.id}>
                <td>
                  <b>{s.name}</b>
                  {s.useSudo && <span className="dm-badge" style={{ marginLeft: 6 }}>sudo</span>}
                  {s.description && <div className="dm-note">{s.description}</div>}
                </td>
                <td>
                  {busy === s.id ? (
                    <span className="dm-badge busy">กำลังทำงาน</span>
                  ) : (
                    <span className={`dm-badge ${st?.status ?? 'unknown'}`} title={st?.message ?? ''}>
                      {st?.status ?? (checking ? '...' : 'unknown')}
                    </span>
                  )}
                  {st?.status === 'unknown' && st.message && <div className="dm-note">{st.message}</div>}
                </td>
                <td className="dm-note">{fmt(st?.checkedAt)}</td>
                <td>
                  <div className="dm-acts">
                    {s.startCommand && (
                      <button disabled={disabled || busy !== null} title={access?.reason ?? s.startCommand} onClick={() => act(s, 'start')}>
                        Start
                      </button>
                    )}
                    {s.stopCommand && (
                      <button disabled={disabled || busy !== null} title={access?.reason ?? s.stopCommand} onClick={() => act(s, 'stop')}>
                        Stop
                      </button>
                    )}
                    {s.restartCommand && (
                      <button disabled={disabled || busy !== null} title={access?.reason ?? s.restartCommand} onClick={() => act(s, 'restart')}>
                        Restart
                      </button>
                    )}
                    {(s.configFiles > 0 || isAdmin) && <button onClick={() => setConfig(s)}>Config{s.configFiles ? ` (${s.configFiles})` : ''}</button>}
                    {isAdmin && <button onClick={() => edit(s)}>แก้</button>}
                    {isAdmin && <button onClick={() => remove(s)}>ลบ</button>}
                  </div>
                </td>
              </tr>
            );
          })}
          {!items.length && (
            <tr>
              <td colSpan={4} className="dm-note" style={{ padding: 16 }}>
                ยังไม่มี service ของเครื่องนี้{isAdmin ? '' : ' (ให้ admin เพิ่ม)'}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {config && targetId !== null && (
        <ServiceConfigEditor
          targetId={targetId}
          serviceName={config.configKey}
          title={`service "${config.name}"`}
          canManage={isAdmin}
          onClose={() => {
            setConfig(null);
            load();
          }}
        />
      )}
    </div>
  );
}
