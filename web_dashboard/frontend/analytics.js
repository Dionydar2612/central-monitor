/* =====================================================================
   analytics.js - หน้า User Analytics (analytics.html) · admin เท่านั้น
     ภาพรวม   : ยอดค้นหา / ผู้ใช้ / สำเร็จ / Error / ถูกปฏิเสธ + กราฟรายวัน (แยกสถานะ) / รายเดือน / หมวด / อันดับ
     ผู้ใช้    : ตาราง ค้นหา / เรียง / แบ่งหน้า / Export CSV -> คลิก = รายละเอียดผู้ใช้ (สถิติ + คำค้น + ประวัติ raw)
     รายเดือน : ทุกเดือน + เทียบเดือนก่อน -> คลิก = รายละเอียดเดือน + Export
     ตั้งค่า   : ไฟล์ log (เลือกจาก path) · ซิงก์ทุกกี่นาที · เก็บ raw กี่วัน · เปิด / ปิด
   ข้อมูลทั้งหมดอ่านจากสถิติที่ central-puller สรุปไว้ (ไม่คำนวณจาก log ตอนเปิดหน้า)
   ===================================================================== */
"use strict";
const $ = id => document.getElementById(id);
const A = { tab: "overview", user: null, month: null, from: "", to: "", touched: false, status: null, rk: 0,
            users: { search: "", sort: "total", page: 1 }, hist: { page: 1, kind: "search" }, mpage: 1 };
const COLOR = { success: "#10c27a", noResult: "#8fa0c2", unknown: "#c3d3ee", denied: "#f5a524", failed: "#e5484d" };
const LABEL = { success: "สำเร็จ", noResult: "ไม่พบผล", unknown: "ไม่ทราบ", denied: "ถูกปฏิเสธ", failed: "Error" };
const ORDER = ["success", "noResult", "unknown", "denied", "failed"];
const STATUS_TH = { SUCCESS: ["สำเร็จ", "ok"], NO_RESULT: ["ไม่พบผล", ""], ERROR: ["Error", "bad"], DENIED: ["ถูกปฏิเสธ", "wr"], UNKNOWN: ["ไม่ทราบ", ""] };

