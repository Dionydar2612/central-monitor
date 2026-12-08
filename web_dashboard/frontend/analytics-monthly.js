/*
  analytics-monthly.js - แท็บ "รายเดือน" ของ User Analytics (Monthly Search Intelligence)
    โหมด: เดือนเดียว / ช่วงเดือน / เทียบเดือน / ทั้งหมด
    KPI + กราฟ (แท่ง / เส้น / โดนัท เลือกตัวชี้วัด + Top N) + อันดับผู้ใช้ / บริษัท (เรียง / ค้นหา / แบ่งหน้า / CSV)
    หน้าบริษัท (JID): ประวัติรายเดือน + ผู้ใช้ที่ค้นหา
  ข้อมูล: /api/analytics/periods · report · compare · rank/users · rank/companies · company (analytics_service.py)
  ใช้ helper จาก analytics.js (esc, fmt, api, kpis, sec, pager ...) -> ไฟล์นี้โหลดก่อน analytics.js และถูกเรียกตอน render เท่านั้น
*/
const MI = {
    mode: "single", month: null, from: null, to: null, months: [], chart: "bar", metric: {}, top: 10,
    urank: { page: 1, sort: "total", search: "" }, crank: { page: 1, sort: "total", search: "" }, periods: null,
};
const CAT = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)", "var(--c7)", "var(--c8)"];
const OTHER = "var(--soft)";
const TOPS = [[5, "Top 5"], [10, "Top 10"], [20, "Top 20"], [50, "Top 50"], [500, "ทั้งหมด"]];
const METRICS = {
    bar: [["users", "ผู้ใช้ที่ค้นหามากที่สุด"], ["companies", "บริษัทที่ถูกค้นหามากที่สุด"], ["userComp", "จำนวนบริษัทต่อผู้ใช้"],
          ["compUsers", "จำนวนผู้ใช้ต่อบริษัท"], ["volume", "ปริมาณค้นหารายเดือน"]],
    line: [["volume", "ปริมาณค้นหารายเดือน"], ["users", "ผู้ใช้รายเดือน"], ["companies", "บริษัทรายเดือน"], ["rate", "อัตราสำเร็จรายเดือน"],
           ["topComp", "แนวโน้มบริษัทอันดับต้น"], ["topUser", "แนวโน้มผู้ใช้อันดับต้น"]],
    donut: [["status", "สถานะการค้นหา"], ["endpoint", "การเรียก API แยกหมวด"], ["user", "สัดส่วนผู้ใช้"], ["company", "สัดส่วนบริษัท"]],
};
const CMP_METRICS = {
    bar: [["total", "การค้นหา"], ["activeUsers", "ผู้ใช้"], ["uniqueCompanies", "บริษัท"], ["successRate", "อัตราสำเร็จ"]],
    line: [["daily", "รายวันในแต่ละเดือน"]],
    donut: [["share", "สัดส่วนการค้นหาแต่ละเดือน"]],
};
const MKEY = { volume: "total", users: "activeUsers", companies: "uniqueCompanies", rate: "successRate" };

/* ---------- ช่วยเหลือ ---------- */
const monthLong = m => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("th-TH", { month: "long", year: "numeric", timeZone: "UTC" });
const dmy = d => d ? `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-";
function miPeriod() {
    if (MI.mode === "all") return { from: "all" };
    if (MI.mode === "range") return { from: MI.from, to: MI.to };
    return { from: MI.month, to: MI.month };
}
function change(cur, prev, rate) {
    if (cur == null || prev == null) return "";
    const d = Math.round((cur - prev) * 10) / 10;
    if (rate) return `${d >= 0 ? "▲" : "▼"} ${Math.abs(d)} จุด`;
    if (!prev) return cur ? "ใหม่" : "";
    const p = Math.round(((cur - prev) / prev) * 1000) / 10;
    return `${p >= 0 ? "▲" : "▼"} ${Math.abs(p)}% (${d >= 0 ? "+" : ""}${fmt(d)})`;
}
function deltaCell(c, rate, invert) {
    if (!c || c.abs == null) return `<td class="num">-</td>`;
    if (!c.abs) return `<td class="num">0</td>`;
    const cls = (c.abs > 0) !== !!invert ? "ok" : "bad";
    const pctTxt = rate ? `${c.abs >= 0 ? "+" : ""}${c.abs} จุด` : c.pct == null ? (c.abs ? "ใหม่" : "0") : `${c.pct >= 0 ? "+" : ""}${c.pct}%`;
    return `<td class="num ${cls}">${rate ? "" : `${c.abs >= 0 ? "+" : ""}${fmt(c.abs)} · `}${pctTxt}</td>`;
}
const incompleteTag = m => m && !m.complete ? `<span class="an-tag wr">ยังไม่ครบเดือน${m.partialTo ? ` (ถึง ${dmy(m.partialTo)})` : ""}</span>` : "";
function selectOpts(list, cur) { return list.map(([v, l]) => `<option value="${v}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`).join(""); }

