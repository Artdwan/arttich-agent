#!/usr/bin/env node
/*
 * Перенос лидов, ответов и расхода из /funnel (C:\Users\Artok\arttich\voronka\data) в кабинет.
 * Номера строк — «f-<id лида из funnel>», поэтому повторный запуск обновляет те же строки, а не плодит.
 *
 *   node import-funnel.mjs            что будет перенесено (ничего не пишет)
 *   node import-funnel.mjs --yes      копия базы → запись одной пачкой на лист
 *
 * Кабинет и база — как у kab.mjs: ARTTICH_DIR / ARTTICH_CONFIG / ARTTICH_DATA.
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const FUNNEL = process.env.FUNNEL_DIR || 'C:\\Users\\Artok\\arttich\\voronka';
const DIR = process.env.ARTTICH_DIR || 'C:\\arttich-kabinet';
const CFG_PATH = process.env.ARTTICH_CONFIG || path.join(DIR, 'config.json');
const DATA_DIR = process.env.ARTTICH_DATA || path.join(DIR, 'data');

const STAGE = { new: 'директ', qualified: 'запрос', priced: 'цена', trial_booked: 'записан', trial_held: 'пробное', paid: 'оплатил' };
const REASON = { no_reply_first: 'не ответили на первый вопрос', silent_after_schedule: 'молчат после расписания',
  silent_after_price: 'молчат после цены', thinking: 'подумаю', refused_price: 'дорого', refused_other: 'другое',
  no_product: 'нет продукта', other: 'другое', we_declined: 'мы отказали', archived_manually: 'другое',
  chose_competitor: 'ушёл к другим' };
const TRIAL = { scheduled: 'запланировано', held: 'состоялось', no_show: 'не пришёл', canceled: 'отменено', cancelled: 'отменено' };

const s = v => (v === undefined || v === null) ? '' : String(v);
const day = v => s(v).slice(0, 10);
const readJson = f => JSON.parse(fs.readFileSync(path.join(FUNNEL, 'data', f), 'utf8'));

function subjectOf(v) {
  const t = s(v).toLowerCase();
  if (!t) return { p: '', goal: '' };
  if (t === 'математика' || t === 'химия') return { p: t, goal: '' };
  if (/хим/.test(t)) return { p: 'химия', goal: s(v) };
  if (/мат|цт|цэ|профил|базов|алгебр|геометр/.test(t)) return { p: 'математика', goal: s(v) };
  return { p: 'другое', goal: s(v) };
}

function build() {
  const leadsFile = readJson('leads.json');
  const leads = Array.isArray(leadsFile) ? leadsFile : leadsFile.leads;
  const ads = readJson('adspend.json');
  const entries = Array.isArray(ads) ? ads : (ads.entries || []);
  const rows = { 'Лиды': [], 'Ответы': [], 'Реклама': [] };
  const warn = [];
  leads.forEach(l => {
    const id = 'f-' + l.id;
    const sub = subjectOf(l.subject);
    const pays = (l.payments || []).filter(p => p && p.at).sort((a, b) => s(a.at).localeCompare(s(b.at)));
    const first = pays[0] || (l.payment && l.payment.at ? l.payment : null);
    const tr = l.trial || null;
    let st = STAGE[l.stage] || 'директ';
    const status = l.status === 'lost' ? 'архив' : st;
    const turn = l.stage === 'paid' || l.status === 'won' ? '' :
                 l.awaiting === 'us' ? 'мы' : l.awaiting === 'lead' ? 'он' : l.awaiting === 'none' ? 'он' : 'мы';
    const note = [];
    if (s(l.notes).trim()) note.push(s(l.notes).trim());
    if (s(l.notes2).trim()) note.push(s(l.notes2).trim());
    if ((l.quotes || []).length) note.push('Цитаты:\n' + l.quotes.map(q => '— ' + q).join('\n'));
    if (l.invoice) note.push('Счёт: ' + [l.invoice.what, l.invoice.amountByn && l.invoice.amountByn + ' BYN', l.invoice.issuedAt && 'выставлен ' + l.invoice.issuedAt, l.invoice.dueAt && 'до ' + l.invoice.dueAt].filter(Boolean).join(', '));
    if (l.promise) note.push('Обещание: ' + [l.promise.what, l.promise.dueAt && 'до ' + l.promise.dueAt, l.promise.doneAt && 'выполнено ' + l.promise.doneAt].filter(Boolean).join(', '));
    if (l.enrollment && l.enrollment.group) note.push('Зачислен: ' + l.enrollment.group + (l.enrollment.startedAt ? ' с ' + l.enrollment.startedAt : ''));
    if ((l.slots || []).length) note.push('Предлагали слоты: ' + l.slots.join(', '));
    if (l.nextTouchAt) note.push('Следующее касание: ' + l.nextTouchAt + (l.nextTouchWhy ? ' — ' + l.nextTouchWhy : ''));
    if (tr && (tr.cancelReason || tr.note)) note.push('Пробное: ' + [tr.cancelReason, tr.note].filter(Boolean).join('; '));
    if (pays.length > 1) note.push('Оплаты: ' + pays.map(p => p.at + ' ' + p.amountByn + (p.forMonth ? ' за ' + p.forMonth : '')).join('; '));
    if (l.phone) note.push('Телефон: ' + l.phone);
    if (l.source) note.push('Откуда в /funnel: ' + l.source);
    const cohort = s(l.cohort);
    rows['Лиды'].push({
      id, 'дата': day(l.firstContactAt || l.lastMessageAt), 'ник': l.handle ? '@' + s(l.handle).replace(/^@/, '') : '',
      'имя': s(l.name), 'ребёнок': s(l.child), 'класс': s(l.grade), 'предмет': sub.p, 'цель': sub.goal,
      'статус': status, 'этап': st, 'ход': turn, 'обновлён': day(l.lastMessageAt || l.firstContactAt),
      'источник': /реклам/.test(cohort) ? 'реклама' : (/органик/.test(cohort) ? 'профиль' : 'другое'),
      'кампания': cohort, 'написал': s(l.firstContactAt), 'последнее': s(l.lastMessageAt),
      'причина': l.status === 'lost' ? (REASON[l.stopReason] || 'другое') : '',
      'пробное': tr ? s(tr.at) : '', 'пробное_итог': tr ? (TRIAL[tr.status] || '') : '',
      'разбор': tr && tr.debriefSent ? 'да' : '',
      'оплатил_дата': first ? day(first.at) : '', 'оплатил_сумма': first && first.amountByn != null ? String(first.amountByn) : '',
      'касания': (l.touches || []).join(', '), 'метки': (l.tags || []).join(', '), 'примерно': l.approx ? 'да' : '',
      'заметка': note.join('\n\n')
    });
    if (l.status === 'lost' && !REASON[l.stopReason]) warn.push(id + ': причина «' + l.stopReason + '» → «другое»');
    (l.replies || []).forEach((r, i) => {
      if (!r || !r.ourAt) return;
      rows['Ответы'].push({ id: id + '-' + (i + 1), 'лид': id, 'написал': s(r.leadAt || l.firstContactAt), 'ответили': s(r.ourAt),
                            'минуты': r.minutes != null ? String(r.minutes) : '' });
    });
  });
  entries.forEach((e, i) => {
    const d = e.date || e.from;
    rows['Реклама'].push({ id: 'f-ad-' + (e.date ? e.date : e.from + '_' + e.to) + '-' + i, 'дата': s(d), 'по': e.date ? '' : s(e.to),
      'кампания': s(e.campaign), 'сумма': s(e.amount), 'валюта': s(e.currency || 'BYN'), 'курс': s(e.rate),
      'сумма_byn': e.amountByn != null ? String(e.amountByn) : '', 'показы': s(e.impressions), 'охват': s(e.reach),
      'клики': s(e.clicks), 'диалоги': s(e.results),
      'заметка': [e.note, e.status, e.costPerResult != null && 'цена результата ' + e.costPerResult].filter(Boolean).join('; ') });
  });
  return { rows, warn };
}

function config() {
  const c = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  const host = s(c.host).trim();
  return { key: s(c.adminKey).trim(), url: 'http://' + (!host || host === '0.0.0.0' ? '127.0.0.1' : host) + ':' + (Number(c.port) || 8321) + '/api' };
}
function backup() {
  const dir = path.join(DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const m = new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Minsk' }).replace(/[-: ]/g, '').slice(0, 14);
  const file = path.join(dir, 'pered-perenosom-lidov-' + m + '.db');
  const db = new DatabaseSync(path.join(DATA_DIR, 'arttich.db'), { readOnly: true });
  try { db.exec("VACUUM INTO '" + file.replace(/'/g, "''") + "'"); } finally { db.close(); }
  return file;
}

const { rows, warn } = build();
const cfg = config();
const data = await fetch(cfg.url + '?action=data&k=' + encodeURIComponent(cfg.key)).then(r => r.json());
if (!data.ok) { console.log('Кабинет ответил: ' + data.error); process.exitCode = 1; }
else {
  const missing = Object.keys(rows).filter(n => !data.sheets[n]);
  if (missing.length) { console.log('Кабинет не знает листов: ' + missing.join(', ') + ' — нужна новая версия кабинета.'); process.exitCode = 1; }
  else {
    Object.keys(rows).forEach(n => {
      const have = new Set(data.sheets[n].map(r => String(r.id)));
      const upd = rows[n].filter(r => have.has(r.id)).length;
      console.log(n + ': ' + rows[n].length + ' строк (новых ' + (rows[n].length - upd) + ', обновить ' + upd + '; сейчас в кабинете ' + data.sheets[n].length + ')');
    });
    warn.forEach(w => console.log('  ! ' + w));
    if (!process.argv.includes('--yes')) console.log('\nЧтобы перенести: node import-funnel.mjs --yes');
    else {
      console.log('Копия базы: ' + backup());
      for (const n of Object.keys(rows)) {
        const r = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'admin', k: cfg.key, op: 'bulk', sheet: n, rows: rows[n] }) }).then(x => x.json());
        console.log(n + ': ' + (r.ok ? 'записано ' + r.ids.length : 'ОШИБКА ' + r.error));
        if (!r.ok) { process.exitCode = 1; break; }
      }
    }
  }
}
