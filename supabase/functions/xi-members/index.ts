// XI Group members system: the leaders' page (/leaders) and the parents' form (/family).
// POST JSON { action, ... }. Leaders send their passcode in the x-xi-key header; each passcode
// is either "admin" (every unit) or one unit's leaders (only that unit). Parents use their
// child's private link token instead, and can only read and fill their own child's details.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, x-xi-key",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
async function sha256Hex(s: string) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }
async function hashPasscode(pass: string, saltHex: string, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: unhex(saltHex), iterations }, key, 256));
}
function same(a: string, b: string) {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}
async function ipHash(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  return (await sha256Hex(`xi|${ip}|${new Date().toISOString().slice(0, 10)}`)).slice(0, 32);
}
async function tooManyFails(who: string) {
  const since = new Date(Date.now() - 10 * 60_000).toISOString();
  const { count } = await db.from("xi_auth_fails").select("id", { count: "exact", head: true }).eq("ip_hash", who).gte("at", since);
  return (count ?? 0) >= 10;
}
const fail = (who: string) => db.from("xi_auth_fails").insert({ ip_hash: who });

type Access = { label: string; role: "admin" | "unit"; unit: string | null };
const cache = new Map<string, { at: number; a: Access }>();
async function accessFor(key: string): Promise<Access | null> {
  const id = await sha256Hex("xi:" + key);
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 300_000) return hit.a;
  const { data } = await db.from("xi_access").select("label,role,unit,salt,hash,iterations").eq("active", true);
  for (const r of data ?? []) {
    if (same(await hashPasscode(key, r.salt, r.iterations), r.hash)) {
      const a = { label: r.label, role: r.role, unit: r.unit } as Access;
      cache.set(id, { at: Date.now(), a });
      return a;
    }
  }
  return null;
}

// ---------- fields and validation ----------
const TEXT = ["group_name", "rank", "full_name", "national_id", "blood_type", "address", "mobile", "school", "email", "health_notes",
  "landline", "father_name", "father_job", "father_mobile", "mother_name", "mother_job", "mother_mobile", "notes"] as const;
const DATES = ["birth_date", "joined_on"] as const;
const BOOLS = ["has_scarf", "has_shirt"] as const;
const PHONES = new Set(["mobile", "landline", "father_mobile", "mother_mobile"]);
const LEADER_FIELDS = new Set<string>([...TEXT, ...DATES, ...BOOLS, "badges"]);
const PARENT_FIELDS = new Set<string>(["birth_date", "national_id", "blood_type", "address", "mobile", "school", "email", "health_notes",
  "landline", "father_name", "father_job", "father_mobile", "mother_name", "mother_job", "mother_mobile"]);
const BLOOD = new Set(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const digits = (s: string) => s.replace(/[٠-٩]/g, (c) => String(AR_DIGITS.indexOf(c)));

function normPhone(v: string) {
  let d = digits(v).replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(4);
  else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return d;
}

/** Cleans a patch to the allowed fields. Returns the clean patch or the first field that is invalid. */
function clean(patch: Record<string, unknown>, allowed: Set<string>): { ok: true; v: Record<string, unknown> } | { ok: false; field: string } {
  const out: Record<string, unknown> = {};
  for (const [k, raw] of Object.entries(patch || {})) {
    if (!allowed.has(k)) continue;
    if ((BOOLS as readonly string[]).includes(k)) { out[k] = raw === true; continue; }
    if (k === "badges") {
      const n = Number(raw ?? 0);
      if (!Number.isInteger(n) || n < 0 || n > 500) return { ok: false, field: k };
      out[k] = n; continue;
    }
    let s = raw == null ? "" : String(raw).trim().replace(/\s+/g, (m) => (m.includes("\n") ? "\n" : " "));
    if (s.length > 600) return { ok: false, field: k };
    if (!s) { if (k === "full_name") return { ok: false, field: k }; out[k] = null; continue; }
    if ((DATES as readonly string[]).includes(k)) {
      s = digits(s);
      const d = new Date(s + "T00:00:00Z");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(+d) || d.getUTCFullYear() < 1940 || d > new Date()) return { ok: false, field: k };
    } else if (PHONES.has(k)) {
      s = normPhone(s);
      if (s.length < 7 || s.length > 15) return { ok: false, field: k };
    } else if (k === "national_id") {
      s = digits(s).replace(/\s/g, "");
      if (!/^\d{14}$/.test(s)) return { ok: false, field: k };
    } else if (k === "blood_type") {
      s = s.toUpperCase().replace(/\s/g, "");
      if (!BLOOD.has(s)) return { ok: false, field: k };
    } else if (k === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return { ok: false, field: k };
    }
    out[k] = s;
  }
  return { ok: true, v: out };
}

