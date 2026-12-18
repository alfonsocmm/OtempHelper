'use strict';
// Constantes y ayudas comunes a los bloques de la bandeja.
const { fold } = require('../util');

const PROY = {
  lote4: 'ej-swf-sae-25',
  lote3: 'ej--swf-ceeta-25',
  gdSae: 'des_gd_sae_dgil',
  gdCeeta: 'des_gd_ceeta_empresa',
  op: 'op-25',
  ssl: 'soporte-tic-sila',
  wiki: 'swf',
};
const LOTES = [
  { id: PROY.lote4, nombre: 'Lote 4', org: 'SAE', demanda: PROY.gdSae },
  { id: PROY.lote3, nombre: 'Lote 3', org: 'CEETA', demanda: PROY.gdCeeta },
];
const TRACKER = { OT: 19, TAREA: 2, ENTREGA_SW: 22, OT_SWF: 218, PROYECTO: 215, OT_OTEMP: 219 };
const CF = { APLICACION: 623, HBS: 1057, FIN_INICIAL: 1241, FIN_ACTUAL: 1265, FIN_ESTIMADA: 41, COSTE: 75, IMPORTE: 1284 };

// Miembros de la Oficina de Proyectos: usuarios y grupos con el rol «Oficina de Proyectos» en op-25.
// Se leen de GpSAE (leerMiembrosOp) y el proceso principal los fija aquí; no hay nombres en el código.
let miembrosOp = [];
function fijarMiembrosOp(lista) {
  miembrosOp = Array.isArray(lista) ? lista.filter((m) => m && m.id) : [];
}
const RE_ROL_OP = /oficina de proyectos/i;

/** Lee de op-25 los usuarios y grupos con rol de Oficina de Proyectos: [{ id, name }]. */
async function leerMiembrosOp(gp) {
  const vistos = new Map();
  for (let offset = 0; offset < 2000; offset += 100) {
    const r = await gp.get(`/projects/${PROY.op}/memberships.json`, { limit: 100, offset });
    for (const m of r.memberships || []) {
      const u = m.user || m.group;
      if (u && u.id && (m.roles || []).some((x) => RE_ROL_OP.test(x.name || ''))) vistos.set(u.id, { id: u.id, name: u.name });
    }
    if (offset + 100 >= (r.total_count || 0)) break;
  }
  return [...vistos.values()];
}

/** ¿Pertenece a la OP el usuario/grupo asignado? (por id; el nombre solo si no viene id). */
function crearPersonas(me, lista = miembrosOp) {
  const ids = new Set(lista.map((m) => Number(m.id)));
  const nombres = new Set(lista.map((m) => fold(m.name || '')).filter(Boolean));
  function esOP(u) {
    if (!u) return false;
    if (me && u.id === me.id) return true;
    if (u.id) return ids.has(Number(u.id));
    return nombres.has(fold(u.name || ''));
  }
  return { esOP };
}

/** Enlace a un tique para la interfaz. */
function tique(gp, issue, extra = {}) {
  const tipo = issue.tracker ? issue.tracker.name : 'Tique';
  return { id: issue.id, label: `${tipo} #${issue.id}`, asunto: issue.subject || undefined, estado: issue.status ? issue.status.name : undefined, url: gp.issueUrl(issue.id), ...extra };
}

/** Nombre para mostrar de un usuario: «ti» si es el usuario conectado. */
function nombre(u, me) {
  if (!u) return null;
  return me && u.id === me.id ? 'ti' : u.name;
}

/** Comentario de un journal para la ficha del aviso: autor, cuándo y texto (sin saltos de línea repetidos). */
function comentario(j, hoy, me) {
  if (!j || !j.notes || !j.notes.trim()) return null;
  const { daysSince } = require('../util');
  return { autor: j.user ? (me && j.user.id === me.id ? 'Tú' : j.user.name) : 'Alguien', hace: haceDias(daysSince(j.created_on, hoy)), texto: j.notes.trim().replace(/\s+/g, ' ') };
}

function nivelPorDias(d, rojo = 7) {
  return d != null && d >= rojo ? 'r' : 'o';
}

function haceDias(d) {
  if (d == null) return '';
  if (d <= 0) return 'hoy';
  if (d === 1) return 'hace 1 día';
  return `hace ${d} días`;
}

/**
 * Exclusiones configurables por asunto (se crean tiques nuevos cada mes, así que no sirve una lista de números).
 * coordinacion: OT SWF y OT de coordinación/gestión («[COORDINACIÓN] Coordinación 2612», «[GESTIÓN] 2611 Tareas de coordinación…»).
 * backlog: OT y OT SWF de backlog («BACKLOG», «[ORION] Backlog»…).
 */
const EXCLUSIONES = {
  coordinacion: { re: /coordinacion/, texto: 'Coordinación' },
  backlog: { re: /backlog/, texto: 'Backlog' },
};
function crearExcluido(exclusiones = {}) {
  const activas = Object.entries(EXCLUSIONES).filter(([k]) => exclusiones[k]).map(([, v]) => v.re);
  return (issue) => Boolean(issue && activas.some((re) => re.test(fold(issue.subject))));
}

module.exports = { EXCLUSIONES, crearExcluido, PROY, LOTES, TRACKER, CF, crearPersonas, fijarMiembrosOp, leerMiembrosOp, tique, nivelPorDias, haceDias, nombre, comentario };
