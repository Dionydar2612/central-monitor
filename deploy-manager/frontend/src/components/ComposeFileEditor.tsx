import { useEffect, useState } from 'react';
import {
  deleteComposeBackup,
  listComposeBackups,
  previewComposeBackup,
  readComposeContent,
  restoreComposeBackup,
  writeComposeContent,
  type BackupEntry,
} from '../api/composeEditor';
import { promptCmTicket } from '../utils/cmTicket';
interface Props {
  targetId: number;
  targetName: string;
  onClose: () => void;
}
function ComposeFileEditor({ targetId, targetName, onClose }: Props) {
  const [filePath, setFilePath] = useState('');
  const [content, setContent] = useState('');
  const [loadingContent, setLoadingContent] = useState(true);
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
    loadContent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function loadContent() {
    setLoadingContent(true);
    setError('');
    try {
      const result = await readComposeContent(targetId);
      setFilePath(result.filePath);
      setContent(result.content);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingContent(false);
    }
  }
  async function handleSave() {
    const cmTicket = promptCmTicket(`บันทึก docker-compose.yml — ${targetName} (ระบบจะไม่ validate syntax ให้)`);
    if (!cmTicket) return;
    setSaving(true);
    setError('');
    try {
      await writeComposeContent(targetId, content, cmTicket);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }
  async function toggleBackups() {
    if (showBackups) {
      setShowBackups(false);
      setPreviewPath(null);
      return;
    }
    setShowBackups(true);
    setLoadingBackups(true);
    setError('');
    try {
      const list = await listComposeBackups(targetId);
      setBackups(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingBackups(false);
    }
  }
  async function handlePreview(backupPath: string) {
    if (previewPath === backupPath) {
      setPreviewPath(null);
      return;
    }
    setPreviewPath(backupPath);
    setLoadingPreview(true);
    setError('');
    try {
      const result = await previewComposeBackup(targetId, backupPath);
      setPreviewText(result.content);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingPreview(false);
    }
  }
  async function handleRestore(backupPath: string, timestamp: string) {
    const cmTicket = promptCmTicket(`rollback docker-compose.yml ไปที่ backup วันที่ ${timestamp}`);
    if (!cmTicket) return;
    setRestoring(backupPath);
    setError('');
    try {
      await restoreComposeBackup(targetId, backupPath, cmTicket);
      await loadContent();
      setShowBackups(false);
      setPreviewPath(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRestoring(null);
    }
  }
  async function handleDeleteBackup(backupPath: string, timestamp: string) {
    if (!window.confirm(`ลบ backup วันที่ ${timestamp} ทิ้งถาวร? (กู้คืนไม่ได้อีก)`)) return;
    setDeletingBackup(backupPath);
    setError('');
    try {
      await deleteComposeBackup(targetId, backupPath);
      if (previewPath === backupPath) setPreviewPath(null);
      const list = await listComposeBackups(targetId);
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
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
          <strong>docker-compose.yml — {targetName}</strong>
          <button style={{ marginLeft: 'auto' }} onClick={onClose}>
            ปิด
          </button>
        </div>
        <div style={{ fontSize: 12, color: 'var(--mut)', marginBottom: 8 }}>{filePath}</div>
        {error && <div style={{ color: '#e5484d', marginBottom: 8 }}>{error}</div>}
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          disabled={loadingContent}
          style={{
            flex: 1,
            minHeight: 320,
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
          <div style={{ marginTop: 12, border: '1px solid var(--line)', borderRadius: 6, padding: 12 }}>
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
                              {restoring === b.backupPath ? 'กำลัง restore...' : 'Restore เวอร์ชันนี้'}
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
      </div>
    </div>
  );
}
export default ComposeFileEditor;
