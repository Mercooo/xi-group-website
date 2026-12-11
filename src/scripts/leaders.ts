// سجل الأعضاء: the leaders' members system. Talks to the xi-members Edge Function.
import { downloadUnitXlsx } from './members-xlsx';
import { planImport, type Plan, type PlanRow } from './members-import';

const API = 'https://ckuiiqfdlvtcfleglqce.supabase.co/functions/v1/xi-members';
const KEY_STORE = 'xi-leaders-key';

type Stage = { key: string; ar: string };
type Group = { name: string; color: string };
type Unit = { key: string; name_ar: string; group_label: string; groups: Group[]; stages: Stage[]; move_age_months: number | null; next_unit: string | null; sort: number };
type Prog = { state: 'doing' | 'done'; date?: string };
type Member = {
  id: string; unit: string; group_name: string | null; rank: string | null; seniority: number | null; full_name: string; birth_date: string | null;
  national_id: string | null; blood_type: string | null; address: string | null; mobile: string | null; school: string | null; email: string | null;
  health_notes: string | null; joined_on: string | null; landline: string | null;
  father_name: string | null; father_job: string | null; father_mobile: string | null;
  mother_name: string | null; mother_job: string | null; mother_mobile: string | null;
  has_scarf: boolean; has_shirt: boolean; badges: number; progress: Record<string, Prog>; notes: string | null;
  status: 'active' | 'archived'; parent_token: string; parent_updated_at: string | null; created_at: string; updated_at: string;
};
type Event = { at: string; actor: string; action: string; details: Record<string, any> };

const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[ًٌٍَُِّْ]/g, '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));

// ---------- labels ----------
const FIELD_AR: Record<string, string> = {
  full_name: 'الاسم رباعي', group_name: 'المجموعة', rank: 'الرتبة', birth_date: 'تاريخ الميلاد', joined_on: 'تاريخ الانضمام',
  national_id: 'الرقم القومي', blood_type: 'فصيلة الدم', school: 'المدرسة', mobile: 'رقم المحمول', landline: 'الرقم الأرضي',
  email: 'البريد الإلكتروني', address: 'العنوان', father_name: 'اسم الأب', father_job: 'وظيفة الأب', father_mobile: 'محمول الأب',
  mother_name: 'اسم الأم', mother_job: 'وظيفة الأم', mother_mobile: 'محمول الأم', health_notes: 'ملاحظات صحية',
  has_scarf: 'استلم الفولار', has_shirt: 'استلم القميص', badges: 'عدد الشارات', notes: 'ملاحظات القادة',
};
// The details a member's file should have; used for the "missing data" filter and the completeness ring.
const KEY_FIELDS: { key: string; label: string; has: (m: Member) => boolean }[] = [
  { key: 'birth', label: 'تاريخ الميلاد', has: (m) => !!m.birth_date },
  { key: 'phone', label: 'رقم تواصل', has: (m) => !!(m.mobile || m.father_mobile || m.mother_mobile) },
  { key: 'father', label: 'اسم الأب', has: (m) => !!m.father_name },
  { key: 'mother', label: 'اسم الأم', has: (m) => !!m.mother_name },
  { key: 'address', label: 'العنوان', has: (m) => !!m.address },
  { key: 'nid', label: 'الرقم القومي', has: (m) => !!m.national_id },
  { key: 'blood', label: 'فصيلة الدم', has: (m) => !!m.blood_type },
];
const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const UNIT_COLOR: Record<string, string> = { buds: '#f47b20', cubs: '#f2c230', scouts: '#4fae3a', rovers: '#c8322f' };

// ---------- state ----------
let key = '';
let me: { label: string; role: string } = { label: '', role: '' };
let units: Unit[] = [];
let unit: Unit;
let members: Member[] = [];
const counts = new Map<string, number>();
const f = { q: '', groups: new Set<string>(), stage: '', flags: new Set<string>(), age: '', missing: '', archived: false };
let view: 'list' | 'board' = 'list';
let sort = { by: 'group', dir: 1 };
const selected = new Set<string>();
let arranging: string | null = null; // the group whose seniority order is being edited on the board

// ---------- ranks and seniority ----------
// Inside each group: its leader first, then the assistant, then everyone by seniority (1 = most senior).
const rankNames = (u: Unit = unit): [string, string] =>
  u.group_label === 'سداسي' ? ['قائد السداسي', 'مساعد قائد السداسي']
  : u.group_label === 'طليعة' ? ['عريف الطليعة', 'نائب العريف']
  : u.group_label === 'رهط' ? ['رئيس الرهط', 'نائب رئيس الرهط']
  : [`قائد ${u.group_label}`, `مساعد قائد ${u.group_label}`];
const rankPri = (m: Member) => {
  const r = (m.rank ?? '').trim();
  if (!r) return 2;
  if (/مساعد|نائب/.test(r)) return 1;
  return /قائد|عريف|رئيس/.test(r) ? 0 : 2;
};
const bySeniority = (a: Member, b: Member) =>
  rankPri(a) - rankPri(b) || (a.seniority ?? 1e6) - (b.seniority ?? 1e6) || a.created_at.localeCompare(b.created_at);

// ---------- api ----------
async function api(action: string, body: Record<string, unknown> = {}) {
  const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', 'x-xi-key': key }, body: JSON.stringify({ action, ...body }) });
  const j = await r.json().catch(() => ({ error: 'network' }));
  if (r.status === 401) { signOut('انتهت الجلسة أو الكود غير صحيح. ادخل مرة أخرى.'); throw new Error('unauthorized'); }
  if (r.status === 429) { toast('محاولات كثيرة. انتظر 10 دقائق ثم حاول مرة أخرى.'); throw new Error('locked'); }
  if (!r.ok) {
    const msg = j.error === 'invalid' ? `البيانات غير صحيحة في: ${FIELD_AR[j.field] ?? j.field}` : j.error === 'forbidden' ? 'هذه الوحدة ليست ضمن صلاحيتك.' : 'حدث خطأ. حاول مرة أخرى.';
    toast(msg);
    throw Object.assign(new Error(j.error || 'error'), { field: j.field });
  }
  return j;
}

// ---------- dates and ages ----------
const today = () => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
const parse = (d: string) => new Date(d + 'T00:00:00Z');
function monthsBetween(a: Date, b: Date) { return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) - (b.getUTCDate() < a.getUTCDate() ? 1 : 0); }
function ageMonths(m: Member) { return m.birth_date ? monthsBetween(parse(m.birth_date), today()) : null; }
function ageText(m: Member) {
  const a = ageMonths(m);
  if (a == null) return '—';
  const y = Math.floor(a / 12), mo = a % 12;
  const yt = y >= 3 && y <= 10 ? `${y} سنوات` : `${y} سنة`;
  const mt = mo === 1 ? 'شهر' : mo === 2 ? 'شهران' : mo <= 10 ? `${mo} شهور` : `${mo} شهراً`;
  return mo ? `${yt} و${mt}` : yt;
}
function addMonths(d: string, n: number) { const x = parse(d); x.setUTCMonth(x.getUTCMonth() + n); return x; }
const fmtDate = (d: Date | string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(typeof d === 'string' ? parse(d) : d);
/** When this member should move up to the next unit, and how close that is. */
function moveInfo(m: Member) {
  if (!unit.next_unit || !unit.move_age_months || !m.birth_date) return null;
  const at = addMonths(m.birth_date, unit.move_age_months);
  const days = Math.round((+at - +today()) / 86400000);
  return { at, days, due: days <= 0, soon: days > 0 && days <= 90 };
}
// Unit leaders only receive their own unit, so the next unit's name comes from here.
const UNIT_NAME: Record<string, string> = { buds: 'البراعم', cubs: 'الأشبال', scouts: 'الكشافة', rovers: 'الجوالة' };
const nextUnitName = () => (unit.next_unit ? units.find((u) => u.key === unit.next_unit)?.name_ar ?? UNIT_NAME[unit.next_unit] ?? '' : '');
const groupColor = (name: string | null) => unit.groups.find((g) => g.name === name)?.color ?? '#cbd5d1';
const stageState = (m: Member, s: Stage) => m.progress?.[`${unit.key}.${s.key}`]?.state ?? 'none';
const completeness = (m: Member) => Math.round((KEY_FIELDS.filter((k) => k.has(m)).length / KEY_FIELDS.length) * 100);
const bestPhone = (m: Member) => m.mobile || m.father_mobile || m.mother_mobile || '';

// ---------- toast + small dialogs ----------
let toastTimer = 0;
function toast(msg: string) {
  const t = $('#lx-toast'); t.textContent = msg; t.hidden = false;
  // An open dialog sits in the top layer, so the toast has to live inside it to be seen.
  const host = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].pop() ?? $('#lx');
  if (t.parentElement !== host) host.append(t);
  clearTimeout(toastTimer); toastTimer = window.setTimeout(() => (t.hidden = true), 3200);
}
function modal(html: string, onSubmit: (fd: FormData) => Promise<void> | void) {
  const d = $<HTMLDialogElement>('#lx-modal');
  d.classList.remove('lx-modal--wide');
  d.innerHTML = `<form method="dialog">${html}<div class="btn-wrap"><button class="btn lx-small" value="ok">تأكيد</button><button class="btn btn--ghost lx-small" value="cancel" formnovalidate>إلغاء</button></div></form>`;
  const form = $<HTMLFormElement>('form', d);
  form.addEventListener('submit', async (e) => {
    const sub = (e as SubmitEvent).submitter as HTMLButtonElement | null;
    if (sub?.value !== 'ok') return;
    e.preventDefault();
    try { await onSubmit(new FormData(form)); d.close(); } catch { /* toast already shown */ }
  });
  d.showModal();
  ($<HTMLElement>('input,select', d) as HTMLElement | null)?.focus();
}