const kpis8 = items => kpis(items).replace('class="an-kpis"', 'class="an-kpis k8"');
/* เปลี่ยนแปลงจากเดือนก่อนในรายการ (ฝั่ง client ใช้กับตัวชี้วัดที่ API ไม่ได้คำนวณ) */
function diff(cur, prev) {
    if (cur == null || prev == null) return null;
    return { abs: Math.round((cur - prev) * 10) / 10, pct: prev ? Math.round(((cur - prev) / prev) * 1000) / 10 : null };
}

/* ---------- กราฟ ---------- */
/* แท่งแนวตั้ง (ชุดเดียว) */
function vbars(items, { w = 900, h = 240, color = "var(--c1)", unit = "", fmtV = fmt } = {}) {
    if (!items.length) return empty("ไม่มีข้อมูล");
    const L = 48, B = 26, T = 18, max = niceMax(Math.max(1, ...items.map(r => r.value || 0)));
    const slot = (w - L - 8) / items.length, bw = Math.max(3, Math.min(40, slot * 0.62));
    const y = v => T + (h - T - B) * (1 - v / max), every = Math.ceil(items.length / (w < 700 ? 6 : 12));
    const cols = items.map((r, i) => {
        const cx = L + slot * i + slot / 2, v = r.value || 0, hh = Math.max(v ? 1 : 0, y(0) - y(v));
        return `<g class="an-col${r.attr ? " click" : ""}" ${r.attr || ""} data-tip="${esc(r.tip || `${r.label}: ${fmtV(r.value)}${unit}`)}">`
            + `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${h - T - B}" fill="transparent"/>`
            + (r.value == null ? `<text x="${cx}" y="${y(0) - 4}" text-anchor="middle" class="an-axis">-</text>`
                : `<path d="${topRounded(cx - bw / 2, y(0) - hh, bw, hh)}" fill="${r.color || color}" ${r.dim ? 'opacity=".45"' : ""}/>`)
            + (items.length <= 14 && r.value != null ? `<text x="${cx}" y="${y(v) - 5}" text-anchor="middle" class="an-axis strong">${fmtV(r.value)}</text>` : "")
            + (i % every === 0 ? `<text x="${cx}" y="${h - 7}" text-anchor="middle" class="an-axis">${esc(r.label)}</text>` : "") + `</g>`;
    }).join("");
    return `<div class="an-chart"><svg viewBox="0 0 ${w} ${h}" width="100%" role="img">${grid(w, L, max, y)}${cols}</svg><div class="an-tip" hidden></div></div>`;
}
/* แท่งแนวนอน (คลิกได้) */
function hbars2(items) {
    if (!items.length) return empty("ไม่มีข้อมูล");
    const max = Math.max(1, ...items.map(r => r.value));
    return `<div class="an-hbars">${items.map(r => `<div class="an-hbar${r.attr ? " click" : ""}" ${r.attr || ""} title="${esc(`${r.label}: ${fmt(r.value)}${r.sub ? ` · ${r.sub}` : ""}`)}">`
        + `<span class="lab">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span><span class="bar"><i style="width:${(r.value / max) * 100}%"></i></span><span class="val">${fmt(r.value)}</span></div>`).join("")}</div>`;
}
/* เส้นหลายชุด: labels (แกน X) + series [{name, color, values (null = ไม่มีข้อมูล -> เส้นขาด)}] */
function lines(labels, series, { w = 900, h = 260, unit = "", fmtV = fmt, attrs = [], maxV } = {}) {
    if (!labels.length || !series.length) return empty("ไม่มีข้อมูล");
    const L = 48, B = 26, T = 16, all = series.flatMap(s => s.values).filter(v => v != null);
    const max = maxV || niceMax(Math.max(1, ...all));
    const x = i => labels.length === 1 ? (L + w) / 2 : L + 14 + ((w - L - 40) * i) / (labels.length - 1);
    const y = v => T + (h - T - B) * (1 - v / max), every = Math.ceil(labels.length / (w < 700 ? 6 : 12));
    const paths = series.map(s => {
        let d = "", pen = false;
        s.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? "L" : "M"}${x(i)},${y(v)}`; pen = true; });
        const dots = s.values.length <= 40 ? s.values.map((v, i) => v == null ? "" : `<circle cx="${x(i)}" cy="${y(v)}" r="3.5" fill="${s.color}" stroke="var(--card)" stroke-width="1.5"/>`).join("") : "";
        return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${dots}`;
    }).join("");
    const slot = labels.length === 1 ? 60 : (w - L - 40) / (labels.length - 1);
    const hov = labels.map((lab, i) => {
        const tip = `${lab}: ` + series.map(s => `${series.length > 1 ? `${s.name} ` : ""}${s.values[i] == null ? "ไม่มีข้อมูล" : fmtV(s.values[i]) + unit}`).join(" · ");
        return `<g class="an-col${attrs[i] ? " click" : ""}" ${attrs[i] || ""} data-tip="${esc(tip)}"><rect x="${x(i) - slot / 2}" y="${T}" width="${slot}" height="${h - T - B}" fill="transparent"/>`
            + (i % every === 0 || i === labels.length - 1 ? `<text x="${x(i)}" y="${h - 7}" text-anchor="middle" class="an-axis">${esc(lab)}</text>` : "") + `</g>`;
    }).join("");
    const leg = series.length > 1 ? `<div class="an-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>` : "";
    return `<div class="an-chart">${leg}<svg viewBox="0 0 ${w} ${h}" width="100%" role="img">${grid(w, L, max, y)}${paths}${hov}</svg><div class="an-tip" hidden></div></div>`;
}
/* โดนัท: ไม่เกิน 6 ชิ้น + "อื่น ๆ" · legend พร้อมค่าและ % */
function donut(items, { center = "รวม", status = false } = {}) {
    const total = items.reduce((a, r) => a + (r.value || 0), 0);
    if (!total) return empty("ไม่มีข้อมูล");
    let segs = items.filter(r => r.value > 0).sort((a, b) => b.value - a.value);
    if (!status && segs.length > 7) {
        const rest = segs.slice(6).reduce((a, r) => a + r.value, 0);
        segs = segs.slice(0, 6).concat([{ label: "อื่น ๆ", value: rest, color: OTHER }]);
    }
    segs = segs.map((r, i) => ({ ...r, color: r.color || CAT[i % CAT.length] }));
    const R = 90, r0 = 58, C = 110;
    let a0 = -Math.PI / 2;
    const arcs = segs.map(s => {
        const a1 = a0 + (s.value / total) * Math.PI * 2 - (segs.length > 1 ? 0.012 : 0), big = a1 - a0 > Math.PI ? 1 : 0;
        const p = (r, a) => `${C + r * Math.cos(a)},${C + r * Math.sin(a)}`;
        const d = segs.length === 1 ? `M${C - R},${C}a${R},${R} 0 1,0 ${R * 2},0a${R},${R} 0 1,0 ${-R * 2},0M${C - r0},${C}a${r0},${r0} 0 1,1 ${r0 * 2},0a${r0},${r0} 0 1,1 ${-r0 * 2},0`
            : `M${p(R, a0)}A${R},${R} 0 ${big} 1 ${p(R, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${big} 0 ${p(r0, a0)}Z`;
        a0 += (s.value / total) * Math.PI * 2;
        const pc = Math.round((s.value / total) * 1000) / 10;
        return `<g class="an-col${s.attr ? " click" : ""}" ${s.attr || ""} data-tip="${esc(`${s.label}: ${fmt(s.value)} (${pc}%)`)}"><path d="${d}" fill="${s.color}" fill-rule="evenodd"/></g>`;
    }).join("");
    const leg = segs.map(s => `<div class="an-dl${s.attr ? " click" : ""}" ${s.attr || ""}><i style="background:${s.color}"></i><span>${esc(s.label)}</span><b>${fmt(s.value)}</b><small>${Math.round((s.value / total) * 1000) / 10}%</small></div>`).join("");
    return `<div class="an-donut"><div class="an-chart"><svg viewBox="0 0 220 220" width="220" height="220" role="img">${arcs}`
        + `<text x="${C}" y="${C - 4}" text-anchor="middle" class="an-dc">${fmt(total)}</text><text x="${C}" y="${C + 16}" text-anchor="middle" class="an-axis">${esc(center)}</text></svg><div class="an-tip" hidden></div></div>`
        + `<div class="an-dlegend">${leg}</div></div>`;
}
const userAttr = u => `data-user="${esc(u.userKey)}"`;
const compAttr = c => `data-jid="${esc(c.jid)}"`;