function esc(v) { return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
async function api(method, url, body) {
    const r = await fetch(url, { method, cache: "no-store", credentials: "same-origin",
        headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401) { location.href = "/login"; throw new Error("auth"); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error || d.message || (d.errors ? Object.values(d.errors).join(" · ") : `HTTP ${r.status}`)); e.errors = d.errors; e.status = r.status; throw e; }
    return d;
}
const fmt = n => n == null ? "-" : Number(n).toLocaleString("en-US");
const pct = n => n == null ? "-" : `${n}%`;
const when = iso => iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "-";
const bytes = n => n == null ? "-" : n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`;
const todayTH = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
function minusDays(d, n) { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - n); return t.toISOString().slice(0, 10); }
const monthName = m => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("th-TH", { month: "short", year: "2-digit", timeZone: "UTC" });
const ddmm = d => d.slice(8) + "/" + d.slice(5, 7);
const qs = o => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
const skel = (n = 4) => `<div class="an-skel">${"<i></i>".repeat(n)}</div>`;
const empty = t => `<div class="an-empty">${esc(t)}</div>`;
const errBox = e => `<p class="an-err">โหลดข้อมูลไม่สำเร็จ: ${esc(e.message || e)}</p>`;

/* ---------- กราฟ (SVG) ---------- */
function niceMax(v) { if (v <= 5) return 5; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p; return 10 * p; }
function topRounded(x, y, w, h, r = 4) { const rr = Math.min(r, w / 2, h); return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`; }
function legend(keys) { return `<div class="an-legend">${keys.map(k => `<span><i style="background:${COLOR[k]}"></i>${LABEL[k]}</span>`).join("")}</div>`; }
function grid(W, L, max, y) {
    return [0, 0.5, 1].map(f => `<line x1="${L}" x2="${W - 4}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 6}" y="${y(max * f) + 4}" text-anchor="end" class="an-axis">${fmt(max * f)}</text>`).join("");
}
/* คอลัมน์ซ้อนตามสถานะ (สีสถานะชุดเดียวกับ Central + legend + tooltip + ตาราง) */
function statusColumns(rows, w = 900, h = 220) {
    if (!rows.length) return empty("ยังไม่มีข้อมูลในช่วงนี้");
    const L = 44, B = 24, T = 8, max = niceMax(Math.max(1, ...rows.map(r => r.total)));
    const slot = (w - L - 8) / rows.length, bw = Math.max(2, Math.min(24, slot * 0.7));
    const y = v => T + (h - T - B) * (1 - v / max), every = Math.ceil(rows.length / (w < 700 ? 6 : 10));
    const keys = ORDER.filter(k => rows.some(r => r[k] > 0));
    const cols = rows.map((r, i) => {
        const cx = L + slot * i + slot / 2, segs = ORDER.filter(k => r[k] > 0);
        let acc = 0;
        const parts = segs.map((k, si) => {
            const y1 = y(acc + r[k]), y0 = y(acc); acc += r[k];
            const gap = si < segs.length - 1 ? 2 : 0, hh = Math.max(si === segs.length - 1 ? 1 : 0, y0 - y1 - gap);
            return si === segs.length - 1 ? `<path d="${topRounded(cx - bw / 2, y1, bw, hh)}" fill="${COLOR[k]}"/>`
                : `<rect x="${cx - bw / 2}" y="${y1 + gap}" width="${bw}" height="${hh}" fill="${COLOR[k]}"/>`;
        }).join("");
        const tip = `${r.label}: รวม ${fmt(r.total)}` + segs.map(k => ` · ${LABEL[k]} ${fmt(r[k])}`).join("");
        return `<g class="an-col" data-tip="${esc(tip)}"><rect x="${L + slot * i}" y="${T}" width="${slot}" height="${h - T - B}" fill="transparent"/>${parts}`
            + (i % every === 0 ? `<text x="${cx}" y="${h - 6}" text-anchor="middle" class="an-axis">${esc(r.label)}</text>` : "") + `</g>`;
    }).join("");
    return `<div class="an-chart">${legend(keys)}<svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="จำนวนการค้นหาแยกตามสถานะ">${grid(w, L, max, y)}${cols}</svg><div class="an-tip" hidden></div></div>`;
}
/* เส้นรายเดือน (ชุดเดียว ไม่ต้องมี legend) */
function monthLine(rows, w = 900, h = 200) {
    if (!rows.length) return empty("ยังไม่มีข้อมูล");
    const L = 44, B = 24, T = 14, max = niceMax(Math.max(1, ...rows.map(r => r.value)));
    const x = i => rows.length === 1 ? (L + w) / 2 : L + 12 + ((w - L - 36) * i) / (rows.length - 1);
    const y = v => T + (h - T - B) * (1 - v / max);
    const d = rows.map((r, i) => `${i ? "L" : "M"}${x(i)},${y(r.value)}`).join("");
    const pts = rows.map((r, i) => `<g class="an-col" data-tip="${esc(`${r.label}: ${fmt(r.value)} ครั้ง`)}"><rect x="${x(i) - 18}" y="${T}" width="36" height="${h - T - B}" fill="transparent"/>`
        + `<circle cx="${x(i)}" cy="${y(r.value)}" r="4" fill="var(--blue)" stroke="var(--card)" stroke-width="2"/>`
        + `<text x="${x(i)}" y="${h - 6}" text-anchor="middle" class="an-axis">${esc(r.label)}</text></g>`).join("");
    const last = rows[rows.length - 1];
    return `<div class="an-chart"><svg viewBox="0 0 ${w} ${h}" width="100%" role="img" aria-label="จำนวนการค้นหารายเดือน">${grid(w, L, max, y)}`
        + `<path d="${d}L${x(rows.length - 1)},${y(0)}L${x(0)},${y(0)}Z" fill="var(--blue)" opacity=".1"/>`
        + `<path d="${d}" fill="none" stroke="var(--blue)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${pts}`
        + `<text x="${x(rows.length - 1)}" y="${y(last.value) - 10}" text-anchor="end" class="an-axis strong">${fmt(last.value)}</text></svg><div class="an-tip" hidden></div></div>`;
}
/* แท่งแนวนอน (สีเดียว) */
function hbars(rows, click) {
    if (!rows.length) return empty("ยังไม่มีข้อมูล");
    const max = Math.max(1, ...rows.map(r => r.value));
    return `<div class="an-hbars">${rows.map(r => `<div class="an-hbar${click ? " click" : ""}"${click ? ` data-user="${esc(r.key)}"` : ""} title="${esc(`${r.label}: ${fmt(r.value)}${r.sub ? ` · ${r.sub}` : ""}`)}">`
        + `<span class="lab">${esc(r.label)}${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span><span class="bar"><i style="width:${(r.value / max) * 100}%"></i></span><span class="val">${fmt(r.value)}</span></div>`).join("")}</div>`;
}
/* tooltip ของกราฟ (ติดตามเมาส์ในกล่องกราฟ) */
document.addEventListener("mouseover", e => {
    const g = e.target.closest && e.target.closest(".an-col");
    document.querySelectorAll(".an-chart .an-tip").forEach(t => { if (!g || !t.parentElement.contains(g)) t.hidden = true; });
    if (!g) return;
    const box = g.closest(".an-chart"), tip = box.querySelector(".an-tip"), rb = box.getBoundingClientRect(), r = g.getBoundingClientRect();
    tip.textContent = g.dataset.tip; tip.hidden = false;
    tip.style.left = `${Math.min(rb.width - 10, Math.max(10, r.left - rb.left + r.width / 2))}px`;
});

/* ---------- ส่วนประกอบ ---------- */
function kpis(items) {
    return `<div class="an-kpis">${items.map(k => `<div class="an-kpi ${k.tone || ""}"><small>${esc(k.label)}</small><b>${esc(k.value)}</b>${k.sub ? `<span>${esc(k.sub)}</span>` : ""}</div>`).join("")}</div>`;
}
const STATUS_HEAD = `<th class="num">ค้นหา</th><th class="num">สำเร็จ</th><th class="num">ไม่พบผล</th><th class="num">Error</th><th class="num">ถูกปฏิเสธ</th>`;
const statusCells = c => `<td class="num">${fmt(c.total)}</td><td class="num ok">${fmt(c.success)}</td><td class="num">${fmt(c.noResult)}</td><td class="num bad">${fmt(c.failed)}</td><td class="num wr">${fmt(c.denied)}</td>`;
function kwTable(rows, users) {
    if (!rows.length) return empty("ยังไม่มีคำค้นในช่วงนี้");
    return `<div class="tblw"><table><thead><tr><th>คำค้น</th><th>หมวด</th>${STATUS_HEAD}${users ? `<th class="num">ผู้ใช้</th>` : ""}</tr></thead><tbody>`
        + rows.map(k => `<tr><td class="kw">${esc(k.keyword)}</td><td>${esc(k.label)}</td>${statusCells(k)}${users ? `<td class="num">${fmt(k.uniqueUsers)}</td>` : ""}</tr>`).join("") + `</tbody></table></div>`;
}
function pager(page, size, total, attr) {
    const pages = Math.max(1, Math.ceil(total / size));
    if (pages <= 1) return "";
    return `<div class="an-pager"><button type="button" class="st-btn sm" data-${attr}="${page - 1}" ${page <= 1 ? "disabled" : ""}>‹ ก่อนหน้า</button>`
        + `<span>หน้า ${page} / ${pages} · ${fmt(total)} รายการ</span><button type="button" class="st-btn sm" data-${attr}="${page + 1}" ${page >= pages ? "disabled" : ""}>ถัดไป ›</button></div>`;
}
const sec = (title, body, extra = "") => `<section class="card an-sec"><div class="top"><h2>${esc(title)}</h2>${extra}</div>${body}</section>`;
const statusRows = (rows, label) => rows.map(r => ({ label: label(r), ...r }));
function download(url) { const a = document.createElement("a"); a.href = url; a.download = ""; document.body.appendChild(a); a.click(); a.remove(); }

/* ---------- สถานะการซิงก์ ---------- */
async function loadStatus() {
    let s;
    try { s = await api("GET", "/api/analytics/sync"); } catch (e) { $("anSyncText").innerHTML = errBox(e); return; }
    const was = A.status && (A.status.running || A.status.pending);
    A.status = s;
    if (!A.touched && s.dataTo && s.dataTo < A.to) { A.touched = true; A.to = s.dataTo; A.from = minusDays(s.dataTo, 29); syncRange(); render(); }
    const last = s.lastRun || {};
    const lines = [];
    lines.push(`<b>ข้อมูลล่าสุด: ${when(s.lastSuccessAt)}</b>`);
    if (!s.configured) lines.push(`<span class="wr">ยังไม่ได้เลือกไฟล์ log · ไปที่แท็บ ตั้งค่า</span>`);
    else if (s.running) {
        const p = last.bytesTotal ? Math.min(100, Math.round(last.bytesRead * 100 / last.bytesTotal)) : null;
        lines.push(`<span>กำลังซิงก์... อ่านแล้ว ${fmt(last.linesRead)} บรรทัด${p != null ? ` (${p}%)` : ""} · พบการค้นหาใหม่ ${fmt(last.eventsAdded)}</span>`);
    } else if (s.pending) lines.push(`<span>รอเริ่มซิงก์ (ภายใน ~10 วินาที)</span>`);
    else if (last.status === "FAILED") lines.push(`<span class="bad">รอบล่าสุดไม่สำเร็จ: ${esc(last.error || "")}</span>`);
    else lines.push(`<span>${s.enabled ? `รอบถัดไป ${when(s.nextRunAt)} · ทุก ${s.intervalMinutes} นาที` : "ปิดการซิงก์อัตโนมัติ"}</span>`);
    lines.push(`<span>สถิติตั้งแต่ ${s.dataFrom || "-"} ถึง ${s.dataTo || "-"} · ข้อมูลดิบเก็บ ${s.retentionDays} วัน (${fmt(s.rawEvents)} รายการ)</span>`);
    if (last.status === "SUCCESS" && last.error) lines.push(`<span class="wr">${esc(last.error)}</span>`);
    if (s.stale && !s.running && !s.pending) lines.push(`<span class="bad">ข้อมูลอาจไม่เป็นปัจจุบัน (ไม่ได้ซิงก์สำเร็จนานเกินกำหนด)</span>`);
    $("anSyncText").innerHTML = lines.join("");
    $("anSync").classList.toggle("stale", !!(s.stale && !s.running));
    $("anSyncBtn").disabled = !!(s.running || s.pending) || !s.configured;
    $("anSyncBtn").textContent = s.running ? "กำลังซิงก์..." : s.pending ? "รอเริ่ม..." : "ซิงก์ตอนนี้";
    if (was && !s.running && !s.pending) { A.rk++; render(); }      /* ซิงก์เสร็จ -> โหลดหน้าปัจจุบันใหม่ */
    clearTimeout(A.st); A.st = setTimeout(loadStatus, s.running || s.pending ? 3000 : 60000);
}

/* ---------- ช่วงวันที่ ---------- */
function syncRange() {
    $("anFrom").value = A.from; $("anTo").value = A.to; $("anFrom").max = A.to; $("anTo").min = A.from;
    $("anRange").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(A.from === minusDays(A.to, Number(b.dataset.d) - 1))));
}

