#!/usr/bin/env node
/*
 * Занесение данных в локальный кабинет АртТич — единственный путь записи для скилла.
 * Пишет только через API кабинета (как формы страницы), никогда в файл базы.
 *
 *   node kab.mjs status                     кабинет запущен? сколько строк
 *   node kab.mjs show <лист> [--q текст]    строки листа (для сопоставления имён)
 *   node kab.mjs pupil <имя>                всё про ученика: строка, предметы, оплаты, счета
 *   node kab.mjs check plan.json            проверка плана + карточка «что будет записано»
 *   node kab.mjs apply plan.json --yes      копия базы → запись → сверка → журнал
 *   node kab.mjs undo [--yes]               отменить последнюю запись скилла
 *   node kab.mjs log                        последние записи скилла
 *   node kab.mjs lead <имя или ник>          всё про лида: строка, ответы
 *   node kab.mjs leads-metrics [--month 2026-09 | --from Д --to Д]   метрики как на «Воронке» (без флагов — всё время)
 *   node kab.mjs bills draft --month 2026-10 [--from Д --to Д] [--fmt all|group|pair|ind] [--unit one] --out b.json
 *   node kab.mjs bills check b.json         карточка счетов: суммы, тексты, предупреждения
 *   node kab.mjs bills send b.json --yes    копия базы → запись счетов → отправка в чат счетов Артура
 *
 * Где кабинет: ARTTICH_DIR (по умолчанию C:\arttich-kabinet),
 * config.json и data берутся оттуда; ARTTICH_CONFIG / ARTTICH_DATA переопределяют —
 * так скилл проверяется на тестовой копии, а не на боевой базе.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RULES, SHEETS, checkOp, cascadeFor, nameKey, baseName } from './rules.mjs';
import { makeBills, rub, ymAdd, monthSpan } from './bills.mjs';
import { leadMetrics } from './leadstats.mjs';

const DIR = process.env.ARTTICH_DIR || 'C:\\arttich-kabinet';
const CFG_PATH = process.env.ARTTICH_CONFIG || path.join(DIR, 'config.json');
const DATA_DIR = process.env.ARTTICH_DATA || path.join(DIR, 'data');
const DB_PATH = path.join(DATA_DIR, 'arttich.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const JOURNAL = path.join(DATA_DIR, 'skill-journal.jsonl');
const BACKUPS_KEEP = 10;

/* ——— настройки и API ——— */

function config() {
  let raw;
  try { raw = fs.readFileSync(CFG_PATH, 'utf8'); }
  catch (e) { fail('Не найден ' + CFG_PATH + '. Кабинет не установлен?'); }
  let c;
  try { c = JSON.parse(raw.replace(/^\uFEFF/, '')); }
  catch (e) { fail('config.json не читается: ' + e.message); }
  const key = String(c.adminKey || '').trim();
  if (!key) fail('В config.json пустой adminKey.');
  const host = String(c.host || '').trim();
  const h = !host || host === '0.0.0.0' ? '127.0.0.1' : host;
  return { key, url: 'http://' + h + ':' + (Number(c.port) || 8321) + '/api' };
}

async function api(cfg, body) {
  let r;
  try {
    r = body
      ? await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json' },
                               body: JSON.stringify(Object.assign({ action: 'admin', k: cfg.key }, body)),
                               signal: AbortSignal.timeout(20000) })
      : await fetch(cfg.url + '?action=data&k=' + encodeURIComponent(cfg.key), { signal: AbortSignal.timeout(20000) });
  } catch (e) {
    fail('Кабинет не отвечает на ' + cfg.url.replace('/api', '') + ' — запусти start.bat и повтори. (' + (e.cause && e.cause.code || e.message) + ')');
  }
  const d = await r.json();
  if (!d.ok) fail('Кабинет ответил: ' + (d.error || 'ошибка'));
  return d;
}
const loadData = async cfg => (await api(cfg)).sheets;

/* ——— время по Минску: страница берёт дату по UTC и ночью ошибается на день, мы — нет ——— */

function minsk(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { yyyy: p.year, yy: p.year.slice(2), MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second };
}
export const todayMinsk = () => { const m = minsk(); return m.yyyy + '-' + m.MM + '-' + m.dd; };

/* Номер строки как у страницы (newRowId, admin.html 449): "c" + время base36 + счётчик + случайное,
   и гарантированно свободный — сервер при совпадении номера молча перезаписал бы чужую строку. */
function idMaker(data) {
  const taken = new Set();
  Object.values(data).forEach(rows => rows.forEach(r => taken.add(String(r.id))));
  let seq = Math.floor(Math.random() * 900);
  return () => {
    let id, tries = 0;
    do {
      seq = (seq + 1) % 900;
      id = 'c' + Date.now().toString(36) + (100 + seq) + Math.floor(Math.random() * 1296).toString(36);
    } while (taken.has(id) && ++tries < 50);
    if (taken.has(id)) fail('Не удалось подобрать свободный номер строки — повтори.');
    taken.add(id);
    return id;
  };
}

/* ——— копия базы перед записью ——— */