/* ---------- แถบเลือกช่วง ---------- */
function miControls(p) {
    const ms = p.months.map(m => m.month);
    const opts = cur => p.months.map(m => `<option value="${m.month}"${m.month === cur ? " selected" : ""}>${monthLong(m.month)}${m.complete ? "" : " *"}</option>`).join("");
    const modes = [["single", "เดือนเดียว"], ["range", "ช่วงเดือน"], ["compare", "เทียบเดือน"], ["all", "ทั้งหมด"]];
    let ctl = "";
    if (MI.mode === "single") {
        const i = ms.indexOf(MI.month);
        ctl = `<button type="button" class="st-btn sm" data-mnav="-1" ${i <= 0 ? "disabled" : ""} aria-label="เดือนก่อน">‹</button>`
            + `<select id="miMonth">${opts(MI.month)}</select>`
            + `<button type="button" class="st-btn sm" data-mnav="1" ${i >= ms.length - 1 ? "disabled" : ""} aria-label="เดือนถัดไป">›</button>`;
    } else if (MI.mode === "range") {
        ctl = `<select id="miFrom">${opts(MI.from)}</select><span>ถึง</span><select id="miTo">${opts(MI.to)}</select>`;
    } else if (MI.mode === "compare") {
        ctl = `<div class="an-chips">${[...p.months].reverse().map(m => `<label class="an-chip${MI.months.includes(m.month) ? " on" : ""}"><input type="checkbox" data-cm="${m.month}"${MI.months.includes(m.month) ? " checked" : ""}>${monthName(m.month)}${m.complete ? "" : " *"}</label>`).join("")}</div>`;
    }
    return `<div class="an-mi-bar"><div class="an-seg" role="group">${modes.map(([v, l]) => `<button type="button" data-mode="${v}" aria-pressed="${MI.mode === v}">${l}</button>`).join("")}</div>`
        + `<div class="an-mi-ctl">${ctl}</div><small class="an-note">ข้อมูล ${dmy(p.dataFrom)} – ${dmy(p.dataTo)}</small></div>`;
}
function chartTools(metrics) {
    const cur = MI.metric[MI.chart] || metrics[MI.chart][0][0];
    return `<div class="an-ctools"><div class="an-seg" role="group">${[["bar", "แท่ง"], ["line", "เส้น"], ["donut", "โดนัท"]].map(([v, l]) => `<button type="button" data-chart="${v}" aria-pressed="${MI.chart === v}">${l}</button>`).join("")}</div>`
        + `<select id="miMetric">${selectOpts(metrics[MI.chart], cur)}</select>`
        + (MI.mode !== "compare" ? `<select id="miTop">${selectOpts(TOPS, MI.top)}</select>` : "") + `</div>`;
}

