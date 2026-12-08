/*
  analytics-monthly.js - แท็บ "รายเดือน" ของ User Analytics (สรุปประจำเดือน ดูย้อนหลัง)
    เดือนเดียว : ตัวเลขหลัก 4 ตัว (เทียบเดือนก่อน) + ผู้ใช้ Top 10 + บริษัท Top 10 + ตารางสรุปทุกเดือน (คลิก = เปิดเดือนนั้น)
    เทียบเดือน : ตารางตัวชี้วัด + Top 5 ของแต่ละเดือน
    ทั้งหมด    : ตัวเลขหลัก + กราฟปริมาณรายเดือน + Top 10
    ดูทั้งหมด  : ตารางอันดับเต็ม (ผู้ใช้ / บริษัท) เรียง / ค้นหา / แบ่งหน้า / CSV · หน้าบริษัท (JID)
  ข้อมูล: /api/analytics/summaries · summary/<เดือน> (สรุปที่ puller บันทึกถาวรใน MonthlySummary)
          report?from=all · compare · rank/* · company (analytics_service.py)
  ใช้ helper จาก analytics.js (esc, fmt, api, kpis, sec, pager ...) -> ไฟล์นี้โหลดก่อน analytics.js และถูกเรียกตอน render เท่านั้น
*/
const MI = { mode: "single", month: null, months: [], rank: null, periods: null,
             urank: { page: 1, sort: "total", search: "" }, crank: { page: 1, sort: "total", search: "" } };
const CAT = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)", "var(--c7)", "var(--c8)"];

/* ---------- ช่วยเหลือ ---------- */
const monthLong = m => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("th-TH", { month: "long", year: "numeric", timeZone: "UTC" });
const dmy = d => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "-";
const userAttr = u => `data-user="${esc(u.userKey)}"`;
const compAttr = c => `data-jid="${esc(c.jid)}"`;
function miPeriod() { return MI.mode === "single" ? { from: MI.month, to: MI.month } : { from: "all" }; }
function change(cur, prev, rate) {
    if (cur == null || prev == null) return "";
    const d = Math.round((cur - prev) * 10) / 10;
    if (!d) return "เท่าเดือนก่อน";
    if (rate) return `${d > 0 ? "▲" : "▼"} ${Math.abs(d)} จุด`;
    if (!prev) return "ใหม่";
    return `${d > 0 ? "▲" : "▼"} ${Math.abs(Math.round((d / prev) * 1000) / 10)}%`;
}
function diff(cur, prev) {
    if (cur == null || prev == null) return null;
    return { abs: Math.round((cur - prev) * 10) / 10, pct: prev ? Math.round(((cur - prev) / prev) * 1000) / 10 : null };
}
function deltaCell(c, rate, invert) {
    if (!c || c.abs == null) return `<td class="num">-</td>`;
    if (!c.abs) return `<td class="num">0</td>`;
    const cls = (c.abs > 0) !== !!invert ? "ok" : "bad";
    const txt = rate ? `${c.abs > 0 ? "+" : ""}${c.abs} จุด` : `${c.abs > 0 ? "+" : ""}${fmt(c.abs)} · ${c.pct == null ? "ใหม่" : `${c.pct > 0 ? "+" : ""}${c.pct}%`}`;
    return `<td class="num ${cls}">${txt}</td>`;
}
const incompleteTag = m => m && !m.complete ? `<span class="an-tag wr">ยังไม่ครบเดือน${m.partialTo ? ` (ถึง ${dmy(m.partialTo)})` : ""}</span>` : "";
function selectOpts(list, cur) { return list.map(([v, l]) => `<option value="${v}"${String(v) === String(cur) ? " selected" : ""}>${esc(l)}</option>`).join(""); }