function backup() {
  if (!fs.existsSync(DB_PATH)) fail('Нет базы ' + DB_PATH);
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const m = minsk();
  const stem = path.join(BACKUP_DIR, 'pered-skillom-' + m.yyyy + '-' + m.MM + '-' + m.dd + '-' + m.HH + m.mm + m.ss);
  /* две записи в одну секунду: VACUUM INTO не пишет поверх готового файла */
  let file = stem + '.db', n = 2;
  while (fs.existsSync(file)) file = stem + '-' + n++ + '.db';
  const db = new DatabaseSync(DB_PATH, { readOnly: true });
  try { db.exec("VACUUM INTO '" + file.replace(/'/g, "''") + "'"); } finally { db.close(); }
  const all = fs.readdirSync(BACKUP_DIR).filter(f => /^pered-skillom-.*\.db$/.test(f)).sort();
  all.slice(0, Math.max(0, all.length - BACKUPS_KEEP)).forEach(f => {
    try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch (e) { /* занят — удалим в следующий раз */ }
  });
  return file;
}

/* ——— план: разбор, проверка, карточка ——— */

function readPlan(file) {
  if (!file) fail('Укажи файл плана: node kab.mjs check plan.json');
  let p;
  try { p = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { fail('План не читается: ' + e.message); }
  if (!p || !Array.isArray(p.ops) || !p.ops.length) fail('В плане нет ops.');
  return p;
}

/*
 * Разворачивает план в конкретные операции и проверяет каждую на том состоянии базы,
 * которое будет после предыдущих: так ученик и его направление заносятся одним планом,
 * а тёзки и дубли ловятся и внутри плана. Каскады переименования добавляются следом.
 */
function resolve(plan, data) {
  const errors = [], warnings = [];
  const nextId = idMaker(data);
  const state = JSON.parse(JSON.stringify(data));
  Object.keys(SHEETS).forEach(n => { state[n] = state[n] || []; });
  const refs = {};
  const ops = [];
  const ctx = { today: todayMinsk(), plan: [], planObj: plan, failedPupils: new Set() };
  /* номера новых строк выдаём заранее — на них можно сослаться "$ref:имя" из любой операции */
  const ids = plan.ops.map(o => o && o.op === 'add' ? nextId() : null);
  plan.ops.forEach((o, i) => { if (o && o.ref && ids[i]) refs[o.ref] = ids[i]; });
  const sub = v => {
    const m = typeof v === 'string' && v.match(/^\$ref:(.+)$/);
    if (!m) return v;
    if (!refs[m[1]]) { errors.push('ссылка ' + v + ': нет операции add с "ref": "' + m[1] + '"'); return ''; }
    return refs[m[1]];
  };
  const pending = [];
  plan.ops.forEach((o, i) => {
    const label = '#' + (i + 1) + ' ' + (o && o.op || '?') + ' ' + (o && o.sheet || '?');
    if (!o || !SHEETS[o.sheet]) { errors.push(label + ': нет такого листа'); return; }
    if (!Object.prototype.hasOwnProperty.call(data, o.sheet)) {
      errors.push(label + ': кабинет не знает листа «' + o.sheet + '» — он старой версии; нужен кабинет с отметками и перезапуск start.bat');
      return;
    }
    if (o.row && typeof o.row !== 'object') { errors.push(label + ': row — объект с полями'); return; }
    const bad = Object.entries(o.row || {}).filter(([, v]) => v !== null && typeof v === 'object');
    if (bad.length) { errors.push(label + ': значения полей — строки, а ' + bad.map(([k]) => k).join(', ') + ' — объект'); return; }
    const row = clean(o.row, sub);
    const given = new Set(Object.keys(row));
    if (o.op === 'add') {
      if (o.id || (o.row && o.row.id)) { errors.push(label + ': id для новой строки не задаётся — скрипт выдаёт свободный сам'); return; }
      pending.push({ op: 'add', sheet: o.sheet, id: ids[i], row, given, before: null, label, notForBill: o.notForBill === true });
    } else if (o.op === 'update') {
      if (o.id && o.match) { errors.push(label + ': укажи что-то одно — id или match'); return; }
      pending.push({ op: 'update', sheet: o.sheet, target: o.id ? { id: sub(String(o.id)) } : o.match, row, given, label });
    } else {
      errors.push(label + ': допустимы только add и update (удалять скилл не умеет — только отменять свои записи через undo)');
    }
  });
  ctx.plan = pending;
  const apply = op => {
    const rows = state[op.sheet];
    if (op.op === 'add') rows.push(Object.assign({ id: op.id }, op.row));
    else Object.assign(rows.find(r => String(r.id) === op.id), op.row);
  };
  const run = op => {
    if (op.op === 'update') {
      let rows = state[op.sheet];
      const t = op.target;
      if (t && t.id) rows = rows.filter(r => String(r.id) === String(t.id));
      else if (t && typeof t === 'object' && Object.keys(t).length) rows = rows.filter(r => Object.entries(t).every(([k, v]) => nameKey(r[k]) === nameKey(v)));
      else { errors.push(op.label + ': для правки нужен id или match'); return; }
      if (rows.length !== 1) {
        errors.push(op.label + ': ' + (rows.length ? 'подходит ' + rows.length + ' строк — уточни match или укажи id'
                                                   : 'строка не найдена (' + JSON.stringify(t) + ')'));
        return;
      }
      op.cur = Object.assign({}, rows[0]);
      op.id = String(op.cur.id);
    }
    const e0 = errors.length;
    checkOp(op, state, errors, warnings, ctx);
    if (op.op === 'update') {
      op.row = Object.fromEntries(Object.entries(op.row).filter(([k, v]) => String(op.cur[k] ?? '') !== v));
      if (!Object.keys(op.row).length) { if (errors.length === e0) warnings.push(op.label + ': ничего не меняется, пропускаю'); return; }
      op.before = Object.fromEntries(Object.keys(op.row).map(k => [k, String(op.cur[k] ?? '')]));
    }
    if (errors.length > e0) {
      /* следующие операции с этим учеником не должны цепляться за его тёзку в базе */
      if (op.op === 'add' && op.sheet === 'Ученики' && op.row['ученик']) ctx.failedPupils.add(nameKey(op.row['ученик']));
      return;
    }
    ops.push(op);
    const casc = cascadeFor(op, state);
    apply(op);
    casc.forEach(c => { c.cascade = true; ops.push(c); apply(c); });
  };
  pending.forEach(run);
  ops.filter(o => o.op === 'add' && o.sheet === 'Ученики').forEach(o => {
    const nm = o.row['ученик'];
    const miss = [];
    if (!ops.some(x => x.sheet === 'Направления' && x.op === 'add' && x.row['ученик'] === nm)) miss.push('направление (без него ученик в «Без группы» и не попадёт в счета)');
    if (!ops.some(x => x.sheet === 'Отметки' && x.op === 'add' && x.row['ученик'] === nm && x.row['вид'] === 'старт')) miss.push('отметка в школе на старте');
    if (!o.row['родитель']) miss.push('имя родителя');
    if (!['телеграм', 'телефон', 'инстаграм', 'род_телеграм', 'род_телефон', 'род_инстаграм'].some(k => o.row[k])) miss.push('контакт');
    if (!o.row['источник']) miss.push('откуда пришёл');
    if (miss.length) warnings.push('«' + nm + '»: не хватает — ' + miss.join(', ') + '. Спроси Артура или подтверди, что так и оставить');
  });
  return { ops, errors, warnings, state };
}

/* пробелы схлопываем, но переводы строк в заметках оставляем; невидимые символы убираем */
const clean = (row, sub) => Object.fromEntries(Object.entries(row || {})
  .filter(([k]) => k !== 'id')
  .map(([k, v]) => [k, sub(v === null || v === undefined ? '' : String(v)
    .replace(/[​-‍⁠﻿­]/g, '').replace(/\r\n?/g, '\n')
    .split('\n').map(l => l.replace(/[ \t ]+/g, ' ').trim()).join('\n').trim())]));
const norm = nameKey;

const ind = v => String(v).split('\n').join('\n      ');

function card(res, plan) {
  const out = [];
  if (plan.note) out.push('План: ' + plan.note, '');
  const title = op => {
    const r = op.op === 'add' ? op.row : Object.assign({}, op.cur, op.row);
    const who = RULES[op.sheet] && RULES[op.sheet].title ? RULES[op.sheet].title(r) : '';
    return (op.op === 'add' ? '＋ ' : '✎ ') + op.sheet + (who ? ' — ' + who : '') + (op.cascade ? '  (следом, как делает страница)' : '');
  };
  res.ops.forEach(op => {
    out.push(title(op));
    if (op.op === 'add') {
      SHEETS[op.sheet].filter(c => c !== 'id' && op.row[c]).forEach(c => out.push('    ' + c + ': ' + ind(op.row[c])));
    } else {
      Object.keys(op.row).forEach(c => out.push('    ' + c + ': ' + ind(op.before[c] || '—') + ' → ' + ind(op.row[c] || '—')));
      if (op.sheet === 'Направления' && op.row['абонемент'] === '' && op.cur['формат'] === 'группа') {
        const g = (res.state['Группы'] || []).find(x => x['название'] === (op.row['группа'] || op.cur['группа']));
        if (g) out.push('    цена станет по группе: ' + (g['абонемент'] || 'не задана') + ' в месяц');
      }
      /* при переводе видно, что своя цена переезжает вместе с учеником */
      if (op.sheet === 'Направления' && op.row['группа'] !== undefined && op.cur['абонемент'] && op.row['абонемент'] === undefined)
        out.push('    абонемент: ' + op.cur['абонемент'] + ' (своя цена, остаётся)');
    }
  });
  if (!res.ops.length && !res.errors.length) out.push('Записывать нечего: всё уже так.');
  if (res.warnings.length) out.push('', 'Обрати внимание:', ...res.warnings.map(w => '  • ' + w));
  if (res.errors.length) out.push('', 'ОШИБКИ — записывать нельзя:', ...res.errors.map(e => '  ✗ ' + e));
  return out.join('\n');
}

/* ——— журнал для отката ——— */

function journal(entry) { fs.appendFileSync(JOURNAL, JSON.stringify(entry) + '\n', 'utf8'); }
function journalEntries() {
  if (!fs.existsSync(JOURNAL)) return [];
  return fs.readFileSync(JOURNAL, 'utf8').split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
}

/* ——— команды ——— */

async function cmdStatus() {
  const cfg = config();
  const data = await loadData(cfg);
  console.log('Кабинет работает: ' + cfg.url.replace('/api', ''));
  Object.keys(SHEETS).forEach(n => console.log('  ' + n + ': ' + (data[n] ? data[n].length : 'нет листа — кабинет старой версии')));
}

async function cmdShow(sheet, q) {
  if (!SHEETS[sheet]) fail('Листы: ' + Object.keys(SHEETS).join(', '));
  const data = await loadData(config());
  let rows = data[sheet] || [];
  if (q) rows = rows.filter(r => Object.values(r).some(v => norm(v).includes(norm(q))));
  const cols = (RULES[sheet] && RULES[sheet].showCols) || SHEETS[sheet];
  console.log(cols.join(' | '));
  rows.forEach(r => console.log(cols.map(c => r[c] ?? '').join(' | ')));
  console.log('— строк: ' + rows.length);
}

/* Всё про ученика одним экраном: строка, предметы, оплаты, счета — по основе имени, чтобы видеть и тёзок */
async function cmdPupil(q) {
  if (!q) fail('Кого искать? node kab.mjs pupil "Маша"');
  const d = await loadData(config());
  const b = baseName(q);
  const qw = b.split(' ').filter(Boolean);
  const hits = d['Ученики'].filter(p => baseName(p['ученик']) === b || nameKey(p['ученик']).includes(nameKey(q)) ||
    qw.every(w => baseName(p['ученик']).split(' ').some(x => x.startsWith(w))));
  if (!hits.length) { console.log('Ученика «' + q + '» нет. Всего учеников: ' + d['Ученики'].length); return; }
  const line = (sheet, r) => (RULES[sheet].showCols).filter(c => r[c]).map(c => c + '=' + r[c]).join('  ');
  hits.forEach(p => {
    const nm = p['ученик'];
    console.log('\n■ ' + line('Ученики', p));
    const today = todayMinsk(), p1 = p['перерыв_с'], p2 = p['перерыв_по'];
    if (p1 && p1 <= today && (!p2 || p2 >= today) && !(p['окончание'] && p['окончание'] <= today))
      console.log('    на странице: перерыв' + (p2 ? ' до ' + p2 : ''));
    ['телеграм', 'телефон', 'инстаграм', 'род_телеграм', 'род_телефон', 'род_инстаграм', 'discord', 'источник', 'заметка']
      .filter(c => p[c]).forEach(c => console.log('    ' + c + ': ' + p[c]));
    const dirs = d['Направления'].filter(x => x['ученик'].trim() === nm.trim());
    console.log('  Направления: ' + (dirs.length ? '' : 'нет — ученик в «Без группы», в счета не попадёт'));
    dirs.forEach(x => {
      const g = x['группа'] ? d['Группы'].find(y => y['название'] === x['группа']) : null;
      console.log('    ' + line('Направления', x) + (g ? '   [группа: абонемент ' + (g['абонемент'] || '—') + ', дни ' + (g['дни'] || '—') + ']' : ''));
    });
    const pays = d['Оплаты'].filter(x => x['ученик'] === nm);
    console.log('  Оплаты: ' + (pays.length ? '' : 'нет'));
    pays.forEach(x => console.log('    ' + line('Оплаты', x)));
    const bills = d['Счета'].filter(x => nameKey(x['ученик']) === nameKey(nm));
    bills.forEach(x => console.log('  Счёт: ' + line('Счета', x)));
    if (d['Отметки']) {
      const marks = d['Отметки'].filter(x => x['ученик'].trim() === nm.trim())
        .sort((a, b) => (a['вид'] === 'старт' ? 0 : 1) - (b['вид'] === 'старт' ? 0 : 1) || a['дата'].localeCompare(b['дата']));
      console.log('  Отметки: ' + (marks.length ? '' : 'нет'));
      marks.forEach(x => console.log('    ' + line('Отметки', x)));
    }
  });
}

async function cmdCheck(file) {
  const plan = readPlan(file);
  const data = await loadData(config());
  const res = resolve(plan, data);
  console.log(card(res, plan));
  if (res.errors.length) { process.exitCode = 2; return; }
  console.log('\nПроверка пройдена. Покажи эту карточку Артуру и записывай только после «да».');
}

/* Как должны выглядеть строки после операций по порядку: строку, добавленную
   в этом же плане, может следом переименовать каскад — сверять надо с итогом. */
function expectedRows(ops) {
  const exp = new Map();
  ops.forEach(op => {
    const key = op.sheet + '\u0000' + op.id;
    exp.set(key, Object.assign({ sheet: op.sheet, id: op.id, fields: {} }, exp.get(key) || {}));
    Object.assign(exp.get(key).fields, op.row);
  });
  return [...exp.values()];
}

async function cmdApply(file, yes) {
  if (!yes) fail('Запись только с --yes и только после подтверждения Артура.');
  const plan = readPlan(file);
  const cfg = config();
  const data = await loadData(cfg);
  const res = resolve(plan, data);
  if (res.errors.length) { console.log(card(res, plan)); process.exitCode = 2; return; }
  /* пустой план не делает копию и не пишет журнал — иначе undo отменил бы пустышку */
  if (!res.ops.length) { console.log('Записывать нечего: всё уже так. Базу не трогал.'); return; }
  const bk = backup();
  console.log('Копия базы: ' + bk);
  const done = [];
  for (const op of res.ops) {
    const body = op.op === 'add'
      ? { op: 'add', sheet: op.sheet, row: Object.assign({ id: op.id }, op.row) }
      : { op: 'update', sheet: op.sheet, id: op.id, row: op.row };
    try {
      const r = await api(cfg, body);
      if (op.op === 'update' && r.found === false) throw new Error('строка пропала');
      done.push({ op: op.op, sheet: op.sheet, id: op.id, row: op.row, before: op.before });
    } catch (e) {
      journal({ ts: new Date().toISOString(), note: plan.note || '', ops: done, partial: true, backup: bk });
      fail('Запись оборвалась на ' + op.sheet + ' (' + e.message + '). Записано ' + done.length + ' из ' + res.ops.length +
           '. Записанное можно отменить: node kab.mjs undo --yes');
    }
  }
  journal({ ts: new Date().toISOString(), note: plan.note || '', ops: done, backup: bk });
  /* сверка: перечитываем и сравниваем каждое поле */
  const after = await loadData(cfg);
  const bad = [];
  expectedRows(done).forEach(e => {
    const r = (after[e.sheet] || []).find(x => String(x.id) === String(e.id));
    if (!r) { bad.push(e.sheet + ' ' + e.id + ': строки нет'); return; }
    Object.entries(e.fields).forEach(([k, v]) => { if (String(r[k] ?? '') !== v) bad.push(e.sheet + ' ' + e.id + ': ' + k + ' = «' + r[k] + '», ждали «' + v + '»'); });
  });
  if (bad.length) { console.log('Записано, но сверка не сошлась:\n  ' + bad.join('\n  ')); process.exitCode = 3; return; }
  console.log('Записано и сверено: ' + done.length + ' ' + plural(done.length, 'строка', 'строки', 'строк') + '.');
  console.log('В кабинете нажми «Обновить», чтобы увидеть изменения. Отменить: node kab.mjs undo --yes');
}

const when = ts => { const m = minsk(new Date(ts)); return m.dd + '.' + m.MM + '.' + m.yyyy + ' ' + m.HH + ':' + m.mm + ':' + m.ss; };

async function cmdUndo(yes, tg) {
  const all = journalEntries();
  const undone = new Set(all.filter(e => e.undo).map(e => e.undo));
  const last = [...all].reverse().find(e => e.ops && !e.undo && !undone.has(e.ts));
  if (!last) fail('Отменять нечего: скилл ещё ничего не записывал (или всё уже отменено).');
  const cfg = config();
  const data = await loadData(cfg);
  const steps = [], problems = [];
  /* Идём с конца по рабочей копии: каждая проверка видит строку такой, какой она
     станет после отмены следующих операций (добавленную строку мог переименовать каскад). */
  const work = JSON.parse(JSON.stringify(data));
  const find = op => (work[op.sheet] || []).find(x => String(x.id) === String(op.id));
  const touched = (r, row) => Object.entries(row).some(([k, v]) => k !== 'отправлен' && String(r[k] ?? '') !== v);
  const who = (sheet, r) => RULES[sheet] && RULES[sheet].title ? ' («' + RULES[sheet].title(r) + '»)' : '';
  /* удаление или повторное закрытие задачи Насти кабинет сразу шлёт ей в Телеграм (server.js taskNote) */
  const nastya = (op, r, body) => op.sheet === 'Задачи' && nameKey(r['исполнитель']) === 'настя' &&
    (body.op === 'delete' || (body.row && body.row['сделано'] === 'да'));
  [...last.ops].reverse().forEach(op => {
    const r = find(op);
    if (op.op === 'add') {
      if (!r) return;
      if (touched(r, op.row)) { problems.push(op.sheet + who(op.sheet, r) + ': строку уже правили после записи — не удаляю, проверь руками'); return; }
      const body = { op: 'delete', sheet: op.sheet, id: op.id };
      if (nastya(op, r, body) && !tg) { problems.push(op.sheet + who(op.sheet, r) + ': это задача Насти — удаление отправит ей сообщение в Телеграм. Удалить с сообщением: undo --yes --telegram (только с согласия Артура)'); return; }
      steps.push({ desc: 'удалить новую строку ' + op.sheet + who(op.sheet, r) +
        (op.sheet === 'Счета' && r['отправлен'] ? ' (сообщения в чате счетов останутся — удали их там)' : ''), body });
      work[op.sheet] = work[op.sheet].filter(x => x !== r);
    } else {
      if (!r) { problems.push(op.sheet + ' ' + op.id + ': строки уже нет'); return; }
      if (touched(r, op.row)) { problems.push(op.sheet + who(op.sheet, r) + ': поля уже правили после записи — не возвращаю, проверь руками'); return; }
      const body = { op: 'update', sheet: op.sheet, id: op.id, row: op.before };
      if (nastya(op, r, body) && !tg) { problems.push(op.sheet + who(op.sheet, r) + ': возврат закроет задачу Насти и отправит ей сообщение. С сообщением: undo --yes --telegram'); return; }
      steps.push({ desc: 'вернуть ' + op.sheet + who(op.sheet, r) + ': ' + Object.entries(op.before).map(([k, v]) => k + '=«' + v + '»').join(', '), body });
      Object.assign(r, op.before);
    }
  });
  console.log('Отмена записи от ' + when(last.ts) + (last.note ? ' («' + last.note + '»)' : '') + ':');
  steps.forEach(s => console.log('  ' + s.desc));
  problems.forEach(p => console.log('  ! ' + p));
  if (!yes) { console.log('\nЧтобы выполнить: node kab.mjs undo --yes'); return; }
  if (!steps.length) { console.log('\nНичего не отменил — запись осталась в журнале как неотменённая.'); process.exitCode = 1; return; }
  const bk = backup();
  console.log('Копия базы: ' + bk);
  for (const s of steps) await api(cfg, s.body);
  journal({ ts: new Date().toISOString(), undo: last.ts, steps: steps.length, problems });
  console.log('Отменено: ' + steps.length + (problems.length ? ', не тронуто: ' + problems.length : '') + '.');
}

/* ——— счета: как мастер на странице ——— */

function billOpts(p) {
  return { today: todayMinsk(), kind: p.kind, ym: p.ym, from: p.from, to: p.to, fmt: p.fmt || 'all', unit: p.unit || 'period' };
}
function billParams() {
  const month = arg('--month'), from = arg('--from'), to = arg('--to');
  const fmt = arg('--fmt') || 'all', unit = arg('--unit') || 'period';
  if (!['all', 'group', 'pair', 'ind'].includes(fmt)) fail('--fmt: all | group | pair | ind');
  if (!['period', 'one'].includes(unit)) fail('--unit: period | one');
  if (from || to) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '') || from > to) fail('--from и --to — даты ГГГГ-ММ-ДД, from ≤ to');
    return { kind: 'range', from, to, fmt, unit };
  }
  if (month && !/^\d{4}-\d{2}$/.test(month)) fail('--month ГГГГ-ММ');
  return { kind: 'month', ym: month || '', fmt, unit };
}
/* Черновики из файла поверх свежих данных: pick и edit Артура, всё остальное — как посчитала бы страница */
function billBuild(file, data) {
  let f;
  try { f = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { fail('Файл счетов не читается: ' + e.message); }
  const B = makeBills(data, billOpts(f.params || {}));
  const per = B.period();
  const cands = B.billCands(per);
  const errors = [], warnings = [], ready = [], skipped = [];
  const byDir = new Map((f.drafts || []).map(d => [String(d.dir), d]));
  byDir.forEach((d, dir) => { if (!cands.some(c => String(c.d.id) === dir)) errors.push('направления ' + dir + ' (' + (d['ученик'] || '?') + ') больше нет в списке кандидатов'); });
  /* на странице месяц выбирается из окна «прошлый … +3» (billPick) — за его пределами это скорее опечатка */
  if (per.kind === 'month') {
    const cur = todayMinsk().slice(0, 7);
    const ok = [-1, 0, 1, 2, 3].map(k => ymAdd(cur, k));
    if (!ok.includes(per.ym)) warnings.push('месяц ' + per.ym + ' на странице выбрать нельзя (только ' + ok[0] + ' … ' + ok[4] + ') — не опечатка ли?');
  }
  cands.forEach(c => {
    const saved = byDir.get(String(c.d.id));
    const pick = saved ? saved.pick === true : false;
    if (!pick) return;
    const x = B.makeDraft(c, per);
    const errs = [];
    B.applyEdit(x, saved.edit, errs);
    const who = x['ученик'] + ', ' + x['предмет'];
    errs.forEach(e => errors.push(who + ': ' + e));
    if (c.off) warnings.push(who + ': на странице этот ученик без галочки (' + (c.r['окончание'] ? 'окончание ' + c.r['окончание'] : 'не учится в этот период') + ')');
    x.warn.forEach(w => warnings.push(who + ': ' + w));
    if (x.hint) warnings.push(who + ': подсказка — ' + x.hint.text + ' Подставить: "edit": {"full": "hint"}');
    if (x.disc.grpOnly && !B.isFirstBill(x['ученик'], per)) warnings.push(who + ': 50% стоит, хотя это не первый абонемент');
    const dup = B.dupOf(x);
    if (dup.length) warnings.push(who + ': за этот период уже есть счёт (' + dup.map(b => b['статус'] + ', ' + b['сумма']).join('; ') + ') — страница этого не ловит, не повтор ли?');
    if (x.sum > 0) ready.push(x); else skipped.push(who + ': сумма 0 — страница такой счёт не пишет и не отправляет');
  });
  return { f, B, per, cands, ready, errors, warnings, skipped };
}
function billCard(res) {
  const out = [];
  const p = res.per;
  out.push('Счета за ' + (p.kind === 'month' ? p.ym : p.from + ' — ' + p.to) + ': к отправке ' + res.ready.length + ', сумма ' +
           rub(res.ready.reduce((a, x) => a + x.sum, 0)));
  res.ready.forEach((x, i) => {
    out.push('', '── ' + (i + 1) + '. ' + x['ученик'] + ' · ' + x['предмет'] + ' · ' + x['формат'] + ' · занятий ' + x.n +
             (x.price ? ' · цена ' + x.price : '') + ' · полная ' + x.full + (x.disc.k ? ' · ' + x.disc.name : '') + ' · к оплате ' + x.sum);
    out.push('   Тебе в чат счетов:');
    res.B.billHead(res.B.row(x, '')).split('\n').forEach(l => out.push('     ' + l));
    out.push('   Текст для родителя:');
    x.text.split('\n').forEach(l => out.push('     ' + l));
  });
  if (res.skipped.length) out.push('', 'Не уйдут:', ...res.skipped.map(s => '  – ' + s));
  if (res.warnings.length) out.push('', 'Обрати внимание:', ...res.warnings.map(w => '  • ' + w));
  if (res.errors.length) out.push('', 'ОШИБКИ — отправлять нельзя:', ...res.errors.map(e => '  ✗ ' + e));
  return out.join('\n');
}
async function cmdBills(sub, file) {
  const cfg = config();
  const data = await loadData(cfg);
  if (sub === 'draft') {
    const params = billParams();
    const out = arg('--out');
    if (!out) fail('Куда записать черновики: --out файл.json (во временной папке)');
    const B = makeBills(data, billOpts(params));
    const per = B.period();
    params.ym = per.ym || params.ym; params.from = per.from; params.to = per.to;
    const cands = B.billCands(per);
    const drafts = cands.map(c => {
      const x = B.makeDraft(c, per);
      return { dir: String(c.d.id), 'ученик': x['ученик'], 'предмет': x['предмет'], 'формат': x['формат'], pick: !c.off,
               auto: { n: x.n, price: x.price, full: x.full, disc: x.disc.name, sum: x.sum, off: c.off, warn: x.warn, hint: x.hint && x.hint.text }, edit: {} };
    });
    fs.writeFileSync(out, JSON.stringify({ params, drafts }, null, 1), 'utf8');
    console.log('Период: ' + (per.kind === 'month' ? per.ym + ' (' + per.from + ' — ' + per.to + ')' : per.from + ' — ' + per.to) +
                ', формат: ' + params.fmt + (params.unit === 'one' ? ', одно занятие' : ''));
    console.log('✓ | ученик | предмет | формат | занятий | цена | полная | скидка | к оплате | замечания');
    drafts.forEach(d => console.log((d.pick ? '✓' : '·') + ' | ' + d['ученик'] + ' | ' + d['предмет'] + ' | ' + d['формат'] + ' | ' + d.auto.n + ' | ' +
      (d.auto.price || '') + ' | ' + d.auto.full + ' | ' + (d.auto.disc === 'без скидки' ? '' : d.auto.disc) + ' | ' + d.auto.sum + ' | ' +
      [d.auto.off ? 'не учится в периоде' : '', ...d.auto.warn, d.auto.hint ? 'подсказка: ' + d.auto.hint : ''].filter(Boolean).join('; ')));
    console.log('— кандидатов: ' + drafts.length + ', отмечено: ' + drafts.filter(d => d.pick).length + '. Черновики: ' + out);
    console.log('Правки — в файле: "pick": true/false, "edit": {"n", "price", "full" (число или "hint"), "disc", "sum", "text"}. Дальше: bills check');
    return;
  }
  if (!file) fail('Укажи файл: node kab.mjs bills ' + (sub || 'check') + ' b.json');
  const res = billBuild(file, data);
  if (sub === 'check') {
    console.log(billCard(res));
    if (res.errors.length) { process.exitCode = 2; return; }
    if (!res.ready.length) { console.log('\nОтправлять нечего.'); return; }
    console.log('\nПроверка пройдена. Покажи карточку Артуру; отправка только после его «да».');
    return;
  }
  if (sub === 'send') {
    if (!flag('--yes')) fail('Отправка только с --yes и только после «да» Артура на карточку счетов.');
    if (res.errors.length) { console.log(billCard(res)); process.exitCode = 2; return; }
    if (!res.ready.length) { console.log('Отправлять нечего: ни одного счёта с суммой больше 0.'); return; }
    const nextId = idMaker(data);
    const rows = res.ready.map(x => res.B.row(x, nextId()));
    const bk = backup();
    console.log('Копия базы: ' + bk);
    const done = [], sentAll = [], errs = [];
    /* сервер отправляет не больше 60 счетов за раз (server.js tgBatch) — шлём пачками */
    for (let i = 0; i < rows.length; i += 60) {
      const part = rows.slice(i, i + 60);
      const B2 = makeBills((await loadData(cfg)), billOpts(res.f.params));
      const body = { op: 'bills', sheet: 'Счета', rows: part,
                     items: part.map(b => ({ id: b.id, messages: [B2.billHead(b), b['текст']] })),
                     mark: { sheet: 'Счета', field: 'отправлен', value: todayMinsk() } };
      let r;
      try {
        const resp = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ action: 'admin', k: cfg.key }, body)), signal: AbortSignal.timeout(120000) });
        r = await resp.json();
      } catch (e) { errs.push('кабинет не ответил: ' + e.message); break; }
      if (r.added) part.forEach(b => { const row = Object.assign({}, b); delete row.id; done.push({ op: 'add', sheet: 'Счета', id: b.id, row }); });
      (r.sent || []).forEach(id => sentAll.push(id));
      if (!r.ok) { errs.push(r.error || 'ошибка'); if (!r.added) break; }
    }
    if (done.length) journal({ ts: new Date().toISOString(), note: 'счета за ' + (res.per.kind === 'month' ? res.per.ym : res.per.from + '—' + res.per.to), ops: done, backup: bk });
    console.log('Записано счетов: ' + done.length + ' из ' + rows.length + '; ушло в чат счетов: ' + sentAll.length + '.');
    if (errs.length) {
      console.log('Проблемы: ' + errs.join('; '));
      console.log('Неотправленные видны на странице как «не отправлен» — там есть кнопка «в телеграм ещё раз».');
      process.exitCode = 3;
    }
    return;
  }
  fail('bills draft | check | send');
}

