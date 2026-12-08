// =====================================================================
// User Analytics (ADMIN) - สถิติการค้นหาจาก Nginx access log ของ Intellex
// แท็บ: ภาพรวม · ผู้ใช้ · รายเดือน (+ หน้ารายละเอียดผู้ใช้) · แถบสถานะการซิงก์อยู่บนสุด
// ข้อมูลทุกหน้าอ่านจากสถิติที่สรุปไว้แล้ว (backend) ไม่คำนวณจาก log ตอนเปิดหน้า
// =====================================================================
import { useCallback, useEffect, useRef, useState } from 'react';
import { analyticsApi, catLabel } from '../api/analytics';
import type { Counts, KeywordRow, MonthDetail, MonthRow, Overview, SyncStatus, UserDetail, UsersPage, HistoryRow } from '../api/analytics';
import { HBars, MonthLine, StatusColumns } from './AnalyticsCharts';

type Tab = 'overview' | 'users' | 'monthly';

const fmt = (n: number | null | undefined) => (n == null ? '-' : n.toLocaleString('en-US'));
const pct = (n: number | null | undefined) => (n == null ? '-' : `${n}%`);
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Bangkok', dateStyle: 'short', timeStyle: 'short' }) : '-';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
const minusDays = (d: string, n: number) => {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - n);
  return t.toISOString().slice(0, 10);
};
const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString('th-TH', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const statusRows = <T extends Counts>(rows: T[], label: (r: T) => string) =>
  rows.map((r) => ({ label: label(r), ...r }));

function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fn()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, loading };
}

function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="an-skel" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  );
}
function ErrorBox({ msg }: { msg: string }) {
  return <p className="an-err">โหลดข้อมูลไม่สำเร็จ: {msg}</p>;
}

function Kpis({ items }: { items: { label: string; value: string; sub?: string; tone?: 'ok' | 'bad' | 'wr' }[] }) {
  return (
    <div className="an-kpis">
      {items.map((k) => (
        <div key={k.label} className={`an-kpi ${k.tone ?? ''}`}>
          <small>{k.label}</small>
          <b>{k.value}</b>
          {k.sub && <span>{k.sub}</span>}
        </div>
      ))}
    </div>
  );
}

function StatusCells({ c }: { c: Counts }) {
  return (
    <>
      <td className="num">{fmt(c.total)}</td>
      <td className="num ok">{fmt(c.success)}</td>
      <td className="num">{fmt(c.noResult)}</td>
      <td className="num bad">{fmt(c.failed)}</td>
      <td className="num wr">{fmt(c.denied)}</td>
    </>
  );
}
const STATUS_HEAD = (
  <>
    <th className="num">ค้นหา</th>
    <th className="num">สำเร็จ</th>
    <th className="num">ไม่พบผล</th>
    <th className="num">Error</th>
    <th className="num">ถูกปฏิเสธ</th>
  </>
);

