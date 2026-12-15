import { pickTarget, rememberTarget } from '../api/targets';
import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import {
  addConfigFile,
  importFromCompose,
  listServiceConfigsForTarget,
  removeConfigFile,
  type ServiceConfigData,
} from '../api/serviceConfigs';
import { listServices, type ManagedService } from '../api/services';
import { listScripts, type ScriptDef } from '../api/scripts';
import { managedKey, ownerKind, scriptKey } from '../utils/configKeys';

interface Target {
  id: number;
  name: string;
  host: string;
  composeFilePath?: string | null;
  source?: string;
}

// ดึงอัตโนมัติครั้งเดียวต่อเครื่อง (ต่อการเปิดหน้า) เมื่อยังไม่มีรายการ
const autoImported = new Set<number>();

function ConfigFileSettings() {
  const [targets, setTargets] = useState<Target[]>([]);
  const [targetId, setTargetId] = useState<number | null>(null);
  const [configs, setConfigs] = useState<ServiceConfigData[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [newServiceName, setNewServiceName] = useState('');
  // ไฟล์ config ของ: compose service (พิมพ์ชื่อ) / Service / Script (เลือกจากรายการ)
  const [newKind, setNewKind] = useState<'compose' | 'service' | 'script'>('compose');
  const [services, setServices] = useState<ManagedService[]>([]);
  const [scripts, setScripts] = useState<ScriptDef[]>([]);
  const [newLabel, setNewLabel] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [note, setNote] = useState('');
  const [importing, setImporting] = useState(false);
  const target = targets.find((t) => t.id === targetId);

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
      const data = await listServiceConfigsForTarget(targetId);
      setConfigs(data);
      // ไม่มีสิทธิ์หน้า Services / Scripts = เลือกได้แค่ compose service
      listServices(targetId).then((r) => setServices(r.items)).catch(() => setServices([]));
      listScripts(targetId).then((r) => setScripts(r.items)).catch(() => setScripts([]));
      const t = targets.find((x) => x.id === targetId);
      if (!data.length && t?.composeFilePath && !autoImported.has(targetId)) {
        autoImported.add(targetId);
        await handleImport();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  // เครื่อง + compose จาก Central / หน้า Hosts -> service + ไฟล์ config (compose, env_file, ไฟล์ที่ bind mount)
  async function handleImport() {
    if (targetId === null) return;
    setImporting(true);
    setError('');
    setNote('');
    try {
      const r = await importFromCompose(targetId);
      setNote(`ดึงจาก ${r.compose}: ${r.services} service · เพิ่ม ${r.added} ไฟล์`);
      setConfigs(await listServiceConfigsForTarget(targetId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  }

  async function handleAddFile(serviceName: string, label: string, filePath: string) {
    if (targetId === null || !serviceName || !label || !filePath) return;
    setError('');
    try {
      await addConfigFile(targetId, serviceName, label, filePath);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleRemoveFile(serviceName: string, label: string) {
    if (targetId === null) return;
    if (!window.confirm(`ลบ "${label}" ออกจากรายการที่แก้ไขได้ของ ${ownerName(serviceName)}?`)) return;
    setError('');
    try {
      await removeConfigFile(targetId, serviceName, label);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // ชื่อที่แสดง: compose service / Service "x" / Script "y"
  function ownerName(key: string) {
    const k = ownerKind(key);
    const id = Number(key.split(':')[1]);
    if (k === 'service') return `Service "${services.find((x) => x.id === id)?.name ?? `#${id}`}"`;
    if (k === 'script') return `Script "${scripts.find((x) => x.id === id)?.label ?? `#${id}`}"`;
    return key;
  }

  return (
    <div className="card dm-view">
      <h2>Config Files</h2>

      <div style={{ display: 'flex', gap: 12, marginBottom: 20, alignItems: 'center' }}>
        <select value={targetId ?? ''} onChange={(e) => setTargetId(rememberTarget(Number(e.target.value)))}>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.host})
            </option>
          ))}
        </select>
        <button onClick={refresh} disabled={loading}>
          {loading ? 'กำลังโหลด...' : 'รีเฟรช'}
        </button>
        <button onClick={handleImport} disabled={importing || !target?.composeFilePath} title={target?.composeFilePath || 'เลือก compose ในหน้า Hosts ก่อน'}>
          {importing ? 'กำลังดึง...' : 'ดึงจาก compose'}
        </button>
        {target && (
          <small style={{ color: 'var(--mut)' }}>
            {target.source === 'central' ? 'เครื่องจาก Central Monitor' : 'เพิ่มเอง'} · compose: {target.composeFilePath || '-'}
          </small>
        )}
      </div>

      {error && <div style={{ color: '#e5484d', marginBottom: 12 }}>{error}</div>}
      {note && <div style={{ color: '#0a9a60', marginBottom: 12 }}>{note}</div>}

      {configs.map((config) => (
        <div key={config.id} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 16, marginBottom: 16 }}>
          <strong>{ownerName(config.serviceName)}</strong>
          {ownerKind(config.serviceName) === 'compose' && <span className="dm-badge" style={{ marginLeft: 6 }}>compose</span>}
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 8 }}>
            <thead>
              <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--line)' }}>
                <th style={{ padding: 6 }}>Label (tab)</th>
                <th style={{ padding: 6 }}>File path</th>
                <th style={{ padding: 6 }}></th>
              </tr>
            </thead>
            <tbody>
              {config.files.map((f) => (
                <tr key={f.label} style={{ borderBottom: '1px solid var(--line)' }}>
                  <td style={{ padding: 6 }}>{f.label}</td>
                  <td style={{ padding: 6, fontFamily: 'monospace', fontSize: 13 }}>{f.filePath}</td>
                  <td style={{ padding: 6 }}>
                    <button onClick={() => handleRemoveFile(config.serviceName, f.label)}>ลบ</button>
                  </td>
                </tr>
              ))}
              {config.files.length === 0 && (
                <tr>
                  <td colSpan={3} style={{ padding: 6, color: 'var(--mut)' }}>
                    ยังไม่มีไฟล์
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <AddFileRow serviceName={config.serviceName} onAdd={handleAddFile} />
        </div>
      ))}

      <div style={{ border: '1px dashed var(--soft)', borderRadius: 6, padding: 16 }}>
        <strong>เพิ่มไฟล์ config ให้</strong>
        <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
          <select
            value={newKind}
            onChange={(e) => {
              setNewKind(e.target.value as 'compose' | 'service' | 'script');
              setNewServiceName('');
            }}
          >
            <option value="compose">Compose service</option>
            <option value="service" disabled={!services.length}>
              Service (เมนู Services)
            </option>
            <option value="script" disabled={!scripts.length}>
              Script (เมนู Scripts)
            </option>
          </select>
          {newKind === 'compose' ? (
            <input
              placeholder="ชื่อ service (เช่น tqinsight_web_be)"
              value={newServiceName}
              onChange={(e) => setNewServiceName(e.target.value)}
            />
          ) : (
            <select value={newServiceName} onChange={(e) => setNewServiceName(e.target.value)}>
              <option value="">— เลือก —</option>
              {newKind === 'service'
                ? services.map((x) => (
                    <option key={x.id} value={managedKey(x.id)}>
                      {x.name}
                    </option>
                  ))
                : scripts.map((x) => (
                    <option key={x.id} value={scriptKey(x.id)}>
                      {x.label}
                    </option>
                  ))}
            </select>
          )}
          <input placeholder="Label (เช่น .env)" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
          <input
            placeholder="File path เต็ม (เช่น /opt/app/tqinsight_web_be/.env)"
            style={{ minWidth: 280 }}
            value={newFilePath}
            onChange={(e) => setNewFilePath(e.target.value)}
          />
          <button
            onClick={async () => {
              await handleAddFile(newServiceName, newLabel, newFilePath);
              setNewServiceName('');
              setNewLabel('');
              setNewFilePath('');
            }}
          >
            เพิ่ม
          </button>
        </div>
      </div>
    </div>
  );
}

function AddFileRow({
  serviceName,
  onAdd,
}: {
  serviceName: string;
  onAdd: (serviceName: string, label: string, filePath: string) => void;
}) {
  const [label, setLabel] = useState('');
  const [filePath, setFilePath] = useState('');
  return (
    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
      <input placeholder="Label (เช่น .env)" value={label} onChange={(e) => setLabel(e.target.value)} />
      <input
        placeholder="File path เต็ม"
        style={{ minWidth: 280 }}
        value={filePath}
        onChange={(e) => setFilePath(e.target.value)}
      />
      <button
        onClick={() => {
          onAdd(serviceName, label, filePath);
          setLabel('');
          setFilePath('');
        }}
      >
        + เพิ่มไฟล์
      </button>
    </div>
  );
}

export default ConfigFileSettings;