/* ---------- แท็บ ---------- */
async function render() {
    const main = $("anMain");
    $("anTabs").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tab === A.tab && !A.user)));
    $("anRange").hidden = !(A.user || A.tab === "overview" || A.tab === "users");
    const token = ++A.seq;
    const done = html => { if (token === A.seq) main.innerHTML = html; };
    if (!main.innerHTML || main.dataset.view !== `${A.tab}|${A.user}`) main.innerHTML = skel(6);
    main.dataset.view = `${A.tab}|${A.user}`;
    try {
        if (A.user) done(await viewUser());
        else if (A.tab === "overview") done(await viewOverview());
        else if (A.tab === "users") done(await viewUsers());
        else if (A.tab === "monthly") done(await viewMonthly());
        else done(await viewSettings());
    } catch (e) { done(errBox(e)); }
}
A.seq = 0;

async function viewOverview() {
    const d = await api("GET", `/api/analytics/overview?${qs({ from: A.from, to: A.to })}`);
    const t = d.totals;
    return kpis([
        { label: "การค้นหาทั้งหมด", value: fmt(t.total), sub: "ค้นหารวมหลายหมวดพร้อมกัน = 1 ครั้ง" },
        { label: "ผู้ใช้ (ประมาณการจาก IP)", value: fmt(t.activeUsers), sub: `เฉลี่ย ${fmt(t.avgPerUser)} ครั้ง/คน` },
        { label: "สำเร็จ", value: fmt(t.success), sub: `อัตราสำเร็จ ${pct(t.successRate)}`, tone: "ok" },
        { label: "Error", value: fmt(t.failed), tone: t.failed ? "bad" : "" },
        { label: "ถูกปฏิเสธ", value: fmt(t.denied), sub: "เช่น โควตาหมด / ไม่มีสิทธิ์", tone: t.denied ? "wr" : "" },
        { label: "Autocomplete", value: fmt(d.suggest.total), sub: "ระหว่างพิมพ์ (ไม่นับเป็นการค้นหา)" },
    ])
        + sec("การค้นหารายวัน", statusColumns(statusRows(d.daily, r => ddmm(r.day))))
        + `<div class="an-two">${sec("รายเดือน (12 เดือนล่าสุด)", monthLine(d.monthly.map(m => ({ label: monthName(m.month), value: m.total })), 560))}`
        + sec("การเรียก API แยกหมวด", hbars(d.byCategory.map(c => ({ label: c.label, value: c.total, sub: `สำเร็จ ${pct(c.successRate)}` })))) + `</div>`
        + `<div class="an-two">${sec("ผู้ใช้ที่ค้นหามากที่สุด", hbars(d.topUsers.map(u => ({ key: u.userKey, label: u.name, value: u.total, sub: `${u.activeDays} วัน` })), true))}`
        + sec("คำค้นยอดนิยม", hbars(d.topKeywords.slice(0, 10).map(k => ({ label: k.keyword, value: k.total, sub: k.label })))) + `</div>`
        + sec("คำค้นยอดนิยม (ตาราง)", kwTable(d.topKeywords, true));
}