/* ---------- หน้า รายเดือน ---------- */
async function viewIntel() {
    const p = MI.periods = await api("GET", "/api/analytics/periods");
    if (!p.months.length) return empty("ยังไม่มีข้อมูล (รอการซิงก์ครั้งแรก)");
    const ms = p.months.map(m => m.month);
    if (!MI.month || !ms.includes(MI.month)) MI.month = p.latestComplete || p.last;
    if (!MI.from || !ms.includes(MI.from)) MI.from = ms[Math.max(0, ms.indexOf(MI.month) - 2)];
    if (!MI.to || !ms.includes(MI.to)) MI.to = MI.month;
    MI.months = MI.months.filter(m => ms.includes(m));
    if (MI.months.length < 2) MI.months = ms.filter(m => p.months.find(x => x.month === m).total > 0).slice(-3);
    if (MI.months.length < 2) MI.months = ms.slice(-2);
    const head = miControls(p);
    if (MI.mode === "compare") return head + (MI.months.length < 2 ? empty("เลือกอย่างน้อย 2 เดือน") : await viewCompare());
    return head + await viewPeriod(p);
}

async function viewPeriod(p) {
    const per = miPeriod();
    const [d, ur, cr] = await Promise.all([
        api("GET", `/api/analytics/report?${qs({ ...per, top: MI.top })}`),
        api("GET", `/api/analytics/rank/users?${qs({ ...per, ...MI.urank, pageSize: 20 })}`),
        api("GET", `/api/analytics/rank/companies?${qs({ ...per, ...MI.crank, pageSize: 20 })}`),
    ]);
    if (d.empty) return empty("ไม่มีข้อมูลในช่วงนี้");
    const k = d.kpis, v = d.previous;
    const info = p.months.find(m => m.month === d.to);
    const title = d.from === d.to ? monthLong(d.from) : MI.mode === "all" ? `ทั้งหมด (${monthName(d.from)} – ${monthName(d.to)})` : `${monthName(d.from)} – ${monthName(d.to)}`;
    const prevLbl = v ? (v.from === v.to ? monthName(v.from) : `${monthName(v.from)}–${monthName(v.to)}`) : "";
    const sub = (key, rate) => { const c = v ? change(k[key], v[key], rate) : ""; return c ? `${c} เทียบ ${prevLbl}` : ""; };
    const zero = !k.total ? `<p class="an-note">ไม่มีการค้นหาในช่วงนี้ (เก็บข้อมูลอยู่ แต่ไม่มีผู้ใช้ค้นหา)</p>` : "";
    return `<div class="an-head"><h2>${esc(title)}</h2>${d.incomplete.map(m => incompleteTag({ complete: false, partialTo: m.partialTo })).join("")}</div>` + zero
        + kpis8([
            { label: "การค้นหาทั้งหมด", value: fmt(k.total), sub: sub("total") },
            { label: "ผู้ใช้", value: fmt(k.activeUsers), sub: sub("activeUsers") },
            { label: "บริษัท (ไม่ซ้ำ)", value: fmt(k.uniqueCompanies), sub: sub("uniqueCompanies") },
            { label: "สำเร็จ", value: fmt(k.success), tone: "ok" },
            { label: "ไม่พบผล", value: fmt(k.noResult) },
            { label: "Error / ถูกปฏิเสธ", value: `${fmt(k.failed)} / ${fmt(k.denied)}`, tone: k.failed ? "bad" : "" },
            { label: "อัตราสำเร็จ", value: pct(k.successRate), sub: sub("successRate", true) },
            { label: "เฉลี่ยต่อผู้ใช้", value: k.avgPerUser == null ? "-" : fmt(k.avgPerUser), sub: sub("avgPerUser") },
        ])
        + sec("กราฟ", chartTools(METRICS) + await periodChart(d, p))
        + sec("อันดับผู้ใช้", userRank(ur), `<button type="button" class="st-btn sm" id="miUCsv">Export CSV</button>`)
        + sec("อันดับบริษัท", compRank(cr), `<button type="button" class="st-btn sm" id="miCCsv">Export CSV</button>`);
}

