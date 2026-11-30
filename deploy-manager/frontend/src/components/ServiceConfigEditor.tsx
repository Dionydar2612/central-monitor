import { useEffect, useState } from 'react';
import {
  deleteBackup,
  getServiceConfig,
  listBackups,
  previewBackup,
  readFileContent,
  restoreBackup,
  writeFileContent,
  type BackupEntry,
  type ServiceConfigFile,
} from '../api/serviceConfigs';
import { promptCmTicket } from '../utils/cmTicket';
interface Props {
  targetId: number;
  serviceName: string;
  onClose: () => void;
}
function ServiceConfigEditor({ targetId, serviceName, onClose }: Props) {
  const [files, setFiles] = useState<ServiceConfigFile[]>([]);
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const [content, setContent] = useState('');
  const [loadingContent, setLoadingContent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showBackups, setShowBackups] = useState(false);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [deletingBackup, setDeletingBackup] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  useEffect(() => {
    loadFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function loadFiles() {
    try {
      const config = await getServiceConfig(targetId, serviceName);
      const list = config?.files ?? [];
      setFiles(list);
      if (list.length > 0) {
        selectTab(list[0].label);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  async function selectTab(label: string) {
    setActiveLabel(label);
    setShowBackups(false);
    setPreviewPath(null);
    setLoadingContent(true);
    setError('');
    try {
      const result = await readFileContent(targetId, serviceName, label);
      setContent(result.content);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingContent(false);
    }
  }
  async function handleSave() {
    if (!activeLabel) return;
    const cmTicket = promptCmTicket(`บันทึก config "${activeLabel}" (${serviceName})`);
    if (!cmTicket) return;
    setSaving(true);
    setError('');
    try {
      await writeFileContent(targetId, serviceName, activeLabel, content, cmTicket);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
  async function toggleBackups() {
    if (!activeLabel) return;
    if (showBackups) {
      setShowBackups(false);
      setPreviewPath(null);
      return;
    }
    setShowBackups(true);
    setLoadingBackups(true);
    setError('');
    try {
      const list = await listBackups(targetId, serviceName, activeLabel);
      setBackups(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingBackups(false);
    }
  }
  async function handlePreview(backupPath: string) {
    if (!activeLabel) return;
    if (previewPath === backupPath) {
      setPreviewPath(null);
      return;
    }
    setPreviewPath(backupPath);
    setLoadingPreview(true);
    setError('');
    try {
      const result = await previewBackup(targetId, serviceName, activeLabel, backupPath);
      setPreviewText(result.content);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingPreview(false);
    }
  }
  async function handleRestore(backupPath: string, timestamp: string) {
    if (!activeLabel) return;
    const cmTicket = promptCmTicket(`rollback "${activeLabel}" ไปที่ backup วันที่ ${timestamp}`);
    if (!cmTicket) return;
    setRestoring(backupPath);
    setError('');
    try {
      await restoreBackup(targetId, serviceName, activeLabel, backupPath, cmTicket);
      const result = await readFileContent(targetId, serviceName, activeLabel);
      setContent(result.content);
      setShowBackups(false);
      setPreviewPath(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRestoring(null);
    }
  }
  async function handleDeleteBackup(backupPath: string, timestamp: string) {
    if (!activeLabel) return;
    if (!window.confirm(`ลบ backup วันที่ ${timestamp} ทิ้งถาวร? (กู้คืนไม่ได้อีก)`)) return;
    setDeletingBackup(backupPath);
    setError('');
    try {
      await deleteBackup(targetId, serviceName, activeLabel, backupPath);
      if (previewPath === backupPath) setPreviewPath(null);
      const list = await listBackups(targetId, serviceName, activeLabel);
      setBackups(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setDeletingBackup(null);
    }
  }
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(8,14,28,.6)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
      }}
    >
      <div
        style={{
          background: 'var(--card)',
          width: 760,
          maxWidth: '90vw',
          maxHeight: '85vh',
          borderRadius: 8,
          padding: 20,
          display: 'flex',
          flexDirection: 'column',
          overflowY: 'auto',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
          <strong>Config Editor — {serviceName}</strong>
          <button style={{ marginLeft: 'auto' }} onClick={onClose}>
            ปิด
          </button>
        </div>
        {error && <div style={{ color: '#e5484d', marginBottom: 8 }}>{error}</div>}
        <div style={{ display: 'flex', gap: 4, borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
          {files.map((f) => (
            <button
              key={f.label}
              onClick={() => selectTab(f.label)}
              style={{
                padding: '6px 12px',
                border: 'none',
                borderBottom: activeLabel === f.label ? '2px solid #333' : '2px solid transparent',
                background: 'none',
                fontWeight: activeLabel === f.label ? 'bold' : 'normal',
                cursor: 'pointer',
              }}
              title={f.filePath}
            >
              {f.label}
            </button>
          ))}
        </div>
        {activeLabel ? (
          <>
            <div style={{ fontSize: 12, color: 'var(--mut)', margin: '8px 0' }}>
              {files.find((f) => f.label === activeLabel)?.filePath}
            </div>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              disabled={loadingContent}
              style={{
                flex: 1,
                minHeight: 280,
                fontFamily: 'monospace',
                fontSize: 13,
                padding: 8,
                whiteSpace: 'pre',
                background: 'var(--card)',
                color: 'var(--ink)',
              }}
            />
            <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
              <button onClick={handleSave} disabled={saving || loadingContent}>
                {saving ? 'กำลังบันทึก...' : 'บันทึก (auto-backup)'}
              </button>
              <button onClick={toggleBackups} disabled={loadingContent}>
                {showBackups ? 'ซ่อน Rollback' : 'Rollback'}
              </button>
            </div>
            {showBackups && (
              <div
                style={{
                  marginTop: 12,
                  border: '1px solid var(--line)',
                  borderRadius: 6,
                  padding: 12,
                }}
              >
                {loadingBackups ? (
                  <div style={{ color: 'var(--mut)' }}>กำลังโหลด...</div>
                ) : backups.length === 0 ? (
                  <div style={{ color: 'var(--mut)' }}>ยังไม่มี backup สำหรับไฟล์นี้</div>
                ) : (
                  backups.map((b) => (
                    <div key={b.backupPath} style={{ borderBottom: '1px solid var(--line)', padding: '6px 0' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: 12, fontFamily: 'monospace' }}>{b.timestamp}</span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button onClick={() => handlePreview(b.backupPath)}>
                            {previewPath === b.backupPath ? 'ซ่อน Preview' : 'Preview'}
                          </button>
                          <button
                            onClick={() => handleRestore(b.backupPath, b.timestamp)}
                            disabled={restoring === b.backupPath}
                          >
                            {restoring === b.backupPath ? 'กำลัง restore...' : 'Restore'}
                          </button>
                          <button
                            onClick={() => handleDeleteBackup(b.backupPath, b.timestamp)}
                            disabled={deletingBackup === b.backupPath}
                          >
                            {deletingBackup === b.backupPath ? 'กำลังลบ...' : 'ลบ'}
                          </button>
                        </div>
                      </div>
                      {previewPath === b.backupPath && (
                        <div style={{ marginTop: 8 }}>
                          {loadingPreview ? (
                            <div style={{ color: 'var(--mut)' }}>กำลังโหลด preview...</div>
                          ) : (
                            <>
                              <textarea
                                readOnly
                                value={previewText}
                                style={{
                                  width: '100%',
                                  minHeight: 200,
                                  fontFamily: 'monospace',
                                  fontSize: 12,
                                  padding: 8,
                                  background: 'var(--chip)',
                                  color: 'var(--ink)',
                                  whiteSpace: 'pre',
                                }}
                              />
                              <div style={{ marginTop: 6 }}>
                                <button
                                  onClick={() => handleRestore(b.backupPath, b.timestamp)}
                                  disabled={restoring === b.backupPath}
                                >
                                  {restoring === b.backupPath
                                    ? 'กำลัง restore...'
                                    : 'Restore เวอร์ชันนี้'}
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </>
        ) : (
          <div style={{ padding: 20, color: 'var(--mut)' }}>
            ยังไม่มีไฟล์ config ที่ตั้งไว้สำหรับ service นี้ — ให้ admin ไปตั้งค่าที่หน้า "Config Files" ก่อน
          </div>
        )}
      </div>
    </div>
  );
}
export default ServiceConfigEditor;