async function viewUsers() {
    const u = A.users;
    const d = await api("GET", `/api/analytics/users?${qs({ from: A.from, to: A.to, search: u.search, sort: u.sort, page: u.page, pageSize: 50 })}`);
    const tools = `<div class="an-tools"><input id="anUserQ" placeholder="ค้นหา IP / ผู้ใช้" value="${esc(u.search)}">`
        + `<select id="anUserSort">${[["total", "ค้นหามากสุด"], ["active", "ใช้งานหลายวันสุด"], ["last", "ใช้งานล่าสุด"], ["failed", "Error มากสุด"]].map(([v, l]) => `<option value="${v}"${v === u.sort ? " selected" : ""}>${l}</option>`).join("")}</select>`
        + `<button type="button" class="st-btn" id="anUserCsv">Export CSV</button></div>`;
    const body = !d.rows.length ? empty("ไม่มีผู้ใช้ในช่วงนี้") : `<div class="tblw"><table><thead><tr><th>ผู้ใช้</th>${STATUS_HEAD}<th class="num">วันที่ใช้งาน</th><th>ค้นหาล่าสุด</th><th>ใช้งานล่าสุด</th></tr></thead><tbody>`
        + d.rows.map(r => `<tr class="an-click" data-user="${esc(r.userKey)}"><td><b>${esc(r.name)}</b>${r.identity === "ESTIMATED_IP" ? `<span class="an-tag">ประมาณการ</span>` : ""}</td>${statusCells(r)}<td class="num">${fmt(r.activeDays)}</td><td>${when(r.lastSearch)}</td><td>${when(r.lastActive)}</td></tr>`).join("")
        + `</tbody></table></div>` + pager(d.page, d.pageSize, d.totalRows, "upage");
    return sec("ผู้ใช้", tools + body);
}