async function periodChart(d, p) {
    const m = MI.metric[MI.chart] || METRICS[MI.chart][0][0], per = miPeriod();
    if (MI.chart === "bar") {
        if (m === "users") return hbars2(d.topUsers.map(u => ({ label: u.name, value: u.total, sub: `${fmt(u.companies)} บริษัท`, attr: userAttr(u) })));
        if (m === "companies") return hbars2(d.topCompanies.map(c => ({ label: c.name, value: c.total, sub: `${c.jid} · ${fmt(c.uniqueUsers)} ผู้ใช้`, attr: compAttr(c) })));
        if (m === "userComp") {
            const r = await api("GET", `/api/analytics/rank/users?${qs({ ...per, sort: "companies", pageSize: MI.top })}`);
            return hbars2(r.rows.filter(u => u.companies).map(u => ({ label: u.name, value: u.companies, sub: `ค้นหา ${fmt(u.total)}`, attr: userAttr(u) })));
        }
        if (m === "compUsers") {
            const r = await api("GET", `/api/analytics/rank/companies?${qs({ ...per, sort: "users", pageSize: MI.top })}`);
            return hbars2(r.rows.map(c => ({ label: c.name, value: c.uniqueUsers, sub: `ค้นหา ${fmt(c.total)}`, attr: compAttr(c) })));
        }
        const s = await trendSeries(d);
        return vbars(s.map(x => ({ label: monthName(x.month), value: x.total, dim: !x.complete, attr: `data-gomonth="${x.month}"`,
            tip: `${monthLong(x.month)}: ${fmt(x.total)} ครั้ง · ผู้ใช้ ${fmt(x.activeUsers)} · บริษัท ${fmt(x.uniqueCompanies)}${x.complete ? "" : " (ยังไม่ครบเดือน)"}` })));
    }
    if (MI.chart === "line") {
        const s = await trendSeries(d), labels = s.map(x => monthName(x.month)), attrs = s.map(x => `data-gomonth="${x.month}"`);
        if (MKEY[m]) {
            const rate = m === "rate";
            return lines(labels, [{ name: METRICS.line.find(x => x[0] === m)[1], color: "var(--c1)", values: s.map(x => x[MKEY[m]]) }],
                { attrs, unit: rate ? "%" : "", maxV: rate ? 100 : undefined });
        }
        const top = (m === "topComp" ? d.topCompanies : d.topUsers).slice(0, Math.min(5, MI.top));
        if (!top.length) return empty("ไม่มีข้อมูล");
        const det = await Promise.all(top.map(x => m === "topComp" ? api("GET", `/api/analytics/company?jid=${encodeURIComponent(x.jid)}`)
            : api("GET", `/api/analytics/user?${qs({ key: x.userKey, from: `${p.first}-01`, to: p.dataTo })}`)));
        const idx = s.map(x => x.month);
        const series = det.map((r, i) => {
            const by = Object.fromEntries((r.monthly || []).map(x => [x.month, x.total]));
            return { name: top[i].name, color: CAT[i], values: idx.map(mm => by[mm] ?? 0) };
        });
        return lines(labels, series, { attrs });
    }
    if (m === "status") return donut(ORDER.map(key => ({ label: LABEL[key], value: d.status[key], color: COLOR[key] })), { center: "การค้นหา", status: true });
    if (m === "endpoint") return donut(d.endpoints.map(e => ({ label: e.label, value: e.total })), { center: "การเรียก API" });
    if (m === "user") return donut(othersFrom(d.topUsers.map(u => ({ label: u.name, value: u.total, attr: userAttr(u) })), d.kpis.total), { center: "การค้นหา" });
    return donut(othersFrom(d.topCompanies.map(c => ({ label: c.name, value: c.total, attr: compAttr(c) })), null), { center: "ค้นหาบริษัท" });
}
/* ส่วนที่เหลือนอก Top N -> "อื่น ๆ" (ให้ผลรวมของโดนัทตรงกับยอดจริง) */
function othersFrom(items, total) {
    const top = items.slice(0, 6), sum = items.reduce((a, r) => a + r.value, 0);
    const rest = (total != null ? total : sum) - top.reduce((a, r) => a + r.value, 0);
    return rest > 0 ? top.concat([{ label: "อื่น ๆ", value: rest, color: OTHER }]) : top;
}
/* แนวโน้มรายเดือน: เดือนเดียว -> แสดงทุกเดือน (ให้เห็นบริบท) · ช่วง / ทั้งหมด -> เดือนในช่วง */
async function trendSeries(d) {
    if (MI.mode !== "single") return d.series;
    const all = await api("GET", "/api/analytics/report?from=all&top=5");
    return all.series;
}