// ---------- sign in / out ----------
function signOut(msg?: string) {
  key = ''; sessionStorage.removeItem(KEY_STORE); localStorage.removeItem(KEY_STORE);
  $('#lx-app').hidden = true; $('#lx-login').hidden = false;
  const e = $('#lx-login-error'); e.hidden = !msg; e.textContent = msg ?? '';
  $<HTMLInputElement>('#lx-pass').focus();
}
async function signIn(k: string, remember: boolean) {
  key = k;
  const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json', 'x-xi-key': key }, body: JSON.stringify({ action: 'login' }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    key = '';
    const e = $('#lx-login-error'); e.hidden = false;
    e.textContent = r.status === 429 ? 'محاولات كثيرة. انتظر 10 دقائق ثم حاول مرة أخرى.' : 'الكود غير صحيح.';
    return false;
  }
  (remember ? localStorage : sessionStorage).setItem(KEY_STORE, key);
  me = { label: j.label, role: j.role };
  units = j.units;
  $('#lx-me').textContent = j.label;
  $('#lx-login').hidden = true; $('#lx-app').hidden = false;
  const wanted = new URLSearchParams(location.hash.slice(1)).get('u');
  await openUnit(units.find((u) => u.key === wanted) ?? units.find((u) => u.key === 'cubs') ?? units[0]);
  return true;
}

// ---------- unit ----------
async function openUnit(u: Unit) {
  unit = u;
  selected.clear(); f.groups.clear(); f.flags.clear(); f.stage = ''; f.age = ''; f.missing = ''; f.q = ''; f.archived = false;
  $<HTMLInputElement>('#lx-q').value = '';
  $('#lx').dataset.site = u.key;
  history.replaceState(null, '', `#u=${u.key}`);
  $('#lx-board-btn').textContent = u.groups.length ? (u.group_label === 'سداسي' ? 'السداسيات' : 'المجموعات') : 'المجموعات';
  $('#lx-bulk-move').hidden = !u.next_unit;
  $('#lx-bulk-move').textContent = u.next_unit ? `نقل إلى ${units.find((x) => x.key === u.next_unit)?.name_ar ?? UNIT_NAME[u.next_unit] ?? 'الوحدة التالية'}` : '';
  $('#lx-view').innerHTML = '<div class="lx-empty">جاري التحميل…</div>';
  renderUnits();
  const j = await api('list', { unit: u.key });
  members = j.members;
  counts.set(u.key, members.filter((m) => m.status === 'active').length);
  renderUnits();
  render();
}
function renderUnits() {
  $('#lx-units').innerHTML = units.map((u) => `<button type="button" data-unit="${u.key}" aria-pressed="${u.key === unit?.key}" style="--c:${UNIT_COLOR[u.key] ?? '#999'}"><i></i>${esc(u.name_ar)}${counts.has(u.key) ? ` <b>${counts.get(u.key)}</b>` : ''}</button>`).join('');
}

// ---------- filtering ----------
function visible(): Member[] {
  const q = norm(f.q.trim());
  const mo = today().getUTCMonth();
  let list = members.filter((m) => (f.archived ? m.status === 'archived' : m.status === 'active'));
  if (q) list = list.filter((m) => norm([m.full_name, m.mobile, m.father_mobile, m.mother_mobile, m.father_name, m.mother_name, m.school, m.national_id].filter(Boolean).join(' ')).includes(q));
  if (f.groups.size) list = list.filter((m) => f.groups.has(m.group_name ?? '__none'));
  if (f.stage) {
    const [sk, want] = f.stage.split(':');
    const s = unit.stages.find((x) => x.key === sk)!;
    list = list.filter((m) => stageState(m, s) === want);
  }
  if (f.age) {
    const [lo, hi] = f.age.split('-').map(Number);
    list = list.filter((m) => { const a = ageMonths(m); return a != null && a >= lo * 12 && a < hi * 12; });
  }
  if (f.missing) {
    const kf = KEY_FIELDS.find((k) => k.key === f.missing);
    list = list.filter((m) => (kf ? !kf.has(m) : completeness(m) < 100));
  }
  for (const fl of f.flags) {
    if (fl === 'due') list = list.filter((m) => moveInfo(m)?.due);
    if (fl === 'soon') list = list.filter((m) => moveInfo(m)?.soon);
    if (fl === 'scarf') list = list.filter((m) => !m.has_scarf);
    if (fl === 'shirt') list = list.filter((m) => !m.has_shirt);
    if (fl === 'bday') list = list.filter((m) => m.birth_date && parse(m.birth_date).getUTCMonth() === mo);
    if (fl === 'parent') list = list.filter((m) => !!m.parent_updated_at);
  }
  const groupIdx = (m: Member) => { const i = unit.groups.findIndex((g) => g.name === m.group_name); return i < 0 ? 99 : i; };
  const cmp: Record<string, (a: Member, b: Member) => number> = {
    name: (a, b) => a.full_name.localeCompare(b.full_name, 'ar'),
    group: (a, b) => groupIdx(a) - groupIdx(b) || bySeniority(a, b),
    age: (a, b) => (ageMonths(b) ?? -1) - (ageMonths(a) ?? -1),
    move: (a, b) => (moveInfo(a)?.days ?? 1e9) - (moveInfo(b)?.days ?? 1e9),
    level: (a, b) => level(b) - level(a),
    data: (a, b) => completeness(a) - completeness(b),
  };
  return list.sort((a, b) => cmp[sort.by](a, b) * sort.dir);
}
const level = (m: Member) => unit.stages.reduce((n, s) => n + (stageState(m, s) === 'done' ? 2 : stageState(m, s) === 'doing' ? 1 : 0), 0);

// ---------- render ----------
function render() { renderKpis(); renderFilters(); renderActive(); renderView(); renderBulk(); }

function renderKpis() {
  const act = members.filter((m) => m.status === 'active');
  const n = act.length || 1;
  const due = act.filter((m) => moveInfo(m)?.due).length;
  const soon = act.filter((m) => moveInfo(m)?.soon).length;
  const missing = act.filter((m) => completeness(m) < 100).length;
  const tiles: string[] = [];
  tiles.push(`<button class="lx-kpi" type="button" data-kpi="all"><small>الأعضاء</small><strong>${act.length}</strong><em>${unit.groups.length ? `${unit.groups.length} ${unit.group_label === 'سداسي' ? 'سداسيات' : 'مجموعات'}` : esc(unit.name_ar)}</em></button>`);
  if (unit.next_unit) tiles.push(`<button class="lx-kpi${due ? ' lx-kpi--warn' : ''}" type="button" data-kpi="due" aria-pressed="${f.flags.has('due')}"><small>حان انتقالهم إلى ${esc(nextUnitName())}</small><strong>${due}</strong><em>${soon ? `و${soon} خلال 3 شهور` : 'لا أحد خلال 3 شهور'}</em></button>`);
  for (const s of unit.stages) {
    const done = act.filter((m) => stageState(m, s) === 'done').length;
    const doing = act.filter((m) => stageState(m, s) === 'doing').length;
    tiles.push(`<button class="lx-kpi" type="button" data-kpi="stage:${s.key}" aria-pressed="${f.stage === `${s.key}:none`}" title="اعرض من لم يبدأ ${esc(s.ar)}"><small>${esc(s.ar)}</small><strong>${done}<span style="font-size:1rem;color:var(--muted)"> / ${act.length}</span></strong><div class="lx-bar"><i style="width:${(done / n) * 100}%"></i></div><em>${doing ? `${doing} جاري · ` : ''}${act.length - done - doing} لم يبدأ</em></button>`);
  }
  tiles.push(`<button class="lx-kpi${missing ? ' lx-kpi--warn' : ''}" type="button" data-kpi="missing" aria-pressed="${f.missing === 'any'}"><small>ملفات ناقصة البيانات</small><strong>${missing}</strong><em>اضغط لعرضهم وإرسال رابط ولي الأمر</em></button>`);
  $('#lx-kpis').innerHTML = tiles.join('');
}