async function viewUser() {
    const [d, h] = await Promise.all([
        api("GET", `/api/analytics/user?${qs({ key: A.user, from: A.from, to: A.to })}`),
        api("GET", `/api/analytics/user/history?${qs({ key: A.user, page: A.hist.page, kind: A.hist.kind })}`),
    ]);
    const t = d.totals, u = d.user;
    const head = `<button type="button" class="st-btn sm an-back" id="anBack">‹ กลับ</button><div class="an-head"><h2>${esc(u.name)}</h2>`
        + (u.identity === "ESTIMATED_IP" ? `<span class="an-tag" title="log ไม่มีข้อมูลผู้ใช้ จึงนับตาม IP: หลายคนหลัง NAT เดียวกันรวมเป็นคนเดียว">ประมาณการจาก IP</span>` : `<span class="an-tag">ยืนยันแล้ว</span>`)
        + `<small>พบครั้งแรก ${esc(u.firstDay)} · ใช้งานล่าสุด ${when(u.lastActive)}${d.clients.length ? " · " + d.clients.map(c => `${esc(c.browser || "?")} / ${esc(c.os || "?")}`).join(", ") : ""}</small></div>`;
    const hist = !h.rows.length ? empty("ไม่มีข้อมูลดิบในช่วง retention") : `<div class="tblw"><table><thead><tr><th>เวลา</th><th>หมวด</th><th>คำค้น</th><th>สถานะ</th><th class="num">HTTP</th></tr></thead><tbody>`
        + h.rows.map(r => { const [l, c] = STATUS_TH[r.searchStatus] || [r.searchStatus, ""]; return `<tr><td>${when(r.searchedAt)}</td><td>${esc(r.label)}</td><td class="kw">${esc(r.keyword || "-")}</td><td class="${c}">${esc(l)}</td><td class="num">${r.httpStatus}</td></tr>`; }).join("")
        + `</tbody></table></div>` + pager(h.page, h.pageSize, h.totalRows, "hpage");
    const histTools = `<select id="anHistKind">${[["search", "เฉพาะการค้นหา"], ["suggest", "Autocomplete"], ["all", "ทั้งหมด"]].map(([v, l]) => `<option value="${v}"${v === A.hist.kind ? " selected" : ""}>${l}</option>`).join("")}</select><small class="an-note">ข้อมูลดิบมีเฉพาะ ${h.retentionDays} วันล่าสุด</small>`;
    return head + kpis([
        { label: "การค้นหา", value: fmt(t.total) },
        { label: "สำเร็จ", value: fmt(t.success), sub: `อัตราสำเร็จ ${pct(t.successRate)}`, tone: "ok" },
        { label: "ไม่พบผล", value: fmt(t.noResult) },
        { label: "Error", value: fmt(t.failed), tone: t.failed ? "bad" : "" },
        { label: "ถูกปฏิเสธ", value: fmt(t.denied), tone: t.denied ? "wr" : "" },
        { label: "วันที่ใช้งาน", value: fmt(t.activeDays), sub: `ค้นหาล่าสุด ${when(t.lastSearch)}` },
    ])
        + `<div class="an-two">${sec("รายวัน", statusColumns(statusRows(d.daily, r => ddmm(r.day)), 560))}${sec("รายเดือน (ทั้งหมด)", monthLine(d.monthly.map(m => ({ label: monthName(m.month), value: m.total })), 560))}</div>`
        + sec("คำค้นที่ใช้บ่อย", kwTable(d.keywords)) + sec("ประวัติการค้นหาล่าสุด", hist, histTools);
}

