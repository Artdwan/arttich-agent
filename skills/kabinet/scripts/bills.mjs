/*
 * Счета — точная копия мастера счетов страницы (public/admin.html, «счета», ~3456-3960).
 * Функции перенесены почти дословно: суммы, число занятий и тексты должны совпадать
 * со страницей байт в байт. Меняешь что-то в мастере на странице — меняй и здесь.
 * Календарь мастер не использует: занятия считаются по дням недели за период.
 */
/* сравнение имён — ровно как на странице (1651, 1655), без чистки невидимых символов, как в rules.mjs:
   иначе имя с невидимым символом из мессенджера разведёт списки кандидатов со страницей */
const nameKey = v => String(v === undefined || v === null ? '' : v).toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const baseName = v => nameKey(String(v === undefined || v === null ? '' : v).replace(/\s*\([^)]*\)\s*$/, ''));

const TZ = 'Europe/Minsk';
const WCODES = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
export const PAY_DISC = [                                                        // 2167
  { name: 'без скидки', k: 0, note: '', grpOnly: false },
  { name: '50% — первый абонемент', k: 0.5, note: 'скидка 50%, первый абонемент', grpOnly: true },
  { name: '30% — 3 и более абонементов', k: 0.3, note: 'скидка 30%, три и более абонементов', grpOnly: false },
  { name: '20% — за соблюдение правил', k: 0.2, note: 'скидка 20% за соблюдение правил', grpOnly: false }
];
const PAY_REQ = 'Реквизиты для оплаты:\n\nОплата через ЕРИП\nБанки НКФО\nАльфабанк\n' +   // 3465
                'Пополнение по номеру:\n+375333054763';
const DISC_CLIENT = {                                                            // 3468
  '50% — первый абонемент': 'скидка 50% на первый абонемент',
  '30% — 3 и более абонементов': 'скидка 30% при оплате трёх и более абонементов',
  '20% — за соблюдение правил': 'скидка 20% за соблюдение правил'
};
const CONTACTS = [                                                               // 1827
  { k: 'discord', name: 'Дискорд ученика' }, { k: 'телеграм', name: 'Телеграм ученика' },
  { k: 'телефон', name: 'Телефон ученика' }, { k: 'инстаграм', name: 'Инстаграм ученика' },
  { k: 'род_телеграм', name: 'Телеграм родителя' }, { k: 'род_телефон', name: 'Телефон родителя' },
  { k: 'род_инстаграм', name: 'Инстаграм родителя' }
];

const str = v => String(v === undefined || v === null ? '' : v);
export function num(v) { return parseFloat(str(v).replace(',', '.')) || 0; }     // 3478
export function r2(n) { return Math.round(n * 100) / 100; }
export function rub(n) { n = r2(n); return (n % 1 ? n.toFixed(2).replace('.', ',') : String(n)) + 'р'; }
function strike(t) { return String(t).split('').map(ch => ch + '̶').join(''); }
function cap(t) { t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
export function ymAdd(ym, k) {
  let y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1 + k;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return y + '-' + pad2(m + 1);
}
export function monthSpan(ym) {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [ym + '-01', ym + '-' + pad2(last)];
}
function dayUTC(iso) { return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))); }
function parseDays(s) {                                                          // 2021
  const out = [];
  str(s).split(/[,;]/).forEach(part => {
    const m = String(part).trim().match(/^(пн|вт|ср|чт|пт|сб|вс)(?:\s+(\d{1,2}[:.]\d{2}))?$/i);
    if (!m) return;
    const d = m[1].toLowerCase();
    if (out.some(x => x.d === d)) return;
    out.push({ d, t: (m[2] || '').replace('.', ':') });
  });
  out.sort((a, b) => WCODES.indexOf(a.d) - WCODES.indexOf(b.d));
  return out;
}
export function lessonsIn(days, from, to) {                                      // 3506
  const set = parseDays(days).map(x => x.d);
  if (!set.length || !from || !to || from > to) return 0;
  let n = 0;
  for (let t = dayUTC(from), end = dayUTC(to); t <= end; t += 86400000) {
    if (set.indexOf(WCODES[(new Date(t).getUTCDay() + 6) % 7]) >= 0) n++;
  }
  return n;
}
function fmtShort(iso) {                                                         // 360
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ }).replace(' г.', '');
}
function dmText(iso) { return fmtShort(iso).replace(/\s\d{4}$/, ''); }
function monthGen(ym) {
  return ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа',
          'сентября', 'октября', 'ноября', 'декабря'][Number(String(ym).slice(5, 7)) - 1] || ym;
}
function monthName(ym) {                                                         // 3344
  const names = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  return names[parseInt(String(ym).slice(5, 7), 10) - 1] || ym;
}
function plural(n, one, few, many) {                                             // 3338
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}
function rangeText(a, b) {
  if (a.slice(0, 4) === b.slice(0, 4)) return dmText(a) + ' - ' + fmtShort(b);
  return fmtShort(a) + ' - ' + fmtShort(b);
}

