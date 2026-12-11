import { useEffect, useState } from 'react';
import { browseFolder, type BrowseResult } from '../api/logFolders';

interface Props {
  targetId: number;
  start?: string;
  onPick: (folder: string, file?: string) => void;
  onClose: () => void;
}

// คลิกเลือกโฟลเดอร์บนเครื่องปลายทาง (ใช้ SSH key ที่เลือกใน My SSH Keys) หรือพิมพ์ path เอง
export default function FolderBrowser({ targetId, start, onPick, onClose }: Props) {
  const [data, setData] = useState<BrowseResult | null>(null);
  const [typed, setTyped] = useState(start || '/var/log');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function go(path: string) {
    setLoading(true);
    setError('');
    try {
      const d = await browseFolder(targetId, path);
      setData(d);
      setTyped(d.path);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    go(start || '/var/log');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetId]);

  const join = (name: string) => `${data!.path === '/' ? '' : data!.path}/${name}`;
  const crumbs = data ? data.path.split('/').filter(Boolean) : [];

  return (
    <div className="dm-modal" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dm-modal-box card" role="dialog" aria-modal="true" aria-label="เลือกโฟลเดอร์">
        <div className="dm-fb-top">
          <h3>เลือกโฟลเดอร์ log</h3>
          <button onClick={onClose}>ปิด</button>
        </div>
        <form
          className="dm-fb-path"
          onSubmit={(e) => {
            e.preventDefault();
            go(typed.trim());
          }}
        >
          <input value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
          <button type="submit" disabled={loading}>
            ไป
          </button>
        </form>
        {data && (
          <div className="dm-fb-crumb">
            <button className="linkbtn" onClick={() => go('/')}>
              /
            </button>
            {crumbs.map((c, i) => (
              <span key={i}>
                <button className="linkbtn" onClick={() => go('/' + crumbs.slice(0, i + 1).join('/'))}>
                  {c}
                </button>
                {i < crumbs.length - 1 ? ' / ' : ''}
              </span>
            ))}
          </div>
        )}
        {error && <div style={{ color: '#e5484d', margin: '8px 0' }}>{error}</div>}
        <div className="dm-fb-list">
          {loading && <div className="dm-fb-mut">กำลังโหลด...</div>}
          {data && !loading && (
            <>
              {data.parent && (
                <button className="dm-fb-item" onClick={() => go(data.parent!)}>
                  <span>⬑ ..</span>
                </button>
              )}
              {data.dirs.map((d) => (
                <button key={d.name} className="dm-fb-item dir" onClick={() => go(join(d.name))}>
                  <span>📁 {d.name}</span>
                </button>
              ))}
              {data.files.map((f) => (
                <button
                  key={f.name}
                  className="dm-fb-item"
                  title="เลือกโฟลเดอร์นี้ + ใช้ชื่อไฟล์เป็น pattern"
                  onClick={() => onPick(data.path, f.name)}
                >
                  <span>{f.name}</span>
                  <small>{(f.size / 1024).toFixed(f.size < 10240 ? 1 : 0)} KB</small>
                </button>
              ))}
              {!data.dirs.length && !data.files.length && <div className="dm-fb-mut">โฟลเดอร์ว่าง</div>}
            </>
          )}
        </div>
        <div className="dm-fb-foot">
          <button className="primary" disabled={!data} onClick={() => data && onPick(data.path)}>
            ใช้โฟลเดอร์นี้{data ? `: ${data.path}` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}