/* ---------- กราฟ ---------- */
/* แท่งแนวตั้ง (ชุดเดียว) */
function vbars(items, { w = 900, h = 220, color = "var(--c1)" } = {}) {
    if (!items.length) return empty("ไม่มีข้อมูล");
    const L = 48, B = 26, T = 18, max = niceMax(Math.max(1, ...items.map(r => r.value || 0)));
    const slot = (w - L - 8) / items.length, bw = Math.max(3, Math.min(40, slot * 0.62));
    const y = v => T + (h - T - B) * (1 - v / max), every = Math.ceil(items.length / (w < 700 ? 6 : 12));
    const cols = items.map((r, i) => {
        const cx = L + slot * i + slot / 2, v = r.value || 0, hh = Math.max(v ? 1 : 0, y(0) - y(v));
        return `<g class="an-col${r.attr ? " click" : ""}" ${r.attr || ""} data-tip="${esc(r.tip || `${r.label}: ${fmt(r.value)}`)}">`
            + `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${h - T - B}" fill="transparent"/>`
            + `<path d="${topRounded(cx - bw / 2, y(0) - hh, bw, hh)}" fill="${color}" ${r.dim ? 'opacity=".45"' : ""}/>`
            + (items.length <= 14 ? `<text x="${cx}" y="${y(v) - 5}" text-anchor="middle" class="an-axis strong">${fmt(v)}</text>` : "")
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
/* เส้นหลายชุด (หน้าบริษัท) */
function lines(labels, series, { w = 900, h = 220 } = {}) {
    if (!labels.length || !series.length) return empty("ไม่มีข้อมูล");
    const L = 48, B = 26, T = 16, max = niceMax(Math.max(1, ...series.flatMap(s => s.values).filter(v => v != null)));
    const x = i => labels.length === 1 ? (L + w) / 2 : L + 14 + ((w - L - 40) * i) / (labels.length - 1);
    const y = v => T + (h - T - B) * (1 - v / max), every = Math.ceil(labels.length / (w < 700 ? 6 : 12));
    const paths = series.map(s => `<path d="${s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v || 0)}`).join("")}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round"/>`
        + s.values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v || 0)}" r="3" fill="${s.color}"/>`).join("")).join("");
    const slot = labels.length === 1 ? 60 : (w - L - 40) / (labels.length - 1);
    const hov = labels.map((lab, i) => `<g class="an-col" data-tip="${esc(`${lab}: ` + series.map(s => `${s.name} ${fmt(s.values[i])}`).join(" · "))}">`
        + `<rect x="${x(i) - slot / 2}" y="${T}" width="${slot}" height="${h - T - B}" fill="transparent"/>`
        + (i % every === 0 || i === labels.length - 1 ? `<text x="${x(i)}" y="${h - 7}" text-anchor="middle" class="an-axis">${esc(lab)}</text>` : "") + `</g>`).join("");
    const leg = `<div class="an-legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join("")}</div>`;
    return `<div class="an-chart">${leg}<svg viewBox="0 0 ${w} ${h}" width="100%" role="img">${grid(w, L, max, y)}${paths}${hov}</svg><div class="an-tip" hidden></div></div>`;
}