function userRank(r) {
    const u = MI.urank;
    const tools = `<div class="an-tools"><input id="miUQ" placeholder="ค้นหาผู้ใช้" value="${esc(u.search)}">`
        + `<select id="miUSort">${selectOpts([["total", "ค้นหามากสุด"], ["companies", "บริษัทมากสุด"], ["success", "สำเร็จมากสุด"], ["failed", "Error มากสุด"], ["last", "ใช้งานล่าสุด"]], u.sort)}</select></div>`;
    if (!r.rows.length) return tools + empty("ไม่มีผู้ใช้ในช่วงนี้");
    return tools + `<div class="tblw"><table><thead><tr><th class="num">#</th><th>ผู้ใช้</th><th>อีเมล</th><th class="num">ค้นหา</th><th class="num">บริษัท</th><th class="num">สำเร็จ</th><th class="num">ไม่พบผล</th><th class="num">Error</th><th>ใช้งานล่าสุด</th></tr></thead><tbody>`
        + r.rows.map(x => `<tr class="an-click" ${userAttr(x)}><td class="num">${x.rank}</td><td><b>${esc(x.name)}</b>${x.identity === "ESTIMATED_IP" ? `<span class="an-tag">ประมาณการ</span>` : ""}</td><td>${esc(x.email || "-")}</td>`
            + `<td class="num">${fmt(x.total)}</td><td class="num">${fmt(x.companies)}</td><td class="num ok">${fmt(x.success)}</td><td class="num">${fmt(x.noResult)}</td><td class="num bad">${fmt(x.failed)}</td><td>${when(x.lastActive)}</td></tr>`).join("")
        + `</tbody></table></div>` + pager(r.page, r.pageSize, r.totalRows, "miupage");
}
function compRank(r) {
    const c = MI.crank;
    const tools = `<div class="an-tools"><input id="miCQ" placeholder="ชื่อบริษัท / JID" value="${esc(c.search)}">`
        + `<select id="miCSort">${selectOpts([["total", "ค้นหามากสุด"], ["users", "ผู้ใช้มากสุด"], ["last", "ค้นหาล่าสุด"], ["first", "ค้นหาครั้งแรก"]], c.sort)}</select></div>`;
    if (!r.rows.length) return tools + empty("ไม่มีการค้นหาบริษัทในช่วงนี้");
    return tools + `<div class="tblw"><table><thead><tr><th class="num">#</th><th>บริษัท</th><th>JID</th><th class="num">ค้นหา</th><th class="num">ผู้ใช้</th><th>ค้นหาครั้งแรก</th><th>ค้นหาล่าสุด</th></tr></thead><tbody>`
        + r.rows.map(x => `<tr class="an-click" ${compAttr(x)}><td class="num">${x.rank}</td><td><b>${esc(x.name)}</b></td><td class="mono">${esc(x.jid)}</td>`
            + `<td class="num">${fmt(x.total)}</td><td class="num">${fmt(x.uniqueUsers)}</td><td>${when(x.firstSearched)}</td><td>${when(x.lastSearched)}</td></tr>`).join("")
        + `</tbody></table></div>` + pager(r.page, r.pageSize, r.totalRows, "micpage");
}

