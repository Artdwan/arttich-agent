/*
 * Метрики лидов — те же, что вкладка «Воронка» страницы (admin.html: leadMetrics, inPeriod, reached).
 * Меняешь счёт на странице — меняй здесь, иначе /funnel и страница разойдутся.
 */
const KEYS = ['директ', 'запрос', 'цена', 'записан', 'пробное', 'оплатил'];
const NAMES = ['Написали в Директ', 'Назвали предмет и класс', 'Получили цену', 'Записались на пробное', 'Пришли на пробное', 'Оплатили'];
const TARGETS = [{ a: 0, b: 1, t: 75 }, { a: 1, b: 2, t: 90 }, { a: 2, b: 3, t: null }, { a: 3, b: 4, t: 80 }, { a: 4, b: 5, t: 40 }];
const Q_BOOK = 30, REPLY_TARGET = 15;
const s = v => (v === undefined || v === null) ? '' : String(v);
const dayOf = v => s(v).slice(0, 10);
const idx = k => KEYS.indexOf(s(k).trim());
const pct = (a, b) => b ? Math.round(a / b * 100) : null;
const r2 = n => Math.round(n * 100) / 100;
const money = n => n === null || n === undefined || isNaN(n) ? 'нет данных' : r2(n) + ' BYN';
function median(a) { if (!a.length) return null; const x = a.slice().sort((p, q) => p - q), h = Math.floor(x.length / 2); return x.length % 2 ? x[h] : (x[h - 1] + x[h]) / 2; }
function dur(m) { if (m === null || isNaN(m)) return '—'; if (m < 60) return m + ' мин'; if (m < 1440) return Math.round(m / 6) / 10 + ' ч'; return Math.round(m / 144) / 10 + ' дн'; }