/* ——— лиды ——— */
async function cmdLead(q) {
  if (!q) fail('Кого искать? node kab.mjs lead "@ник" или имя');
  const d = await loadData(config());
  if (!d['Лиды']) fail('Кабинет старой версии — лидов в нём нет.');
  const k = nameKey(q).replace(/^@/, '');
  const hits = d['Лиды'].filter(l => [l['ник'], l['имя'], l['ребёнок']].some(v => nameKey(v).replace(/^@/, '').includes(k)));
  if (!hits.length) { console.log('Лида «' + q + '» нет. Всего лидов: ' + d['Лиды'].length); return; }
  hits.slice(0, 10).forEach(l => {
    console.log('\n■ ' + SHEETS['Лиды'].filter(c => c !== 'заметка' && l[c]).map(c => c + '=' + l[c]).join('  '));
    if (l['заметка']) console.log('    заметка: ' + String(l['заметка']).slice(0, 400).replace(/\n/g, ' ⏎ ') + (String(l['заметка']).length > 400 ? '…' : ''));
    (d['Ответы'] || []).filter(x => String(x['лид']) === String(l.id))
      .forEach(x => console.log('    ответ: ' + x['написал'] + ' → ' + x['ответили'] + ' = ' + x['минуты'] + ' мин (id ' + x.id + ')'));
  });
  if (hits.length > 10) console.log('\n… и ещё ' + (hits.length - 10) + ' — уточни запрос');
}
async function cmdLeadMetrics() {
  const d = await loadData(config());
  if (!d['Лиды']) fail('Кабинет старой версии — лидов в нём нет.');
  const month = arg('--month'), from = arg('--from'), to = arg('--to');
  let span = null;
  if (month) { if (!/^\d{4}-\d{2}$/.test(month)) fail('--month ГГГГ-ММ'); span = monthSpan(month); }
  else if (from || to) span = [from || '0000-01-01', to || '9999-12-31'];
  console.log(leadMetrics(d, span));
}

