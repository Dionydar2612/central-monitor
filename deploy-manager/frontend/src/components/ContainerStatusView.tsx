import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { downService, listContainers, upService, type ContainerStatus } from '../api/containers';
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
  const filteredRows = rows.filter((r) => r.service.toLowerCase().includes(search.toLowerCase()));
  const currentTarget = targets.find((t) => t.id === targetId) ?? null;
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
        <button onClick={() => setEditingCompose(true)} disabled={targetId === null}>
          Edit docker-compose.yml
        </button>
      </div>
      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}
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
                <button disabled={busyService === row.service} onClick={() => handleUp(row.service)}>
                  Up
                </button>
                <button disabled={busyService === row.service} onClick={() => handleDown(row.service)}>
                  Down
                </button>
                <button onClick={() => setEditingService(row.service)}>Edit Config</button>
                <button onClick={() => setViewingLogsFor(row.service)}>Logs</button>
              </td>
            </tr>
          ))}
          {filteredRows.length === 0 && !loading && (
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