const MEMBER_COLS = "id,unit,group_name,rank,seniority,full_name,birth_date,national_id,blood_type,address,mobile,school,email,health_notes,joined_on,landline,father_name,father_job,father_mobile,mother_name,mother_job,mother_mobile,has_scarf,has_shirt,badges,progress,notes,status,parent_token,parent_updated_at,created_at,updated_at";

async function logEvent(member_id: string, actor: string, action: string, details: Record<string, unknown> = {}) {
  await db.from("xi_member_events").insert({ member_id, actor, action, details });
}

async function loadUnits() {
  const { data } = await db.from("xi_units").select("*").order("sort");
  return data ?? [];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: Record<string, any>;
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }
  const action = String(body.action || "");
  const who = await ipHash(req);

  // ---------- parents: their child's private link ----------
  if (action === "parent_get" || action === "parent_save") {
    if (await tooManyFails(who)) return json({ error: "locked" }, 429);
    const token = String(body.token || "");
    if (!/^[a-f0-9]{32}$/.test(token)) { await fail(who); return json({ error: "not_found" }, 404); }
    const { data: m } = await db.from("xi_members").select(MEMBER_COLS).eq("parent_token", token).eq("status", "active").maybeSingle();
    if (!m) { await fail(who); return json({ error: "not_found" }, 404); }
    const units = await loadUnits();
    const unit = units.find((u) => u.key === m.unit);
    if (action === "parent_save") {
      const c = clean(body.patch || {}, PARENT_FIELDS);
      if (!c.ok) return json({ error: "invalid", field: c.field }, 400);
      const changed = Object.keys(c.v).filter((k) => (m as any)[k] !== c.v[k]);
      if (changed.length) {
        const now = new Date().toISOString();
        await db.from("xi_members").update({ ...c.v, parent_updated_at: now, updated_at: now }).eq("id", m.id);
        await logEvent(m.id, "ولي الأمر", "parent_update", { fields: changed });
      }
      return json({ ok: true, changed: changed.length });
    }
    const values: Record<string, unknown> = {};
    for (const k of PARENT_FIELDS) values[k] = (m as any)[k];
    return json({ name: m.full_name, unit: unit?.name_ar ?? m.unit, unit_key: m.unit, group: m.group_name, values });
  }

  // ---------- leaders ----------
  if (await tooManyFails(who)) return json({ error: "locked" }, 429);
  const key = (req.headers.get("x-xi-key") || "").trim();
  const access = key && key.length <= 200 ? await accessFor(key) : null;
  if (!access) { await fail(who); return json({ error: "unauthorized" }, 401); }
  const actor = access.label;
  const allUnits = await loadUnits();
  const myUnits = access.role === "admin" ? allUnits : allUnits.filter((u) => u.key === access.unit);
  const canUnit = (u: string) => myUnits.some((x) => x.key === u);

  /** Loads members by id and checks every one is in a unit this passcode may touch. */
  async function mine(ids: unknown): Promise<any[] | null> {
    const list = (Array.isArray(ids) ? ids : [ids]).map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x)).slice(0, 500);
    if (!list.length) return null;
    const { data } = await db.from("xi_members").select(MEMBER_COLS).in("id", list);
    if (!data || data.length !== list.length || data.some((m) => !canUnit(m.unit))) return null;
    return data;
  }
  const stageKeys = (unit: string) => (allUnits.find((u) => u.key === unit)?.stages ?? []).map((s: any) => `${unit}.${s.key}`);

  switch (action) {
    case "login":
      return json({ label: access.label, role: access.role, units: myUnits });

    case "list": {
      const unit = String(body.unit || "");
      if (!canUnit(unit)) return json({ error: "forbidden" }, 403);
      const { data, error } = await db.from("xi_members").select(MEMBER_COLS).eq("unit", unit).order("group_name").order("seniority", { nullsFirst: false }).order("created_at");
      if (error) return json({ error: "db" }, 500);
      return json({ members: data ?? [] });
    }

    case "get": {
      const ms = await mine(body.id);
      if (!ms) return json({ error: "not_found" }, 404);
      const { data: events } = await db.from("xi_member_events").select("at,actor,action,details").eq("member_id", ms[0].id).order("at", { ascending: false }).limit(60);
      return json({ member: ms[0], events: events ?? [] });
    }

    case "save": {
      const c = clean(body.patch || {}, LEADER_FIELDS);
      if (!c.ok) return json({ error: "invalid", field: c.field }, 400);
      if (!body.id) {
        const unit = String(body.unit || "");
        if (!canUnit(unit)) return json({ error: "forbidden" }, 403);
        if (!c.v.full_name) return json({ error: "invalid", field: "full_name" }, 400);
        const { data, error } = await db.from("xi_members").insert({ ...c.v, unit }).select(MEMBER_COLS).single();
        if (error || !data) return json({ error: "db" }, 500);
        await logEvent(data.id, actor, "created", {});
        return json({ member: data });
      }
      const ms = await mine(body.id);
      if (!ms) return json({ error: "not_found" }, 404);
      const m = ms[0];
      const changed = Object.keys(c.v).filter((k) => m[k] !== c.v[k]);
      if (!changed.length) return json({ member: m });
      // A member moved to another group joins it as its newest (last in seniority).
      const extra = changed.includes("group_name") ? { seniority: null } : {};
      const { data, error } = await db.from("xi_members").update({ ...c.v, ...extra, updated_at: new Date().toISOString() }).eq("id", m.id).select(MEMBER_COLS).single();
      if (error || !data) return json({ error: "db" }, 500);
      const details: Record<string, unknown> = { fields: changed };
      if (changed.includes("group_name")) details.group = { from: m.group_name, to: data.group_name };
      await logEvent(m.id, actor, "edited", details);
      return json({ member: data });
    }

    case "progress": {
      // One or many members: set a stage to none / doing / done (with the date it was done).
      const ms = await mine(body.ids ?? body.id);
      if (!ms) return json({ error: "not_found" }, 404);
      const state = String(body.state || "");
      if (!["none", "doing", "done"].includes(state)) return json({ error: "invalid", field: "state" }, 400);
      const date = body.date ? digits(String(body.date)) : null;
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return json({ error: "invalid", field: "date" }, 400);
      const out = [];
      for (const m of ms) {
        const k = `${m.unit}.${String(body.stage || "")}`;
        if (!stageKeys(m.unit).includes(k)) return json({ error: "invalid", field: "stage" }, 400);
        const progress = { ...(m.progress || {}) };
        const before = progress[k]?.state ?? "none";
        if (state === "none") delete progress[k];
        else progress[k] = { state, ...(state === "done" ? { date: date || new Date().toISOString().slice(0, 10) } : {}) };
        const { data } = await db.from("xi_members").update({ progress, updated_at: new Date().toISOString() }).eq("id", m.id).select(MEMBER_COLS).single();
        if (before !== state || state === "done") await logEvent(m.id, actor, "progress", { stage: k, from: before, to: state, date: progress[k]?.date ?? null });
        out.push(data);
      }
      return json({ members: out });
    }

    case "bulk": {
      // Same change for many members: group, scarf, shirt.
      const ms = await mine(body.ids);
      if (!ms) return json({ error: "not_found" }, 404);
      const c = clean(body.patch || {}, new Set(["group_name", "has_scarf", "has_shirt"]));
      if (!c.ok || !Object.keys(c.v).length) return json({ error: "invalid" }, 400);
      const ids = ms.map((m) => m.id);
      const extra = c.v.group_name !== undefined ? { seniority: null } : {};
      const { data } = await db.from("xi_members").update({ ...c.v, ...extra, updated_at: new Date().toISOString() }).in("id", ids).select(MEMBER_COLS);
      for (const m of ms) await logEvent(m.id, actor, "edited", { fields: Object.keys(c.v), ...(c.v.group_name !== undefined ? { group: { from: m.group_name, to: c.v.group_name } } : {}) });
      return json({ members: data ?? [] });
    }

    case "move": {
      // Up to the next unit (cubs → scouts): keeps everything, clears the small group.
      const ms = await mine(body.ids ?? body.id);
      if (!ms) return json({ error: "not_found" }, 404);
      const out = [];
      for (const m of ms) {
        const to = allUnits.find((u) => u.key === m.unit)?.next_unit;
        if (!to) return json({ error: "no_next_unit" }, 400);
        const { data } = await db.from("xi_members").update({ unit: to, group_name: null, updated_at: new Date().toISOString() }).eq("id", m.id).select(MEMBER_COLS).single();
        await logEvent(m.id, actor, "moved", { from: m.unit, to, group: m.group_name });
        out.push(data);
      }
      return json({ members: out });
    }

    case "archive": {
      const ms = await mine(body.ids ?? body.id);
      if (!ms) return json({ error: "not_found" }, 404);
      const status = body.archived === false ? "active" : "archived";
      const { data } = await db.from("xi_members").update({ status, updated_at: new Date().toISOString() }).in("id", ms.map((m) => m.id)).select(MEMBER_COLS);
      for (const m of ms) await logEvent(m.id, actor, status === "archived" ? "archived" : "restored", { reason: body.reason ? String(body.reason).slice(0, 200) : null });
      return json({ members: data ?? [] });
    }

    case "import": {
      // Rows from an Excel sheet, already matched on the leader's screen: { id? , patch, progress? }.
      // Every row is checked first; nothing is written unless all rows are valid. Import only adds or
      // updates values: empty cells never reach here, and stages only move forward.
      const unit = String(body.unit || "");
      if (!canUnit(unit)) return json({ error: "forbidden" }, 403);
      const rows = Array.isArray(body.rows) ? body.rows.slice(0, 500) : [];
      if (!rows.length) return json({ error: "invalid", field: "rows" }, 400);
      const source = String(body.source || "Excel").slice(0, 120);
      const keys = stageKeys(unit);
      const ids = rows.map((r: any) => r?.id).filter(Boolean);
      let existing: any[] = [];
      if (ids.length) {
        const found = await mine(ids);
        if (!found || found.some((m) => m.unit !== unit)) return json({ error: "not_found" }, 404);
        existing = found;
      }
      const plan: { m: any | null; v: Record<string, unknown>; prog: Record<string, { state: string; date?: string }> }[] = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const c = clean(r.patch || {}, LEADER_FIELDS);
        if (!c.ok) return json({ error: "invalid", row: i, field: c.field }, 400);
        const m = r.id ? existing.find((x) => x.id === r.id) : null;
        if (!m && !c.v.full_name) return json({ error: "invalid", row: i, field: "full_name" }, 400);
        const prog: Record<string, { state: string; date?: string }> = {};
        for (const [k, p] of Object.entries(r.progress || {})) {
          const st = (p as any)?.state; const dt = (p as any)?.date ? digits(String((p as any).date)) : undefined;
          if (!keys.includes(k) || !["doing", "done"].includes(st) || (dt && !/^\d{4}-\d{2}-\d{2}$/.test(dt))) return json({ error: "invalid", row: i, field: "stage" }, 400);
          prog[k] = { state: st, ...(dt ? { date: dt } : {}) };
        }
        plan.push({ m, v: c.v, prog });
      }
      const out: any[] = [];
      let added = 0, updated = 0;
      for (const { m, v, prog } of plan) {
        if (!m) {
          const progress: Record<string, unknown> = {};
          for (const [k, p] of Object.entries(prog)) progress[k] = p.state === "done" ? { state: "done", ...(p.date ? { date: p.date } : {}) } : { state: "doing" };
          const { data, error } = await db.from("xi_members").insert({ ...v, unit, progress }).select(MEMBER_COLS).single();
          if (error || !data) return json({ error: "db", added, updated }, 500);
          await logEvent(data.id, actor, "created", { source });
          out.push(data); added++;
          continue;
        }
        const changed = Object.keys(v).filter((k) => v[k] !== null && m[k] !== v[k]);
        const progress = { ...(m.progress || {}) };
        const stagesChanged: string[] = [];
        for (const [k, p] of Object.entries(prog)) {
          const before = progress[k]?.state ?? "none";
          if (before === "done" && p.state === "doing") continue; // never move a stage back
          if (before === p.state && (p.state !== "done" || !p.date || progress[k]?.date === p.date)) continue;
          progress[k] = p.state === "done" ? { state: "done", ...((p.date ?? progress[k]?.date) ? { date: p.date ?? progress[k]?.date } : {}) } : { state: "doing" };
          stagesChanged.push(k);
        }
        if (!changed.length && !stagesChanged.length) { out.push(m); continue; }
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        for (const k of changed) patch[k] = v[k];
        if (stagesChanged.length) patch.progress = progress;
        const { data, error } = await db.from("xi_members").update(patch).eq("id", m.id).select(MEMBER_COLS).single();
        if (error || !data) return json({ error: "db", added, updated }, 500);
        await logEvent(m.id, actor, "imported", { source, fields: changed, stages: stagesChanged });
        out.push(data); updated++;
      }
      return json({ members: out, added, updated });
    }

    case "order": {
      // One group's members in seniority order, most senior first (the leaders' «ترتيب» on the board).
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
      const ms = await mine(ids);
      if (!ms || new Set(ms.map((m) => `${m.unit}|${m.group_name}`)).size !== 1) return json({ error: "invalid", field: "ids" }, 400);
      for (let i = 0; i < ids.length; i++) {
        const { error } = await db.from("xi_members").update({ seniority: i + 1 }).eq("id", ids[i]);
        if (error) return json({ error: "db" }, 500);
      }
      const { data } = await db.from("xi_members").select(MEMBER_COLS).in("id", ids);
      return json({ members: data ?? [] });
    }

    case "reset_link": {
      const ms = await mine(body.id);
      if (!ms) return json({ error: "not_found" }, 404);
      const token = crypto.randomUUID().replace(/-/g, "");
      const { data } = await db.from("xi_members").update({ parent_token: token }).eq("id", ms[0].id).select(MEMBER_COLS).single();
      await logEvent(ms[0].id, actor, "link_reset", {});
      return json({ member: data });
    }

    default:
      return json({ error: "unknown_action" }, 400);
  }
});