function renderFilters() {
  const act = members.filter((m) => m.status === (f.archived ? 'archived' : 'active'));
  const parts: string[] = [];
  if (unit.groups.length) {
    for (const g of unit.groups) {
      const c = act.filter((m) => m.group_name === g.name).length;
      parts.push(`<button class="lx-chip" type="button" data-group="${esc(g.name)}" aria-pressed="${f.groups.has(g.name)}"><span class="lx-dot" style="--c:${g.color}"></span>${esc(g.name)} <b>${c}</b></button>`);
    }
    const none = act.filter((m) => !m.group_name || !unit.groups.some((g) => g.name === m.group_name)).length;
    if (none) parts.push(`<button class="lx-chip" type="button" data-group="__none" aria-pressed="${f.groups.has('__none')}"><span class="lx-dot"></span>بدون مجموعة <b>${none}</b></button>`);
    parts.push('<span class="lx-sep" aria-hidden="true"></span>');
  }
  const stageOpts = unit.stages.map((s) => `<optgroup label="${esc(s.ar)}"><option value="${s.key}:done">أتم ${esc(s.ar)}</option><option value="${s.key}:doing">جاري ${esc(s.ar)}</option><option value="${s.key}:none">لم يبدأ ${esc(s.ar)}</option></optgroup>`).join('');
  parts.push(`<select class="lx-sel${f.stage ? ' is-on' : ''}" data-f="stage" aria-label="المرحلة"><option value="">كل المراحل</option>${stageOpts}</select>`);
  const ages = unitAgeRanges().map(([lo, hi]) => `<option value="${lo}-${hi}">${lo} – ${hi} سنوات</option>`).join('');
  parts.push(`<select class="lx-sel${f.age ? ' is-on' : ''}" data-f="age" aria-label="السن"><option value="">كل الأعمار</option>${ages}</select>`);
  parts.push(`<select class="lx-sel${f.missing ? ' is-on' : ''}" data-f="missing" aria-label="البيانات"><option value="">كل البيانات</option><option value="any">أي بيانات ناقصة</option>${KEY_FIELDS.map((k) => `<option value="${k.key}">بدون ${esc(k.label)}</option>`).join('')}</select>`);
  const flags: [string, string][] = [['soon', 'ينتقل خلال 3 شهور'], ['scarf', 'لم يستلم الفولار'], ['shirt', 'لم يستلم القميص'], ['bday', 'عيد ميلاده هذا الشهر'], ['parent', 'حدّثه ولي الأمر']];
  for (const [k, label] of flags) if (k !== 'soon' || unit.next_unit) parts.push(`<button class="lx-chip" type="button" data-flag="${k}" aria-pressed="${f.flags.has(k)}">${label}</button>`);
  parts.push(`<select class="lx-sel" data-f="sort" aria-label="الترتيب"><option value="group">ترتيب: ${esc(unit.group_label)} ثم الأقدمية</option><option value="name">الاسم (أبجدي)</option><option value="age">الأكبر سناً</option>${unit.next_unit ? '<option value="move">الأقرب للانتقال</option>' : ''}<option value="level">الأكثر تقدماً</option><option value="data">الأقل بيانات</option></select>`);
  parts.push(`<button class="lx-chip" type="button" data-archived aria-pressed="${f.archived}">الأرشيف</button>`);
  $('#lx-filters').innerHTML = parts.join('');
  for (const [k, v] of [['stage', f.stage], ['age', f.age], ['missing', f.missing], ['sort', sort.by]] as const) $<HTMLSelectElement>(`[data-f="${k}"]`).value = v;
}
function unitAgeRanges(): [number, number][] {
  const r: Record<string, [number, number][]> = { buds: [[3, 4], [4, 5], [5, 6], [6, 8]], cubs: [[6, 7], [7, 8], [8, 9], [9, 10], [10, 12]], scouts: [[10, 12], [12, 14], [14, 16], [16, 18]], rovers: [[16, 18], [18, 21], [21, 25], [25, 40]] };
  return r[unit.key] ?? [[0, 10], [10, 20], [20, 40]];
}

function renderActive() {
  const list = visible();
  const total = members.filter((m) => m.status === (f.archived ? 'archived' : 'active')).length;
  const any = f.q || f.groups.size || f.stage || f.age || f.missing || f.flags.size;
  $('#lx-active').innerHTML = `<span>${any ? `${list.length} من ${total}` : `${total} ${f.archived ? 'في الأرشيف' : 'عضو'}`}</span>${any ? '<button class="lx-link" type="button" data-clear>مسح الفلاتر</button>' : ''}${list.length ? `<button class="lx-link" type="button" data-selall>${list.every((m) => selected.has(m.id)) ? 'إلغاء تحديد الكل' : 'تحديد الكل'}</button>` : ''}`;
}

function stepsHtml(m: Member) {
  return `<span class="lx-steps">${unit.stages.map((s, i) => { const st = stageState(m, s); return `<span class="lx-step is-${st}" title="${esc(s.ar)}: ${st === 'done' ? 'تم' : st === 'doing' ? 'جاري' : 'لم يبدأ'}">${st === 'done' ? '✓' : i + 1}</span>`; }).join('')}</span>`;
}
function moveTag(m: Member) {
  const mi = moveInfo(m);
  if (!unit.next_unit) return '';
  if (!m.birth_date) return '<span class="lx-tag lx-tag--muted">بدون تاريخ ميلاد</span>';
  if (!mi) return '';
  if (mi.due) return `<span class="lx-tag lx-tag--due">حان الانتقال</span>`;
  if (mi.soon) return `<span class="lx-tag lx-tag--soon">بعد ${Math.ceil(mi.days / 30)} ${Math.ceil(mi.days / 30) > 2 ? 'شهور' : 'شهر'}</span>`;
  return `<span class="lx-tag lx-tag--muted">${new Intl.DateTimeFormat('ar-EG-u-nu-latn', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(mi.at)}</span>`;
}

function renderView() {
  const list = visible();
  $$<HTMLButtonElement>('.lx-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  if (!list.length) {
    $('#lx-view').innerHTML = members.length
      ? `<div class="lx-empty"><strong>لا يوجد أعضاء بهذه الفلاتر</strong>غيّر الفلاتر أو امسحها لعرض الكل.</div>`
      : `<div class="lx-empty"><strong>لا يوجد أعضاء في ${esc(unit.name_ar)} بعد</strong>اضغط «+ إضافة عضو» لإضافة أول عضو.</div>`;
    return;
  }
  if (view === 'board' && unit.groups.length) return renderBoard(list);
  const arrow = (k: string) => (sort.by === k ? (sort.dir === 1 ? '▲' : '▼') : '');
  const th = (k: string, label: string) => `<th><button type="button" data-sort="${k}" ${arrow(k) ? `data-dir="${arrow(k)}"` : ''}>${label}</button></th>`;
  $('#lx-view').innerHTML = `<table class="lx-table"><thead><tr><th><input type="checkbox" class="lx-cb" data-selall aria-label="تحديد الكل" ${list.every((m) => selected.has(m.id)) ? 'checked' : ''}/></th>${th('name', 'الاسم')}${th('age', 'السن')}${th('level', 'المراحل')}${unit.next_unit ? th('move', `الانتقال إلى ${esc(nextUnitName())}`) : ''}<th>الزي</th><th>التواصل</th>${th('data', 'البيانات')}</tr></thead><tbody>${list.map((m) => `
    <tr data-id="${m.id}" class="${selected.has(m.id) ? 'is-sel' : ''}">
      <td data-c="sel"><input type="checkbox" class="lx-cb" data-sel="${m.id}" aria-label="تحديد ${esc(m.full_name)}" ${selected.has(m.id) ? 'checked' : ''}/></td>
      <td data-c="name"><div class="lx-name"><strong>${esc(m.full_name)}</strong><span><span class="lx-dot" style="--c:${groupColor(m.group_name)}"></span>${esc(m.group_name ?? 'بدون مجموعة')}${m.rank ? ` · ${esc(m.rank)}` : ''}</span></div></td>
      <td data-c="age">${ageText(m)}</td>
      <td data-c="steps">${stepsHtml(m)}</td>
      ${unit.next_unit ? `<td data-c="move">${moveTag(m)}</td>` : ''}
      <td data-c="kit"><span class="lx-icons"><span class="lx-ico${m.has_scarf ? '' : ' is-no'}" title="الفولار">فولار</span><span class="lx-ico${m.has_shirt ? '' : ' is-no'}" title="القميص">قميص</span>${m.badges ? `<span class="lx-ico" title="الشارات">${m.badges} شارة</span>` : ''}</span></td>
      <td data-c="phone">${bestPhone(m) ? `<span class="lx-phone">${esc(bestPhone(m))}</span>` : '<span class="lx-tag lx-tag--muted">لا يوجد رقم</span>'}</td>
      <td data-c="data"><span class="lx-ring" style="--p:${completeness(m)}" title="اكتمال البيانات ${completeness(m)}%"><span>${completeness(m)}</span></span></td>
    </tr>`).join('')}</tbody></table>`;
}