/* ---------- ส่วนที่ใช้ร่วม ---------- */
function mainKpis(k, prev) {
    const sub = (key, rate) => prev ? change(k[key], prev[key], rate) : "";
    return kpis([
        { label: "การค้นหา", value: fmt(k.total), sub: sub("total") },
        { label: "ผู้ใช้", value: fmt(k.activeUsers), sub: sub("activeUsers") },
        { label: "บริษัท (ไม่ซ้ำ)", value: fmt(k.uniqueCompanies), sub: sub("uniqueCompanies") },
        { label: "อัตราสำเร็จ", value: pct(k.successRate), sub: sub("successRate", true), tone: k.failed ? "" : "ok" },
    ]);
}
function topTwo(users, companies) {
    const more = kind => `<button type="button" class="st-btn sm" data-rank="${kind}">ดูทั้งหมด</button>`;
    return `<div class="an-two">${sec("ผู้ใช้ Top 10", hbars2(users.map(u => ({ label: u.name, value: u.total, sub: `${fmt(u.companies)} บริษัท`, attr: userAttr(u) }))), more("users"))}`
        + sec("บริษัท Top 10", hbars2(companies.map(c => ({ label: c.name, value: c.total, sub: `${fmt(c.uniqueUsers)} ผู้ใช้`, attr: compAttr(c) }))), more("companies")) + `</div>`;
}
function miBar(p) {
    const modes = [["single", "เดือนเดียว"], ["compare", "เทียบเดือน"], ["all", "ทั้งหมด"]];
    let ctl = "";
    if (MI.mode === "single") {
        const ms = p.months.map(m => m.month), i = ms.indexOf(MI.month);
        ctl = `<button type="button" class="st-btn sm" data-mnav="-1" ${i <= 0 ? "disabled" : ""} aria-label="เดือนก่อน">‹</button>`
            + `<select id="miMonth">${[...p.months].reverse().map(m => `<option value="${m.month}"${m.month === MI.month ? " selected" : ""}>${monthLong(m.month)}${m.complete ? "" : " *"}</option>`).join("")}</select>`
            + `<button type="button" class="st-btn sm" data-mnav="1" ${i >= ms.length - 1 ? "disabled" : ""} aria-label="เดือนถัดไป">›</button>`;
    } else if (MI.mode === "compare") {
        ctl = `<div class="an-chips">${[...p.months].reverse().map(m => `<label class="an-chip${MI.months.includes(m.month) ? " on" : ""}"><input type="checkbox" data-cm="${m.month}"${MI.months.includes(m.month) ? " checked" : ""}>${monthName(m.month)}</label>`).join("")}</div>`;
    }
    return `<div class="an-mi-bar"><div class="an-seg" role="group">${modes.map(([v, l]) => `<button type="button" data-mode="${v}" aria-pressed="${MI.mode === v}">${l}</button>`).join("")}</div>`
        + `<div class="an-mi-ctl">${ctl}</div></div>`;
}

/* ---------- หน้า รายเดือน ---------- */
async function viewIntel() {
    const p = MI.periods = await api("GET", "/api/analytics/periods");
    if (!p.months.length) return empty("ยังไม่มีข้อมูล (รอการซิงก์ครั้งแรก)");
    const ms = p.months.map(m => m.month);
    if (!MI.month || !ms.includes(MI.month)) MI.month = p.latestComplete || p.last;
    MI.months = MI.months.filter(m => ms.includes(m));
    if (MI.months.length < 2) MI.months = ms.filter(m => p.months.find(x => x.month === m).total > 0).slice(-3);
    if (MI.months.length < 2) MI.months = ms.slice(-2);
    if (MI.rank) return await viewRank();
    const bar = miBar(p);
    if (MI.mode === "compare") return bar + (MI.months.length < 2 ? empty("เลือกอย่างน้อย 2 เดือน") : await viewCompare());
    if (MI.mode === "all") return bar + await viewAll(p);
    return bar + await viewMonth();
}

