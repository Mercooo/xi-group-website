// Excel export for the members register. It writes the same layout as the unit's original sheet
// (Mickeys_Cubs.xlsx): headers on row 2, one member per row from row 3, the same 27 columns in the
// same order, live formulas for the age and the move-up date, and the same colour rules. Columns the
// original did not have (stage dates, leaders' notes, the parent link) follow at the end.

type Stage = { key: string; ar: string };
type Group = { name: string; color: string };
export type XUnit = { key: string; name_ar: string; group_label: string; groups: Group[]; stages: Stage[]; move_age_months: number | null; next_unit: string | null };
export type XMember = {
  group_name: string | null; rank: string | null; full_name: string; birth_date: string | null; national_id: string | null; blood_type: string | null;
  address: string | null; mobile: string | null; school: string | null; email: string | null; health_notes: string | null; joined_on: string | null;
  landline: string | null; father_name: string | null; father_job: string | null; father_mobile: string | null; mother_name: string | null;
  mother_job: string | null; mother_mobile: string | null; has_scarf: boolean; has_shirt: boolean; badges: number;
  seniority?: number | null; created_at?: string;
  progress: Record<string, { state: 'doing' | 'done'; date?: string }>; notes: string | null; status: string; parent_token: string; parent_updated_at: string | null;
};

// The original sheet's wording for the cubs' stages and move-up column.
const CUBS_STAGE_HEAD: Record<string, string> = { promise: 'الوعد', star1: 'نجمة اولي / وردة زرقاء', star2: 'نجمة ثانية / وردة بيضاء' };
const FILE_NAME: Record<string, string> = { buds: 'Buds', cubs: 'Cubs', scouts: 'Scouts', rovers: 'Rovers' };
const UNIT_NAME: Record<string, string> = { buds: 'البراعم', cubs: 'الأشبال', scouts: 'الكشافة', rovers: 'الجوالة' };

const utcDate = (d: string) => { const [y, m, day] = d.slice(0, 10).split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)); };
const colLetter = (n: number) => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const today = () => { const t = new Date(); return new Date(Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())); };
const monthsSince = (d: Date, now: Date) => (now.getUTCFullYear() - d.getUTCFullYear()) * 12 + (now.getUTCMonth() - d.getUTCMonth()) - (now.getUTCDate() < d.getUTCDate() ? 1 : 0);

type Col = { head: string; width: number; get: (m: XMember, row: number) => unknown; kind?: 'date' | 'text' | 'bool' | 'stage' | 'age' | 'move' | 'name' | 'wrap' };