function renderBoard(list: Member[]) {
  const cols = [...unit.groups.map((g) => ({ name: g.name, color: g.color })), { name: '__none', color: '#cbd5d1' }];
  const [lead] = rankNames();
  $('#lx-view').innerHTML = `<p class="lx-hint">داخل كل ${esc(unit.group_label)}: ${esc(lead)} أولاً ثم الأعضاء بالأقدمية. اضغط «ترتيب» لتغيير الترتيب أو تعيين ${esc(lead)}.</p><div class="lx-board">${cols.map((g) => {
    const inGroup = (m: Member) => (g.name === '__none' ? !unit.groups.some((x) => x.name === m.group_name) : m.group_name === g.name);
    const arr = arranging === g.name && g.name !== '__none';
    // While arranging, show the whole group (filters would hide people and scramble the order).
    const ms = (arr ? members.filter((m) => m.status === 'active' && inGroup(m)).sort(bySeniority) : list.filter(inGroup));
    if (g.name === '__none' && !ms.length) return '';
    const prom = unit.stages[0] ? ms.filter((m) => stageState(m, unit.stages[0]) === 'done').length : 0;
    const head = `<header><h3><span class="lx-dot" style="--c:${g.color}"></span>${esc(g.name === '__none' ? 'بدون مجموعة' : g.name)}<b>${ms.length}</b></h3>${unit.stages[0] ? `<p>${prom} من ${ms.length} أتموا ${esc(unit.stages[0].ar)}</p>` : ''}${g.name !== '__none' ? `<button type="button" class="lx-arrbtn" data-arrange="${esc(g.name)}" aria-pressed="${arr}">${arr ? 'تم ✓' : 'ترتيب'}</button>` : ''}</header>`;
    if (arr) {
      return `<section class="lx-col is-arranging" style="--c:${g.color}">${head}<ol class="lx-arr">${ms.map((m, i) => {
        const p = rankPri(m);
        return `<li><span class="lx-arr__n">${i + 1}</span><span class="lx-arr__name"><strong>${esc(m.full_name)}</strong>${m.rank ? `<em class="lx-rank${p === 0 ? ' is-lead' : ''}">${esc(m.rank)}</em>` : ''}</span>
          <span class="lx-arr__btns"><button type="button" data-up="${m.id}" aria-label="تقديم ${esc(m.full_name)}" ${i === 0 ? 'disabled' : ''}>▲</button><button type="button" data-down="${m.id}" aria-label="تأخير ${esc(m.full_name)}" ${i === ms.length - 1 ? 'disabled' : ''}>▼</button><button type="button" data-lead="${m.id}" class="lx-arr__lead" aria-pressed="${p === 0}" title="${esc(lead)}">${p === 0 ? '👑 القائد' : '👑 تعيين قائداً'}</button></span></li>`;
      }).join('')}</ol></section>`;
    }
    return `<section class="lx-col" style="--c:${g.color}">${head}<ul>${ms.map((m) => `
      <li><button class="lx-card" type="button" data-open="${m.id}"><strong>${rankPri(m) === 0 ? '<span aria-hidden="true">👑 </span>' : ''}${esc(m.full_name)}</strong>${m.rank ? `<em class="lx-rank${rankPri(m) === 0 ? ' is-lead' : ''}">${esc(m.rank)}</em>` : ''}<div>${stepsHtml(m)}<span>${ageText(m)}</span></div><div>${moveTag(m)}${!m.has_scarf ? '<span class="lx-tag lx-tag--due">بدون فولار</span>' : ''}${completeness(m) < 100 ? `<span class="lx-tag lx-tag--muted">بيانات ${completeness(m)}%</span>` : ''}</div></button></li>`).join('') || '<li class="lx-tag lx-tag--muted">لا أحد بهذه الفلاتر</li>'}</ul></section>`;
  }).join('')}</div>`;
}

// Saving a new seniority order or a new leader for one group.
async function saveOrder(group: string, ids: string[]) {
  ids.forEach((id, i) => { const m = members.find((x) => x.id === id); if (m) m.seniority = i + 1; });
  render();
  try { const j = await api('order', { ids }); upsert(j.members); } catch { toast('تعذّر حفظ الترتيب، حاول مرة أخرى.'); }
}
async function setLeader(id: string) {
  const m = members.find((x) => x.id === id); if (!m) return;
  const [lead] = rankNames();
  const wasLead = rankPri(m) === 0;
  const others = wasLead ? [] : members.filter((x) => x.status === 'active' && x.group_name === m.group_name && x.id !== id && rankPri(x) === 0);
  try {
    for (const o of others) upsert([(await api('save', { id: o.id, patch: { rank: null } })).member]);
    upsert([(await api('save', { id, patch: { rank: wasLead ? null : lead } })).member]);
    toast(wasLead ? 'أُلغي تعيين القائد.' : `${m.full_name}: ${lead}`);
  } catch { toast('تعذّر الحفظ، حاول مرة أخرى.'); }
}

function renderBulk() {
  const n = selected.size;
  $('#lx-bulk').hidden = !n;
  $('#lx-bulk-count').textContent = `تم تحديد ${n}`;
}

// ---------- member drawer ----------
let current: Member | null = null;
let dirty: Record<string, unknown> = {};
const SECTIONS: { title: string; fields: { k: keyof Member | string; type?: string; wide?: boolean; ph?: string }[] }[] = [
  { title: 'البيانات الأساسية', fields: [{ k: 'full_name' }, { k: 'group_name', type: 'group' }, { k: 'birth_date', type: 'date' }, { k: 'joined_on', type: 'date' }, { k: 'rank', type: 'rank' }, { k: 'school' }, { k: 'national_id', ph: '14 رقم' }, { k: 'blood_type', type: 'blood' }] },
  { title: 'التواصل', fields: [{ k: 'mobile', type: 'tel' }, { k: 'landline', type: 'tel' }, { k: 'email', type: 'email' }, { k: 'address', type: 'area', wide: true }] },
  { title: 'الأب', fields: [{ k: 'father_name' }, { k: 'father_job' }, { k: 'father_mobile', type: 'tel' }] },
  { title: 'الأم', fields: [{ k: 'mother_name' }, { k: 'mother_job' }, { k: 'mother_mobile', type: 'tel' }] },
  { title: 'الصحة', fields: [{ k: 'health_notes', type: 'area', wide: true, ph: 'حساسية، أمراض مزمنة، أدوية… اتركه فارغاً إن لم يوجد' }] },
  { title: 'الزي والشارات', fields: [{ k: 'has_scarf', type: 'bool' }, { k: 'has_shirt', type: 'bool' }, { k: 'badges', type: 'num' }] },
  { title: 'ملاحظات القادة', fields: [{ k: 'notes', type: 'area', wide: true }] },
];

