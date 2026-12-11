// Excel import for the members register. Reads a sheet like the unit's original one (or our own
// export), recognises its columns by their Arabic or English headers, matches each row to a member
// already in the unit (by national ID, then by name) and works out what would change. Nothing is
// saved here: the leaders' page shows the plan, and only what they confirm is sent to the server.
//
// Rules, so an old or partial sheet can never damage the register:
//  - empty cells are ignored (they never erase what is saved),
//  - a tick or "on it" can only move a stage forward, never back,
//  - "received the scarf/shirt" can be set, never unset.

import type { XUnit, XMember } from './members-xlsx';

export type ImportMember = XMember & { id: string; unit: string };
export type Field =
  | 'group_name' | 'rank' | 'full_name' | 'birth_date' | 'national_id' | 'blood_type' | 'address' | 'mobile' | 'school' | 'email'
  | 'health_notes' | 'joined_on' | 'landline' | 'father_name' | 'father_job' | 'father_mobile' | 'mother_name' | 'mother_job'
  | 'mother_mobile' | 'has_scarf' | 'has_shirt' | 'badges' | 'notes';

export type PlanRow = {
  line: number; // row number in the sheet
  name: string;
  match: ImportMember | null;
  matchedBy: 'id' | 'name' | null;
  patch: Partial<Record<Field, unknown>>;
  progress: Record<string, { state: 'doing' | 'done'; date?: string }>;
  changes: string[]; // human labels of what will change
  warnings: string[];
  status: 'new' | 'update' | 'same' | 'skip';
};
export type Plan = {
  sheet: string; headerRow: number; rows: PlanRow[];
  columns: { head: string; to: string }[]; ignored: string[]; missingName: boolean;
  unknownGroups: string[];
};

// ---------- text helpers ----------
const AR = '٠١٢٣٤٥٦٧٨٩';
const digits = (s: string) => s.replace(/[٠-٩]/g, (c) => String(AR.indexOf(c))).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
/** Folds Arabic spelling variants and drops "ال", spaces and punctuation, for comparing headers and names. */
export function fold(s: string) {
  return digits(String(s ?? ''))
    .toLowerCase()
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .split(/[\s/\\|،,.:;()\-_]+/)
    .map((w) => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w))
    .join('');
}
const nameKey = (s: string) => digits(String(s ?? '')).toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();

// ---------- headers ----------
const HEADERS: [Field, string[]][] = [
  ['full_name', ['الاسم رباعي', 'الاسم الرباعي', 'الاسم بالكامل', 'الاسم', 'اسم العضو', 'name', 'full name']],
  ['group_name', ['سداسي', 'السداسي', 'الطليعة', 'طليعة', 'رهط', 'الرهط', 'المجموعة', 'الفريق', 'group', 'patrol', 'six', 'team']],
  ['rank', ['الرتبة', 'رتبة', 'rank']],
  ['birth_date', ['تاريخ الميلاد', 'الميلاد', 'birth date', 'date of birth', 'dob']],
  ['national_id', ['الرقم القومي', 'رقم قومي', 'national id']],
  ['blood_type', ['فصيلة الدم', 'blood type']],
  ['address', ['العنوان', 'address']],
  ['mobile', ['رقم المحمول', 'المحمول', 'الموبايل', 'رقم الموبايل', 'mobile', 'phone']],
  ['school', ['المدرسة', 'الكلية', 'الجامعة', 'المدرسة / الكلية', 'school']],
  ['email', ['email address', 'email', 'البريد الإلكتروني', 'الايميل']],
  ['health_notes', ['ملاحظات عن الحالة الصحية', 'الحالة الصحية', 'ملاحظات صحية', 'health notes']],
  ['joined_on', ['تاريخ الانضمام للمجموعة', 'تاريخ الانضمام', 'joined']],
  ['landline', ['الرقم الارضي', 'الرقم الأرضي', 'التليفون الأرضي', 'landline']],
  ['father_name', ['اسم الأب', 'الأب', "father's name", 'father name']],
  ['father_job', ['وظيفة الأب', "father's job"]],
  ['father_mobile', ['رقم محمول الأب', 'محمول الأب', 'موبايل الأب', "father's mobile"]],
  ['mother_name', ['اسم الأم', 'الأم', "mother's name", 'mother name']],
  ['mother_job', ['وظيفة الأم', "mother's job"]],
  ['mother_mobile', ['رقم محمول الأم', 'محمول الأم', 'موبايل الأم', "mother's mobile"]],
  ['has_scarf', ['استلم الفولار', 'الفولار', 'scarf']],
  ['has_shirt', ['استلم القميص', 'القميص', 'shirt']],
  ['badges', ['عدد الشارات', 'الشارات', 'badges']],
  ['notes', ['ملاحظات القادة', 'ملاحظات', 'notes']],
];
// Our own export's extra columns, and computed ones: recognised and left alone.
const IGNORE = ['السن الحالي', 'السن', 'العمر', 'رابط ولي الأمر', 'آخر تحديث من ولي الأمر', 'age'];
const CUBS_STAGE_HEAD: Record<string, string> = { promise: 'الوعد', star1: 'نجمة اولي / وردة زرقاء', star2: 'نجمة ثانية / وردة بيضاء' };