function columns(unit: XUnit, origin: string): Col[] {
  const nextName = unit.next_unit ? UNIT_NAME[unit.next_unit] ?? unit.next_unit : '';
  const cols: Col[] = [
    { head: unit.group_label || 'المجموعة', width: 14.7, get: (m) => m.group_name },
    { head: 'الرتبة', width: 10.3, get: (m) => m.rank },
    { head: 'الاسم رباعي', width: 38, get: (m) => m.full_name, kind: 'name' },
    { head: 'تاريخ الميلاد', width: 18.6, get: (m) => (m.birth_date ? utcDate(m.birth_date) : null), kind: 'date' },
    { head: 'الرقم القومي', width: 24, get: (m) => m.national_id, kind: 'text' },
    { head: 'فصيلة الدم', width: 13, get: (m) => m.blood_type },
    { head: 'العنوان', width: 13, get: (m) => m.address, kind: 'wrap' },
    { head: 'رقم المحمول', width: 13, get: (m) => m.mobile, kind: 'text' },
    { head: 'المدرسة', width: 13, get: (m) => m.school },
    { head: 'Email Address', width: 13, get: (m) => m.email },
    { head: 'ملاحظات عن الحالة الصحية', width: 13, get: (m) => m.health_notes, kind: 'wrap' },
    { head: 'تاريخ الانضمام للمجموعة', width: 13, get: (m) => (m.joined_on ? utcDate(m.joined_on) : null), kind: 'date' },
    { head: 'الرقم الارضي', width: 13, get: (m) => m.landline, kind: 'text' },
    { head: 'اسم الأب', width: 13, get: (m) => m.father_name },
    { head: 'وظيفة الأب', width: 13, get: (m) => m.father_job },
    { head: 'رقم محمول الأب', width: 13, get: (m) => m.father_mobile, kind: 'text' },
    { head: 'اسم الأم', width: 13, get: (m) => m.mother_name },
    { head: 'وظيفة الأم', width: 13, get: (m) => m.mother_job },
    { head: 'رقم محمول الأم', width: 13, get: (m) => m.mother_mobile, kind: 'text' },
    { head: 'استلم الفولار', width: 13, get: (m) => !!m.has_scarf, kind: 'bool' },
    { head: 'استلم القميص', width: 13, get: (m) => !!m.has_shirt, kind: 'bool' },
    ...unit.stages.map((s): Col => ({
      head: unit.key === 'cubs' ? CUBS_STAGE_HEAD[s.key] ?? s.ar : s.ar, width: 13, kind: 'stage',
      get: (m) => { const p = m.progress?.[`${unit.key}.${s.key}`]; return p?.state === 'done' ? true : p?.state === 'doing' ? 'on it' : null; },
    })),
    { head: 'عدد الشارات', width: 13, get: (m) => (m.badges ? m.badges : null) },
    { head: 'السن الحالي', width: 10.6, kind: 'age', get: (m) => m.birth_date },
  ];
  if (unit.next_unit && unit.move_age_months) {
    cols.push({ head: unit.key === 'cubs' ? 'تاريخ الانتقال لفرقة الكشافة' : `تاريخ الانتقال إلى ${nextName}`, width: 18.1, kind: 'move', get: (m) => m.birth_date });
  }
  // Not in the original sheet: kept at the end so the columns above stay where they were.
  for (const s of unit.stages) cols.push({ head: `تاريخ ${unit.key === 'cubs' ? CUBS_STAGE_HEAD[s.key] ?? s.ar : s.ar}`, width: 14, kind: 'date', get: (m) => { const p = m.progress?.[`${unit.key}.${s.key}`]; return p?.state === 'done' && p.date ? utcDate(p.date) : null; } });
  cols.push({ head: 'ملاحظات القادة', width: 28, kind: 'wrap', get: (m) => m.notes });
  cols.push({ head: 'آخر تحديث من ولي الأمر', width: 16, kind: 'date', get: (m) => (m.parent_updated_at ? utcDate(m.parent_updated_at) : null) });
  cols.push({ head: 'رابط ولي الأمر', width: 30, get: (m) => `${origin}/family?t=${m.parent_token}` });
  return cols;
}

const BORDER = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } } as const;
const solid = (argb: string) => ({ type: 'pattern', pattern: 'solid', bgColor: { argb }, fgColor: { argb } }) as any;