function fieldHtml(m: Partial<Member>, fd: { k: string; type?: string; wide?: boolean; ph?: string }) {
  const v = (m as any)[fd.k];
  const label = FIELD_AR[fd.k] ?? fd.k;
  const style = fd.wide ? ' style="grid-column:1/-1"' : '';
  if (fd.type === 'bool') return `<label class="lx-check"${style}><input type="checkbox" data-k="${fd.k}" ${v ? 'checked' : ''}/> <span>${label}</span></label>`;
  if (fd.type === 'rank') { const [lead, asst] = rankNames(); return `<label class="lx-field"><span>${label}</span><select data-k="rank"><option value="">عضو</option>${[lead, asst].map((r) => `<option ${r === v ? 'selected' : ''}>${esc(r)}</option>`).join('')}${v && v !== lead && v !== asst ? `<option selected>${esc(v)}</option>` : ''}</select></label>`; }
  if (fd.type === 'group') return `<label class="lx-field"><span>${label}</span><select data-k="group_name"><option value="">بدون مجموعة</option>${unit.groups.map((g) => `<option ${g.name === v ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}${v && !unit.groups.some((g) => g.name === v) ? `<option selected>${esc(v)}</option>` : ''}</select></label>`;
  if (fd.type === 'blood') return `<label class="lx-field"><span>${label}</span><select data-k="blood_type"><option value="">غير معروفة</option>${BLOOD.map((b) => `<option ${b === v ? 'selected' : ''} dir="ltr">${b}</option>`).join('')}</select></label>`;
  if (fd.type === 'area') return `<label class="lx-field"${style}><span>${label}</span><textarea data-k="${fd.k}" placeholder="${esc(fd.ph ?? '')}">${esc(v ?? '')}</textarea></label>`;
  const t = fd.type === 'date' ? 'date' : fd.type === 'tel' ? 'tel' : fd.type === 'email' ? 'email' : fd.type === 'num' ? 'number' : 'text';
  const extra = t === 'tel' || t === 'email' || fd.k === 'national_id' ? ' dir="ltr" inputmode="' + (t === 'email' ? 'email' : 'numeric') + '"' : '';
  return `<label class="lx-field"${style}><span>${label}</span><input type="${t}" data-k="${fd.k}" value="${esc(v ?? '')}" placeholder="${esc(fd.ph ?? '')}"${extra}${t === 'number' ? ' min="0" max="500"' : ''}${t === 'date' ? ` max="${new Date().toISOString().slice(0, 10)}"` : ''}/></label>`;
}

function familyLink(m: Member) { return `${location.origin}/family?t=${m.parent_token}`; }

// ---------- WhatsApp messages to parents ----------
const SENT_KEY = 'xi-parent-msg-sent';
function sentMap(): Record<string, string> { try { return JSON.parse(localStorage.getItem(SENT_KEY) || '{}'); } catch { return {}; } }
function markSent(id: string) { try { const m = sentMap(); m[id] = new Date().toISOString(); localStorage.setItem(SENT_KEY, JSON.stringify(m)); } catch { /* private mode */ } }
const MSG_LABEL: Record<string, string> = { phone: 'أرقام موبايل الأب والأم' };
function parentMessage(m: Member) {
  const first = m.full_name.split(' ')[0];
  const missing = KEY_FIELDS.filter((k) => !k.has(m)).map((k) => MSG_LABEL[k.key] ?? k.label);
  return [
    'أهلاً بحضرتك 🌟',
    `ده الرابط الخاص بملف ${m.full_name} في ${unit.name_ar} – المجموعة الحادية عشر.`,
    missing.length
      ? `محتاجين من حضرتك تكمّل البيانات الناقصة: ${missing.join('، ')}، وأي ملاحظات صحية لازم القادة يعرفوها.`
      : 'من فضلك راجع بياناته وعدّل أي حاجة اتغيّرت.',
    'الاستمارة بتاخد دقيقتين من الموبايل:',
    '',
    familyLink(m),
    '',
    `الرابط ده خاص بـ${first} بس، فمن فضلك ماتبعتوش لحد تاني.`,
    'شكراً لحضرتك ⚜️',
  ].join('\n');
}
const parentPhones = (m: Member) => ([['الأب', m.father_mobile], ['الأم', m.mother_mobile], ['العضو', m.mobile]] as [string, string | null][]).filter(([, p]) => p && /^01\d{9}$/.test(p)) as [string, string][];
const waUrl = (m: Member, phone?: string) => `https://wa.me/${phone ? '2' + phone : ''}?text=${encodeURIComponent(parentMessage(m))}`;
const sentText = (id: string) => { const at = sentMap()[id]; return at ? `أُرسلت ${new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(at))}` : ''; };
function waButtons(m: Member, cls = 'btn lx-small') {
  const ph = parentPhones(m);
  return ph.length
    ? ph.map(([who, p]) => `<a class="${cls}" href="${waUrl(m, p)}" target="_blank" rel="noopener" data-msent="${m.id}">واتساب ${who}</a>`).join('')
    : `<a class="${cls}" href="${waUrl(m)}" target="_blank" rel="noopener" data-msent="${m.id}" title="لا يوجد رقم محفوظ: اختر جهة الاتصال في واتساب">إرسال واتساب</a>`;
}
async function copyText(t: string) { try { await navigator.clipboard.writeText(t); return true; } catch { prompt('انسخ النص:', t); return false; } }

function openMessages(list: Member[]) {
  const d = $<HTMLDialogElement>('#lx-modal');
  const items = list.filter((m) => m.status === 'active');
  if (!items.length) return toast('لا يوجد أعضاء في هذه القائمة.');
  d.classList.add('lx-modal--wide');
  const draw = () => {
    const sent = sentMap();
    const done = items.filter((m) => sent[m.id]).length;
    d.innerHTML = `<div class="lx-msgs">
      <header><div><h3>رسائل أولياء الأمور</h3><p>${items.length} عضو · أُرسل ${done} من هذا الجهاز</p></div><button class="lx-x" type="button" data-mclose aria-label="إغلاق">×</button></header>
      <p class="lx-msgs__note">كل رابط خاص بعضو واحد: أرسله لولي أمره في رسالة خاصة، وليس في جروب. لو مفيش رقم محفوظ، واتساب هيطلب منك تختار جهة الاتصال.</p>
      <ul>${items.map((m) => {
        const miss = KEY_FIELDS.filter((k) => !k.has(m)).length;
        return `<li class="${sent[m.id] ? 'is-sent' : ''}"><div class="lx-msgs__who"><strong>${esc(m.full_name)}</strong><span><span class="lx-dot" style="--c:${groupColor(m.group_name)}"></span>${esc(m.group_name ?? 'بدون مجموعة')} · ${miss ? `ناقص ${miss}` : 'البيانات كاملة'}${sent[m.id] ? ` · <b>✓ ${sentText(m.id)}</b>` : ''}</span></div>
          <div class="lx-msgs__btns">${waButtons(m, 'btn lx-small')}<button class="btn btn--ghost lx-small" type="button" data-mcopy="${m.id}">نسخ الرسالة</button></div></li>`;
      }).join('')}</ul></div>`;
  };
  draw();
  (d as any)._redraw = draw;
  (d as any)._items = items;
  if (!d.open) d.showModal();
}
$('#lx-modal').addEventListener('click', async (e) => {
  const d = e.currentTarget as HTMLDialogElement & { _redraw?: () => void; _items?: Member[] };
  const t = e.target as HTMLElement;
  if (t === d && d.classList.contains('lx-modal--wide')) return d.close();
  if (t.closest('[data-mclose]')) return d.close();
  if (t.closest('[data-imp-go]')) return (d as any)._go?.();
  if (t.closest('[data-imp-show]')) { (d as any)._show?.((t.closest('[data-imp-show]') as HTMLElement).dataset.impShow); return; }
  const a = t.closest<HTMLAnchorElement>('a[data-msent]');
  if (a) { markSent(a.dataset.msent!); setTimeout(() => { d._redraw?.(); if (current && $<HTMLDialogElement>('#lx-drawer').open && current.id === a.dataset.msent) refreshSent(); }, 300); return; }
  const c = t.closest<HTMLButtonElement>('[data-mcopy]');
  if (c) { const m = d._items?.find((x) => x.id === c.dataset.mcopy); if (m && (await copyText(parentMessage(m)))) { markSent(m.id); toast('تم نسخ الرسالة. الصقها في واتساب لولي الأمر.'); d._redraw?.(); } }
});
$<HTMLDialogElement>('#lx-modal').addEventListener('close', () => $('#lx-modal').classList.remove('lx-modal--wide'));
// ---------- Excel import: preview, then save ----------
function openImport(file: File, plan: Plan) {
  const d = $<HTMLDialogElement>('#lx-modal') as HTMLDialogElement & { _go?: () => void; _show?: (k?: string) => void };
  d.classList.add('lx-modal--wide');
  const by = (st: PlanRow['status']) => plan.rows.filter((r) => r.status === st);
  const fresh = by('new'), upd = by('update'), same = by('same'), skip = by('skip');
  const warned = plan.rows.filter((r) => r.warnings.length && r.status !== 'skip');
  let show: string = fresh.length ? 'new' : upd.length ? 'update' : 'skip';
  const rowHtml = (r: PlanRow) => `<li class="lx-imp__row is-${r.status}"><div class="lx-msgs__who"><strong>${esc(r.name || '—')}</strong>
      <span>السطر ${r.line}${r.match ? ` · ${r.matchedBy === 'id' ? 'مطابق بالرقم القومي' : 'مطابق بالاسم'}${r.match.full_name !== r.name ? `: ${esc(r.match.full_name)}` : ''}` : ''}</span>
      ${r.changes.length ? `<span class="lx-imp__chg">${esc(r.changes.join('، '))}</span>` : ''}
      ${r.warnings.map((w) => `<span class="lx-imp__warn">⚠ ${esc(w)}</span>`).join('')}</div></li>`;
  const draw = () => {
    const tabs: [string, string, PlanRow[]][] = [['new', 'جديد', fresh], ['update', 'تحديث', upd], ['same', 'بدون تغيير', same], ['skip', 'مستبعد', skip], ['warn', 'تنبيهات', warned]];
    const list = tabs.find((t) => t[0] === show)?.[2] ?? [];
    d.innerHTML = `<div class="lx-msgs lx-imp">
      <header><div><h3>استيراد إلى ${esc(unit.name_ar)}</h3><p>${esc(file.name)}${plan.sheet ? ` · ورقة «${esc(plan.sheet)}»` : ''}${plan.rows.length ? ` · ${plan.rows.length} صف` : ''}</p></div><button class="lx-x" type="button" data-mclose aria-label="إغلاق">×</button></header>
      ${plan.missingName ? `<p class="lx-msgs__note lx-imp__bad">لم نجد عمود الأسماء في أول 10 صفوف. تأكد أن في الملف عموداً عنوانه «الاسم رباعي» أو «الاسم».</p>` : `
      <div class="lx-imp__tabs" role="tablist">${tabs.map(([k, label, l]) => `<button type="button" role="tab" data-imp-show="${k}" aria-selected="${show === k}" class="is-${k}"><b>${l.length}</b>${label}</button>`).join('')}</div>
      <p class="lx-msgs__note">الخانات الفاضية في الملف لا تمسح أي بيانات محفوظة، والمراحل تتقدم فقط ولا ترجع. الأعضاء الموجودون يُعرفون بالرقم القومي أو بالاسم.</p>
      <details class="lx-imp__cols"><summary>الأعمدة: تعرّفنا على ${plan.columns.length}${plan.ignored.length ? `، وتجاهلنا ${plan.ignored.length}` : ''}</summary>
        <ul>${plan.columns.map((c) => `<li>${esc(c.head)} ← <b>${esc(c.to)}</b></li>`).join('')}${plan.ignored.map((c) => `<li class="is-off">${esc(c)} ← لم يُستورد</li>`).join('')}</ul></details>
      <ul class="lx-imp__list">${list.map(rowHtml).join('') || '<li class="lx-imp__empty">لا يوجد</li>'}</ul>
      <footer class="lx-imp__foot">
        <label class="lx-check"><input type="checkbox" id="lx-imp-new" ${fresh.length ? 'checked' : 'disabled'}/> <span>إضافة ${fresh.length} عضو جديد</span></label>
        <label class="lx-check"><input type="checkbox" id="lx-imp-upd" ${upd.length ? 'checked' : 'disabled'}/> <span>تحديث ${upd.length} عضو موجود</span></label>
        <button class="btn lx-small" type="button" data-imp-go ${fresh.length + upd.length ? '' : 'disabled'}>استيراد</button>
      </footer>`}
    </div>`;
  };
  d._show = (k?: string) => { if (k) show = k; const a = (d.querySelector('#lx-imp-new') as HTMLInputElement | null)?.checked, b = (d.querySelector('#lx-imp-upd') as HTMLInputElement | null)?.checked; draw(); const x = d.querySelector('#lx-imp-new') as HTMLInputElement | null, y = d.querySelector('#lx-imp-upd') as HTMLInputElement | null; if (x && a !== undefined && !x.disabled) x.checked = a; if (y && b !== undefined && !y.disabled) y.checked = b; };
  d._go = async () => {
    const addNew = (d.querySelector('#lx-imp-new') as HTMLInputElement)?.checked;
    const doUpd = (d.querySelector('#lx-imp-upd') as HTMLInputElement)?.checked;
    const chosen = [...(addNew ? fresh : []), ...(doUpd ? upd : [])];
    if (!chosen.length) return toast('اختر ما تريد استيراده.');
    const go = d.querySelector<HTMLButtonElement>('[data-imp-go]')!;
    go.disabled = true;
    let added = 0, updated = 0;
    try {
      for (let i = 0; i < chosen.length; i += 150) {
        go.textContent = `جاري الحفظ… ${Math.min(i + 150, chosen.length)} / ${chosen.length}`;
        const part = chosen.slice(i, i + 150);
        const j = await api('import', { unit: unit.key, source: file.name, rows: part.map((r) => ({ ...(r.match ? { id: r.match.id } : {}), patch: r.patch, progress: r.progress })) })
          .catch((err: any) => { throw Object.assign(err, { part }); });
        added += j.added; updated += j.updated;
        upsert(j.members);
      }
      d.close();
      toast(`تم الاستيراد: أُضيف ${added} وحُدّث ${updated}.`);
    } catch (err: any) {
      go.disabled = false; go.textContent = 'استيراد';
      if (added + updated) toast(`حُفظ ${added + updated} فقط قبل حدوث خطأ. افتح الملف مرة أخرى لإكمال الباقي.`);
    }
  };
  draw();
  if (!d.open) d.showModal();
}

function refreshSent() { const el = document.querySelector('#lx-drawer [data-senttxt]'); if (el && current) el.textContent = sentText(current.id); }

async function openMember(id: string | null) {
  dirty = {};
  const d = $<HTMLDialogElement>('#lx-drawer');
  if (!id) {
    current = null;
    const blank = { group_name: [...f.groups][0] && f.groups.size === 1 && [...f.groups][0] !== '__none' ? [...f.groups][0] : null } as Partial<Member>;
    d.style.setProperty('--c', groupColor(blank.group_name ?? null));
    d.innerHTML = `<div class="lx-d-head"><div class="lx-d-row"><h2 id="lx-d-name">عضو جديد في ${esc(unit.name_ar)}</h2><button class="lx-x" type="button" data-close aria-label="إغلاق">×</button></div><div class="lx-d-meta">املأ الاسم على الأقل، وباقي البيانات يمكن أن يكملها ولي الأمر من رابطه.</div></div>
      <div class="lx-d-body">${SECTIONS.map((s) => `<section class="lx-box"><h3>${s.title}</h3><div class="lx-grid2">${s.fields.map((fd) => fieldHtml(blank, fd)).join('')}</div></section>`).join('')}</div>
      <div class="lx-savebar"><p>عضو جديد</p><button class="btn lx-small" type="button" data-create>إضافة العضو</button></div>`;
    d.showModal();
    $<HTMLInputElement>('[data-k="full_name"]', d).focus();
    return;
  }
  const j = await api('get', { id });
  current = j.member as Member;
  drawMember(j.events as Event[]);
  if (!d.open) d.showModal();
}

function drawMember(events: Event[]) {
  const m = current!;
  const d = $<HTMLDialogElement>('#lx-drawer');
  d.style.setProperty('--c', groupColor(m.group_name));
  const mi = moveInfo(m);
  const next = nextUnitName();
  const stages = unit.stages.map((s) => {
    const st = stageState(m, s); const p = m.progress?.[`${unit.key}.${s.key}`];
    return `<div class="lx-stage"><span class="lx-step is-${st}">${st === 'done' ? '✓' : unit.stages.indexOf(s) + 1}</span><p>${esc(s.ar)}<small>${st === 'done' ? `تم${p?.date ? ` في ${fmtDate(p.date)}` : ''}` : st === 'doing' ? 'جاري التحضير' : 'لم يبدأ بعد'}</small></p>
      <span class="lx-stage-set" role="group" aria-label="${esc(s.ar)}">${(['none', 'doing', 'done'] as const).map((x) => `<button type="button" data-stage="${s.key}" data-s="${x}" aria-pressed="${st === x}">${x === 'none' ? 'لم يبدأ' : x === 'doing' ? 'جاري' : 'تم'}</button>`).join('')}</span></div>`;
  }).join('');
  const missing = KEY_FIELDS.filter((k) => !k.has(m)).map((k) => k.label);
  d.innerHTML = `
    <div class="lx-d-head">
      <div class="lx-d-row"><h2 id="lx-d-name">${esc(m.full_name)}</h2><button class="lx-x" type="button" data-close aria-label="إغلاق">×</button></div>
      <div class="lx-d-meta"><span class="lx-dot" style="--c:${groupColor(m.group_name)}"></span>${esc(m.group_name ?? 'بدون مجموعة')} · ${ageText(m)}${m.birth_date ? ` · مواليد ${fmtDate(m.birth_date)}` : ''}${m.status === 'archived' ? ' · <span class="lx-tag lx-tag--muted">في الأرشيف</span>' : ''}</div>
    </div>
    <div class="lx-d-body">
      ${unit.next_unit && m.status === 'active' ? `<section class="lx-callout${mi?.due ? ' is-due' : ''}"><p>${!m.birth_date ? `أضف تاريخ الميلاد لمعرفة موعد الانتقال إلى ${esc(next)}.` : mi!.due ? `حان موعد انتقاله إلى ${esc(next)} (منذ ${fmtDate(mi!.at)}).` : `ينتقل إلى ${esc(next)} في ${fmtDate(mi!.at)}${mi!.soon ? ` (بعد ${Math.ceil(mi!.days / 30)} شهر تقريباً)` : ''}.`}</p><div class="btn-wrap"><button class="btn lx-small" type="button" data-move>نقل إلى ${esc(next)}</button></div></section>` : ''}
      ${unit.stages.length ? `<section class="lx-box"><h3>المراحل<small>${unit.stages.filter((s) => stageState(m, s) === 'done').length} من ${unit.stages.length}</small></h3><div class="lx-stages">${stages}</div></section>` : ''}
      ${SECTIONS.map((s) => `<section class="lx-box"><h3>${s.title}</h3><div class="lx-grid2">${s.fields.map((fd) => fieldHtml(m, fd)).join('')}</div></section>`).join('')}
      <section class="lx-box"><h3>رابط ولي الأمر<small>${m.parent_updated_at ? `آخر تحديث منه ${fmtDate(m.parent_updated_at.slice(0, 10))}` : 'لم يُستخدم بعد'}</small></h3>
        <p style="margin:0;color:var(--muted)">${missing.length ? `ناقص: ${missing.join('، ')}. أرسل الرابط لولي الأمر ليكمّلها بنفسه.` : 'البيانات الأساسية كاملة. الرابط يتيح لولي الأمر تحديثها عند الحاجة.'}</p>
        ${m.status === 'active' ? `<div class="lx-msgprev" dir="rtl">${esc(parentMessage(m))}</div>
        <div class="btn-wrap">${waButtons(m)}<button class="btn btn--ghost lx-small" type="button" data-copymsg>نسخ الرسالة</button><button class="btn btn--ghost lx-small" type="button" data-copylink>نسخ الرابط فقط</button><small class="lx-sent" data-senttxt>${sentText(m.id)}</small></div>
        <button class="lx-link" type="button" data-resetlink>إلغاء الرابط وإنشاء رابط جديد</button>` : ''}
      </section>
      <section class="lx-box"><h3>السجل<small>كل تغيير ومن قام به</small></h3><ul class="lx-timeline">${events.map(eventHtml).join('') || '<li>لا يوجد سجل بعد.</li>'}</ul></section>
      <section class="lx-box lx-danger"><p>${m.status === 'archived' ? 'هذا العضو في الأرشيف ولا يظهر في القوائم.' : 'ترك المجموعة؟ الأرشفة تخفيه من القوائم وتحتفظ ببياناته وسجله.'}</p><button class="btn btn--ghost lx-small" type="button" data-archive>${m.status === 'archived' ? 'إرجاع من الأرشيف' : 'أرشفة'}</button></section>
    </div>
    <div class="lx-savebar" hidden><p>لديك تغييرات غير محفوظة</p><button class="btn lx-small" type="button" data-save>حفظ</button><button class="lx-link" style="color:#fff" type="button" data-discard>تجاهل</button></div>`;
}

function eventHtml(e: Event) {
  const when = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(e.at));
  const fields = (e.details.fields ?? []).map((k: string) => FIELD_AR[k] ?? k).join('، ');
  const stageName = (k: string) => { const [u, s] = String(k).split('.'); return units.find((x) => x.key === u)?.stages.find((x) => x.key === s)?.ar ?? s; };
  const st = (x: string) => (x === 'done' ? 'تم' : x === 'doing' ? 'جاري' : 'لم يبدأ');
  const uName = (k: string) => units.find((x) => x.key === k)?.name_ar ?? UNIT_NAME[k] ?? k;
  const text: Record<string, string> = {
    created: e.details.source ? 'أُضيف من ملف الإكسل' : 'أُضيف إلى السجل',
    edited: e.details.group ? `نُقل من «${esc(e.details.group.from ?? 'بدون')}» إلى «${esc(e.details.group.to ?? 'بدون')}»` : `عُدّل: ${esc(fields)}`,
    progress: `${esc(stageName(e.details.stage))}: ${st(e.details.from)} ← ${st(e.details.to)}${e.details.date && e.details.to === 'done' ? ` (${fmtDate(e.details.date)})` : ''}`,
    moved: `انتقل من ${esc(uName(e.details.from))} إلى ${esc(uName(e.details.to))}`,
    parent_update: `ولي الأمر حدّث: ${esc(fields)}`,
    imported: `حُدّث من ملف ${esc(e.details.source ?? 'Excel')}: ${esc([fields, ...(e.details.stages ?? []).map(stageName)].filter(Boolean).join('، '))}`,
    archived: 'نُقل إلى الأرشيف', restored: 'أُرجع من الأرشيف', link_reset: 'أُنشئ رابط جديد لولي الأمر',
  };
  return `<li><div>${text[e.action] ?? esc(e.action)}<small>${esc(e.actor)} · ${when}</small></div></li>`;
}

