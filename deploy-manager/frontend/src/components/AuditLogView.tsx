import { useEffect, useState } from "react";
import {
  auditOperationTypes,
  exportAuditCsv,
  listAuditLogs,
  type AuditLogEntry,
  type AuditLogFilter,
} from "../api/auditLogs";
import { apiFetch } from "../api/client";

interface TargetOption {
  id: number;
  name: string;
}

const PAGE = 100;

function toBangkokTime(iso: string | null): string {
  if (!iso) return "-";
  try {
    return new Intl.DateTimeFormat("th-TH", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

// รายละเอียดหลายบรรทัด: แสดง 3 บรรทัดแรก กด "ดูทั้งหมด" เพื่อขยาย
function Detail({ text }: { text: string | null }) {
  const [open, setOpen] = useState(false);
  if (!text) return <>-</>;
  const lines = text.split("\n");
  const long = lines.length > 3 || text.length > 300;
  const shown =
    open || !long ? text : lines.slice(0, 3).join("\n").slice(0, 300);
  return (
    <div>
      <div
        style={{
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          fontSize: 12,
        }}
      >
        {shown}
        {!open && long ? " …" : ""}
      </div>
      {long && (
        <button
          onClick={() => setOpen(!open)}
          style={{
            background: "none",
            border: 0,
            color: "var(--blue)",
            cursor: "pointer",
            padding: 0,
            fontSize: 12,
          }}
        >
          {open ? "ย่อ" : "ดูทั้งหมด"}
        </button>
      )}
    </div>
  );
}

export default function AuditLogView() {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [skip, setSkip] = useState(0);
  const [targets, setTargets] = useState<TargetOption[]>([]);
  const [ops, setOps] = useState<string[]>([]);
  const [cats, setCats] = useState<{ key: string; label: string }[]>([]);
  // ตัวกรองที่กำลังแก้ / ที่ใช้อยู่
  const [draft, setDraft] = useState<AuditLogFilter>({});
  const [filter, setFilter] = useState<AuditLogFilter>({});
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch("/targets")
      .then((data: TargetOption[]) => setTargets(data))
      .catch(() => setTargets([]));
    auditOperationTypes()
      .then((r) => {
        setOps(r.operations);
        setCats(r.categories);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setLoading(true);
    setError(null);
    listAuditLogs({ ...filter, skip, take: PAGE })
      .then((data) => {
        setLogs(data.items);
        setTotal(data.total);
      })
      .catch((e) => setError(e.message || "โหลด audit log ไม่สำเร็จ"))
      .finally(() => setLoading(false));
  }, [filter, skip]);

  const set = (k: keyof AuditLogFilter) => (e: { target: { value: string } }) =>
    setDraft((d) => ({
      ...d,
      [k]:
        k === "targetId"
          ? e.target.value
            ? Number(e.target.value)
            : undefined
          : e.target.value,
    }));
  const apply = () => {
    setSkip(0);
    setFilter({ ...draft });
  };
  const clear = () => {
    setDraft({});
    setSkip(0);
    setFilter({});
  };
  async function doExport() {
    setExporting(true);
    try {
      await exportAuditCsv(filter);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="card dm-view">
      <h2>Audit Log</h2>

      <form
        className="dm-bar"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <select
          value={draft.category ?? ""}
          onChange={set("category")}
          title="ประเภท"
        >
          <option value="">ทุกประเภท</option>
          {cats.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        <select
          value={draft.operationType ?? ""}
          onChange={set("operationType")}
          title="operation"
        >
          <option value="">ทุก operation</option>
          {ops.map((op) => (
            <option key={op} value={op}>
              {op}
            </option>
          ))}
        </select>
        <select
          value={draft.targetId ?? ""}
          onChange={set("targetId")}
          title="เครื่อง"
        >
          <option value="">ทุกเครื่อง</option>
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select value={draft.result ?? ""} onChange={set("result")} title="ผล">
          <option value="">ทุกผล</option>
          <option value="success">success</option>
          <option value="failed">failed</option>
          <option value="running">running</option>
        </select>
        <label>
          จาก{" "}
          <input type="date" value={draft.from ?? ""} onChange={set("from")} />
        </label>
        <label>
          ถึง <input type="date" value={draft.to ?? ""} onChange={set("to")} />
        </label>
        <input
          placeholder="ผู้ทำรายการ"
          value={draft.user ?? ""}
          onChange={set("user")}
          style={{ width: 150 }}
        />
        <input
          placeholder="ค้นในรายละเอียด / CM ticket"
          value={draft.q ?? ""}
          onChange={set("q")}
          style={{ width: 220 }}
        />
        <button type="submit" disabled={loading}>
          {loading ? "กำลังโหลด..." : "ค้นหา"}
        </button>
        <button type="button" onClick={clear}>
          ล้างตัวกรอง
        </button>
        <button type="button" onClick={doExport} disabled={exporting || !total}>
          {exporting ? "กำลังสร้าง..." : "Export CSV"}
        </button>
      </form>

      {error && <p className="dm-err">{error}</p>}
      <div className="dm-bar dm-note">
        <span>
          {total
            ? `${skip + 1}-${Math.min(skip + PAGE, total)} จาก ${total.toLocaleString()} รายการ`
            : "ไม่มีรายการ"}{" "}
          (เวลาไทย)
        </span>
        <button
          onClick={() => setSkip(Math.max(0, skip - PAGE))}
          disabled={skip === 0 || loading}
        >
          ‹ ก่อนหน้า
        </button>
        <button
          onClick={() => setSkip(skip + PAGE)}
          disabled={skip + PAGE >= total || loading}
        >
          ถัดไป ›
        </button>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table className="dm-table" style={{ fontSize: 13 }}>
          <thead>
            <tr>
              <th>เวลาเริ่ม</th>
              <th>ผู้ทำรายการ</th>
              <th>Operation</th>
              <th>Target</th>
              <th>รายละเอียด</th>
              <th>CM Ticket</th>
              <th>ผลลัพธ์</th>
              <th>เวลาสิ้นสุด</th>
            </tr>
          </thead>
          <tbody>
            {logs.map((log) => (
              <tr key={log.id}>
                <td style={{ whiteSpace: "nowrap" }}>
                  {toBangkokTime(log.startedAt)}
                </td>
                <td>{log.userEmail}</td>
                <td>{log.operationType}</td>
                <td>{log.targetName ?? "-"}</td>
                <td style={{ minWidth: 260, maxWidth: 520 }}>
                  <Detail text={log.detail} />
                </td>
                <td>{log.cmTicket ?? "-"}</td>
                <td>
                  <span
                    className={`dm-badge ${log.result === "running" ? "busy" : log.result}`}
                  >
                    {log.result}
                  </span>
                  {log.result === "failed" && log.errorSummary && (
                    <div
                      style={{
                        color: "#e5484d",
                        fontSize: 11,
                        marginTop: 2,
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {log.errorSummary}
                    </div>
                  )}
                </td>
                <td style={{ whiteSpace: "nowrap" }}>
                  {toBangkokTime(log.finishedAt)}
                </td>
              </tr>
            ))}
            {logs.length === 0 && !loading && (
              <tr>
                <td
                  colSpan={8}
                  style={{
                    padding: 16,
                    textAlign: "center",
                    color: "var(--mut)",
                  }}
                >
                  ไม่มีข้อมูล
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