async function viewMonthly() {
    const list = await api("GET", "/api/analytics/monthly");
    if (!list.length) return empty("ยังไม่มีสถิติรายเดือน (รอการซิงก์ครั้งแรก)");
    const cur = A.month || list[0].month;
    const d = await api("GET", `/api/analytics/monthly/${cur}?page=${A.mpage}`);
    const delta = (a, b) => a != null && b ? `${a >= b ? "▲" : "▼"} ${Math.abs(Math.round(((a - b) / b) * 1000) / 10)}% จากเดือนก่อน` : "";
    const all = sec("ทุกเดือน", monthLine([...list].reverse().map(m => ({ label: monthName(m.month), value: m.total })))
        + `<div class="tblw"><table><thead><tr><th>เดือน</th>${STATUS_HEAD}<th class="num">ผู้ใช้</th><th class="num">อัตราสำเร็จ</th><th class="num">เทียบเดือนก่อน</th></tr></thead><tbody>`
        + list.map(m => `<tr class="an-click${m.month === cur ? " sel" : ""}" data-month="${m.month}"><td><b>${monthName(m.month)}</b></td>${statusCells(m)}<td class="num">${fmt(m.activeUsers)}</td><td class="num">${pct(m.successRate)}</td>`
            + `<td class="num ${m.change == null ? "" : m.change >= 0 ? "ok" : "bad"}">${m.change == null ? "-" : `${m.change >= 0 ? "+" : ""}${m.change}%`}</td></tr>`).join("") + `</tbody></table></div>`);
    const s = d.summary, p = d.previous;
    return all + `<div class="an-tools"><h2 class="an-h">${monthName(d.month)}</h2><button type="button" class="st-btn" id="anMonthCsv" data-m="${d.month}">Export รายงานเดือนนี้ (CSV)</button></div>`
        + kpis([
            { label: "การค้นหา", value: fmt(s.total), sub: delta(s.total, p && p.total) },
            { label: "ผู้ใช้ (ประมาณการ)", value: fmt(s.activeUsers), sub: delta(s.activeUsers, p && p.activeUsers) },
            { label: "อัตราสำเร็จ", value: pct(s.successRate), sub: p ? `เดือนก่อน ${pct(p.successRate)}` : "", tone: "ok" },
            { label: "Error", value: fmt(s.failed), tone: s.failed ? "bad" : "" },
            { label: "ถูกปฏิเสธ", value: fmt(s.denied), tone: s.denied ? "wr" : "" },
        ])
        + `<div class="an-two">${sec("รายวันในเดือน", statusColumns(statusRows(d.daily, r => r.day.slice(8)), 560))}`
        + sec("การเรียก API แยกหมวด", hbars(d.byCategory.map(c => ({ label: c.label, value: c.total, sub: `สำเร็จ ${pct(c.successRate)}` })))) + `</div>`
        + sec("คำค้นยอดนิยมของเดือน", kwTable(d.keywords, true))
        + sec("ผู้ใช้ในเดือนนี้", `<div class="tblw"><table><thead><tr><th>ผู้ใช้</th>${STATUS_HEAD}<th class="num">วันที่ใช้งาน</th><th>ค้นหาล่าสุด</th></tr></thead><tbody>`
            + d.users.map(u => `<tr class="an-click" data-user="${esc(u.userKey)}"><td><b>${esc(u.name)}</b></td>${statusCells(u)}<td class="num">${fmt(u.activeDays)}</td><td>${when(u.lastSearch)}</td></tr>`).join("")
            + `</tbody></table></div>` + pager(A.mpage, 50, s.activeUsers, "mpage"));
}