/* ——— всё, что читает данные, получает их явно ——— */
export function makeBills(DATA, opts) {
  const today = opts.today;
  const pupilByName = name => { const k = nameKey(name); return DATA['Ученики'].filter(x => nameKey(x['ученик']) === k)[0] || null; };
  const groupByName = name => {
    name = str(name).trim();
    if (!name) return null;
    return DATA['Группы'].filter(x => str(x['название']).trim() === name)[0] || null;
  };
  const grpFmt = g => { const f = str(g['формат']).trim(); return f === 'пара' || f === 'индивидуально' ? f : 'группа'; };
  const isInd = d => str(d['формат']).trim() === 'индивидуально';
  const isPair = d => str(d['формат']).trim() === 'пара';
  const perLesson = d => isInd(d) || isPair(d);
  const dirMonth = d => { const a = str(d['абонемент']).trim(); if (a) return a; const g = groupByName(d['группа']); return g ? str(g['абонемент']).trim() : ''; };
  const dirDays = d => { const own = str(d['дни']).trim(); if (own) return own; const g = groupByName(d['группа']); return g ? str(g['дни']).trim() : ''; };
  const dirLessonPrice = d => {
    const c = str(d['цена_занятия']).trim();
    if (c) return c;
    const g = groupByName(d['группа']);
    if (g && grpFmt(g) === str(d['формат']).trim()) return str(g['абонемент']).trim();
    return '';
  };
  const orphanPays = r => {                                                      // 1701
    const names = {};
    DATA['Ученики'].forEach(x => { names[nameKey(x['ученик'])] = true; });
    const b = baseName(r['ученик']);
    return DATA['Оплаты'].filter(o => { const n = str(o['ученик']); return n.trim() && !names[nameKey(n)] && baseName(n) === b; });
  };
  const isFirstBill = (name, per) => {                                           // 3537
    const k = nameKey(name);
    const r = pupilByName(name);
    const st = r ? str(r['старт']).trim() : '';
    if (!st || !per || !per.from || st < ymAdd(per.from.slice(0, 7), -1) + '-01') return false;
    if (r && orphanPays(r).length) return false;
    const paid = DATA['Оплаты'].some(o => nameKey(o['ученик']) === k);
    const billed = DATA['Счета'].some(b => nameKey(b['ученик']) === k && String(b['статус']) === 'оплачен');
    return !paid && !billed;
  };
  const period = () => {
    if (opts.kind === 'range') return { kind: 'range', from: opts.from, to: opts.to };
    const ym = opts.ym || ymAdd(today.slice(0, 7), 1);
    const sp = monthSpan(ym);
    return { kind: 'month', ym, from: sp[0], to: sp[1] };
  };
  const fmtMatch = d => {
    const fm = str(d['формат']).trim();
    if (opts.fmt === 'group') return fm === 'группа';
    if (opts.fmt === 'pair') return fm === 'пара';
    if (opts.fmt === 'ind') return fm === 'индивидуально';
    return true;
  };
  const billCands = per => {                                                     // 3562
    const out = [];
    DATA['Направления'].forEach(d => {
      if (!fmtMatch(d)) return;
      const r = pupilByName(d['ученик']);
      if (!r) return;
      const st = str(r['старт']).trim(), en = str(r['окончание']).trim();
      const off = (per.from && en && en < per.from) || (per.to && st && st > per.to) || (str(r['статус']).trim() === 'ушёл' && !en);
      out.push({ d, r, off: !!off });
    });
    out.sort((a, b) => String(a.r['ученик']).localeCompare(String(b.r['ученик']), 'ru') ||
                       String(a.d['предмет']).localeCompare(String(b.d['предмет']), 'ru'));
    return out;
  };
  const makeDraft = (c, per) => {                                                // 3585
    const d = c.d, r = c.r, pl = perLesson(d);
    const st = str(r['старт']).trim(), en = str(r['окончание']).trim();
    const from = per.from, to = per.to;
    const a = st && st > from ? st : from, b = en && en < to ? en : to;
    const days = dirDays(d);
    const one = pl && opts.unit === 'one';
    const n = one ? 1 : lessonsIn(days, a, b);
    const price = pl ? num(dirLessonPrice(d)) : 0;
    const x = { dir: d.id, 'ученик': r['ученик'], 'предмет': d['предмет'], 'формат': d['формат'], 'группа': d['группа'] || '',
                per, pl, one, n, price, full: 0, disc: PAY_DISC[0], sum: 0, warn: [], hint: null, text: '', off: c.off };
    if (pl) {
      if (!price) x.warn.push('не указана цена занятия');
      if (!one && !days) x.warn.push('не указаны дни занятий — впиши число занятий');
      x.full = r2(price * n);
    } else {
      const ab = num(dirMonth(d));
      const mDays = dirDays(d);
      if (!ab) x.warn.push('не указан абонемент');
      if (per.kind === 'month') {
        x.full = ab;
        const inMonth = lessonsIn(mDays, from, to);
        if (st && st > from && st <= to && inMonth) {
          const left = lessonsIn(mDays, st, to);
          x.hint = { sum: r2(ab * left / inMonth),
                     text: 'старт ' + dmText(st) + ': по расписанию ' + left + ' из ' + inMonth + ' занятий — ' + rub(ab * left / inMonth) +
                           '. По правилу первый абонемент — остаток месяца плюс весь следующий: для этого выбери свой период.' };
        }
      } else {
        x.warn.push('свой период — впиши сумму');
        if (ab && mDays && from && to && from <= to) {
          let total = 0; const parts = [];
          for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ym = ymAdd(ym, 1)) {
            const sp = monthSpan(ym);
            const all = lessonsIn(mDays, sp[0], sp[1]);
            const part = lessonsIn(mDays, a > sp[0] ? a : sp[0], b < sp[1] ? b : sp[1]);
            if (!all || !part) continue;
            total += ab * part / all;
            parts.push(part === all ? 'весь ' + monthName(ym) + ' ' + rub(ab)
                                    : part + ' из ' + all + ' занятий ' + monthGen(ym) + ' ' + rub(ab * part / all));
          }
          if (parts.length) x.hint = { sum: r2(total), text: 'по расписанию: ' + parts.join(' + ') + ' = ' + rub(total) };
        }
      }
      if (isFirstBill(r['ученик'], per)) x.disc = PAY_DISC[1];
      else if (orphanPays(r).length) x.warn.push('есть непривязанные оплаты на похожее имя — скидку 50% не ставлю, проверь в карточке');
    }
    x.sum = r2(x.full * (1 - x.disc.k));
    x.text = billText(x);
    return x;
  };
  const billWhat = x => {                                                        // 3645
    let when;
    if (x.one) when = '1 занятие';
    else if (x.per.kind === 'month') when = monthName(x.per.ym) + ' ' + x.per.ym.slice(0, 4);
    else when = (x.per.from && x.per.to) ? rangeText(x.per.from, x.per.to) : '';
    let t = cap(x['предмет']) + (when ? ', ' + when : '');
    if (x.pl && !x.one && x.n) t += ' - ' + x.n + ' ' + plural(x.n, 'занятие', 'занятия', 'занятий') + ' по ' + rub(x.price);
    return t;
  };
  const billText = x => {                                                        // 3655
    let line = 'К оплате: ' + rub(x.sum);
    if (x.disc.k && x.full > x.sum) line += ' ' + strike(rub(x.full)) + ' (' + (DISC_CLIENT[x.disc.name] || x.disc.note) + ')';
    return PAY_REQ + '\n\n' + billWhat(x) + '\n' + line;
  };
  const billHead = b => {                                                        // 3662
    const r = pupilByName(b['ученик']) || {};
    const out = ['Счёт: ' + b['ученик'] + (r['класс'] ? ', ' + r['класс'] + ' класс' : '')];
    if (r['родитель']) out.push('Родитель: ' + r['родитель']);
    CONTACTS.forEach(c => {
      let v = c.k === 'discord' ? str(r[c.k]).trim() : r[c.k];
      if (c.k === 'discord' && String(v).toLowerCase() === 'нет') v = '';
      v = str(v).trim();
      if (v) out.push(c.name + ': ' + v);
    });
    out.push('За что: ' + b['период'] + ' — ' + rub(num(b['сумма'])));
    out.push('Текст для родителя — следующим сообщением.');
    return out.join('\n');
  };
  /* правки черновика в порядке, в каком их применяет шаг 2 страницы (3860-3890) */
  const applyEdit = (x, e, errs) => {
    if (!e) return;
    if (e.n !== undefined) { x.n = Math.max(0, Math.round(num(e.n))); if (x.pl) x.full = r2(x.price * x.n); }
    if (e.price !== undefined) { if (!x.pl) errs.push('цена занятия правится только у пары и индивидуальных'); else { x.price = num(e.price); x.full = r2(x.price * x.n); } }
    if (e.full === 'hint') { if (!x.hint) errs.push('подсказки нет — «hint» подставить нечего'); else x.full = x.hint.sum; }
    else if (e.full !== undefined) x.full = num(e.full);
    if (e.disc !== undefined) {
      const dd = PAY_DISC.find(p => p.name === e.disc || (p.k && String(p.k * 100) === String(e.disc).replace('%', '')));
      if (!dd) errs.push('скидка «' + e.disc + '» — одна из: ' + PAY_DISC.map(p => p.name).join(', '));
      else if (dd.grpOnly && x.pl) errs.push('50% — только на групповой абонемент');
      else x.disc = dd;
    }
    x.sum = r2(x.full * (1 - x.disc.k));
    if (e.sum !== undefined) x.sum = num(e.sum);
    x.text = e.text !== undefined ? String(e.text) : billText(x);
  };
  const row = (x, id) => ({                                                     // 3934
    'id': id, 'создан': today, 'ученик': x['ученик'], 'предмет': x['предмет'], 'формат': x['формат'], 'направление': x.dir,
    'период_с': x.per.from || '', 'период_по': x.one ? '' : (x.per.to || ''), 'период': billWhat(x),
    'занятий': String(x.n), 'цена': x.price ? String(x.price) : '', 'полная': String(r2(x.full)),
    'скидка': x.disc.k ? x.disc.name : '', 'сумма': String(r2(x.sum)), 'статус': 'выставлен', 'оплата_id': '',
    'отправлен': '', 'текст': x.text
  });
  /* чего страница не проверяет: такой счёт уже есть */
  const dupOf = x => DATA['Счета'].filter(b => String(b['направление']) === String(x.dir) && b['статус'] !== 'отменён' &&
    str(b['период_с']) === (x.per.from || '') && str(b['период_по']) === (x.one ? '' : (x.per.to || '')));
  return { period, billCands, makeDraft, applyEdit, row, billHead, dupOf, isFirstBill };
}
