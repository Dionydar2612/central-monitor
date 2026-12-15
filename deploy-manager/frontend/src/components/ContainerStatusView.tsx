import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { downAll, downService, listContainers, upAll, upService, type ContainerStatus } from '../api/containers';
import { promptCmTicket } from '../utils/cmTicket';
import ServiceConfigEditor from './ServiceConfigEditor';
import ComposeFileEditor from './ComposeFileEditor';
import ContainerLogsViewer from './ContainerLogsViewer';
interface Target {
  id: number;
  name: string;
  host: string;
  composeFilePath: string | null;
}
function ContainerStatusView() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [rows, setRows] = useState<ContainerStatus[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busyService, setBusyService] = useState<string | null>(null);
  const [editingService, setEditingService] = useState<string | null>(null);
  const [editingCompose, setEditingCompose] = useState(false);
  const [viewingLogsFor, setViewingLogsFor] = useState<string | null>(null);
  const [stackBusy, setStackBusy] = useState<'up' | 'down' | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => {
    apiFetch('/targets').then((data: Target[]) => {
      setTargets(data);
      if (data.length > 0) setTargetId(pickTarget(data));
    });
  }, []);
  useEffect(() => {
    if (targetId !== null) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);
  async function refresh() {
    if (targetId === null) return;
    // เครื่องที่ไม่มี docker compose: แสดงข้อความแทน error
    if (!targets.find((t) => t.id === targetId)?.composeFilePath) {
      setRows([]);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await listContainers(targetId);
      setRows(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }
  const currentTarget = targets.find((t) => t.id === targetId) ?? null;
  async function handleUp(service: string) {
    if (targetId === null) return;
    const cmTicket = promptCmTicket(`compose up --force-recreate สำหรับ "${service}"`);
    if (!cmTicket) return;
    setBusyService(service);
    setError('');
    try {
      const result = await upService(targetId, service, cmTicket);
      if (!result.healthy) {
        setError(`"${service}" ขึ้นแล้วแต่ยัง state ไม่ปกติ (${result.row?.status ?? 'unknown'}) — ตรวจสอบ log`);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyService(null);
    }
  }
  async function handleDown(service: string) {
    if (targetId === null) return;
    const cmTicket = promptCmTicket(`compose stop สำหรับ "${service}"`);
    if (!cmTicket) return;
    setBusyService(service);
    setError('');
    try {
      await downService(targetId, service, cmTicket);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyService(null);
    }
  }
  // Up ทั้งหมด: up -d --force-recreate ทุก service
  async function handleUpAll() {
    if (targetId === null || !currentTarget) return;
    const cmTicket = promptCmTicket(`Up ทั้งหมด (docker compose up -d --force-recreate ทุก service) บน ${currentTarget.name}`);
    if (!cmTicket) return;
    setStackBusy('up');
    setError('');
    setNote('');
    try {
      const r = await upAll(targetId, cmTicket);
      const bad = r.unhealthy.map((u) => `${u.service} (${u.state} ${u.status})`).join(', ');
      if (bad) setError(`Up ทั้งหมดแล้ว running ${r.running}/${r.total} · ไม่ปกติ: ${bad}`);
      else setNote(`Up ทั้งหมดแล้ว running ${r.running}/${r.total}`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStackBusy(null);
    }
  }
  // Down ทั้งหมด: docker compose down (ต้องพิมพ์ชื่อเครื่องให้ตรง)
  async function handleDownAll() {
    if (targetId === null || !currentTarget) return;
    const typed = window.prompt(
      `Down ทั้งหมด = docker compose down บน ${currentTarget.name}\nหยุดและลบ container + network ของ stack (volume ยังอยู่) ต้องกด Up ทั้งหมดเพื่อเริ่มใหม่\n\nพิมพ์ชื่อเครื่อง "${currentTarget.name}" เพื่อยืนยัน:`,
    );
    if (typed === null) return;
    if (typed.trim() !== currentTarget.name) {
      window.alert('ชื่อเครื่องไม่ตรง - ยกเลิก');
      return;
    }
    const cmTicket = promptCmTicket(`Down ทั้งหมดบน ${currentTarget.name}`);
    if (!cmTicket) return;
    setStackBusy('down');
    setError('');
    setNote('');
    try {
      const r = await downAll(targetId, cmTicket, typed.trim());
      setNote(`Down ทั้งหมดแล้ว: ${r.removed.join(', ') || '(ไม่มี container)'}`);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStackBusy(null);
    }
  }
  const noCompose = !!currentTarget && !currentTarget.composeFilePath;
  const filteredRows = rows.filter((r) => r.service.toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="card dm-view">
      <h2>Container Status</h2>
      <div style={{ display: 'flex', gap: 12, marginBottom: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <select
          value={targetId ?? ''}
          onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}
        >
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
        <input
          placeholder="ค้นหา service..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button onClick={refresh} disabled={loading}>
          {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
        </button>
        <button onClick={() => setEditingCompose(true)} disabled={targetId === null || noCompose}>
          Edit docker-compose.yml
        </button>
        <button onClick={handleUpAll} disabled={noCompose || stackBusy !== null || busyService !== null}>
          {stackBusy === 'up' ? 'กำลัง Up ทั้งหมด...' : 'Up ทั้งหมด'}
        </button>
        <button onClick={handleDownAll} disabled={noCompose || stackBusy !== null || busyService !== null}>
          {stackBusy === 'down' ? 'กำลัง Down ทั้งหมด...' : 'Down ทั้งหมด'}
        </button>
      </div>
      {noCompose && (
        <div className="dm-note" style={{ marginBottom: 12 }}>
          เครื่องนี้ไม่ได้ตั้งค่า docker compose
        </div>
      )}
      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}
      {note && <div style={{ color: '#0a9a60', marginBottom: 12 }}>{note}</div>}
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--line)', textAlign: 'left' }}>
            <th style={{ padding: 8 }}>Service</th>
            <th style={{ padding: 8 }}>State</th>
            <th style={{ padding: 8 }}>Status</th>
            <th style={{ padding: 8 }}>Image</th>
            <th style={{ padding: 8 }}>Ports</th>
            <th style={{ padding: 8 }}>Actions</th>
          </tr>
        </thead>
        <tbody>
          {filteredRows.map((row) => (
            <tr key={row.service} style={{ borderBottom: '1px solid var(--line)' }}>
              <td style={{ padding: 8 }}>{row.service}</td>
              <td style={{ padding: 8 }}>{row.state}</td>
              <td style={{ padding: 8 }}>{row.status}</td>
              <td style={{ padding: 8 }}>{row.image}</td>
              <td style={{ padding: 8 }}>{row.ports}</td>
              <td style={{ padding: 8, display: 'flex', gap: 6 }}>
                <button disabled={busyService === row.service || stackBusy !== null} onClick={() => handleUp(row.service)}>
                  Up
                </button>
                <button disabled={busyService === row.service || stackBusy !== null} onClick={() => handleDown(row.service)}>
                  Down
                </button>
                <button onClick={() => setEditingService(row.service)}>Edit Config</button>
                <button onClick={() => setViewingLogsFor(row.service)}>Logs</button>
              </td>
            </tr>
          ))}
          {filteredRows.length === 0 && !loading && !noCompose && (
            <tr>
              <td colSpan={6} style={{ padding: 16, color: 'var(--mut)' }}>
                ไม่มี service ตรงกับที่ค้นหา
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {editingService && targetId !== null && (
        <ServiceConfigEditor
          targetId={targetId}
          serviceName={editingService}
          onClose={() => setEditingService(null)}
        />
      )}
      {editingCompose && targetId !== null && currentTarget && (
        <ComposeFileEditor
          targetId={targetId}
          targetName={currentTarget.name}
          onClose={() => setEditingCompose(false)}
        />
      )}
      {viewingLogsFor && targetId !== null && (
        <ContainerLogsViewer
          targetId={targetId}
          service={viewingLogsFor}
          onClose={() => setViewingLogsFor(null)}
        />
      )}
    </div>
  );
}
export default ContainerStatusView;
