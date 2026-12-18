'use strict';
// Bloque «SSL - Soporte MGI»: tiques abiertos asignados a mí (o a las personas elegidas) sin nota de la OP en los últimos 7 días.
const { filters } = require('../gpsae');
const { daysSince, mapLimit } = require('../util');
const { PROY, tique, haceDias, nombre, comentario } = require('./comun');

const PLAZO = 7;
const ABANDONO = 180; // días sin actividad para agrupar el tique en «sin actividad»

/** Última nota escrita (con texto) por uno de los usuarios dados (id o lista de ids), y última nota de cualquier otro. */
function ultimasNotas(journals, ids) {
  const nuestros = new Set([].concat(ids).map(Number));
  let mia = null;
  let otro = null;
  for (const j of journals || []) {
    if (!j.notes || !j.notes.trim()) continue;
    if (j.user && nuestros.has(Number(j.user.id))) mia = j;
    else otro = j;
  }
  return { mia, otro };
}

/** Consulta de tiques asignados al usuario conectado o, si se han elegido, a esas personas. */
function asignadosA(personas, extra) {
  return personas.length ? filters([['status_id', 'o'], ['assigned_to_id', '=', personas.map(String)]], extra) : { ...extra, assigned_to_id: 'me', status_id: 'o' };
}

/** Texto de la última nota de la OP: «tu última nota» o «última nota de X». */
function textoNota(mia, me) {
  return !mia.user || Number(mia.user.id) === me.id ? 'tu última nota' : `última nota de ${mia.user.name}`;
}

async function cargarSsl(gp, { me, personas = [], hoy = new Date() }) {
  const issues = await gp.issues(asignadosA(personas, { project_id: PROY.ssl, sort: 'updated_on:asc' }));
  const detalle = await mapLimit(issues, 4, (i) => gp.issue(i.id, 'journals'));
  const avisos = [];
  for (const i of detalle) {
    // Cuenta como respuesta de la OP la nota del asignado, la tuya o la de cualquiera de las personas elegidas
    const { mia, otro } = ultimasNotas(i.journals, [me.id, ...personas, ...(i.assigned_to ? [i.assigned_to.id] : [])]);
    const dMia = mia ? daysSince(mia.created_on, hoy) : null;
    if (mia && dMia < PLAZO) continue;
    const dAsig = daysSince(i.created_on, hoy);
    if (!mia && dAsig < PLAZO) continue;
    const esperando = otro && (!mia || otro.created_on > mia.created_on);
    const dOtro = otro ? daysSince(otro.created_on, hoy) : null;
    const meta = [mia ? `${textoNota(mia, me)}: ${haceDias(dMia)}` : personas.length > 1 ? 'nadie de la OP ha comentado' : 'nunca has comentado'];
    if (esperando) meta.push('espera respuesta');
    if (!mia) meta.push(`creado ${haceDias(dAsig)}`);
    const dAct = daysSince(i.updated_on || i.created_on, hoy);
    const sist = (i.custom_fields || []).find((c) => c.id === 1120);
    const app = sist && sist.value ? [].concat(sist.value).filter(Boolean).join(', ') : i.category ? i.category.name : null;
    avisos.push({
      key: `ssl-${i.id}`, nivel: esperando ? 'r' : 'o', titulo: i.subject, grupo: esperando ? 'Esperan respuesta' : 'Sin comentario de la OP en 7 días', asunto: i.subject, app, tiques: [tique(gp, i)], meta,
      personas: { asignado: nombre(i.assigned_to, me) }, comentario: esperando ? comentario(otro, hoy, me) : null, accion: 'comentar',
      esperando: Boolean(esperando), orden: esperando ? dOtro : dAct, dAct, tique: i,
    });
  }
  // Primero los que esperan tu respuesta (el comentario ajeno más reciente arriba); después el resto, por actividad más reciente.
  avisos.sort((x, y) => (x.esperando === y.esperando ? x.orden - y.orden : x.esperando ? -1 : 1));
  // Los que llevan más de ${ABANDONO} días sin ninguna actividad se agrupan en un solo aviso (revisar si se cierran o reasignan)
  const vivos = avisos.filter((a) => a.dAct < ABANDONO);
  const viejos = avisos.filter((a) => a.dAct >= ABANDONO).sort((x, y) => y.dAct - x.dAct);
  const out = vivos.map(({ dAct, tique: _t, ...a }) => a);
  if (viejos.length) {
    const trackers = Object.entries(viejos.reduce((m, a) => ((m[a.tique.tracker.name] = (m[a.tique.tracker.name] || 0) + 1), m), {})).map(([k, n]) => `${n} ${k}`).join(', ');
    out.push({
      key: 'ssl-sin-actividad', nivel: 'g', grupo: 'Sin actividad en más de 6 meses', titulo: `${viejos.length} tique(s) sin ninguna actividad desde hace más de 6 meses: ¿cerrar o reasignar?`,
      tiques: viejos.map((a) => a.tiques[0]), meta: [trackers, `el más antiguo, ${haceDias(viejos[0].dAct)}`], accion: 'revisar',
    });
  }
  return { ssl: out, total: issues.length, sinActividad: viejos.length };
}

module.exports = { cargarSsl, ultimasNotas, asignadosA, textoNota };