function collect(root: ParentNode) {
  const out: Record<string, unknown> = {};
  $$<HTMLInputElement>('[data-k]', root).forEach((el) => {
    const k = el.dataset.k!;
    out[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value || 0) : el.value;
  });
  return out;
}
function markBad(field?: string) {
  $$('.lx-field.is-bad').forEach((x) => x.classList.remove('is-bad'));
  if (!field) return;
  const el = document.querySelector<HTMLElement>(`#lx-drawer [data-k="${field}"]`);
  el?.closest('.lx-field')?.classList.add('is-bad'); el?.focus();
}
function upsert(list: Member[]) {
  for (const m of list) {
    const i = members.findIndex((x) => x.id === m.id);
    if (m.unit !== unit.key) { if (i >= 0) members.splice(i, 1); selected.delete(m.id); continue; }
    if (i >= 0) members[i] = m; else members.push(m);
  }
  counts.set(unit.key, members.filter((m) => m.status === 'active').length);
  renderUnits(); render();
}

// ---------- Excel export (same layout as the unit's original sheet) ----------
async function exportXlsx(list: Member[], label?: string) {
  const btn = $<HTMLButtonElement>('#lx-export');
  btn.disabled = true; const old = btn.textContent; btn.textContent = 'جاري التجهيز…';
  try {
    const r = await downloadUnitXlsx(unit, list, { label });
    toast(`تم تنزيل ملف Excel: ${r.active} عضو${r.archived ? ` و${r.archived} في الأرشيف` : ''}.`);
  } catch { toast('تعذّر تجهيز ملف Excel. حاول مرة أخرى.'); }
  finally { btn.disabled = false; btn.textContent = old; }
}

