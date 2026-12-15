import { useEffect, useRef, useState } from 'react';
import { fetchTargets, pickTarget, rememberTarget, type Target } from '../api/targets';
import {
  createScript,
  deleteScript,
  getScriptJob,
  listScriptJobs,
  listScripts,
  runScript,
  updateScript,
  type ScriptDef,
  type ScriptInput,
  type ScriptJob,
  type ScriptJobSummary,
} from '../api/scripts';
import type { Access } from '../api/services';
import { promptCmTicket } from '../utils/cmTicket';
import ServiceConfigEditor from './ServiceConfigEditor';

type Form = { id: number | null; label: string; description: string; scriptPath: string; workingDir: string; useSudo: boolean; timeoutMin: string };
const EMPTY: Form = { id: null, label: '', description: '', scriptPath: '', workingDir: '', useSudo: false, timeoutMin: '30' };
const fmt = (t?: string | null) => (t ? new Date(t).toLocaleString('th-TH') : '-');
const who = (u?: ScriptJobSummary['user']) => u?.centralUsername || u?.displayName || u?.email || '-';

// Scripts: รัน script ที่ admin ลงทะเบียนไว้ (ไม่รับ parameter) แบบ job · ดู log ระหว่างรัน + ประวัติ
export default function ScriptRunnerView({ isAdmin }: { isAdmin: boolean }) {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [items, setItems] = useState<ScriptDef[]>([]);
  const [access, setAccess] = useState<Access | null>(null);
  const [error, setError] = useState('');
  const [job, setJob] = useState<ScriptJob | null>(null);
  const [history, setHistory] = useState<{ script: ScriptDef; jobs: ScriptJobSummary[] } | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<ScriptDef | null>(null);
  const poll = useRef<number | null>(null);
  const logRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    fetchTargets()
      .then((t) => {
        setTargets(t);
        if (t.length) setTargetId(pickTarget(t));
      })
      .catch((e) => setError(e.message));
    return () => stopPoll();
  }, []);
  useEffect(() => {
    if (targetId !== null) load();
    setJob(null);
    setHistory(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [job?.log]);

  function stopPoll() {
    if (poll.current) window.clearInterval(poll.current);
    poll.current = null;
  }

  async function load() {
    if (targetId === null) return;
    try {
      const r = await listScripts(targetId);
      setItems(r.items);
      setAccess(r.access);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function watch(jobId: number) {
    stopPoll();
    const tick = async () => {
      try {
        const j = await getScriptJob(jobId);
        setJob(j);
        if (j.status !== 'running') {
          stopPoll();
          load();
        }
      } catch (e) {
        stopPoll();
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    tick();
    poll.current = window.setInterval(tick, 1500);
  }

  async function run(s: ScriptDef) {
    const cmTicket = promptCmTicket(`รัน script "${s.label}" (${s.scriptPath}) บน ${targets.find((t) => t.id === targetId)?.name}`);
    if (!cmTicket) return;
    setError('');
    try {
      const { jobId } = await runScript(s.id, cmTicket);
      setHistory(null);
      watch(jobId);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function showHistory(s: ScriptDef) {
    try {
      setHistory({ script: s, jobs: await listScriptJobs(s.id) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function edit(s?: ScriptDef) {
    setForm(
      s
        ? {
            id: s.id,
            label: s.label,
            description: s.description ?? '',
            scriptPath: s.scriptPath,
            workingDir: s.workingDir ?? '',
            useSudo: s.useSudo,
            timeoutMin: String(s.timeoutMin),
          }
        : { ...EMPTY },
    );
  }

  async function save() {
    if (!form || targetId === null) return;
    setSaving(true);
    setError('');
    const data: Partial<ScriptInput> = {
      label: form.label.trim(),
      description: form.description,
      scriptPath: form.scriptPath.trim(),
      workingDir: form.workingDir.trim(),
      useSudo: form.useSudo,
      timeoutMin: Number(form.timeoutMin) || 30,
    };
    try {
      if (form.id) await updateScript(form.id, data);
      else await createScript(targetId, data);
      setForm(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove(s: ScriptDef) {
    if (!window.confirm(`ลบ script "${s.label}" ออกจากรายการ? (ไฟล์บนเครื่องไม่ถูกลบ · ประวัติการรันและรายการไฟล์ config ถูกลบด้วย)`)) return;
    try {
      await deleteScript(s.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const target = targets.find((t) => t.id === targetId);
  const disabled = !access?.ok;
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => (f ? { ...f, [k]: e.target.value } : f));

  return (
    <div className="card dm-view">
      <h2>Scripts</h2>
      <div className="dm-bar">
        <select value={targetId ?? ''} onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
        <button onClick={load}>รีเฟรช</button>
        {isAdmin && targetId !== null && <button onClick={() => edit()}>+ เพิ่ม script</button>}
      </div>
      {access && !access.ok && <p className="dm-err">{access.reason}</p>}
      {error && <p className="dm-err">{error}</p>}

      {form && (
        <div className="dm-box">
          <b>{form.id ? `แก้ script "${form.label}"` : `เพิ่ม script บน ${target?.name}`}</b>
          <div className="dm-form">
            <label>
              ชื่อ script *
              <input value={form.label} onChange={set('label')} autoComplete="off" />
            </label>
            <label className="wide">
              คำอธิบาย (ทำอะไร / กระทบอะไร)
              <input value={form.description} onChange={set('description')} autoComplete="off" />
            </label>
            <label className="wide">
              Script path * (absolute path บนเครื่อง)
              <input className="mono" value={form.scriptPath} onChange={set('scriptPath')} placeholder="/opt/app/clear_cache.sh" autoComplete="off" />
            </label>
            <label className="wide">
              Working directory
              <input className="mono" value={form.workingDir} onChange={set('workingDir')} placeholder="/opt/app" autoComplete="off" />
            </label>
            <label>
              Timeout (นาที)
              <input type="number" min={1} max={720} value={form.timeoutMin} onChange={set('timeoutMin')} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={form.useSudo} onChange={(e) => setForm({ ...form, useSudo: e.target.checked })} />
              ใช้ sudo
            </label>
          </div>
          <div className="dm-acts">
            <button onClick={save} disabled={saving}>
              {saving ? 'กำลังบันทึก...' : 'บันทึก'}
            </button>
            <button onClick={() => setForm(null)}>ยกเลิก</button>
          </div>
        </div>
      )}

      <table className="dm-table">
        <thead>
          <tr>
            <th>Script</th>
            <th>รันล่าสุด</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {items.map((s) => (
            <tr key={s.id}>
              <td>
                <b>{s.label}</b>
                {s.useSudo && <span className="dm-badge" style={{ marginLeft: 6 }}>sudo</span>}
                <div className="dm-mono">
                  {s.workingDir ? `cd ${s.workingDir} && ` : ''}
                  {s.scriptPath}
                </div>
                {s.description && <div className="dm-note">{s.description}</div>}
              </td>
              <td>
                {s.running ? (
                  <span className="dm-badge busy">running</span>
                ) : s.lastJob ? (
                  <>
                    <span className={`dm-badge ${s.lastJob.status}`}>{s.lastJob.status}</span>{' '}
                    <span className="dm-note">{fmt(s.lastJob.startedAt)}</span>
                  </>
                ) : (
                  <span className="dm-note">ยังไม่เคยรัน</span>
                )}
              </td>
              <td>
                <div className="dm-acts">
                  <button disabled={disabled || s.running} title={access?.reason ?? ''} onClick={() => run(s)}>
                    Run
                  </button>
                  {s.lastJob && <button onClick={() => watch(s.lastJob!.id)}>ดู log</button>}
                  <button onClick={() => showHistory(s)}>ประวัติ</button>
                  {(s.configFiles > 0 || isAdmin) && <button onClick={() => setConfig(s)}>Config{s.configFiles ? ` (${s.configFiles})` : ''}</button>}
                  {isAdmin && <button onClick={() => edit(s)}>แก้</button>}
                  {isAdmin && <button onClick={() => remove(s)}>ลบ</button>}
                </div>
              </td>
            </tr>
          ))}
          {!items.length && (
            <tr>
              <td colSpan={3} className="dm-note" style={{ padding: 16 }}>
                ยังไม่มี script ของเครื่องนี้{isAdmin ? '' : ' (ให้ admin เพิ่ม)'}
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {job && (
        <div className="dm-box">
          <div className="dm-bar" style={{ marginBottom: 0 }}>
            <b>
              job #{job.id} · {job.script.label}
            </b>
            <span className={`dm-badge ${job.status === 'running' ? 'busy' : job.status}`}>{job.status}</span>
            {job.exitCode !== null && <span className="dm-note">exit {job.exitCode}</span>}
            <span className="dm-note">
              {who(job.user)} · CM {job.cmTicket} · {fmt(job.startedAt)}
              {job.finishedAt ? ` - ${fmt(job.finishedAt)}` : ''}
            </span>
            <button
              style={{ marginLeft: 'auto' }}
              onClick={() => {
                stopPoll();
                setJob(null);
              }}
            >
              ปิด
            </button>
          </div>
          <pre className="dm-pre" ref={logRef}>
            {job.log || (job.status === 'running' ? 'กำลังรัน...' : '(ไม่มี output)')}
          </pre>
        </div>
      )}

      {history && (
        <div className="dm-box">
          <div className="dm-bar" style={{ marginBottom: 6 }}>
            <b>ประวัติการรัน · {history.script.label}</b>
            <button style={{ marginLeft: 'auto' }} onClick={() => setHistory(null)}>
              ปิด
            </button>
          </div>
          <table className="dm-table">
            <thead>
              <tr>
                <th>job</th>
                <th>ผล</th>
                <th>ผู้สั่ง</th>
                <th>CM ticket</th>
                <th>เริ่ม</th>
                <th>จบ</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {history.jobs.map((j) => (
                <tr key={j.id}>
                  <td>#{j.id}</td>
                  <td>
                    <span className={`dm-badge ${j.status === 'running' ? 'busy' : j.status}`}>{j.status}</span>
                    {j.exitCode !== null && <span className="dm-note"> exit {j.exitCode}</span>}
                  </td>
                  <td>{who(j.user)}</td>
                  <td>{j.cmTicket}</td>
                  <td className="dm-note">{fmt(j.startedAt)}</td>
                  <td className="dm-note">{fmt(j.finishedAt)}</td>
                  <td>
                    <button onClick={() => watch(j.id)}>ดู log</button>
                  </td>
                </tr>
              ))}
              {!history.jobs.length && (
                <tr>
                  <td colSpan={7} className="dm-note">
                    ยังไม่เคยรัน
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {config && targetId !== null && (
        <ServiceConfigEditor
          targetId={targetId}
          serviceName={config.configKey}
          title={`script "${config.label}"`}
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