async function viewMonth() {
    const [d, list] = await Promise.all([api("GET", `/api/analytics/summary/${MI.month}`), api("GET", "/api/analytics/summaries")]);
    const k = d.kpis;
    const head = `<div class="an-head"><h2>สรุปเดือน${esc(monthLong(d.month))}</h2>${incompleteTag(d)}`
        + `<button type="button" class="st-btn sm an-right" id="miSumCsv">Export CSV</button></div>`;
    const body = !k.total ? `<p class="an-note">ไม่มีการค้นหาในเดือนนี้</p>` : topTwo(d.topUsers, d.topCompanies);
    const hist = `<div class="tblw"><table><thead><tr><th>เดือน</th><th class="num">การค้นหา</th><th class="num">ผู้ใช้</th><th class="num">บริษัท</th><th class="num">อัตราสำเร็จ</th><th>ผู้ใช้อันดับ 1</th><th>บริษัทอันดับ 1</th></tr></thead><tbody>`
        + list.map(m => `<tr class="an-click${m.month === d.month ? " sel" : ""}" data-gomonth="${m.month}"><td><b>${monthName(m.month)}</b>${m.complete ? "" : " *"}</td>`
            + `<td class="num">${fmt(m.kpis.total)}</td><td class="num">${fmt(m.kpis.activeUsers)}</td><td class="num">${fmt(m.kpis.uniqueCompanies)}</td><td class="num">${pct(m.kpis.successRate)}</td>`
            + `<td>${m.topUser ? `${esc(m.topUser.name)} <small class="an-mut">${fmt(m.topUser.total)}</small>` : "-"}</td>`
            + `<td>${m.topCompany ? `${esc(m.topCompany.name)} <small class="an-mut">${fmt(m.topCompany.total)}</small>` : "-"}</td></tr>`).join("")
        + `</tbody></table></div>`;
    return head + mainKpis(k, d.previous) + body + sec("สรุปทุกเดือน", hist);
}

async function viewAll(p) {
    const d = await api("GET", "/api/analytics/report?from=all&top=10");
    const s = d.series;
    return `<div class="an-head"><h2>ทั้งหมด</h2><small>${dmy(p.dataFrom)} – ${dmy(p.dataTo)}</small></div>` + mainKpis(d.kpis)
        + sec("การค้นหารายเดือน", vbars(s.map(x => ({ label: monthName(x.month), value: x.total, dim: !x.complete, attr: `data-gomonth="${x.month}"`,
            tip: `${monthLong(x.month)}: ${fmt(x.total)} ครั้ง · ผู้ใช้ ${fmt(x.activeUsers)} · บริษัท ${fmt(x.uniqueCompanies)}` }))))
        + topTwo(d.topUsers, d.topCompanies);
}

/* ---------- เทียบหลายเดือน ---------- */
async function viewCompare() {
    const ms = (await api("GET", `/api/analytics/compare?months=${MI.months.join(",")}`)).months;
    const ROWS = [["total", "การค้นหา"], ["activeUsers", "ผู้ใช้"], ["uniqueCompanies", "บริษัท (ไม่ซ้ำ)"], ["failed", "Error"], ["successRate", "อัตราสำเร็จ"]];
    const table = `<div class="tblw"><table class="an-cmp"><thead><tr><th></th>${ms.map((x, i) => `<th class="num">${monthName(x.month)}${x.complete ? "" : " *"}</th>${i ? `<th class="num an-chg">เปลี่ยนแปลง</th>` : ""}`).join("")}</tr></thead><tbody>`
        + ROWS.map(([key, lab]) => `<tr><td>${lab}</td>${ms.map((x, i) => `<td class="num"><b>${key === "successRate" ? pct(x.kpis[key]) : fmt(x.kpis[key])}</b></td>`
            + (i ? deltaCell(diff(x.kpis[key], ms[i - 1].kpis[key]), key === "successRate", key === "failed") : "")).join("")}</tr>`).join("")
        + `</tbody></table></div>`;
    const tops = (key, attr) => `<div class="an-cmpgrid">${ms.map((x, i) => `<div><h3><i style="background:${CAT[i % CAT.length]}"></i>${monthName(x.month)}</h3>`
        + (x[key].length ? `<ol>${x[key].map(r => `<li class="an-click" ${attr(r)}><span>${esc(r.name)}</span><b>${fmt(r.total)}</b></li>`).join("")}</ol>` : empty("ไม่มีข้อมูล")) + `</div>`).join("")}</div>`;
    return sec("เทียบตัวชี้วัด", table) + sec("ผู้ใช้ Top 5", tops("topUsers", userAttr)) + sec("บริษัท Top 5", tops("topCompanies", compAttr));
}