export const FIELD_LABEL: Record<string, string> = {
  full_name: 'الاسم', group_name: 'المجموعة', rank: 'الرتبة', birth_date: 'تاريخ الميلاد', national_id: 'الرقم القومي', blood_type: 'فصيلة الدم',
  address: 'العنوان', mobile: 'المحمول', school: 'المدرسة', email: 'البريد', health_notes: 'الحالة الصحية', joined_on: 'تاريخ الانضمام',
  landline: 'الأرضي', father_name: 'اسم الأب', father_job: 'وظيفة الأب', father_mobile: 'محمول الأب', mother_name: 'اسم الأم',
  mother_job: 'وظيفة الأم', mother_mobile: 'محمول الأم', has_scarf: 'الفولار', has_shirt: 'القميص', badges: 'الشارات', notes: 'ملاحظات القادة',
};

type Target = { kind: 'field'; field: Field } | { kind: 'stage'; key: string } | { kind: 'stageDate'; key: string } | { kind: 'ignore' };

function headerTarget(raw: string, unit: XUnit): Target | null {
  const h = fold(raw);
  if (!h) return null;
  // Stage dates first ("تاريخ الوعد"), then the move-up date, which is computed, not imported.
  for (const s of unit.stages) {
    const names = [s.ar, CUBS_STAGE_HEAD[s.key] ?? '', ...s.ar.split('/')].map(fold).filter(Boolean);
    if (names.some((n) => h === fold('تاريخ') + n || h === fold('تاريخ اتمام') + n)) return { kind: 'stageDate', key: s.key };
  }
  if (h.startsWith(fold('تاريخ الانتقال'))) return { kind: 'ignore' };
  if (IGNORE.some((x) => fold(x) === h)) return { kind: 'ignore' };
  for (const s of unit.stages) {
    const names = [s.ar, CUBS_STAGE_HEAD[s.key] ?? '', ...s.ar.split('/')].map(fold).filter(Boolean);
    if (names.includes(h)) return { kind: 'stage', key: s.key };
  }
  const group = unit.group_label ? fold(unit.group_label) : '';
  if (group && h === group) return { kind: 'field', field: 'group_name' };
  for (const [field, names] of HEADERS) if (names.some((n) => fold(n) === h)) return { kind: 'field', field };
  return null;
}

// ---------- cell values ----------
function cellText(v: any): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if ('result' in v) return cellText(v.result);
    if ('richText' in v) return v.richText.map((r: any) => r.text).join('');
    if ('text' in v) return cellText(v.text);
    if ('error' in v) return '';
  }
  return String(v).trim();
}
function cellRaw(v: any): any {
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return cellRaw(v.result);
    if ('richText' in v || 'text' in v) return cellText(v);
    if ('error' in v) return null;
  }
  return v;
}
const iso = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};
/** Excel dates arrive as Date objects, serial numbers, or text in day/month/year (Egypt) order. */
function toDate(v: any): string | null {
  v = cellRaw(v);
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(+v) ? null : iso(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === 'number' && v > 1000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()); }
  const s = digits(String(v)).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) {
    let [a, b, y] = [+m[1], +m[2], +m[3]];
    if (y < 100) y += y > 40 ? 1900 : 2000;
    if (b > 12 && a <= 12) [a, b] = [b, a]; // clearly month/day
    return iso(y, b, a);
  }
  return null;
}
const TRUE_WORDS = ['true', 'yes', 'نعم', 'تم', 'اه', 'أه', '✓', '✔', 'x', '1', 'done', 'استلم'];
const DOING_WORDS = ['on it', 'onit', 'جاري', 'جارى', 'doing', 'in progress', 'بيحضر', 'يحضر'];
function toTick(v: any): 'done' | 'doing' | null {
  v = cellRaw(v);
  if (v === true) return 'done';
  if (v === false || v == null) return null;
  const s = String(v).trim().toLowerCase();
  if (!s) return null;
  if (DOING_WORDS.includes(s)) return 'doing';
  if (TRUE_WORDS.includes(s)) return 'done';
  if (v instanceof Date || toDate(v)) return 'done'; // a date in a stage column means it was done then
  return null;
}
function normPhone(v: string) {
  let d = digits(v).replace(/\D/g, '');
  if (d.startsWith('0020')) d = d.slice(4);
  else if (d.startsWith('20') && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('1')) d = '0' + d;
  return d;
}
const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const PHONE_FIELDS = new Set<Field>(['mobile', 'landline', 'father_mobile', 'mother_mobile']);

