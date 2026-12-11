/* =====================================================================
   users.js - หน้า User Management (users.html) · admin เท่านั้น
     ผู้ใช้คนเดียวกันทั้ง Central Monitor และ Deploy Manager (login ที่ไหนก็คนเดียวกัน · SSO จาก Central)
     สิทธิ์รายหน้า: เลือกหน้า Central / Deploy Manager ที่ผู้ใช้เข้าได้ (role admin = ทุกหน้า)
     แท็บ Microsoft 365: ค่าของ Entra ID (เตรียมไว้) · แท็บ การเข้าใช้: login / logout / SSO / เปิดหน้าใน Deploy Manager
   ===================================================================== */
"use strict";
const $ = id => document.getElementById(id);
const U = { data: null, editing: null, tab: "users", scope: { groups: [], machines: [] } };

function esc(v) { return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
async function api(method, url, body) {
    const opt = { method, credentials: "same-origin", cache: "no-store", headers: {} };
    if (body !== undefined) { opt.headers["Content-Type"] = "application/json"; opt.body = JSON.stringify(body); }
    const r = await fetch(url, opt);
    if (r.status === 401) { location.href = "/login"; throw new Error("auth"); }
    let d = {};
    try { d = await r.json(); } catch (e) { /* ไม่มี body */ }
    if (!r.ok) { const e = new Error(d.error || r.statusText); e.fields = d.fields || null; throw e; }
    return d;
}
function say(id, text, kind) { const n = $(id); n.textContent = text || ""; n.className = "st-msg" + (kind ? " " + kind : ""); }
const when = sec => sec ? new Date(sec * 1000).toLocaleString("en-GB", { timeZone: "Asia/Bangkok" }) : "-";
const label = (part, k) => ((U.data.pages[part].find(p => p.key === k) || {}).label || k);
function chips(part, keys, role) {
    if (role === "admin") return `<span class="um-chip all">ทุกหน้า</span>`;
    if (!keys.length) return `<span class="um-chip none">ไม่มี</span>`;
    if (keys.length === U.data.pages[part].length) return `<span class="um-chip all">ทุกหน้า</span>`;
    return keys.map(k => `<span class="um-chip">${esc(label(part, k))}</span>`).join("");
}

/* ---------- เครื่องที่เห็น (กลุ่ม = รวมกลุ่มย่อย + เครื่องที่เพิ่มเข้ากลุ่มทีหลัง · ไม่ติ๊ก = ทุกเครื่อง) ---------- */
function scopeText(sc, role) {
    if (role === "admin" || (!sc.groups.length && !sc.machines.length)) return `<span class="um-chip all">ทุกเครื่อง</span>`;
    return sc.groups.map(g => `<span class="um-chip">📁 ${esc(g)}</span>`).join("") + sc.machines.map(m => `<span class="um-chip">${esc(m)}</span>`).join("");
}
const inGroup = (grp, g) => grp === g || grp.startsWith(g + "/");
function renderScope(sc) {
    const cat = U.data.machines || { list: [], groups: [] }, q = ($("scopeQ").value || "").trim().toLowerCase();
    const groupsOn = sc.groups, match = t => !q || t.toLowerCase().includes(q);
    $("scopeGroups").innerHTML = cat.groups.filter(match).map(g => {
        const depth = g.split("/").length - 1, n = cat.list.filter(m => inGroup(m.group, g)).length;
        const parentOn = groupsOn.some(x => x !== g && inGroup(g, x));
        return `<label class="st-check" style="padding-left:${depth * 18}px"><input type="checkbox" data-sg="${esc(g)}"${groupsOn.includes(g) || parentOn ? " checked" : ""}${parentOn ? " disabled" : ""}> ${esc(g.split("/").pop())} <small class="st-mut">${n}</small></label>`;
    }).join("") || `<div class="st-mut">ไม่มีกลุ่ม</div>`;
    $("scopeMachines").innerHTML = cat.list.filter(m => match(m.name) || match(m.group)).map(m => {
        const viaGroup = groupsOn.some(g => inGroup(m.group, g));
        return `<label class="st-check"><input type="checkbox" data-sm="${esc(m.name)}"${viaGroup || sc.machines.includes(m.name) ? " checked" : ""}${viaGroup ? " disabled" : ""}> ${esc(m.name)} <small class="st-mut">${esc(m.group || "-")}</small></label>`;
    }).join("") || `<div class="st-mut">ไม่มีเครื่อง</div>`;
    const cnt = cat.list.filter(m => sc.machines.includes(m.name) || groupsOn.some(g => inGroup(m.group, g))).length;
    $("scopeSum").textContent = !groupsOn.length && !sc.machines.length ? "ทุกเครื่อง" : `${cnt} / ${cat.list.length} เครื่อง`;
    $("scopeSum").className = "um-chip" + (!groupsOn.length && !sc.machines.length ? " all" : "");
}
function pickedScope() {
    /* เก็บค่าที่ติ๊กไว้นอกช่องค้นหาด้วย (U.scope) */
    return { groups: U.scope.groups.slice(), machines: U.scope.machines.slice() };
}

/* ---------- ผู้ใช้ ---------- */
async function loadUsers() {
    try { U.data = await api("GET", "/api/users"); } catch (e) { if (e.message !== "auth") say("umMsg", "โหลดผู้ใช้ไม่สำเร็จ: " + e.message, "bad"); return; }
    const d = U.data;
    const rows = [`<tr><td><b>${esc(d.builtin_admin)}</b> <small class="st-mut">docker/.env</small></td><td>-</td><td>admin</td><td>${chips("central", [], "admin")}</td><td>${chips("deploy", [], "admin")}</td><td>${scopeText({ groups: [], machines: [] }, "admin")}</td><td>-</td><td></td></tr>`];
    d.users.forEach(u => rows.push(`<tr data-name="${esc(u.username)}"><td><b>${esc(u.username)}</b>${u.display_name ? `<br><small class="st-mut">${esc(u.display_name)}</small>` : ""}</td>`
        + `<td>${esc(u.email || "-")}${u.ms365.enabled ? ` <span class="um-chip">MS365</span>` : ""}</td><td>${esc(u.role)}</td>`
        + `<td>${chips("central", u.access.central, u.role)}</td><td>${chips("deploy", u.access.deploy, u.role)}</td><td>${scopeText(u.scope, u.role)}</td><td>${when(u.last_login)}</td>`
        + `<td><div class="st-actions"><button class="st-btn sm" data-edit="${esc(u.username)}">แก้ไข</button><button class="st-btn sm danger" data-del="${esc(u.username)}">ลบ</button></div></td></tr>`));
    $("umBody").innerHTML = rows.join("");
    const sel = $("lgUser"), cur = sel.value;
    sel.innerHTML = `<option value="">ทุกผู้ใช้</option>` + [d.builtin_admin, ...d.users.map(u => u.username)].map(n => `<option${n === cur ? " selected" : ""}>${esc(n)}</option>`).join("");
}

function checks(part, on, admin) {
    return U.data.pages[part].map(p => `<label class="st-check"><input type="checkbox" data-acc="${part}" value="${p.key}"${on.includes(p.key) || admin ? " checked" : ""}${admin ? " disabled" : ""}> ${esc(p.label)}</label>`).join("");
}
function renderChecks(acc) {
    const admin = $("f_role").value === "admin";
    $("accCentral").innerHTML = checks("central", acc.central, admin);
    $("accDeploy").innerHTML = checks("deploy", acc.deploy, admin);
    $("scopeBox").hidden = admin;                  /* admin เห็นทุกเครื่องเสมอ */
}
function openForm(u) {
    U.editing = u ? u.username : null;
    document.querySelectorAll("#umForm .st-err").forEach(n => { n.textContent = ""; });
    say("umFormMsg", "");
    $("umFormTitle").textContent = u ? `แก้ไข ${u.username}` : "เพิ่มผู้ใช้";
    $("f_name").value = u ? u.username : ""; $("f_name").disabled = !!u;
    $("f_disp").value = u ? u.display_name : ""; $("f_email").value = u ? u.email : "";
    $("f_pass").value = ""; $("f_passLbl").textContent = u ? "รหัสผ่านใหม่ (เว้นว่าง = ไม่เปลี่ยน)" : "รหัสผ่าน (อย่างน้อย 8 ตัว)";
    $("f_role").value = u ? u.role : "viewer";
    $("f_ms").checked = !!(u && u.ms365.enabled); $("f_msmail").value = u ? u.ms365.email : "";
    renderChecks(u ? u.access : { central: U.data.defaults.central.slice(), deploy: [] });
    U.scope = u ? { groups: u.scope.groups.slice(), machines: u.scope.machines.slice() } : { groups: [], machines: [] };
    $("scopeQ").value = "";
    renderScope(U.scope);
    $("umForm").hidden = false;
    $("umForm").scrollIntoView({ behavior: "smooth", block: "start" });
}
function picked(part) { return [...document.querySelectorAll(`[data-acc="${part}"]:checked`)].map(n => n.value); }
async function saveForm() {
    document.querySelectorAll("#umForm .st-err").forEach(n => { n.textContent = ""; });
    const body = { display_name: $("f_disp").value.trim(), email: $("f_email").value.trim(), role: $("f_role").value,
                   ms365: { enabled: $("f_ms").checked, email: $("f_msmail").value.trim() } };
    if ($("f_role").value !== "admin") { body.access = { central: picked("central"), deploy: picked("deploy") }; body.scope = pickedScope(); }
    if ($("f_pass").value) body.password = $("f_pass").value;
    try {
        if (U.editing) await api("PUT", "/api/users/" + encodeURIComponent(U.editing), body);
        else await api("POST", "/api/users", { ...body, username: $("f_name").value.trim() });
        say("umMsg", `บันทึก ${U.editing || body.username || $("f_name").value.trim()} แล้ว`, "ok");
        $("umForm").hidden = true;
        await loadUsers();
    } catch (e) {
        if (e.message === "auth") return;
        Object.entries(e.fields || {}).forEach(([k, m]) => { const b = document.querySelector(`[data-u="${k}"] > .st-err, [data-u="${k}"] .st-err`); if (b) b.textContent = m; });
        say("umFormMsg", e.fields ? "กรุณาแก้ช่องที่มีข้อความสีแดง" : "บันทึกไม่สำเร็จ: " + e.message, "bad");
    }
}
async function delUser(name) {
    if (!confirm(`ลบผู้ใช้ "${name}" ? (เข้าได้ทั้ง Central และ Deploy Manager ไม่ได้อีก)`)) return;
    try { await api("DELETE", "/api/users/" + encodeURIComponent(name)); say("umMsg", `ลบ ${name} แล้ว`, "ok"); }
    catch (e) { if (e.message !== "auth") say("umMsg", "ลบไม่สำเร็จ: " + e.message, "bad"); }
    await loadUsers();
}

/* ---------- Microsoft 365 ---------- */
async function loadMs() {
    try {
        const d = await api("GET", "/api/ms365");
        $("ms_on").checked = d.enabled; $("ms_tenant").value = d.tenant_id; $("ms_client").value = d.client_id; $("ms_redirect").value = d.redirect_uri;
        $("ms_secret").value = ""; $("ms_secret").placeholder = d.has_secret ? "••••••••  (เว้นว่าง = คงเดิม)" : "";
    } catch (e) { if (e.message !== "auth") say("msMsg", "โหลดไม่สำเร็จ: " + e.message, "bad"); }
}
async function saveMs() {
    document.querySelectorAll("#umMs .st-err").forEach(n => { n.textContent = ""; });
    try {
        await api("PUT", "/api/ms365", { enabled: $("ms_on").checked, tenant_id: $("ms_tenant").value.trim(), client_id: $("ms_client").value.trim(),
                                         client_secret: $("ms_secret").value, redirect_uri: $("ms_redirect").value.trim() });
        say("msMsg", "บันทึกแล้ว", "ok"); loadMs();
    } catch (e) {
        if (e.message === "auth") return;
        Object.entries(e.fields || {}).forEach(([k, m]) => { const b = document.querySelector(`[data-m="${k}"]`); if (b) b.textContent = m; });
        say("msMsg", "บันทึกไม่สำเร็จ", "bad");
    }
}

/* ---------- การเข้าใช้ ---------- */
const ACT = { "login": "เข้าสู่ระบบ", "logout": "ออกจากระบบ", "deploy.login": "เข้าสู่ระบบ", "deploy.logout": "ออกจากระบบ",
              "deploy.sso": "เปิด Deploy Manager (SSO)", "deploy.view": "เปิดหน้า" };
async function loadLog() {
    let d;
    try { d = await api("GET", `/api/access-log?system=${encodeURIComponent($("lgSys").value)}&user=${encodeURIComponent($("lgUser").value)}`); }
    catch (e) { if (e.message !== "auth") $("lgBody").innerHTML = `<tr><td colspan="7" class="empty">โหลดไม่สำเร็จ: ${esc(e.message)}</td></tr>`; return; }
    if (!d.entries.length) { $("lgBody").innerHTML = `<tr><td colspan="7" class="empty">ไม่มีรายการ</td></tr>`; return; }
    $("lgBody").innerHTML = d.entries.map(e => {
        const det = e.details || {};
        const sys = e.action.startsWith("deploy.") && e.action !== "deploy.sso" ? "Deploy Manager" : "Central Monitor";
        const info = [e.action === "login" || e.action === "logout" ? "" : e.target, det.page, det.method === "sso" ? "SSO จาก Central" : det.method === "password" ? "รหัสผ่าน" : "", det.reason].filter(Boolean).join(" · ");
        return `<tr><td>${when(e.time)}</td><td>${esc(e.user || "-")}</td><td>${sys}</td><td>${esc(ACT[e.action] || e.action)}</td><td>${esc(info || "-")}</td>`
            + `<td>${esc(det.client_ip || e.ip || "-")}</td><td class="${e.ok ? "ok" : "bad"}">${e.ok ? "สำเร็จ" : "ไม่สำเร็จ"}</td></tr>`;
    }).join("");
}

/* ---------- แท็บ ---------- */
function showTab(t) {
    U.tab = t;
    $("umTabs").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tab === t)));
    $("umUsers").hidden = t !== "users"; $("umForm").hidden = t !== "users" || $("umForm").hidden;
    $("umMs").hidden = t !== "ms365"; $("umLog").hidden = t !== "log";
    if (t === "ms365") loadMs();
    if (t === "log") loadLog();
    history.replaceState(null, "", `/users?tab=${t}`);
}