/* ---------- อันดับเต็ม (ดูทั้งหมด) ---------- */
async function viewRank() {
    const per = miPeriod(), users = MI.rank === "users", st = users ? MI.urank : MI.crank;
    const r = await api("GET", `/api/analytics/rank/${MI.rank}?${qs({ ...per, ...st, pageSize: 50 })}`);
    const title = `${users ? "อันดับผู้ใช้" : "อันดับบริษัท"} · ${MI.mode === "single" ? monthLong(MI.month) : "ทั้งหมด"}`;
    const sorts = users ? [["total", "ค้นหามากสุด"], ["companies", "บริษัทมากสุด"], ["failed", "Error มากสุด"], ["last", "ใช้งานล่าสุด"]]
        : [["total", "ค้นหามากสุด"], ["users", "ผู้ใช้มากสุด"], ["last", "ค้นหาล่าสุด"]];
    const tools = `<div class="an-tools"><input id="miRQ" placeholder="${users ? "ค้นหาผู้ใช้" : "ชื่อบริษัท / JID"}" value="${esc(st.search)}">`
        + `<select id="miRSort">${selectOpts(sorts, st.sort)}</select><button type="button" class="st-btn" id="miRCsv">Export CSV</button></div>`;
    let body;
    if (!r.rows.length) body = empty("ไม่มีข้อมูล");
    else if (users) body = `<div class="tblw"><table><thead><tr><th class="num">#</th><th>ผู้ใช้</th><th>อีเมล</th><th class="num">ค้นหา</th><th class="num">บริษัท</th><th class="num">สำเร็จ</th><th class="num">ไม่พบผล</th><th class="num">Error</th><th>ใช้งานล่าสุด</th></tr></thead><tbody>`
        + r.rows.map(x => `<tr class="an-click" ${userAttr(x)}><td class="num">${x.rank}</td><td><b>${esc(x.name)}</b></td><td>${esc(x.email || "-")}</td><td class="num">${fmt(x.total)}</td><td class="num">${fmt(x.companies)}</td>`
            + `<td class="num ok">${fmt(x.success)}</td><td class="num">${fmt(x.noResult)}</td><td class="num bad">${fmt(x.failed)}</td><td>${when(x.lastActive)}</td></tr>`).join("") + `</tbody></table></div>`;
    else body = `<div class="tblw"><table><thead><tr><th class="num">#</th><th>บริษัท</th><th>JID</th><th class="num">ค้นหา</th><th class="num">ผู้ใช้</th><th>ค้นหาครั้งแรก</th><th>ค้นหาล่าสุด</th></tr></thead><tbody>`
        + r.rows.map(x => `<tr class="an-click" ${compAttr(x)}><td class="num">${x.rank}</td><td><b>${esc(x.name)}</b></td><td class="mono">${esc(x.jid)}</td><td class="num">${fmt(x.total)}</td><td class="num">${fmt(x.uniqueUsers)}</td>`
            + `<td>${when(x.firstSearched)}</td><td>${when(x.lastSearched)}</td></tr>`).join("") + `</tbody></table></div>`;
    return `<button type="button" class="st-btn sm an-back" id="miRBack">‹ กลับ</button>` + sec(title, tools + body + pager(r.page, r.pageSize, r.totalRows, "mirpage"));
}