/** Turns one cell into a clean value for a field, or explains why it was skipped. */
function readField(field: Field, v: any): { ok: true; value: unknown } | { ok: false; why: string } | null {
  if (field === 'has_scarf' || field === 'has_shirt') return toTick(v) === 'done' ? { ok: true, value: true } : null;
  if (field === 'birth_date' || field === 'joined_on') {
    if (!cellText(v)) return null;
    const d = toDate(v);
    if (!d || d < '1940-01-01' || d > new Date().toISOString().slice(0, 10)) return { ok: false, why: `${FIELD_LABEL[field]} غير مفهوم` };
    return { ok: true, value: d };
  }
  let s = cellText(v).replace(/\s+/g, ' ').trim();
  if (typeof cellRaw(v) === 'number' && PHONE_FIELDS.has(field)) s = String(cellRaw(v)); // phone saved as a number lost its leading 0
  if (!s || s === '-' || s === '—') return null;
  if (field === 'badges') { const n = Number(digits(s)); return Number.isInteger(n) && n >= 0 && n <= 500 ? (n ? { ok: true, value: n } : null) : { ok: false, why: 'عدد الشارات غير صحيح' }; }
  if (PHONE_FIELDS.has(field)) { const p = normPhone(s); return p.length >= 7 && p.length <= 15 ? { ok: true, value: p } : { ok: false, why: `${FIELD_LABEL[field]} غير صحيح` }; }
  if (field === 'national_id') { const n = digits(s).replace(/\D/g, ''); return /^\d{14}$/.test(n) ? { ok: true, value: n } : { ok: false, why: 'الرقم القومي ليس 14 رقماً' }; }
  if (field === 'blood_type') { const b = s.toUpperCase().replace(/\s/g, '').replace('موجب', '+').replace('سالب', '-'); return BLOOD.includes(b) ? { ok: true, value: b } : { ok: false, why: 'فصيلة الدم غير مفهومة' }; }
  if (field === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? { ok: true, value: s } : { ok: false, why: 'البريد غير صحيح' };
  if (s.length > 600) return { ok: false, why: `${FIELD_LABEL[field]} طويل جداً` };
  return { ok: true, value: s };
}

// ---------- the plan ----------
export async function planImport(file: File, unit: XUnit, members: ImportMember[]): Promise<Plan> {
  const mod: any = await import('exceljs');
  const ExcelJS = mod.default ?? mod;
  const wb = new ExcelJS.Workbook();
  if (/\.csv$/i.test(file.name)) throw new Error('csv');
  await wb.xlsx.load(await file.arrayBuffer());

  // The sheet and row that hold the headers: the first one with a name column among its first 10 rows.
  let ws: any = null, headerRow = 0, targets: (Target | null)[] = [];
  for (const sheet of wb.worksheets) {
    if (sheet.state && sheet.state !== 'visible') continue;
    for (let r = 1; r <= Math.min(10, sheet.rowCount); r++) {
      const row = sheet.getRow(r);
      const t: (Target | null)[] = [];
      row.eachCell({ includeEmpty: true }, (c: any, col: number) => { t[col] = headerTarget(cellText(c.value), unit); });
      if (t.some((x) => x?.kind === 'field' && x.field === 'full_name')) { ws = sheet; headerRow = r; targets = t; break; }
    }
    if (ws) break;
  }
  if (!ws) return { sheet: wb.worksheets[0]?.name ?? '', headerRow: 0, rows: [], columns: [], ignored: [], missingName: true, unknownGroups: [] };

  const columns: Plan['columns'] = [];
  const ignored: string[] = [];
  const head = ws.getRow(headerRow);
  head.eachCell({ includeEmpty: false }, (c: any, col: number) => {
    const text = cellText(c.value); const t = targets[col];
    if (!text) return;
    if (!t) ignored.push(text);
    else if (t.kind === 'field') columns.push({ head: text, to: FIELD_LABEL[t.field] });
    else if (t.kind === 'stage') columns.push({ head: text, to: unit.stages.find((s) => s.key === t.key)!.ar });
    else if (t.kind === 'stageDate') columns.push({ head: text, to: `تاريخ ${unit.stages.find((s) => s.key === t.key)!.ar}` });
  });

  const byId = new Map(members.filter((m) => m.national_id).map((m) => [m.national_id!, m]));
  const byName = new Map<string, ImportMember[]>();
  for (const m of members) { const k = nameKey(m.full_name); byName.set(k, [...(byName.get(k) ?? []), m]); }
  const groupFor = (raw: string) => {
    const f = fold(raw);
    const label = fold(unit.group_label || '');
    return unit.groups.find((g) => fold(g.name) === f || (label && fold(g.name) === label + f) || fold(g.name).endsWith(f) && f.length >= 3)?.name ?? null;
  };
  const unknownGroups = new Set<string>();
  const seen = new Map<string, number>();
  const rows: PlanRow[] = [];

  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const patch: PlanRow['patch'] = {};
    const progress: PlanRow['progress'] = {};
    const stageDates: Record<string, string> = {};
    const warnings: string[] = [];
    row.eachCell({ includeEmpty: false }, (c: any, col: number) => {
      const t = targets[col]; if (!t || t.kind === 'ignore') return;
      if (t.kind === 'field') {
        const res = readField(t.field, c.value);
        if (!res) return;
        if (!res.ok) { warnings.push(`${res.why}: «${cellText(c.value).slice(0, 30)}» (لن يُستورد)`); return; }
        patch[t.field] = res.value;
      } else if (t.kind === 'stage') {
        const st = toTick(c.value);
        if (st) progress[`${unit.key}.${t.key}`] = { state: st };
        const d = st === 'done' && (cellRaw(c.value) instanceof Date || typeof cellRaw(c.value) === 'string') ? toDate(c.value) : null;
        if (d) stageDates[t.key] = d;
      } else if (t.kind === 'stageDate') {
        const d = toDate(c.value); if (d) stageDates[t.key] = d;
      }
    });
    for (const [k, d] of Object.entries(stageDates)) {
      const key = `${unit.key}.${k}`;
      progress[key] = { state: 'done', date: d }; // a date means the stage was done
    }
    const name = String(patch.full_name ?? '').trim();
    if (!name) {
      if (Object.keys(patch).length || Object.keys(progress).length) rows.push({ line: r, name: '', match: null, matchedBy: null, patch, progress, changes: [], warnings: ['صف بدون اسم (لن يُستورد)'], status: 'skip' });
      continue;
    }
    if (patch.group_name) {
      const g = groupFor(String(patch.group_name));
      if (g) patch.group_name = g;
      else if (unit.groups.length) { unknownGroups.add(String(patch.group_name)); warnings.push(`المجموعة «${patch.group_name}» غير موجودة في الوحدة، ستُحفظ كما هي`); }
    }
    const nk = nameKey(name);
    if (seen.has(nk)) { rows.push({ line: r, name, match: null, matchedBy: null, patch, progress, changes: [], warnings: [`مكرر في الملف (السطر ${seen.get(nk)})`], status: 'skip' }); continue; }
    seen.set(nk, r);

    let match: ImportMember | null = null; let matchedBy: PlanRow['matchedBy'] = null;
    if (patch.national_id && byId.has(String(patch.national_id))) { match = byId.get(String(patch.national_id))!; matchedBy = 'id'; }
    else {
      const same = byName.get(nk) ?? [];
      if (same.length === 1) { match = same[0]; matchedBy = 'name'; }
      else if (same.length > 1) warnings.push('يوجد أكثر من عضو بنفس الاسم، سيُضاف كعضو جديد');
    }

    const changes: string[] = [];
    if (match) {
      for (const k of Object.keys(patch) as Field[]) {
        const now = (match as any)[k];
        if (k === 'full_name') { delete patch[k]; continue; } // keep the saved spelling of the name
        if ((k === 'has_scarf' || k === 'has_shirt') && now) { delete patch[k]; continue; }
        if (now === patch[k] || (now != null && String(now) === String(patch[k]))) { delete patch[k]; continue; }
        changes.push(now == null || now === '' || now === false || now === 0 ? `+ ${FIELD_LABEL[k]}` : `${FIELD_LABEL[k]}`);
      }
      for (const [k, p] of Object.entries(progress)) {
        const before = match.progress?.[k];
        const stage = unit.stages.find((s) => `${unit.key}.${s.key}` === k)!;
        if (before?.state === 'done' && (p.state === 'doing' || !p.date || before.date === p.date)) { delete progress[k]; continue; }
        if (before?.state === p.state && p.state === 'doing') { delete progress[k]; continue; }
        changes.push(p.state === 'done' ? `✓ ${stage.ar}` : `… ${stage.ar}`);
      }
    } else {
      changes.push(...Object.keys(patch).filter((k) => k !== 'full_name').map((k) => FIELD_LABEL[k]));
      for (const k of Object.keys(progress)) { const s = unit.stages.find((x) => `${unit.key}.${x.key}` === k)!; changes.push(progress[k].state === 'done' ? `✓ ${s.ar}` : `… ${s.ar}`); }
    }
    const status: PlanRow['status'] = !match ? 'new' : changes.length ? 'update' : 'same';
    rows.push({ line: r, name, match, matchedBy, patch, progress, changes, warnings, status });
  }
  return { sheet: ws.name, headerRow, rows, columns, ignored, missingName: false, unknownGroups: [...unknownGroups] };
}
