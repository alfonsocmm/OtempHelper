'use strict';
// Utilidades comunes del proceso principal (sin dependencias de Electron, para poder probarlas con node:test).

const DAY = 86400000;

/** Fecha local (sin hora) en formato ISO aaaa-mm-dd. */
function isoDate(d) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** dd-mm-aaaa -> aaaa-mm-dd (o null). */
function dmyToIso(s) {
  const m = /(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s || '');
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

/** aaaa-mm-dd -> dd-mm-aaaa. */
function isoToDmy(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** Días completos entre una fecha (ISO o fecha-hora) y hoy. */
function daysSince(iso, today = new Date()) {
  if (!iso) return null;
  const t = new Date(iso.length <= 10 ? iso + 'T00:00:00' : iso);
  const base = new Date(isoDate(today) + 'T00:00:00');
  return Math.floor((base - new Date(isoDate(t) + 'T00:00:00')) / DAY);
}

/** Valor de un campo personalizado de un tique de Redmine. */
function cf(issue, id) {
  const f = (issue.custom_fields || []).find((c) => c.id === id);
  if (!f) return null;
  if (Array.isArray(f.value)) return f.value.filter((v) => v !== '' && v != null);
  return f.value === '' || f.value == null ? null : f.value;
}

/** Número a partir de '148.5', '148,50' o '1.234,5'. */
function num(v) {
  if (v == null || v === '') return null;
  let s = String(v).trim();
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function fmtNum(n) {
  return n == null ? '—' : n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Quita tildes y pasa a minúsculas. */
function fold(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Ejecuta fn sobre items con un máximo de n en paralelo. */
async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k], k);
    }
  });
  await Promise.all(workers);
  return out;
}

module.exports = { DAY, isoDate, dmyToIso, isoToDmy, daysSince, cf, num, fmtNum, fold, mapLimit };
