// กราฟของ User Analytics (SVG ล้วน ไม่เพิ่ม dependency)
// สีสถานะใช้ชุดเดียวกับ Central Monitor: สำเร็จ = เขียว · ถูกปฏิเสธ = เหลือง · Error = แดง (มี legend + tooltip + ตารางเสมอ)
import { useState } from 'react';

export const STATUS_COLOR = { success: '#10c27a', denied: '#f5a524', failed: '#e5484d', noResult: '#8fa0c2', unknown: '#c3d3ee' };
export const STATUS_LABEL: Record<string, string> = {
  success: 'สำเร็จ',
  noResult: 'ไม่พบผล',
  denied: 'ถูกปฏิเสธ',
  failed: 'Error',
  unknown: 'ไม่ทราบ',
};
const ORDER = ['success', 'noResult', 'unknown', 'denied', 'failed'] as const;

const fmt = (n: number) => n.toLocaleString('en-US');
function niceMax(v: number) {
  if (v <= 5) return 5;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
// สี่เหลี่ยมมุมบนโค้ง 4px (ปลายข้อมูล) ฐานตรง
function topRounded(x: number, y: number, w: number, h: number, r = 4) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function Legend({ keys }: { keys: readonly string[] }) {
  return (
    <div className="an-legend">
      {keys.map((k) => (
        <span key={k}>
          <i style={{ background: STATUS_COLOR[k as keyof typeof STATUS_COLOR] }} />
          {STATUS_LABEL[k]}
        </span>
      ))}
    </div>
  );
}

type Row = { label: string; success: number; noResult: number; failed: number; denied: number; unknown: number; total: number };

// คอลัมน์ซ้อนตามสถานะ ต่อวัน / ต่อเดือน
export function StatusColumns({ rows, height = 220, unit = 'ครั้ง', w = 900 }: { rows: Row[]; height?: number; unit?: string; w?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <div className="an-empty">ยังไม่มีข้อมูลในช่วงนี้</div>;
  const W = w;
  const L = 44;
  const B = 24;
  const T = 8;
  const max = niceMax(Math.max(1, ...rows.map((r) => r.total)));
  const slot = (W - L - 8) / rows.length;
  const bw = Math.max(2, Math.min(24, slot * 0.7));
  const y = (v: number) => T + (height - T - B) * (1 - v / max);
  const every = Math.ceil(rows.length / (W < 700 ? 6 : 10));
  const present = ORDER.filter((k) => rows.some((r) => r[k] > 0));
  const h = hover !== null ? rows[hover] : null;
  return (
    <div className="an-chart">
      <Legend keys={present} />
      <div style={{ position: 'relative' }}>
        <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-label="จำนวนการค้นหาแยกตามสถานะ">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={L} x2={W - 4} y1={y(max * f)} y2={y(max * f)} stroke="var(--line)" strokeWidth={1} />
              <text x={L - 6} y={y(max * f) + 4} textAnchor="end" className="an-axis">
                {fmt(max * f)}
              </text>
            </g>
          ))}
          {rows.map((r, i) => {
            const cx = L + slot * i + slot / 2;
            let acc = 0;
            const segs = ORDER.filter((k) => r[k] > 0);
            return (
              <g key={r.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                <rect x={L + slot * i} y={T} width={slot} height={height - T - B} fill="transparent" />
                {segs.map((k, si) => {
                  const v = r[k];
                  const y1 = y(acc + v);
                  const y0 = y(acc);
                  acc += v;
                  const gap = si < segs.length - 1 ? 2 : 0; // ช่องว่าง 2px ระหว่างชั้น
                  const hh = Math.max(0, y0 - y1 - gap);
                  const color = STATUS_COLOR[k];
                  return si === segs.length - 1 ? (
                    <path key={k} d={topRounded(cx - bw / 2, y1, bw, Math.max(hh, 1))} fill={color} opacity={hover === null || hover === i ? 1 : 0.55} />
                  ) : (
                    <rect key={k} x={cx - bw / 2} y={y1 + gap} width={bw} height={hh} fill={color} opacity={hover === null || hover === i ? 1 : 0.55} />
                  );
                })}
                {i % every === 0 && (
                  <text x={cx} y={height - 6} textAnchor="middle" className="an-axis">
                    {r.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {h && (
          <div className="an-tip" style={{ left: `${((L + slot * (hover ?? 0) + slot / 2) / W) * 100}%` }}>
            <b>{h.label}</b>
            <div>
              รวม {fmt(h.total)} {unit}
            </div>
            {ORDER.filter((k) => h[k] > 0).map((k) => (
              <div key={k}>
                <i style={{ background: STATUS_COLOR[k] }} />
                {STATUS_LABEL[k]} {fmt(h[k])}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// แท่งแนวนอน (สีเดียว) สำหรับอันดับ / สัดส่วน
export function HBars({ rows, onClick }: { rows: { label: string; value: number; sub?: string; key?: string }[]; onClick?: (key: string) => void }) {
  if (!rows.length) return <div className="an-empty">ยังไม่มีข้อมูล</div>;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="an-hbars">
      {rows.map((r) => (
        <div
          key={r.key ?? r.label}
          className={`an-hbar${onClick ? ' click' : ''}`}
          onClick={onClick && r.key ? () => onClick(r.key!) : undefined}
          title={`${r.label}: ${fmt(r.value)}${r.sub ? ` · ${r.sub}` : ''}`}
        >
          <span className="lab">
            {r.label}
            {r.sub && <small>{r.sub}</small>}
          </span>
          <span className="bar">
            <i style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="val">{fmt(r.value)}</span>
        </div>
      ))}
    </div>
  );
}

// เส้นรายเดือน (1 ชุด ไม่ต้องมี legend)
export function MonthLine({ rows, height = 200, w = 900 }: { rows: { label: string; value: number }[]; height?: number; w?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <div className="an-empty">ยังไม่มีข้อมูล</div>;
  const W = w;
  const L = 44;
  const B = 24;
  const T = 12;
  const max = niceMax(Math.max(1, ...rows.map((r) => r.value)));
  const x = (i: number) => (rows.length === 1 ? (L + W) / 2 : L + 12 + ((W - L - 36) * i) / (rows.length - 1));
  const y = (v: number) => T + (height - T - B) * (1 - v / max);
  const d = rows.map((r, i) => `${i ? 'L' : 'M'}${x(i)},${y(r.value)}`).join('');
  return (
    <div className="an-chart" style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${height}`} width="100%" role="img" aria-label="จำนวนการค้นหารายเดือน">
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={L} x2={W - 4} y1={y(max * f)} y2={y(max * f)} stroke="var(--line)" strokeWidth={1} />
            <text x={L - 6} y={y(max * f) + 4} textAnchor="end" className="an-axis">
              {fmt(max * f)}
            </text>
          </g>
        ))}
        <path d={`${d}L${x(rows.length - 1)},${y(0)}L${x(0)},${y(0)}Z`} fill="var(--blue)" opacity={0.1} />
        <path d={d} fill="none" stroke="var(--blue)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {rows.map((r, i) => (
          <g key={r.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
            <rect x={x(i) - 20} y={T} width={40} height={height - T - B} fill="transparent" />
            <circle cx={x(i)} cy={y(r.value)} r={hover === i ? 6 : 4} fill="var(--blue)" stroke="var(--card)" strokeWidth={2} />
            <text x={x(i)} y={height - 6} textAnchor="middle" className="an-axis">
              {r.label}
            </text>
          </g>
        ))}
        <text x={x(rows.length - 1)} y={y(rows[rows.length - 1].value) - 10} textAnchor="end" className="an-axis strong">
          {fmt(rows[rows.length - 1].value)}
        </text>
      </svg>
      {hover !== null && (
        <div className="an-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <b>{rows[hover].label}</b>
          <div>{fmt(rows[hover].value)} ครั้ง</div>
        </div>
      )}
    </div>
  );
}