/* ---------- เทียบหลายเดือน ---------- */
async function viewCompare() {
    const d = await api("GET", `/api/analytics/compare?months=${MI.months.join(",")}`);
    const ms = d.months, m = MI.metric[MI.chart] || CMP_METRICS[MI.chart][0][0];
    const ROWS = [["total", "การค้นหา"], ["activeUsers", "ผู้ใช้"], ["uniqueCompanies", "บริษัท (ไม่ซ้ำ)"], ["success", "สำเร็จ"], ["noResult", "ไม่พบผล"],
                  ["failed", "Error"], ["successRate", "อัตราสำเร็จ"], ["avgPerUser", "เฉลี่ยต่อผู้ใช้"]];
    const BAD = { noResult: 1, failed: 1 };
    const table = `<div class="tblw"><table class="an-cmp"><thead><tr><th>ตัวชี้วัด</th>${ms.map((x, i) => `<th class="num">${monthName(x.month)}${x.complete ? "" : " *"}</th>${i ? `<th class="num an-chg">เปลี่ยนแปลง</th>` : ""}`).join("")}</tr></thead><tbody>`
        + ROWS.map(([key, lab]) => `<tr><td>${lab}</td>${ms.map((x, i) => `<td class="num"><b>${key === "successRate" ? pct(x.kpis[key]) : fmt(x.kpis[key])}</b></td>`
            + (i ? deltaCell(x.change && x.change[key] ? x.change[key] : diff(x.kpis[key], ms[i - 1].kpis[key]), key === "successRate", BAD[key]) : "")).join("")}</tr>`).join("")
        + `</tbody></table></div>`;
    const inc = ms.filter(x => !x.complete);
    let chart;
    if (MI.chart === "bar") {
        const rate = m === "successRate";
        chart = vbars(ms.map((x, i) => ({ label: monthName(x.month), value: x.kpis[m], color: CAT[i % CAT.length], dim: !x.complete, attr: `data-gomonth="${x.month}"` })),
            { unit: rate ? "%" : "", fmtV: rate ? (v => v == null ? "-" : `${v}`) : fmt });
    } else if (MI.chart === "line") {
        const n = Math.max(...ms.map(x => x.daily.length));
        chart = lines(Array.from({ length: n }, (_, i) => String(i + 1)),
            ms.map((x, i) => ({ name: monthName(x.month), color: CAT[i % CAT.length], values: Array.from({ length: n }, (_, j) => j < x.daily.length ? x.daily[j] : null) })), { unit: " ครั้ง" });
    } else {
        chart = donut(ms.map((x, i) => ({ label: monthName(x.month), value: x.kpis.total, color: CAT[i % CAT.length], attr: `data-gomonth="${x.month}"` })), { center: "การค้นหา", status: true });
    }
    const tops = (key, attr, sub) => `<div class="an-cmpgrid">${ms.map((x, i) => `<div><h3><i style="background:${CAT[i % CAT.length]}"></i>${monthName(x.month)}</h3>`
        + (x[key].length ? `<ol>${x[key].map(r => `<li class="an-click" ${attr(r)}><span>${esc(r.name)}</span><b>${fmt(r.total)}</b>${sub(r)}</li>`).join("")}</ol>` : empty("ไม่มีข้อมูล")) + `</div>`).join("")}</div>`;
    return (inc.length ? `<p class="an-note">* ${inc.map(x => `${monthName(x.month)} ยังไม่ครบเดือน${x.partialTo ? ` (ถึง ${dmy(x.partialTo)})` : ""}`).join(" · ")}</p>` : "")
        + sec("เทียบตัวชี้วัด", table)
        + sec("กราฟ", chartTools(CMP_METRICS) + chart)
        + sec("ผู้ใช้ Top 5 ของแต่ละเดือน", tops("topUsers", userAttr, r => `<small>${fmt(r.companies)} บริษัท</small>`))
        + sec("บริษัท Top 5 ของแต่ละเดือน", tops("topCompanies", compAttr, r => `<small>${esc(r.jid)}</small>`));
}