function cmdLog() {
  const all = journalEntries().slice(-10);
  if (!all.length) { console.log('Журнал пуст.'); return; }
  all.forEach(e => console.log(e.undo ? when(e.ts) + '  отмена записи от ' + when(e.undo)
                                      : when(e.ts) + '  ' + (e.note || 'без описания') + ' — ' + e.ops.length + ' стр.' + (e.partial ? ' (оборвалась)' : '')));
}

function plural(n, a, b, c) { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; }
/* Выход без process.exit: на Windows он роняет Node, пока закрываются соединения fetch
   («Assertion failed … async.c»). Бросаем Abort, код выхода ставим через exitCode. */
class Abort extends Error {}
function fail(msg) { console.log(msg); process.exitCode = 1; throw new Abort(msg); }

const [cmd, ...rest] = process.argv.slice(2);
const flag = f => rest.includes(f);
const arg = f => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : undefined; };
const VALUED = ['--q', '--month', '--from', '--to', '--fmt', '--unit', '--out'];
const pos = rest.filter((x, i) => !x.startsWith('--') && !(i > 0 && VALUED.includes(rest[i - 1])));
const run = {
  status: () => cmdStatus(),
  show: () => cmdShow(pos[0], arg('--q')),
  pupil: () => cmdPupil(pos.join(' ')),
  bills: () => cmdBills(pos[0], pos[1]),
  lead: () => cmdLead(pos.join(' ')),
  'leads-metrics': () => cmdLeadMetrics(),
  check: () => cmdCheck(pos[0]),
  apply: () => cmdApply(pos[0], flag('--yes')),
  undo: () => cmdUndo(flag('--yes'), flag('--telegram')),
  log: () => cmdLog(),
}[cmd];
Promise.resolve().then(() => {
  if (!run) fail('Команды: status | show <лист> [--q текст] | pupil <имя> | check plan.json | apply plan.json --yes | undo [--yes] [--telegram] | log | bills draft|check|send | lead <имя> | leads-metrics');
  return run();
}).catch(e => {
  if (e instanceof Abort) return;
  console.log('Ошибка: ' + (e.stack || e.message || e));
  process.exitCode = 1;
});
