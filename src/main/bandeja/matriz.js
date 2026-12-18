'use strict';
// Matriz General de Entregas (wiki de GpSAE, Textile): despliegues de la semana y componentes de semanas anteriores sin desplegar.
const { dmyToIso, isoDate, fold } = require('../util');
const { PROY } = require('./comun');

const PAGINAS = { SAE: '31_Matriz_General_de_Entregas', CEETA: '32_Matriz_General_de_Entregas_CEETA' };
const ENTORNOS = ['int', 'pre', 'pro'];

/** Celda de fecha: «01-12-2026», «12-01-2027 (Plan)», «Pendiente», «-», «N/A». */
function celda(raw) {
  const s = (raw || '').trim();
  const fecha = dmyToIso(s);
  const plan = /\(\s*plan/i.test(s);
  const guion = /^-+$/.test(s);
  const na = /^(n\/?a|no aplica)$/i.test(s);
  return { raw: s, fecha, plan, na, guion, pendiente: !na && !guion && !fecha };
}

/**
 * «-» en la matriz: la OP lo usa tanto para «no aplica» (un entorno que se salta: «- | - | Pendiente») como para
 * «aún no desplegado» (dic-2026: «Cita Previa (Angular) … | 18-11-2026 | 06-12-2026 | - |» sigue sin PRO).
 * Regla: un «-» es «no aplica» si algún entorno posterior tiene fecha o «Pendiente»; si es el último dato de la fila
 * (PRO, o PRE y PRO), está pendiente. Para que un entorno no cuente, escribir «N/A».
 */
function resolverGuiones(fila) {
  let despues = false;
  for (const k of [...ENTORNOS].reverse()) {
    const e = fila[k];
    if (e.guion) { e.na = despues; e.pendiente = !despues; } else if (e.fecha || e.pendiente) despues = true;
  }
  return fila;
}

function parseMatriz(text) {
  const semanas = [];
  let cur = null;
  for (const line of (text || '').split(/\r?\n/)) {
    const h = /^h3\(#([^)]+)\)\.\s*(.*)$/.exec(line.trim());
    if (h) {
      // Fechas de la semana: primero del título («Semana del 12-10-2026 al 16-10-2026»), si no del ancla.
      // Hay anclas mal escritas en la wiki (p. ej. «Semana-12-10-2026-09-16-2026»).
      const rango = (txt) => {
        const f = /(\d{2}-\d{2}-\d{4})\D+(\d{2}-\d{2}-\d{4})/.exec(txt || '');
        if (!f) return null;
        const [desde, hasta] = [dmyToIso(f[1]), dmyToIso(f[2])];
        const ok = (x) => x && !Number.isNaN(Date.parse(x + 'T00:00:00Z')) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
        if (!ok(desde) || !ok(hasta) || hasta < desde || (Date.parse(hasta) - Date.parse(desde)) / 864e5 > 7) return null;
        return { desde, hasta };
      };
      const r = rango(h[2]) || rango(h[1]);
      cur = { ancla: h[1], titulo: h[2].trim(), desde: r ? r.desde : null, hasta: r ? r.hasta : null, filas: [] };
      semanas.push(cur);
      continue;
    }
    if (!cur || !/^\s*\|/.test(line) || /\|_\./.test(line)) continue;
    const c = line.trim().replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((x) => x.trim());
    if (c.length < 9) continue;
    const t = /#?(\d{5,})/.exec(c[5]);
    cur.filas.push(resolverGuiones({
      componente: c[0], version: c[1], entrega: celda(c[2]), responsable: c[3], comentarios: c[4],
      tique: t ? Number(t[1]) : null, int: celda(c[6]), pre: celda(c[7]), pro: celda(c[8]),
    }));
  }
  return semanas;
}

/** Estado de un entorno respecto a hoy: hecho | plan | vencido | pendiente | na. */
function estadoEntorno(e, hoyIso) {
  if (e.na) return 'na';
  if (e.fecha && !e.plan) return 'hecho';
  if (e.fecha && e.plan) return e.fecha < hoyIso ? 'vencido' : 'plan';
  return 'pendiente';
}

function lunes(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const dow = (x.getDay() + 6) % 7;
  x.setDate(x.getDate() - dow);
  return x;
}

/** Normaliza nombres de componente para cruzarlos con el script de versiones («Ms Firma» ≈ «MS-FIRMA»). */
function claveComponente(s) {
  return fold(s).replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');
}
/** «v1.18» ≈ «1.18.0»; null si no es una versión («N/A», «no encontrada», vacío). */
function normVersion(v) {
  // Keycloak se publica como «<versión de Keycloak>-<versión nuestra>» (21.1.1-3.6.1): cuenta la nuestra
  const k = /^\s*v?\d+(?:\.\d+)+-v?(\d+(?:\.\d+)*)\s*$/i.exec(String(v || ''));
  const x = k || /^\s*v?(\d+(?:\.\d+)*)/i.exec(String(v || ''));
  if (!x) return null;
  const p = x[1].split('.');
  while (p.length < 3) p.push('0');
  return p.join('.');
}

/**
 * Analiza la matriz respecto a hoy.
 * semana: filas de la semana en curso; pendientes: filas de semanas ya pasadas con algún entorno pendiente o con «(Plan)» vencido.
 */
function analizarMatriz(semanas, { hoy = new Date(), versiones = null } = {}) {
  const hoyIso = isoDate(hoy);
  const ini = isoDate(lunes(hoy));
  const fin = (() => { const x = lunes(hoy); x.setDate(x.getDate() + 6); return isoDate(x); })();
  const enriquecer = (fila) => {
    const estados = Object.fromEntries(ENTORNOS.map((k) => [k, estadoEntorno(fila[k], hoyIso)]));
    const det = {};
    if (versiones) {
      const clave = claveComponente(fila.componente);
      // Exacto o, si no, el nombre del script más largo que sea prefijo («Cita Previa Angular» → «Cita Previa»)
      let v = versiones.get(clave);
      if (!v) {
        const pref = [...versiones.keys()].filter((c) => c.length >= 5 && clave.startsWith(c)).sort((a, b) => b.length - a.length)[0];
        if (pref) v = versiones.get(pref);
      }
      if (v) for (const k of ENTORNOS) if (v[k] && normVersion(v[k].version) && normVersion(v[k].version) === normVersion(fila.version)) det[k] = v[k];
      // Versión que muestra el script en cada entorno (aunque no coincida), para poder compararla
      if (v) return { ...fila, estados, detectado: det, script: Object.fromEntries(ENTORNOS.map((k) => [k, v[k] && normVersion(v[k].version) ? v[k].version : null])) };
    }
    return { ...fila, estados, detectado: det, script: null };
  };
  const actual = semanas.filter((s) => s.desde && s.desde <= fin && s.hasta >= ini);
  const semana = { desde: ini, hasta: fin, anclas: actual.map((s) => s.ancla), filas: actual.flatMap((s) => s.filas.map(enriquecer)) };
  const pendientes = [];
  for (const s of semanas) {
    if (!s.hasta || s.hasta >= ini) continue;
    for (const f of s.filas) {
      const e = enriquecer(f);
      const motivos = ENTORNOS.filter((k) => ['pendiente', 'vencido'].includes(e.estados[k]));
      if (motivos.length) pendientes.push({ ...e, semana: { desde: s.desde, hasta: s.hasta, ancla: s.ancla }, motivos });
    }
  }
  pendientes.sort((a, b) => (a.semana.desde < b.semana.desde ? 1 : -1));
  return { semana, pendientes };
}

/** versiones puede ser un Map o una promesa de Map: así la wiki y el script se leen a la vez. */
async function cargarMatriz(gp, { organismos = ['SAE', 'CEETA'], hoy = new Date(), versiones = null }) {
  const out = {};
  const wikis = await Promise.all(organismos.map((org) => gp.wiki(PROY.wiki, PAGINAS[org])));
  versiones = await versiones;
  for (const [n, org] of organismos.entries()) {
    const pagina = PAGINAS[org];
    const wiki = wikis[n];
    const r = analizarMatriz(parseMatriz(wiki.text), { hoy, versiones });
    const url = (ancla) => gp.wikiUrl(PROY.wiki, pagina, ancla);
    const tq = (id) => (id ? { id, label: `#${id}`, url: gp.issueUrl(id) } : null);
    out[org] = {
      wikiUrl: gp.wikiUrl(PROY.wiki, pagina), version: wiki.version, actualizada: wiki.updated_on,
      semana: { ...r.semana, filas: r.semana.filas.map((f) => ({ ...f, url: url(r.semana.anclas[0]), tiqueLink: tq(f.tique) })) },
      pendientes: r.pendientes.map((f) => ({ ...f, url: url(f.semana.ancla), tiqueLink: tq(f.tique) })),
    };
  }
  return { matriz: out };
}

module.exports = { parseMatriz, analizarMatriz, cargarMatriz, celda, claveComponente, normVersion, PAGINAS };