/* ---------- หน้าบริษัท ---------- */
async function viewCompany() {
    const per = MI.mode === "single" ? miPeriod() : { from: "all" };
    const d = await api("GET", `/api/analytics/company?${qs({ jid: A.company, ...per })}`);
    const t = d.totals;
    const rng = d.from === d.to ? monthLong(d.from) : "ทั้งหมด";
    return `<button type="button" class="st-btn sm an-back" id="anBack">‹ กลับ</button><div class="an-head"><h2>${esc(d.name)}</h2><span class="an-tag mono">JID ${esc(d.jid)}</span>`
        + `<small>${esc(rng)}${d.names.length > 1 ? ` · ชื่อที่ใช้ค้น: ${d.names.map(esc).join(", ")}` : ""}</small></div>`
        + kpis([
            { label: "การค้นหา", value: fmt(t.total) },
            { label: "ผู้ใช้ (ไม่ซ้ำ)", value: fmt(t.uniqueUsers) },
            { label: "อัตราสำเร็จ", value: pct(t.successRate) },
            { label: "ค้นหาล่าสุด", value: dmy((t.lastSearched || "").slice(0, 10)) },
        ])
        + `<div class="an-two">${sec("รายเดือน", lines(d.monthly.map(x => monthName(x.month)), [
            { name: "การค้นหา", color: "var(--c1)", values: d.monthly.map(x => x.total) },
            { name: "ผู้ใช้", color: "var(--c2)", values: d.monthly.map(x => x.uniqueUsers) }], { w: 560 }))}`
        + sec("ผู้ใช้ที่ค้นหา", hbars2(d.users.slice(0, 10).map(u => ({ label: u.name, value: u.total, sub: when(u.lastSearched), attr: userAttr(u) })))) + `</div>`;
}

/* ---------- เหตุการณ์ (เรียกจาก bind() ใน analytics.js) ---------- */
function miRange() {
    /* ช่วงวันของมุมมองปัจจุบัน -> ใช้กับหน้าผู้ใช้ (รายวัน) */
    const p = MI.periods;
    if (!p) return null;
    if (MI.mode !== "single") return { from: p.dataFrom, to: p.dataTo };
    const end = new Date(Date.UTC(Number(MI.month.slice(0, 4)), Number(MI.month.slice(5, 7)), 0)).toISOString().slice(0, 10);
    return { from: `${MI.month}-01`, to: end < p.dataTo ? end : p.dataTo };
}
function miReset() { MI.urank.page = 1; MI.crank.page = 1; }
function miClick(t) {
    const go = t.closest("[data-gomonth]");
    if (go) { MI.mode = "single"; MI.month = go.dataset.gomonth; miReset(); window.scrollTo(0, 0); render(); return true; }
    const b = t.closest("[data-mode]"); if (b) { MI.mode = b.dataset.mode; miReset(); render(); return true; }
    const nav = t.closest("[data-mnav]");
    if (nav) { const ms = MI.periods.months.map(m => m.month), i = ms.indexOf(MI.month) + Number(nav.dataset.mnav); if (ms[i]) { MI.month = ms[i]; miReset(); render(); } return true; }
    const rk = t.closest("[data-rank]"); if (rk) { MI.rank = rk.dataset.rank; miReset(); window.scrollTo(0, 0); render(); return true; }
    const j = t.closest("[data-jid]"); if (j) { A.company = j.dataset.jid; window.scrollTo(0, 0); render(); return true; }
    if (t.id === "miRBack") { MI.rank = null; render(); return true; }
    if (t.dataset.mirpage) { (MI.rank === "users" ? MI.urank : MI.crank).page = Number(t.dataset.mirpage); render(); return true; }
    if (t.id === "miRCsv") { download(`/api/analytics/export/rank-${MI.rank}?${qs(miPeriod())}`); return true; }
    if (t.id === "miSumCsv") { download(`/api/analytics/export/summary?month=${MI.month}`); return true; }
    return false;
}
function miChange(t) {
    if (t.id === "miMonth") { MI.month = t.value; miReset(); }
    else if (t.id === "miRSort") { const st = MI.rank === "users" ? MI.urank : MI.crank; st.sort = t.value; st.page = 1; }
    else if (t.dataset.cm) {
        const m = t.dataset.cm;
        MI.months = t.checked ? [...new Set([...MI.months, m])].sort().slice(-12) : MI.months.filter(x => x !== m);
    } else return false;
    render();
    return true;
}
function miInput(t, refocus) {
    if (t.id !== "miRQ") return false;
    const st = MI.rank === "users" ? MI.urank : MI.crank;
    st.search = t.value; st.page = 1; refocus("miRQ");
    return true;
}