export function leadMetrics(D, span) {           // span: null (всё время) или [from, to]
  const inSpan = v => { if (!span) return true; const d = dayOf(v); return !!d && d >= span[0] && d <= span[1]; };
  const colOf = l => { const st = s(l['статус']).trim(); if (st === 'архив') return 'архив'; const i = idx(st); return i >= 0 ? KEYS[i] : KEYS[0]; };
  const peak = l => Math.max(idx(l['этап']), idx(l['статус']), 0);
  const inPeriod = l => {
    if (!span) return true;
    const ds = ['написал', 'последнее', 'пробное', 'оплатил_дата', 'дата'].map(k => l[k]).filter(x => dayOf(x));
    return !ds.length || ds.some(inSpan);
  };
  const L = D['Лиды'] || [];
  const base = L.filter(inPeriod);
  const reached = (i, b) => (b || base).filter(l => peak(l) >= i).length;
  const out = [];
  const paid = L.filter(l => l['оплатил_дата'] && inSpan(l['оплатил_дата']));
  const revenue = paid.reduce((a, l) => a + (parseFloat(s(l['оплатил_сумма']).replace(',', '.')) || 0), 0);
  const trials = L.filter(l => l['пробное'] && inSpan(l['пробное']));
  const fresh = L.filter(l => l['написал'] ? inSpan(l['написал']) : !span).length;
  out.push('Период: ' + (span ? span[0] + ' — ' + span[1] : 'всё время'));
  out.push('Лидов в периоде: ' + base.length + ' (написали впервые: ' + fresh + ')');
  out.push('Пробные: ' + trials.length + ', прошло ' + trials.filter(l => l['пробное_итог'] === 'состоялось').length +
           ', не пришли ' + trials.filter(l => l['пробное_итог'] === 'не пришёл').length);
  out.push('Оплатили: ' + paid.length + ', первые оплаты ' + r2(revenue) + ' BYN');
  out.push('', 'Воронка: ' + KEYS.map((k, i) => reached(i)).join(' / '));
  const conv = (a, b, t, label) => {
    const ra = reached(a), rb = reached(b), v = pct(rb, ra);
    out.push('  ' + (label || NAMES[a] + ' → ' + NAMES[b]) + ': ' + rb + ' из ' + ra + ' = ' + (v === null ? '—' : v + '%') +
             (t === null ? '' : ' (цель ' + t + '%' + (v !== null && v < t ? ', НИЖЕ' : '') + ')'));
  };
  TARGETS.forEach(x => conv(x.a, x.b, x.t));
  conv(1, 3, Q_BOOK, 'Назвали класс → записались (сквозная)');
  const reps = (D['Ответы'] || []).filter(x => inSpan(x['написал'])).map(x => {
    const m = parseFloat(x['минуты']); return isNaN(m) ? Math.round((Date.parse(x['ответили']) - Date.parse(x['написал'])) / 60000) : m;
  }).filter(m => !isNaN(m) && m >= 0);
  out.push('');
  if (!reps.length) out.push('Скорость ответа: нет замеров за период');
  else {
    const med = median(reps);
    out.push('Скорость ответа: замеров ' + reps.length + ', медиана ' + dur(Math.round(med)) + ' (цель ≤ ' + REPLY_TARGET + ' мин), максимум ' +
             dur(Math.max(...reps)) + ', ≤15 мин ' + pct(reps.filter(m => m <= 15).length, reps.length) + '%, дольше 2 ч ' +
             pct(reps.filter(m => m > 120).length, reps.length) + '%');
    const early = (D['Ответы'] || []).filter(x => inSpan(x['написал']) && s(x['написал']).slice(11, 13) < '10').length;
    if (early) out.push('  из них написали до 10:00: ' + early);
  }
  const adByn = r => {
    const b = parseFloat(s(r['сумма_byn']).replace(',', '.')); if (!isNaN(b)) return b;
    const x = parseFloat(s(r['сумма']).replace(',', '.')); if (isNaN(x)) return null;
    const c = s(r['валюта'] || 'BYN').trim().toUpperCase(); if (c === 'BYN' || c === '') return x;
    const k = parseFloat(s(r['курс']).replace(',', '.')); return isNaN(k) ? null : x * k;
  };
  const ads = (D['Реклама'] || []).filter(r => !s(r['по']).trim() && inSpan(r['дата']));
  out.push('');
  let spend = null;
  if (!ads.length) out.push('Реклама: нет расхода по дням за период');
  else {
    spend = ads.reduce((a, r) => a + (adByn(r) ?? 0), 0);
    const noRate = ads.filter(r => adByn(r) === null).length;
    const shows = ads.reduce((a, r) => a + (parseFloat(r['показы']) || 0), 0), clicks = ads.reduce((a, r) => a + (parseFloat(r['клики']) || 0), 0);
    const dq = reached(1), db = reached(3);
    out.push('Реклама: расход ' + money(spend) + ' за ' + ads.length + ' дн.' + (noRate ? ' (без курса: ' + noRate + ' — не посчитаны)' : ''));
    out.push('  цена лида ' + (base.length ? money(spend / base.length) : 'нет данных') + ', цена квал. лида ' + (dq ? money(spend / dq) : 'нет данных') +
             ', цена записи ' + (db ? money(spend / db) : 'нет данных') + ', CAC ' + (paid.length ? money(spend / paid.length) : 'нет данных'));
    out.push('  ROAS (первые оплаты) ' + (spend ? r2(revenue / spend) + '×' : 'нет данных') + ', CPM ' + (shows ? money(spend / shows * 1000) : 'нет данных') +
             ', CTR ' + (clicks && shows ? r2(clicks / shows * 100) + '%' : 'нет данных'));
  }
  const seg = l => { const m = s(l['класс']).match(/\d+/); const n = m ? Number(m[0]) : 0;
    return n >= 5 && n <= 7 ? '5–7' : n >= 8 && n <= 10 ? '8–10' : n === 11 ? '11' : 'не назвали'; };
  out.push('', 'По классам (лидов / записались / оплатили' + (spend !== null ? ' / цена записи' : '') + '):');
  ['5–7', '8–10', '11', 'не назвали'].forEach(g => {
    const rows = base.filter(l => seg(l) === g); if (!rows.length) return;
    const bk = reached(3, rows), share = spend !== null && base.length ? spend / base.length * rows.length : null;
    out.push('  ' + g + ': ' + rows.length + ' / ' + bk + ' / ' + reached(5, rows) + (share !== null ? ' / ' + (bk ? money(share / bk) : '—') : ''));
  });
  const arch = base.filter(l => colOf(l) === 'архив');
  if (arch.length) {
    const by = {}; arch.forEach(l => { const k = s(l['причина']) || 'не указана'; by[k] = (by[k] || 0) + 1; });
    out.push('', 'Почему уходят: ' + Object.keys(by).sort((a, b) => by[b] - by[a]).map(k => k + ' ' + by[k]).join(', '));
  }
  return out.join('\n');
}