// ---------- events ----------
$<HTMLFormElement>('#lx-login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $<HTMLButtonElement>('#lx-login-btn'); btn.disabled = true; btn.textContent = 'جاري الدخول…';
  try { await signIn($<HTMLInputElement>('#lx-pass').value.trim().toUpperCase(), $<HTMLInputElement>('#lx-remember').checked); }
  finally { btn.disabled = false; btn.textContent = 'دخول'; }
});
$('#lx-logout').addEventListener('click', () => signOut());
$('#lx-units').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-unit]');
  if (b && b.dataset.unit !== unit.key) openUnit(units.find((u) => u.key === b.dataset.unit)!);
});
let qTimer = 0;
$<HTMLInputElement>('#lx-q').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = window.setTimeout(() => { f.q = (e.target as HTMLInputElement).value; renderActive(); renderView(); }, 120); });
$$<HTMLButtonElement>('.lx-seg button').forEach((b) => b.addEventListener('click', () => { view = b.dataset.view as 'list' | 'board'; renderView(); }));
$('#lx-add').addEventListener('click', () => openMember(null));
$('#lx-msgs').addEventListener('click', () => openMessages(visible()));
$('#lx-import').addEventListener('click', () => $<HTMLInputElement>('#lx-import-file').click());
$<HTMLInputElement>('#lx-import-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0]; input.value = '';
  if (!file) return;
  if (!/\.xlsx$/i.test(file.name)) return toast('اختر ملف Excel بامتداد .xlsx (من Excel: حفظ باسم ← Excel Workbook).');
  const btn = $<HTMLButtonElement>('#lx-import'); btn.disabled = true; const old = btn.textContent; btn.textContent = 'جاري القراءة…';
  try { openImport(file, await planImport(file, unit, members as any)); }
  catch { toast('تعذّرت قراءة الملف. تأكد أنه ملف Excel (.xlsx) غير محمي بكلمة سر.'); }
  finally { btn.disabled = false; btn.textContent = old; }
});
$('#lx-export').addEventListener('click', () => exportXlsx(members));

$('#lx-kpis').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-kpi]'); if (!b) return;
  const k = b.dataset.kpi!;
  if (k === 'all') { f.groups.clear(); f.flags.clear(); f.stage = ''; f.age = ''; f.missing = ''; f.q = ''; $<HTMLInputElement>('#lx-q').value = ''; }
  else if (k === 'due') f.flags.has('due') ? f.flags.delete('due') : f.flags.add('due');
  else if (k === 'missing') f.missing = f.missing === 'any' ? '' : 'any';
  else if (k.startsWith('stage:')) { const v = `${k.slice(6)}:none`; f.stage = f.stage === v ? '' : v; }
  render();
});
$('#lx-filters').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const g = t.closest<HTMLButtonElement>('[data-group]');
  if (g) { const n = g.dataset.group!; f.groups.has(n) ? f.groups.delete(n) : f.groups.add(n); return render(); }
  const fl = t.closest<HTMLButtonElement>('[data-flag]');
  if (fl) { const n = fl.dataset.flag!; f.flags.has(n) ? f.flags.delete(n) : f.flags.add(n); return render(); }
  if (t.closest('[data-archived]')) { f.archived = !f.archived; selected.clear(); return render(); }
});
$('#lx-filters').addEventListener('change', (e) => {
  const s = e.target as HTMLSelectElement; const k = s.dataset.f;
  if (k === 'sort') sort = { by: s.value, dir: 1 };
  else if (k === 'stage') f.stage = s.value;
  else if (k === 'age') f.age = s.value;
  else if (k === 'missing') f.missing = s.value;
  render();
});
$('#lx-active').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('[data-clear]')) { f.groups.clear(); f.flags.clear(); f.stage = ''; f.age = ''; f.missing = ''; f.q = ''; $<HTMLInputElement>('#lx-q').value = ''; render(); }
  if (t.closest('[data-selall]')) { const l = visible(); const all = l.every((m) => selected.has(m.id)); l.forEach((m) => (all ? selected.delete(m.id) : selected.add(m.id))); render(); }
});
$('#lx-view').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const sb = t.closest<HTMLButtonElement>('[data-sort]');
  if (sb) { const k = sb.dataset.sort!; sort = sort.by === k ? { by: k, dir: -sort.dir } : { by: k, dir: 1 }; return render(); }
  const ab = t.closest<HTMLButtonElement>('[data-arrange]');
  if (ab) { arranging = arranging === ab.dataset.arrange ? null : ab.dataset.arrange!; return render(); }
  const mv = t.closest<HTMLButtonElement>('[data-up],[data-down]');
  if (mv && arranging) {
    const ids = members.filter((m) => m.status === 'active' && m.group_name === arranging).sort(bySeniority).map((m) => m.id);
    const id = mv.dataset.up || mv.dataset.down!;
    const i = ids.indexOf(id), k = mv.dataset.up ? i - 1 : i + 1;
    if (i < 0 || k < 0 || k >= ids.length) return;
    [ids[i], ids[k]] = [ids[k], ids[i]];
    saveOrder(arranging, ids);
    requestAnimationFrame(() => $<HTMLButtonElement>(`[data-${mv.dataset.up ? 'up' : 'down'}="${id}"]`)?.focus());
    return;
  }
  const ld = t.closest<HTMLButtonElement>('[data-lead]');
  if (ld) { setLeader(ld.dataset.lead!); return; }
  const sa = t.closest<HTMLInputElement>('input[data-selall]');
  if (sa) { const l = visible(); l.forEach((m) => (sa.checked ? selected.add(m.id) : selected.delete(m.id))); return render(); }
  const cb = t.closest<HTMLInputElement>('input[data-sel]');
  if (cb) { cb.checked ? selected.add(cb.dataset.sel!) : selected.delete(cb.dataset.sel!); cb.closest('tr')?.classList.toggle('is-sel', cb.checked); renderBulk(); renderActive(); return; }
  if (t.closest('td[data-c="sel"]')) return;
  const row = t.closest<HTMLElement>('[data-id],[data-open]');
  if (row) openMember(row.dataset.id || row.dataset.open!);
});