/* ---------- ตั้งค่า: ไฟล์ log (เลือกจาก path) / รอบซิงก์ / retention ---------- */
async function viewSettings() {
    const s = await api("GET", "/api/analytics/settings");
    A.settings = s;
    const rows = (s.sources.length ? s.sources : [{ name: "", path: "" }]).map((x, i) => srcRow(x, i)).join("");
    const tl = s.targetLogs || [];
    const fromTargets = sec("Log บนเครื่องเป้าหมาย (ตั้งที่แท็บ Log ของเครื่อง)",
        `<p class="an-note">Settings &gt; Edit เครื่อง &gt; แท็บ Log &gt; เพิ่ม path ของ access log แล้วติ๊ก <b>สถิติค้นหา</b> · central อ่านผ่าน SSH ต่อจากจุดเดิมทุกรอบ (เหมือน log ทั่วไป) · log นี้ไม่แสดงในหน้า Logs</p>`
        + (tl.length ? `<div class="tblw"><table><thead><tr><th>เครื่อง</th><th>path</th><th>อ่านแล้ว</th><th>อ่านล่าสุด</th><th></th></tr></thead><tbody>`
            + tl.map(x => `<tr><td><b>${esc(x.target)}</b>${x.paused ? `<span class="an-tag">หยุดอยู่</span>` : ""}</td><td><code>${esc(x.path)}</code></td><td>${bytes(x.bytesRead)}</td><td>${when(x.lastRead)}</td>`
                + `<td><a class="st-btn sm" href="/settings?edit=${encodeURIComponent(x.target)}">แก้ไข</a></td></tr>`).join("") + `</tbody></table></div>`
            : empty("ยังไม่มี · ไปที่ Settings > Edit เครื่อง > แท็บ Log")));
    return fromTargets + sec("ไฟล์ log บนเครื่อง central",
        `<p class="an-note">เลือกไฟล์ Nginx access log บนเครื่อง central (ใต้ <code>${esc(s.root)}</code>) · อ่านอย่างเดียว ไม่แก้ไฟล์ · อ่านต่อจากจุดเดิมทุกรอบ</p>`
        + `<div id="anSrcs">${rows}</div><button type="button" class="st-btn sm" id="anSrcAdd">+ เพิ่มไฟล์</button>`)
        + sec("การซิงก์และการเก็บข้อมูล",
            `<div class="an-form"><label class="st-check"><input type="checkbox" id="anEnabled"${s.enabled ? " checked" : ""}> ซิงก์อัตโนมัติ</label>`
            + `<label>ซิงก์ทุก (นาที)<input id="anInterval" inputmode="numeric" value="${esc(s.interval_minutes)}"></label>`
            + `<label>เก็บข้อมูลดิบ (วัน)<input id="anRetention" inputmode="numeric" value="${esc(s.retention_days)}"></label></div>`
            + `<p class="an-note">ข้อมูลดิบ (การค้นหาแต่ละครั้ง) ถูกลบเมื่อเกินจำนวนวันนี้ · สถิติรายวัน / รายเดือนเก็บถาวร · เวลาแบ่งวันตาม ${esc(s.timezone)}</p>`)
        + `<div class="an-tools"><button type="button" class="st-btn primary" id="anSave">บันทึก</button><span class="st-msg" id="anSaveMsg"></span></div>`;
}
function srcRow(x, i) {
    const st = x.path ? (x.ok ? `<span class="ok">✓ ${bytes(x.size)} · แก้ไขล่าสุด ${when(x.modified)}</span>` : `<span class="bad">✗ ${esc(x.error || "")}</span>`) : "";
    return `<div class="an-src" data-i="${i}"><label>ชื่อ<input class="an-sname" value="${esc(x.name)}" placeholder="เช่น intellex"></label>`
        + `<label class="grow">path ของไฟล์<input class="an-spath" value="${esc(x.path)}" placeholder="${esc((A.settings && A.settings.root) || "/home")}/.../access.log"></label>`
        + `<button type="button" class="st-btn sm an-pick">เลือกไฟล์...</button><button type="button" class="st-btn sm danger an-del">ลบ</button><div class="an-sstat">${st}</div></div>`;
}
async function saveSettings() {
    const sources = [...document.querySelectorAll(".an-src")].map(r => ({ name: r.querySelector(".an-sname").value.trim(), path: r.querySelector(".an-spath").value.trim() })).filter(s => s.path);
    const body = { enabled: $("anEnabled").checked, interval_minutes: $("anInterval").value.trim(), retention_days: $("anRetention").value.trim(), sources };
    const msg = $("anSaveMsg");
    msg.className = "st-msg"; msg.textContent = "กำลังบันทึก...";
    try {
        await api("PUT", "/api/analytics/settings", body);
        msg.className = "st-msg ok"; msg.textContent = "บันทึกแล้ว · กด ซิงก์ตอนนี้ เพื่ออ่าน log ทันที";
        await render(); loadStatus();
    } catch (e) { msg.className = "st-msg bad"; msg.textContent = e.message; }
}
let pickTarget = null;
async function openBrowse(path) {
    $("anBrowse").hidden = false;
    $("anFiles").innerHTML = skel(3);
    try {
        const d = await api("GET", `/api/analytics/browse?${qs({ path })}`);
        $("anCrumb").innerHTML = `<code>${esc(d.path)}</code>`;
        $("anFiles").innerHTML = (d.parent ? `<button type="button" class="an-fi dir" data-dir="${esc(d.parent)}">⤴ ..</button>` : "")
            + d.dirs.map(x => `<button type="button" class="an-fi dir" data-dir="${esc(x.path)}">📁 ${esc(x.name)}</button>`).join("")
            + d.files.map(x => `<button type="button" class="an-fi file${x.log ? " log" : ""}" data-file="${esc(x.path)}"><span>📄 ${esc(x.name)}</span><small>${bytes(x.size)} · ${when(x.modified)}</small></button>`).join("")
            + (!d.dirs.length && !d.files.length ? empty("โฟลเดอร์ว่าง") : "");
    } catch (e) { $("anFiles").innerHTML = errBox(e); }
}