function KeywordTable({ rows, showUsers }: { rows: KeywordRow[]; showUsers?: boolean }) {
  if (!rows.length) return <div className="an-empty">ยังไม่มีคำค้นในช่วงนี้</div>;
  return (
    <div className="an-tbl">
      <table>
        <thead>
          <tr>
            <th>คำค้น</th>
            <th>หมวด</th>
            {STATUS_HEAD}
            {showUsers && <th className="num">ผู้ใช้</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((k) => (
            <tr key={k.category + k.keyword}>
              <td className="kw">{k.keyword}</td>
              <td>{catLabel(k.category)}</td>
              <StatusCells c={k} />
              {showUsers && <td className="num">{fmt(k.uniqueUsers)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (pages <= 1) return null;
  return (
    <div className="an-pager">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ‹ ก่อนหน้า
      </button>
      <span>
        หน้า {page} / {pages} · {fmt(total)} รายการ
      </span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)}>
        ถัดไป ›
      </button>
    </div>
  );
}

/* ---------- แถบสถานะการซิงก์ ---------- */
function SyncBar({ onSynced, onStatus }: { onSynced: () => void; onStatus?: (s: SyncStatus) => void }) {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const wasRunning = useRef(false);
  const load = useCallback(() => {
    analyticsApi
      .status()
      .then((s) => {
        setSt(s);
        onStatus?.(s);
        setErr(null);
        if (wasRunning.current && !s.running) onSynced();
        wasRunning.current = s.running;
      })
      .catch((e) => setErr(e.message));
  }, [onSynced, onStatus]);
  useEffect(() => {
    load();
    const t = setInterval(load, st?.running ? 5000 : 60000);
    return () => clearInterval(t);
  }, [load, st?.running]);
  async function syncNow() {
    try {
      await analyticsApi.sync();
      wasRunning.current = true;
      setSt((s) => (s ? { ...s, running: true } : s));
      setTimeout(load, 1500);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }
  if (!st) return <div className="card an-sync">{err ? <span className="an-err">{err}</span> : 'กำลังโหลดสถานะ...'}</div>;
  const last = st.lastRun;
  return (
    <div className={`card an-sync${st.stale && !st.running ? ' stale' : ''}`}>
      <div>
        <b>ข้อมูลล่าสุด: {when(st.lastSuccessAt)}</b>
        <span>
          {st.running
            ? `กำลังซิงก์... อ่านแล้ว ${fmt(last?.linesRead)} บรรทัด`
            : last?.status === 'FAILED'
              ? `รอบล่าสุดไม่สำเร็จ: ${last.error ?? ''}`
              : st.enabled
                ? `รอบถัดไป ${when(st.nextRunAt)} · ทุก ${st.intervalMinutes} นาที`
                : 'ปิดการซิงก์อัตโนมัติ (SEARCH_ANALYTICS_ENABLED=false)'}
        </span>
        <span>
          สถิติตั้งแต่ {st.dataFrom ?? '-'} ถึง {st.dataTo ?? '-'} · ข้อมูลดิบเก็บ {st.retentionDays} วัน ({fmt(st.rawEvents)} รายการ)
        </span>
        {st.stale && !st.running && <span className="an-err">ข้อมูลอาจไม่เป็นปัจจุบัน (ไม่ได้ซิงก์สำเร็จนานเกินกำหนด)</span>}
        {last?.status === 'SUCCESS' && last.error && <span className="wr">{last.error}</span>}
      </div>
      <button onClick={syncNow} disabled={st.running}>
        {st.running ? 'กำลังซิงก์...' : 'ซิงก์ตอนนี้'}
      </button>
    </div>
  );
}

/* ---------- ช่วงวันที่ ---------- */
const PRESETS = [
  { d: 7, label: '7 วัน' },
  { d: 30, label: '30 วัน' },
  { d: 90, label: '90 วัน' },
  { d: 365, label: '1 ปี' },
];
function RangePicker({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return (
    <div className="an-range">
      {PRESETS.map((p) => (
        <button key={p.d} aria-pressed={from === minusDays(to, p.d - 1)} onClick={() => onChange(minusDays(to, p.d - 1), to)}>
          {p.label}
        </button>
      ))}
      <input type="date" value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, to)} />
      <span>ถึง</span>
      <input type="date" value={to} min={from} onChange={(e) => e.target.value && onChange(from, e.target.value)} />
    </div>
  );
}

/* ---------- ภาพรวม ---------- */
function OverviewTab({ from, to, rk, openUser }: { from: string; to: string; rk: number; openUser: (k: string) => void }) {
  const { data, error, loading } = useLoad<Overview>(() => analyticsApi.overview(from, to), [from, to, rk]);
  if (error) return <ErrorBox msg={error} />;
  if (loading && !data) return <Skeleton rows={6} />;
  if (!data) return null;
  const t = data.totals;
  return (
    <>
      <Kpis
        items={[
          { label: 'การค้นหาทั้งหมด', value: fmt(t.total) },
          { label: 'ผู้ใช้ (ประมาณการจาก IP)', value: fmt(t.activeUsers), sub: `เฉลี่ย ${fmt(t.avgPerUser)} ครั้ง/คน` },
          { label: 'สำเร็จ', value: fmt(t.success), sub: `อัตราสำเร็จ ${pct(t.successRate)}`, tone: 'ok' },
          { label: 'Error', value: fmt(t.failed), tone: t.failed ? 'bad' : undefined },
          { label: 'ถูกปฏิเสธ', value: fmt(t.denied), sub: 'เช่น โควตาหมด / ไม่มีสิทธิ์', tone: t.denied ? 'wr' : undefined },
          { label: 'Autocomplete', value: fmt(data.suggest.total), sub: 'ระหว่างพิมพ์ (ไม่นับเป็นการค้นหา)' },
        ]}
      />
      <section className="an-sec">
        <h3>การค้นหารายวัน</h3>
        <StatusColumns rows={statusRows(data.daily, (d) => d.day.slice(5).split('-').reverse().join('/'))} />
      </section>
      <div className="an-two">
        <section className="an-sec">
          <h3>รายเดือน (12 เดือนล่าสุด)</h3>
          <MonthLine w={560} rows={data.monthly.map((m) => ({ label: monthName(m.month), value: m.total }))} />
        </section>
        <section className="an-sec">
          <h3>แยกตามประเภทการค้นหา</h3>
          <HBars
            rows={data.byCategory.map((c) => ({
              label: catLabel(c.category),
              value: c.total,
              sub: `สำเร็จ ${pct(c.successRate)}`,
            }))}
          />
        </section>
      </div>
      <div className="an-two">
        <section className="an-sec">
          <h3>ผู้ใช้ที่ค้นหามากที่สุด</h3>
          <HBars
            onClick={openUser}
            rows={data.topUsers.map((u) => ({ key: u.userKey, label: u.name, value: u.total, sub: `${u.activeDays} วัน` }))}
          />
        </section>
        <section className="an-sec">
          <h3>คำค้นยอดนิยม</h3>
          <HBars rows={data.topKeywords.slice(0, 10).map((k) => ({ label: k.keyword, value: k.total, sub: catLabel(k.category) }))} />
        </section>
      </div>
      <section className="an-sec">
        <h3>คำค้นยอดนิยม (ตาราง)</h3>
        <KeywordTable rows={data.topKeywords} showUsers />
      </section>
    </>
  );
}

/* ---------- ผู้ใช้ ---------- */
function UsersTab({ from, to, rk, openUser }: { from: string; to: string; rk: number; openUser: (k: string) => void }) {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('total');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const { data, error, loading } = useLoad<UsersPage>(
    () => analyticsApi.users({ from, to, search: q, sort, page, pageSize: 50 }),
    [from, to, q, sort, page, rk],
  );
  async function exportCsv() {
    setBusy(true);
    try {
      await analyticsApi.exportUsers(from, to);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="an-tools">
        <input placeholder="ค้นหา IP / ผู้ใช้" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="total">ค้นหามากสุด</option>
          <option value="active">ใช้งานหลายวันสุด</option>
          <option value="last">ใช้งานล่าสุด</option>
          <option value="failed">Error มากสุด</option>
        </select>
        <button onClick={exportCsv} disabled={busy}>
          {busy ? 'กำลังส่งออก...' : 'Export CSV'}
        </button>
      </div>
      {error && <ErrorBox msg={error} />}
      {loading && !data ? (
        <Skeleton rows={8} />
      ) : data && !data.rows.length ? (
        <div className="an-empty">ไม่มีผู้ใช้ในช่วงนี้</div>
      ) : (
        data && (
          <>
            <div className="an-tbl">
              <table>
                <thead>
                  <tr>
                    <th>ผู้ใช้</th>
                    {STATUS_HEAD}
                    <th className="num">วันที่ใช้งาน</th>
                    <th>ค้นหาล่าสุด</th>
                    <th>ใช้งานล่าสุด</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((u) => (
                    <tr key={u.userKey} className="click" onClick={() => openUser(u.userKey)}>
                      <td>
                        <b>{u.name}</b>
                        {u.identity === 'ESTIMATED_IP' && <span className="role">ประมาณการ</span>}
                      </td>
                      <StatusCells c={u} />
                      <td className="num">{fmt(u.activeDays)}</td>
                      <td>{when(u.lastSearch)}</td>
                      <td>{when(u.lastActive)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} size={data.pageSize} total={data.totalRows} onPage={setPage} />
          </>
        )
      )}
    </>
  );
}

/* ---------- รายละเอียดผู้ใช้ ---------- */
function UserDetailView({ userKey, from, to, rk, back }: { userKey: string; from: string; to: string; rk: number; back: () => void }) {
  const { data, error, loading } = useLoad<UserDetail>(() => analyticsApi.user(userKey, from, to), [userKey, from, to, rk]);
  const [hp, setHp] = useState(1);
  const [kind, setKind] = useState('search');
  const hist = useLoad<{ retentionDays: number; page: number; pageSize: number; totalRows: number; rows: HistoryRow[] }>(
    () => analyticsApi.history(userKey, hp, kind),
    [userKey, hp, kind, rk],
  );
  return (
    <>
      <button className="an-back" onClick={back}>
        ‹ กลับ
      </button>
      {error && <ErrorBox msg={error} />}
      {loading && !data ? (
        <Skeleton rows={6} />
      ) : (
        data && (
          <>
            <div className="an-head">
              <h3>{data.user.name}</h3>
              {data.user.identity === 'ESTIMATED_IP' ? (
                <span className="role" title="log ไม่มีข้อมูลผู้ใช้ จึงนับตาม IP: หลายคนหลัง NAT เดียวกันจะรวมเป็นคนเดียว">
                  ประมาณการจาก IP
                </span>
              ) : (
                <span className="role">ยืนยันแล้ว</span>
              )}
              <small>
                พบครั้งแรก {data.user.firstDay} · ใช้งานล่าสุด {when(data.user.lastActive)}
                {data.clients.length > 0 && ` · ${data.clients.map((c) => `${c.browser ?? '?'} / ${c.os ?? '?'}`).join(', ')}`}
              </small>
            </div>
            <Kpis
              items={[
                { label: 'การค้นหา', value: fmt(data.totals.total) },
                { label: 'สำเร็จ', value: fmt(data.totals.success), sub: `อัตราสำเร็จ ${pct(data.totals.successRate)}`, tone: 'ok' },
                { label: 'ไม่พบผล', value: fmt(data.totals.noResult) },
                { label: 'Error', value: fmt(data.totals.failed), tone: data.totals.failed ? 'bad' : undefined },
                { label: 'ถูกปฏิเสธ', value: fmt(data.totals.denied), tone: data.totals.denied ? 'wr' : undefined },
                { label: 'วันที่ใช้งาน', value: fmt(data.totals.activeDays), sub: `ค้นหาล่าสุด ${when(data.totals.lastSearch)}` },
              ]}
            />
            <div className="an-two">
              <section className="an-sec">
                <h3>รายวัน</h3>
                <StatusColumns w={560} rows={statusRows(data.daily, (d) => d.day.slice(5).split('-').reverse().join('/'))} />
              </section>
              <section className="an-sec">
                <h3>รายเดือน (ทั้งหมด)</h3>
                <MonthLine w={560} rows={data.monthly.map((m) => ({ label: monthName(m.month), value: m.total }))} />
              </section>
            </div>
            <section className="an-sec">
              <h3>คำค้นที่ใช้บ่อย</h3>
              <KeywordTable rows={data.keywords} />
            </section>
          </>
        )
      )}
      <section className="an-sec">
        <div className="an-tools">
          <h3 style={{ margin: 0 }}>ประวัติการค้นหาล่าสุด</h3>
          <select value={kind} onChange={(e) => (setKind(e.target.value), setHp(1))}>
            <option value="search">เฉพาะการค้นหา</option>
            <option value="suggest">Autocomplete</option>
            <option value="all">ทั้งหมด</option>
          </select>
          <small style={{ color: 'var(--mut)' }}>ข้อมูลดิบมีเฉพาะ {hist.data?.retentionDays ?? 30} วันล่าสุด</small>
        </div>
        {hist.error && <ErrorBox msg={hist.error} />}
        {hist.loading && !hist.data ? (
          <Skeleton rows={4} />
        ) : hist.data && !hist.data.rows.length ? (
          <div className="an-empty">ไม่มีข้อมูลดิบในช่วง retention</div>
        ) : (
          hist.data && (
            <>
              <div className="an-tbl">
                <table>
                  <thead>
                    <tr>
                      <th>เวลา</th>
                      <th>หมวด</th>
                      <th>คำค้น</th>
                      <th>สถานะ</th>
                      <th className="num">HTTP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {hist.data.rows.map((h, i) => (
                      <tr key={h.searchedAt + i}>
                        <td>{when(h.searchedAt)}</td>
                        <td>{catLabel(h.category)}</td>
                        <td className="kw">{h.keyword ?? '-'}</td>
                        <td className={h.searchStatus === 'SUCCESS' ? 'ok' : h.searchStatus === 'ERROR' ? 'bad' : h.searchStatus === 'DENIED' ? 'wr' : ''}>
                          {{ SUCCESS: 'สำเร็จ', NO_RESULT: 'ไม่พบผล', ERROR: 'Error', DENIED: 'ถูกปฏิเสธ', UNKNOWN: 'ไม่ทราบ' }[h.searchStatus] ?? h.searchStatus}
                        </td>
                        <td className="num">{h.httpStatus}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={hist.data.page} size={hist.data.pageSize} total={hist.data.totalRows} onPage={setHp} />
            </>
          )
        )}
      </section>
    </>
  );
}

/* ---------- รายเดือน ---------- */
function MonthlyTab({ rk, openUser }: { rk: number; openUser: (k: string) => void }) {
  const list = useLoad<MonthRow[]>(() => analyticsApi.months(), [rk]);
  const [month, setMonth] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const cur = month ?? list.data?.[0]?.month ?? null;
  const det = useLoad<MonthDetail | null>(() => (cur ? analyticsApi.month(cur, page) : Promise.resolve(null)), [cur, page, rk]);
  const [busy, setBusy] = useState(false);
  if (list.error) return <ErrorBox msg={list.error} />;
  if (list.loading && !list.data) return <Skeleton rows={6} />;
  if (!list.data?.length) return <div className="an-empty">ยังไม่มีสถิติรายเดือน (รอการซิงก์ครั้งแรก)</div>;
  const d = det.data;
  const delta = (a: number | null | undefined, b: number | null | undefined) =>
    a != null && b ? `${a >= b ? '▲' : '▼'} ${Math.abs(Math.round(((a - b) / b) * 1000) / 10)}% จากเดือนก่อน` : undefined;
  return (
    <>
      <section className="an-sec">
        <h3>ทุกเดือน</h3>
        <MonthLine rows={[...list.data].reverse().map((m) => ({ label: monthName(m.month), value: m.total }))} />
        <div className="an-tbl">
          <table>
            <thead>
              <tr>
                <th>เดือน</th>
                {STATUS_HEAD}
                <th className="num">ผู้ใช้</th>
                <th className="num">อัตราสำเร็จ</th>
                <th className="num">เทียบเดือนก่อน</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((m) => (
                <tr key={m.month} className={`click${m.month === cur ? ' sel' : ''}`} onClick={() => (setMonth(m.month), setPage(1))}>
                  <td>
                    <b>{monthName(m.month)}</b>
                  </td>
                  <StatusCells c={m} />
                  <td className="num">{fmt(m.activeUsers)}</td>
                  <td className="num">{pct(m.successRate)}</td>
                  <td className={`num ${m.change == null ? '' : m.change >= 0 ? 'ok' : 'bad'}`}>
                    {m.change == null ? '-' : `${m.change >= 0 ? '+' : ''}${m.change}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {det.error && <ErrorBox msg={det.error} />}
      {det.loading && !d ? (
        <Skeleton rows={5} />
      ) : (
        d && (
          <>
            <div className="an-tools">
              <h3 style={{ margin: 0 }}>{monthName(d.month)}</h3>
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await analyticsApi.exportMonthly(d.month);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {busy ? 'กำลังส่งออก...' : 'Export รายงานเดือนนี้ (CSV)'}
              </button>
            </div>
            <Kpis
              items={[
                { label: 'การค้นหา', value: fmt(d.summary.total), sub: delta(d.summary.total, d.previous?.total) },
                { label: 'ผู้ใช้ (ประมาณการ)', value: fmt(d.summary.activeUsers), sub: delta(d.summary.activeUsers, d.previous?.activeUsers) },
                { label: 'อัตราสำเร็จ', value: pct(d.summary.successRate), sub: d.previous ? `เดือนก่อน ${pct(d.previous.successRate)}` : undefined, tone: 'ok' },
                { label: 'Error', value: fmt(d.summary.failed), tone: d.summary.failed ? 'bad' : undefined },
                { label: 'ถูกปฏิเสธ', value: fmt(d.summary.denied), tone: d.summary.denied ? 'wr' : undefined },
              ]}
            />
            <div className="an-two">
              <section className="an-sec">
                <h3>รายวันในเดือน</h3>
                <StatusColumns w={560} rows={statusRows(d.daily, (x) => x.day.slice(8))} />
              </section>
              <section className="an-sec">
                <h3>แยกตามประเภท</h3>
                <HBars rows={d.byCategory.map((c) => ({ label: catLabel(c.category), value: c.total, sub: `สำเร็จ ${pct(c.successRate)}` }))} />
              </section>
            </div>
            <section className="an-sec">
              <h3>คำค้นยอดนิยมของเดือน</h3>
              <KeywordTable rows={d.keywords} showUsers />
            </section>
            <section className="an-sec">
              <h3>ผู้ใช้ในเดือนนี้</h3>
              <div className="an-tbl">
                <table>
                  <thead>
                    <tr>
                      <th>ผู้ใช้</th>
                      {STATUS_HEAD}
                      <th className="num">วันที่ใช้งาน</th>
                      <th>ค้นหาล่าสุด</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.users.map((u) => (
                      <tr key={u.userKey} className="click" onClick={() => openUser(u.userKey)}>
                        <td>
                          <b>{u.name}</b>
                        </td>
                        <StatusCells c={u} />
                        <td className="num">{fmt(u.activeDays)}</td>
                        <td>{when(u.lastSearch)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pager page={page} size={50} total={d.summary.activeUsers} onPage={setPage} />
            </section>
          </>
        )
      )}
    </>
  );
}

export default function AnalyticsView() {
  const [tab, setTab] = useState<Tab>('overview');
  const [user, setUser] = useState<string | null>(null);
  const t = today();
  const [from, setFrom] = useState(minusDays(t, 29));
  const [to, setTo] = useState(t);
  const [rk, setRk] = useState(0); // เพิ่มเมื่อซิงก์เสร็จ -> โหลดข้อมูลหน้าปัจจุบันใหม่ (ไม่ reload ทั้งแอป)
  const refresh = useCallback(() => setRk((x) => x + 1), []);
  const touched = useRef(false); // ผู้ใช้เลือกช่วงเองแล้ว -> ไม่ปรับให้อัตโนมัติ
  // ช่วงเริ่มต้น = 30 วันล่าสุดที่มีข้อมูล (log อาจไม่ได้อัปเดตถึงวันนี้)
  const onStatus = useCallback((s: SyncStatus) => {
    if (!touched.current && s.dataTo && s.dataTo < today()) {
      touched.current = true;
      setTo(s.dataTo);
      setFrom(minusDays(s.dataTo, 29));
    }
  }, []);
  const openUser = (k: string) => setUser(k);
  return (
    <div className="card dm-view an">
      <div className="an-top">
        <h2>User Analytics</h2>
        <nav className="an-tabs">
          {(
            [
              ['overview', 'ภาพรวม'],
              ['users', 'ผู้ใช้'],
              ['monthly', 'รายเดือน'],
            ] as [Tab, string][]
          ).map(([k, l]) => (
            <button key={k} aria-pressed={tab === k && !user} onClick={() => (setTab(k), setUser(null))}>
              {l}
            </button>
          ))}
        </nav>
      </div>
      <SyncBar onSynced={refresh} onStatus={onStatus} />
      {(tab !== 'monthly' || user) && <RangePicker from={from} to={to} onChange={(f, tt) => ((touched.current = true), setFrom(f), setTo(tt))} />}
      {user ? (
        <UserDetailView userKey={user} from={from} to={to} rk={rk} back={() => setUser(null)} />
      ) : tab === 'overview' ? (
        <OverviewTab from={from} to={to} rk={rk} openUser={openUser} />
      ) : tab === 'users' ? (
        <UsersTab from={from} to={to} rk={rk} openUser={openUser} />
      ) : (
        <MonthlyTab rk={rk} openUser={openUser} />
      )}
    </div>
  );
}