/* ---------- หน้าบริษัท ---------- */
async function viewCompany() {
    const per = MI.mode === "compare" ? { from: "all" } : miPeriod();
    const d = await api("GET", `/api/analytics/company?${qs({ jid: A.company, ...per })}`);
    const t = d.totals;
    const rng = d.from === d.to ? monthLong(d.from) : `${monthName(d.from)} – ${monthName(d.to)}`;
    const head = `<button type="button" class="st-btn sm an-back" id="anBack">‹ กลับ</button><div class="an-head"><h2>${esc(d.name)}</h2><span class="an-tag mono">JID ${esc(d.jid)}</span>`
        + `<small>${esc(rng)}${d.names.length > 1 ? ` · ชื่อที่ใช้ค้น: ${d.names.map(esc).join(", ")}` : ""}</small></div>`;
    const monthly = d.monthly;
    return head + kpis([
        { label: "การค้นหา", value: fmt(t.total) },
        { label: "ผู้ใช้ (ไม่ซ้ำ)", value: fmt(t.uniqueUsers) },
        { label: "สำเร็จ", value: fmt(t.success), sub: `อัตราสำเร็จ ${pct(t.successRate)}`, tone: "ok" },
        { label: "ค้นหาครั้งแรก", value: dmy((t.firstSearched || "").slice(0, 10)) },
        { label: "ค้นหาล่าสุด", value: dmy((t.lastSearched || "").slice(0, 10)) },
    ])
        + sec("ประวัติรายเดือน (ทั้งหมด)", lines(monthly.map(x => monthName(x.month)), [
            { name: "การค้นหา", color: "var(--c1)", values: monthly.map(x => x.total) },
            { name: "ผู้ใช้", color: "var(--c2)", values: monthly.map(x => x.uniqueUsers) }]))
        + `<div class="an-two">${sec("ผู้ใช้ที่ค้นหาบริษัทนี้", donut(othersFrom(d.users.map(u => ({ label: u.name, value: u.total, attr: userAttr(u) })), t.total), { center: "การค้นหา" }))}`
        + sec("รายชื่อผู้ใช้", !d.users.length ? empty("ไม่มีข้อมูล") : `<div class="tblw"><table><thead><tr><th>ผู้ใช้</th><th class="num">ค้นหา</th><th>ล่าสุด</th></tr></thead><tbody>`
            + d.users.map(u => `<tr class="an-click" ${userAttr(u)}><td><b>${esc(u.name)}</b></td><td class="num">${fmt(u.total)}</td><td>${when(u.lastSearched)}</td></tr>`).join("") + `</tbody></table></div>`) + `</div>`;
}

/* ---------- เหตุการณ์ (เรียกจาก bind() ใน analytics.js) ---------- */
function miRange() {
    /* ช่วงวันของมุมมองปัจจุบัน -> ใช้กับหน้าผู้ใช้ (รายวัน) */
    const p = MI.periods;
    if (!p) return null;
    if (MI.mode === "all" || MI.mode === "compare") return { from: p.dataFrom, to: p.dataTo };
    const f = MI.mode === "range" ? MI.from : MI.month, t = MI.mode === "range" ? MI.to : MI.month;
    const end = new Date(Date.UTC(Number(t.slice(0, 4)), Number(t.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return { from: `${f}-01`, to: end < p.dataTo ? end : p.dataTo };
}
function miClick(t) {
    const go = t.closest("[data-gomonth]");
    if (go) { MI.mode = "single"; MI.month = go.dataset.gomonth; miReset(); render(); return true; }
    const b = t.closest("[data-mode]"); if (b) { MI.mode = b.dataset.mode; miReset(); render(); return true; }
    const c = t.closest("[data-chart]"); if (c) { MI.chart = c.dataset.chart; render(); return true; }
    const nav = t.closest("[data-mnav]");
    if (nav) { const ms = MI.periods.months.map(m => m.month), i = ms.indexOf(MI.month) + Number(nav.dataset.mnav); if (ms[i]) { MI.month = ms[i]; miReset(); render(); } return true; }
    const j = t.closest("[data-jid]"); if (j) { A.company = j.dataset.jid; window.scrollTo(0, 0); render(); return true; }
    if (t.dataset.miupage) { MI.urank.page = Number(t.dataset.miupage); render(); return true; }
    if (t.dataset.micpage) { MI.crank.page = Number(t.dataset.micpage); render(); return true; }
    if (t.id === "miUCsv") { download(`/api/analytics/export/rank-users?${qs(miPeriod())}`); return true; }
    if (t.id === "miCCsv") { download(`/api/analytics/export/rank-companies?${qs(miPeriod())}`); return true; }
    return false;
}
function miReset() { MI.urank.page = 1; MI.crank.page = 1; }
function miChange(t) {
    const id = t.id;
    if (id === "miMonth") { MI.month = t.value; miReset(); }
    else if (id === "miFrom") { MI.from = t.value; if (MI.from > MI.to) MI.to = MI.from; miReset(); }
    else if (id === "miTo") { MI.to = t.value; if (MI.to < MI.from) MI.from = MI.to; miReset(); }
    else if (id === "miMetric") MI.metric[MI.chart] = t.value;
    else if (id === "miTop") MI.top = Number(t.value);
    else if (id === "miUSort") { MI.urank.sort = t.value; MI.urank.page = 1; }
    else if (id === "miCSort") { MI.crank.sort = t.value; MI.crank.page = 1; }
    else if (t.dataset.cm) {
        const m = t.dataset.cm;
        MI.months = t.checked ? [...new Set([...MI.months, m])].sort().slice(-12) : MI.months.filter(x => x !== m);
    } else return false;
    render();
    return true;
}
function miInput(t, refocus) {
    if (t.id === "miUQ") { MI.urank.search = t.value; MI.urank.page = 1; refocus("miUQ"); return true; }
    if (t.id === "miCQ") { MI.crank.search = t.value; MI.crank.page = 1; refocus("miCQ"); return true; }
    return false;
}
