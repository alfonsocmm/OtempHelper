'use strict';
// Paso 6 de la Fase 2: relacionar una Tarea de op-25 con un tique ya existente de Lote 3/4 (relación «relacionada con»).
// No se crean tiques: se busca (solo lectura) y se crea la relación tras confirmar.
//  - buscar(criterios): texto en el asunto o id, lote, tracker, aplicación (cf_623), solo abiertos.
//  - sugerencias(tarea): por organismo (SAE → Lote 4, CEETA → Lote 3), «#id» citados y palabras del asunto.
const { cf, fold } = require('../util');
const { LOTES, TRACKER, CF } = require('../bandeja/comun');

const CF_ORGANISMO = 1228;
const TRACKERS_LOTE = [
  { id: 19, nombre: 'OT' }, { id: 2, nombre: 'Tarea' }, { id: 22, nombre: 'Entrega SW' },
  { id: 99, nombre: 'AR' }, { id: 21, nombre: 'Defecto' }, { id: 111, nombre: 'Release' },
];
const POR_PAGINA = 25;
const VACIAS = new Set(['para', 'como', 'desde', 'sobre', 'entre', 'tareas', 'tarea', 'revision', 'revisar', 'gestion', 'seguimiento', 'nueva', 'nuevo', 'version', 'soporte', 'consulta', 'reunion', 'apoyo', 'analisis', 'pruebas']);

const idsProyecto = new Map(); // identificador → id numérico (no cambia)
async function proyectoId(gp, ident) {
  if (!idsProyecto.has(ident)) idsProyecto.set(ident, (await gp.get(`/projects/${ident}.json`)).project.id);
  return idsProyecto.get(ident);
}
async function loteDe(gp, issue) {
  for (const l of LOTES) if (issue.project && issue.project.id === (await proyectoId(gp, l.id))) return l;
  return null;
}

function resultado(gp, i, lote) {
  return {
    id: i.id, label: `${i.tracker ? i.tracker.name : 'Tique'} #${i.id}`, asunto: i.subject, estado: i.status && i.status.name,
    lote: lote.nombre, org: lote.org, aplicacion: cf(i, CF.APLICACION) || '', version: i.fixed_version ? i.fixed_version.name : '',
    actualizado: i.updated_on, url: gp.issueUrl(i.id),
  };
}

/**
 * Busca tiques de Lote 3/4 (solo lectura).
 * criterios: { texto, lote: 'lote4'|'lote3'|'' , tracker: id|'' , aplicacion: texto, abiertos: bool (por defecto true) }
 */
async function buscar(gp, criterios = {}) {
  const texto = String(criterios.texto || '').trim().slice(0, 100);
  const aplicacion = fold(String(criterios.aplicacion || '').trim());
  const lotes = LOTES.filter((l) => !criterios.lote || l.id === (criterios.lote === 'lote3' ? LOTES[1].id : criterios.lote === 'lote4' ? LOTES[0].id : criterios.lote));
  const tracker = TRACKERS_LOTE.some((t) => String(t.id) === String(criterios.tracker)) ? Number(criterios.tracker) : null;
  const out = [];
  // Por número: «1234567» o «#1234567»
  const m = /^#?(\d{3,9})$/.exec(texto);
  if (m) {
    try {
      const i = await gp.issue(m[1]);
      const l = i && (await loteDe(gp, i));
      if (l && lotes.includes(l) && i.tracker.id !== TRACKER.PROYECTO) out.push(resultado(gp, i, l));
    } catch {
      /* no existe o sin permiso */
    }
    return out;
  }
  for (const l of lotes) {
    const params = { project_id: l.id, status_id: criterios.abiertos === false ? '*' : 'o', sort: 'updated_on:desc', limit: POR_PAGINA };
    if (tracker) params.tracker_id = tracker;
    if (texto) params.subject = `~${texto}`;
    const d = await gp.get('/issues.json', params);
    for (const i of d.issues || []) if (!i.tracker || i.tracker.id !== TRACKER.PROYECTO) out.push(resultado(gp, i, l));
  }
  const filtrados = aplicacion ? out.filter((r) => fold(r.aplicacion).includes(aplicacion)) : out;
  return filtrados.sort((a, b) => String(b.actualizado).localeCompare(String(a.actualizado)));
}

const palabras = (s) => [...new Set(fold(s).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((t) => t.length >= 4 && !VACIAS.has(t) && !/^\d+$/.test(t)))];

/** Sugerencias para una Tarea de op-25: tiques citados por número y los que más palabras del asunto comparten. */
async function sugerencias(gp, tarea) {
  const org = String(cf(tarea, CF_ORGANISMO) || '').toUpperCase();
  const lote = org.includes('CEETA') ? 'lote3' : org.includes('SAE') ? 'lote4' : '';
  const vistos = new Map();
  const citados = [...new Set(`${tarea.subject} ${tarea.description || ''}`.match(/#\d{5,9}/g) || [])].slice(0, 5);
  for (const c of citados) for (const r of await buscar(gp, { texto: c })) vistos.set(r.id, { ...r, puntos: 100, motivo: `citado como ${c}` });
  const etiquetas = (tarea.subject.match(/\[([^\]]+)\]/g) || []).map((e) => e.slice(1, -1));
  const claves = [...new Set([...etiquetas.map(fold), ...palabras(tarea.subject.replace(/\[[^\]]+\]/g, ' '))])].slice(0, 4);
  for (const k of claves) {
    for (const r of await buscar(gp, { texto: k, lote })) {
      if (vistos.has(r.id)) continue;
      const comunes = claves.filter((c) => fold(`${r.asunto} ${r.aplicacion}`).includes(c));
      vistos.set(r.id, { ...r, puntos: comunes.length, motivo: `coincide: ${comunes.join(', ')}` });
    }
  }
  return [...vistos.values()].sort((a, b) => b.puntos - a.puntos || String(b.actualizado).localeCompare(String(a.actualizado))).slice(0, 8);
}

/** La Tarea del aviso «Sin tique de Lote 3/4 relacionado», releída. */
async function tareaDelAviso(gp, aviso) {
  if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
  if (aviso.accion !== 'relacionar') throw new Error('Esta acción no corresponde a este aviso');
  const t = await gp.issue(aviso.tiques[0].id);
  if (!t || !t.tracker || t.tracker.id !== TRACKER.TAREA) throw new Error('El tique del aviso no es una Tarea');
  return t;
}

const TIPOS = {
  async relacionar({ gp, aviso }, datos = {}) {
    const tarea = await tareaDelAviso(gp, aviso);
    const con = Number(datos.con);
    if (!con) throw new Error('Elige el tique de Lote 3/4 con el que relacionar la Tarea');
    const otro = await gp.issue(con);
    const lote = otro && (await loteDe(gp, otro));
    if (!lote) throw new Error(`El tique #${con} no es de Lote 3 ni de Lote 4`);
    return {
      titulo: 'Relacionar con un tique de Lote 3/4',
      subtitulo: `Tarea #${tarea.id} · ${tarea.subject}`,
      specs: [{ id: tarea.id, relacion: { con, tipo: 'relates' } }],
      avisos: [`Se creará la relación «relacionada con» entre la Tarea #${tarea.id} y ${otro.tracker.name} #${otro.id} (${lote.nombre}, ${otro.status.name}). Se verá en los dos tiques.`],
    };
  },
};

module.exports = { TIPOS, buscar, sugerencias, tareaDelAviso, TRACKERS_LOTE };