// bulk actions
$('#lx-bulk').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-bulk]'); if (!b) return;
  const ids = [...selected];
  const n = ids.length;
  const done = (j: any, msg: string) => { upsert(j.members); toast(msg); };
  switch (b.dataset.bulk) {
    case 'clear': selected.clear(); render(); break;
    case 'msgs': openMessages(members.filter((m) => selected.has(m.id))); break;
    case 'export': exportXlsx(members.filter((m) => selected.has(m.id)), `${n} محدد`); break;
    case 'stage':
      if (!unit.stages.length) return toast('لا توجد مراحل لهذه الوحدة.');
      modal(`<h3>تسجيل مرحلة لـ ${n} ${n > 10 ? 'عضو' : 'أعضاء'}</h3><label class="lx-field"><span>المرحلة</span><select name="stage">${unit.stages.map((s) => `<option value="${s.key}">${esc(s.ar)}</option>`).join('')}</select></label><label class="lx-field"><span>الحالة</span><select name="state"><option value="done">تم</option><option value="doing">جاري</option><option value="none">لم يبدأ</option></select></label><label class="lx-field"><span>تاريخ الإتمام</span><input type="date" name="date" value="${new Date().toISOString().slice(0, 10)}" max="${new Date().toISOString().slice(0, 10)}"/><small>يُستخدم فقط عند اختيار «تم»</small></label>`,
        async (fd) => done(await api('progress', { ids, stage: fd.get('stage'), state: fd.get('state'), date: fd.get('date') }), 'تم تسجيل المرحلة.'));
      break;
    case 'group':
      modal(`<h3>نقل ${n} إلى مجموعة</h3><label class="lx-field"><span>${esc(unit.group_label)}</span><select name="g"><option value="">بدون مجموعة</option>${unit.groups.map((g) => `<option>${esc(g.name)}</option>`).join('')}</select></label>`,
        async (fd) => done(await api('bulk', { ids, patch: { group_name: fd.get('g') } }), 'تم النقل.'));
      break;
    case 'scarf': case 'shirt': {
      const k = b.dataset.bulk === 'scarf' ? 'has_scarf' : 'has_shirt';
      api('bulk', { ids, patch: { [k]: true } }).then((j) => done(j, `تم تسجيل استلام ${k === 'has_scarf' ? 'الفولار' : 'القميص'}.`)).catch(() => {});
      break;
    }
    case 'move':
      modal(`<h3>نقل ${n} إلى ${esc(nextUnitName())}</h3><p>سينتقلون بكل بياناتهم وسجلهم إلى ${esc(nextUnitName())}، ويختفون من قائمة ${esc(unit.name_ar)}.</p>`,
        async () => { const j = await api('move', { ids }); selected.clear(); done(j, `تم نقل ${n} إلى ${nextUnitName()}.`); });
      break;
    case 'archive':
      modal(`<h3>${f.archived ? 'إرجاع' : 'أرشفة'} ${n}</h3><p>${f.archived ? 'سيعودون للقوائم.' : 'يختفون من القوائم وتبقى بياناتهم وسجلهم في الأرشيف.'}</p>`,
        async () => { const j = await api('archive', { ids, archived: !f.archived }); selected.clear(); done(j, 'تم.'); });
      break;
  }
});

// drawer interactions
const drawer = $<HTMLDialogElement>('#lx-drawer');
drawer.addEventListener('input', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLInputElement>('[data-k]'); if (!el || !current) return;
  const v = collect(drawer);
  dirty = Object.fromEntries(Object.entries(v).filter(([k, x]) => String((current as any)[k] ?? (typeof x === 'boolean' ? false : k === 'badges' ? 0 : '')) !== String(x)));
  const bar = $('.lx-savebar', drawer); bar.hidden = !Object.keys(dirty).length;
});
drawer.addEventListener('cancel', (e) => { if (Object.keys(dirty).length && !confirm('لديك تغييرات غير محفوظة. إغلاق بدون حفظ؟')) e.preventDefault(); });
drawer.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  if (t === drawer || t.closest('[data-close]')) {
    if (Object.keys(dirty).length && !confirm('لديك تغييرات غير محفوظة. إغلاق بدون حفظ؟')) return;
    dirty = {}; drawer.close(); return;
  }
  if (t.closest('[data-create]')) {
    const v = collect(drawer);
    if (!String(v.full_name || '').trim()) { markBad('full_name'); return toast('اكتب اسم العضو.'); }
    try { const j = await api('save', { unit: unit.key, patch: v }); upsert([j.member]); toast('تمت الإضافة.'); openMember(j.member.id); }
    catch (err: any) { markBad(err.field); }
    return;
  }
  if (!current) return;
  if (t.closest('[data-save]')) {
    try { const j = await api('save', { id: current.id, patch: dirty }); upsert([j.member]); toast('تم الحفظ.'); dirty = {}; openMember(current.id); }
    catch (err: any) { markBad(err.field); }
    return;
  }
  if (t.closest('[data-discard]')) { dirty = {}; openMember(current.id); return; }
  const sb = t.closest<HTMLButtonElement>('[data-stage]');
  if (sb) {
    if (Object.keys(dirty).length) return toast('احفظ التغييرات أولاً.');
    const state = sb.dataset.s!;
    const go = async (date?: string) => { const j = await api('progress', { id: current!.id, stage: sb.dataset.stage, state, date }); upsert(j.members); openMember(current!.id); };
    if (state === 'done') {
      const s = unit.stages.find((x) => x.key === sb.dataset.stage)!;
      modal(`<h3>${esc(s.ar)}</h3><p>${esc(current.full_name)}</p><label class="lx-field"><span>تاريخ الإتمام</span><input type="date" name="date" value="${new Date().toISOString().slice(0, 10)}" max="${new Date().toISOString().slice(0, 10)}" required/></label>`, async (fd) => { await go(String(fd.get('date'))); toast('تم.'); });
    } else { await go(); toast('تم.'); }
    return;
  }
  if (t.closest('[data-move]')) {
    const m = current;
    modal(`<h3>نقل ${esc(m.full_name)} إلى ${esc(nextUnitName())}</h3><p>سينتقل بكل بياناته وسجله، ويختفي من قائمة ${esc(unit.name_ar)}. يمكن لقادة ${esc(nextUnitName())} إضافته لمجموعة عندهم.</p>`,
      async () => { const j = await api('move', { id: m.id }); upsert(j.members); drawer.close(); toast(`تم نقله إلى ${nextUnitName()}.`); });
    return;
  }
  const wl = t.closest<HTMLAnchorElement>('a[data-msent]');
  if (wl) { markSent(current.id); setTimeout(refreshSent, 300); return; }
  if (t.closest('[data-copymsg]')) { if (await copyText(parentMessage(current))) { markSent(current.id); refreshSent(); toast('تم نسخ الرسالة. الصقها في واتساب لولي الأمر.'); } return; }
  if (t.closest('[data-copylink]')) { try { await navigator.clipboard.writeText(familyLink(current)); toast('تم نسخ الرابط.'); } catch { prompt('انسخ الرابط:', familyLink(current)); } return; }
  if (t.closest('[data-resetlink]')) {
    const m = current;
    modal(`<h3>إنشاء رابط جديد</h3><p>الرابط القديم سيتوقف عن العمل. استخدم هذا إذا وصل الرابط لشخص غير ولي الأمر.</p>`, async () => { const j = await api('reset_link', { id: m.id }); upsert([j.member]); openMember(m.id); toast('تم إنشاء رابط جديد.'); });
    return;
  }
  if (t.closest('[data-archive]')) {
    const m = current; const back = m.status === 'archived';
    modal(`<h3>${back ? 'إرجاع' : 'أرشفة'} ${esc(m.full_name)}</h3>${back ? '' : '<label class="lx-field"><span>السبب (اختياري)</span><input name="reason" placeholder="ترك المجموعة، سافر…"/></label>'}`,
      async (fd) => { const j = await api('archive', { id: m.id, archived: !back, reason: fd.get('reason') }); upsert(j.members); drawer.close(); toast('تم.'); });
  }
});

// start
const saved = localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE);
if (saved) signIn(saved, !!localStorage.getItem(KEY_STORE)).then((ok) => { if (!ok) signOut(); });
else signOut();