function fillSheet(ws: any, unit: XUnit, list: XMember[], title: string, origin: string) {
  const cols = columns(unit, origin);
  const last = colLetter(cols.length);
  const idx = (kind: Col['kind']) => cols.findIndex((c) => c.kind === kind) + 1;
  const dCol = colLetter(idx('date')); // تاريخ الميلاد is the first date column (D)
  const now = today();

  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 2, rightToLeft: false }];
  cols.forEach((c, i) => (ws.getColumn(i + 1).width = c.width));

  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { name: 'Times New Roman', size: 12, bold: true };
  ws.mergeCells(`A1:${colLetter(Math.min(6, cols.length))}1`);

  const head = ws.getRow(2);
  head.height = 38.25;
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.head;
    cell.font = { name: 'Times New Roman', size: 10, bold: true };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = BORDER;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F2F2' } };
  });

  list.forEach((m, n) => {
    const r = n + 3;
    const row = ws.getRow(r);
    row.height = 15.75;
    cols.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      const v = c.get(m, r);
      if (c.kind === 'age') {
        const result = v ? Math.round((monthsSince(utcDate(String(v)), now) / 12) * 100) / 100 : '';
        cell.value = { formula: `IF(${dCol}${r}="","",DATEDIF(${dCol}${r},TODAY(),"M")/12)`, result };
        cell.numFmt = '0.0';
      } else if (c.kind === 'move') {
        const at = v ? utcDate(String(v)) : null;
        if (at) at.setUTCMonth(at.getUTCMonth() + (unit.move_age_months ?? 0));
        cell.value = { formula: `IF(${dCol}${r}="","",EDATE(${dCol}${r},${unit.move_age_months}))`, result: at ?? '' };
        cell.numFmt = 'mm-dd-yy';
      } else {
        cell.value = v === '' || v === undefined ? null : (v as any);
        if (c.kind === 'date') cell.numFmt = 'mm-dd-yy';
        if (c.kind === 'text') cell.numFmt = '@';
      }
      cell.font = c.kind === 'name' ? { name: 'Times New Roman', size: 12 } : { name: 'Arial', size: 10 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: c.kind === 'name' || c.kind === 'wrap' };
      cell.border = BORDER;
    });
  });

  const lastRow = Math.max(3, list.length + 2);
  ws.autoFilter = `A2:${last}2`;
  const rng = (k: Col['kind']) => cols.map((c, i) => (c.kind === k ? colLetter(i + 1) : '')).filter(Boolean);
  const add = (ref: string, rules: any[]) => ws.addConditionalFormatting({ ref, rules });
  // Same rules as the original sheet: missing scarf/shirt in dark red, finished stages coloured,
  // old enough to move up in pink, move-up date reached in red.
  for (const L of rng('bool')) add(`${L}3:${L}${lastRow}`, [{ type: 'expression', formulae: [`AND($C3<>"",${L}3<>TRUE)`], style: { fill: solid('FFC00000') } }]);
  for (const L of rng('stage')) add(`${L}3:${L}${lastRow}`, [
    { type: 'expression', formulae: [`${L}3=TRUE`], style: { fill: solid('FF00B050') } },
    { type: 'expression', formulae: [`${L}3="on it"`], style: { fill: solid('FFFFFF99') } },
  ]);
  for (const L of rng('age')) if (unit.move_age_months) add(`${L}3:${L}${lastRow}`, [{ type: 'cellIs', operator: 'greaterThanOrEqual', formulae: [String(Math.round((unit.move_age_months / 12) * 10) / 10)], style: { fill: solid('FFFFC7CE'), font: { color: { argb: 'FF9C0006' } } } }]);
  for (const L of rng('move')) add(`${L}3:${L}${lastRow}`, [{ type: 'expression', formulae: [`AND(ISNUMBER(${L}3),${L}3<=TODAY())`], style: { fill: solid('FFFF0000') } }]);
}

/** Builds the workbook and downloads it. `members` may include archived ones; they go on a second sheet. */
export async function downloadUnitXlsx(unit: XUnit, members: XMember[], opts: { label?: string } = {}) {
  const ExcelJS: any = (await import('exceljs')).default ?? (await import('exceljs'));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'المجموعة الحادية عشر';
  wb.created = new Date();
  const order = (m: XMember) => { const i = unit.groups.findIndex((g) => g.name === m.group_name); return i < 0 ? 99 : i; };
  // Same order as the leaders' screen: group, its leader, assistant, then seniority.
  const pri = (m: XMember) => { const r = (m.rank ?? '').trim(); return !r ? 2 : /مساعد|نائب/.test(r) ? 1 : /قائد|عريف|رئيس/.test(r) ? 0 : 2; };
  const sorted = [...members].sort((a, b) => order(a) - order(b) || pri(a) - pri(b) || (a.seniority ?? 1e6) - (b.seniority ?? 1e6) || (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  const active = sorted.filter((m) => m.status !== 'archived');
  const archived = sorted.filter((m) => m.status === 'archived');
  const stamp = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const origin = location.origin;
  fillSheet(wb.addWorksheet('Sheet1'), unit, active, `${unit.name_ar}${opts.label ? ` · ${opts.label}` : ''} · ${active.length} عضو · ${stamp}`, origin);
  if (archived.length) fillSheet(wb.addWorksheet('الأرشيف'), unit, archived, `${unit.name_ar} · الأرشيف · ${archived.length}`, origin);
  const buf = await wb.xlsx.writeBuffer();
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })),
    // Latin file name: some browsers replace an Arabic one with "download".
    download: `XI-${FILE_NAME[unit.key] ?? unit.key}${opts.label ? '-selected' : ''}-${new Date().toISOString().slice(0, 10)}.xlsx`,
  });
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return { active: active.length, archived: archived.length };
}