(async () => {
    $("umTabs").onclick = e => { const b = e.target.closest("button"); if (b) showTab(b.dataset.tab); };
    $("umAdd").onclick = () => openForm(null);
    $("umCancel").onclick = () => { $("umForm").hidden = true; };
    $("umSave").onclick = saveForm;
    $("msSave").onclick = saveMs;
    $("lgReload").onclick = loadLog; $("lgSys").onchange = loadLog; $("lgUser").onchange = loadLog;
    $("f_role").onchange = () => renderChecks({ central: picked("central"), deploy: picked("deploy") });
    $("scopeQ").oninput = () => renderScope(U.scope);
    $("scopeClear").onclick = () => { U.scope = { groups: [], machines: [] }; renderScope(U.scope); };
    $("scopeBox").addEventListener("change", e => {
        const g = e.target.dataset.sg, m = e.target.dataset.sm;
        if (g !== undefined) {
            U.scope.groups = e.target.checked ? [...new Set([...U.scope.groups.filter(x => !inGroup(x, g)), g])] : U.scope.groups.filter(x => x !== g);
            /* เครื่องที่อยู่ในกลุ่มที่ติ๊กแล้ว ไม่ต้องเก็บแยก */
            U.scope.machines = U.scope.machines.filter(n => { const x = (U.data.machines.list.find(y => y.name === n) || {}).group || ""; return !U.scope.groups.some(gg => inGroup(x, gg)); });
        }
        if (m !== undefined) U.scope.machines = e.target.checked ? [...new Set([...U.scope.machines, m])] : U.scope.machines.filter(x => x !== m);
        if (g !== undefined || m !== undefined) renderScope(U.scope);
    });
    $("umForm").addEventListener("click", e => {
        const a = e.target.dataset.all, n = e.target.dataset.none;
        if (a || n) document.querySelectorAll(`[data-acc="${a || n}"]:not(:disabled)`).forEach(c => { c.checked = !!a; });
    });
    $("umBody").addEventListener("click", e => {
        const ed = e.target.dataset.edit, dl = e.target.dataset.del;
        if (ed) openForm(U.data.users.find(u => u.username === ed));
        if (dl) delUser(dl);
    });
    $("logoutButton").onclick = async () => { await fetch("/api/logout", { method: "POST" }); location.href = "/login"; };
    try { $("currentUsername").textContent = (await api("GET", "/api/me")).username; } catch (e) { /* ignore */ }
    await loadUsers();
    const t = new URLSearchParams(location.search).get("tab");
    showTab(["users", "ms365", "log"].includes(t) ? t : "users");
})();