/* ---------- เหตุการณ์ ---------- */
function bind() {
    $("anTabs").onclick = e => { const b = e.target.closest("button"); if (!b) return; A.tab = b.dataset.tab; A.user = null; A.month = null; history.replaceState(null, "", `/analytics?tab=${A.tab}`); render(); };
    $("anRange").onclick = e => { const b = e.target.closest("button"); if (!b) return; A.touched = true; A.from = minusDays(A.to, Number(b.dataset.d) - 1); syncRange(); render(); };
    $("anFrom").onchange = () => { if ($("anFrom").value) { A.touched = true; A.from = $("anFrom").value; syncRange(); render(); } };
    $("anTo").onchange = () => { if ($("anTo").value) { A.touched = true; A.to = $("anTo").value; syncRange(); render(); } };
    $("anSyncBtn").onclick = async () => {
        $("anSyncBtn").disabled = true;
        try { await api("POST", "/api/analytics/sync"); } catch (e) { alertMsg(e.message); }
        loadStatus();
    };
    $("anBrowseClose").onclick = () => { $("anBrowse").hidden = true; };
    $("anBrowse").onclick = e => {
        if (e.target === $("anBrowse")) { $("anBrowse").hidden = true; return; }
        const b = e.target.closest(".an-fi");
        if (!b) return;
        if (b.dataset.dir) openBrowse(b.dataset.dir);
        else if (b.dataset.file && pickTarget) {
            pickTarget.querySelector(".an-spath").value = b.dataset.file;
            const n = pickTarget.querySelector(".an-sname");
            if (!n.value) n.value = b.dataset.file.split("/").pop().replace(/\.log.*$/, "").replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60);
            $("anBrowse").hidden = true;
        }
    };
    $("anMain").addEventListener("click", e => {
        const t = e.target;
        const u = t.closest("[data-user]"); if (u) { A.user = u.dataset.user; A.hist = { page: 1, kind: "search" }; window.scrollTo(0, 0); render(); return; }
        const m = t.closest("[data-month]"); if (m) { A.month = m.dataset.month; A.mpage = 1; render(); return; }
        if (t.id === "anBack") { A.user = null; render(); return; }
        if (t.dataset.upage) { A.users.page = Number(t.dataset.upage); render(); return; }
        if (t.dataset.hpage) { A.hist.page = Number(t.dataset.hpage); render(); return; }
        if (t.dataset.mpage) { A.mpage = Number(t.dataset.mpage); render(); return; }
        if (t.id === "anUserCsv") { download(`/api/analytics/export/users?${qs({ from: A.from, to: A.to })}`); return; }
        if (t.id === "anMonthCsv") { download(`/api/analytics/export/monthly?month=${t.dataset.m}`); return; }
        if (t.id === "anSrcAdd") { const box = $("anSrcs"); box.insertAdjacentHTML("beforeend", srcRow({ name: "", path: "" }, box.children.length)); return; }
        if (t.classList.contains("an-del")) { t.closest(".an-src").remove(); return; }
        if (t.classList.contains("an-pick")) { pickTarget = t.closest(".an-src"); const v = pickTarget.querySelector(".an-spath").value.trim(); openBrowse(v ? v.replace(/\/[^/]*$/, "") || "/" : ""); return; }
        if (t.id === "anSave") { saveSettings(); }
    });
    let qt;
    $("anMain").addEventListener("input", e => {
        if (e.target.id === "anUserQ") { clearTimeout(qt); qt = setTimeout(() => { A.users.search = e.target.value; A.users.page = 1; render().then(() => { const i = $("anUserQ"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 350); }
    });
    $("anMain").addEventListener("change", e => {
        if (e.target.id === "anUserSort") { A.users.sort = e.target.value; A.users.page = 1; render(); }
        if (e.target.id === "anHistKind") { A.hist = { page: 1, kind: e.target.value }; render(); }
    });
}
function alertMsg(m) { $("anSyncText").insertAdjacentHTML("beforeend", `<span class="bad">${esc(m)}</span>`); }

(async () => {
    bind();
    try {
        const me = await api("GET", "/api/me");
        $("currentUsername").textContent = me.username || "?";
    } catch (e) { /* ignore */ }
    $("logoutButton").onclick = async () => { await fetch("/api/logout", { method: "POST" }); location.href = "/login"; };
    const q = new URLSearchParams(location.search);
    if (["overview", "users", "monthly", "settings"].includes(q.get("tab"))) A.tab = q.get("tab");
    A.to = todayTH(); A.from = minusDays(A.to, 29);
    syncRange();
    await loadStatus();
    if (A.status && !A.status.configured && !q.get("tab")) A.tab = "settings";
    render();
})();
