'use strict';
// Bloque «Oficina de Proyectos · tus tareas» (op-25). Fuera de alcance: soporte funcional (categoría 06 / versiones SF_*).
const { cf, daysSince, isoToDmy, isoDate, mapLimit } = require('../util');
const { PROY, LOTES, TRACKER, CF, tique, haceDias, nombre } = require('./comun');
const { ultimasNotas, asignadosA, textoNota } = require('./ssl');

const SIN_NOTAS = 14;
// Estados «sin empezar»: el proceso de la OP es En curso mientras se trabaja → Final al terminar
const SIN_EMPEZAR = ['Nueva', 'Asignada responsable', 'Valoración', 'Propuesta'];
const EJECUTADA = 'Ejecutada - Pdte de Validar';
const RE_BIM = /^(\d{2})(\d{2})-(\d{2})(\d{2})$/;

function esSoporteFuncional(i) {
  return (i.category && /^06\b/.test(i.category.name)) || (i.fixed_version && /^SF_/i.test(i.fixed_version.name));
}

/** Bimestre (versión MMAA-MMAA) que contiene una fecha: ene-feb, mar-abr… */
function bimestreDe(fecha = new Date()) {
  const m = fecha.getMonth() + 1;
  const ini = m % 2 === 1 ? m : m - 1;
  const yy = String(fecha.getFullYear() % 100).padStart(2, '0');
  const mm = (x) => String(x).padStart(2, '0');
  return `${mm(ini)}${yy}-${mm(ini + 1)}${yy}`;
}

/** Último día del bimestre de una versión MMAA-MMAA (ISO), o null. */
function finDeBimestre(nombre) {
  const m = RE_BIM.exec(nombre || '');
  if (!m) return null;
  const mes = Number(m[3]);
  const anio = 2000 + Number(m[4]);
  return isoDate(new Date(anio, mes, 0));
}

async function cargarOp(gp, { me, personas = [], hoy = new Date(), noAplica = [] }) {
  const todas = await gp.issues(asignadosA(personas, { project_id: PROY.op, include: 'relations' }));
  const issues = todas.filter((i) => !esSoporteFuncional(i));
  const hoyIso = isoDate(hoy);
  const avisos = [];

  // 1. Tiques abiertos de bimestres ya pasados (impiden facturar)
  const pasados = issues.filter((i) => {
    const fin = finDeBimestre(i.fixed_version && i.fixed_version.name);
    return fin && fin < hoyIso;
  });
  if (pasados.length) {
    const periodos = [...new Set(pasados.map((i) => i.fixed_version.name))].sort();
    avisos.push({
      key: 'bimestres-pasados', nivel: 'r', grupo: 'Bimestres pasados', titulo: 'Tiques abiertos de bimestres pasados (impiden facturar)',
      tiques: pasados.map((i) => tique(gp, i)), meta: [`${pasados.length} tique(s) de ${periodos.join(', ')} siguen abiertos`], accion: 'cerrar',
    });
  }

  // Los tiques de bimestres pasados solo aparecen en el aviso anterior (lo que toca es cerrarlos).
  const pasadosIds = new Set(pasados.map((i) => i.id));
  const vigentes = issues.filter((i) => !pasadosIds.has(i.id));

  // 2. Tareas sin relación con ningún tique de Lote 3/4 (recomendable, no obligatorio)
  const idsLote = new Set(
    (await mapLimit(LOTES, 2, (l) => gp.get(`/projects/${l.id}.json`).then((d) => d.project.id).catch(() => null))).filter(Boolean),
  );
  const tareas = vigentes.filter((i) => i.tracker && i.tracker.id === TRACKER.TAREA && !noAplica.includes(i.id));
  const otrosIds = tareas.flatMap((i) => (i.relations || []).map((r) => (r.issue_id === i.id ? r.issue_to_id : r.issue_id)));
  const otros = new Map((await gp.issuesByIds(otrosIds)).map((x) => [x.id, x]));
  for (const t of tareas) {
    const rel = (t.relations || []).map((r) => otros.get(r.issue_id === t.id ? r.issue_to_id : r.issue_id)).filter(Boolean);
    if (rel.some((x) => x.project && idsLote.has(x.project.id))) continue;
    avisos.push({
      key: `sinrel-${t.id}`, nivel: 'o', titulo: `Sin tique de Lote 3/4 relacionado: ${t.subject}`, grupo: 'Sin relación con Lote 3/4', asunto: t.subject, personas: { asignado: nombre(t.assigned_to, me) },
      tiques: [tique(gp, t)], meta: [t.fixed_version ? t.fixed_version.name : 'sin versión', 'recomendable relacionarla con un tique de Lote 3/4 (no obligatorio)'],
      accion: 'relacionar', noAplica: t.id,
    });
  }

  // 3. Un aviso por tique con: fecha fin estimada vencida y/o sin comentarios tuyos en 14 días.
  //    Las OT OTEMP son el contenedor del bimestre: el trabajo se comenta en sus Tareas, así que no se les piden comentarios.
  const detalle = await mapLimit(vigentes, 4, (i) => gp.issue(i.id, 'journals'));
  for (const i of detalle) {
    const motivos = [];
    const fin = cf(i, CF.FIN_ESTIMADA);
    if (fin && fin < hoyIso) motivos.push(`fecha fin estimada vencida (${isoToDmy(fin)})`);
    if (!(i.tracker && i.tracker.id === TRACKER.OT_OTEMP)) {
      const { mia } = ultimasNotas(i.journals, [me.id, ...personas, ...(i.assigned_to ? [i.assigned_to.id] : [])]);
      const d = daysSince(mia ? mia.created_on : i.created_on, hoy);
      const nadie = personas.length > 1 ? 'nadie de la OP ha comentado' : 'nunca has comentado';
      if (d >= SIN_NOTAS) motivos.push(mia ? `sin comentarios ${textoNota(mia, me) === 'tu última nota' ? 'tuyos' : 'de la OP'} desde ${haceDias(d)}` : `${nadie} (creado ${haceDias(d)})`);
    }
    if (motivos.length) {
      avisos.push({ key: `seguir-${i.id}`, nivel: 'o', titulo: i.subject, grupo: 'Seguimiento', asunto: i.subject, personas: { asignado: nombre(i.assigned_to, me) }, tiques: [tique(gp, i)], meta: motivos, accion: 'comentar' });
    }
  }

  // 4. Tiques del bimestre aún sin empezar: «Pasar a En curso» (en el aviso de seguimiento si ya lo hay)
  for (const i of vigentes) {
    if (!SIN_EMPEZAR.includes(i.status && i.status.name)) continue;
    const ya = avisos.find((a) => a.key === `seguir-${i.id}`);
    if (ya) { ya.extra = ['empezar']; continue; }
    avisos.push({
      key: `empezar-${i.id}`, nivel: 'g', titulo: `Sin empezar: ${i.subject}`, grupo: 'Sin empezar', asunto: i.subject, personas: { asignado: nombre(i.assigned_to, me) }, tiques: [tique(gp, i)],
      meta: [i.fixed_version ? i.fixed_version.name : 'sin versión', 'pásalo a En curso cuando empieces a trabajar en él'], accion: 'empezar',
    });
  }

  // 5. Tramitar hasta el cierre: OT OTEMP del bimestre con todo su trabajo terminado (todas sus Tareas cerradas, o ya en
  //    «Ejecutada - Pdte de Validar») → «Finalizar». En el seguimiento de lo ya empezado también se ofrece «Finalizar».
  const empezados = vigentes.filter((i) => !SIN_EMPEZAR.includes(i.status && i.status.name));
  const otemp = empezados.filter((i) => i.tracker && i.tracker.id === TRACKER.OT_OTEMP);
  const hijosDe = new Map(await mapLimit(otemp, 4, async (i) => [i.id, await gp.issues({ parent_id: i.id, status_id: '*' })]));
  for (const i of otemp) {
    const hs = hijosDe.get(i.id) || [];
    const abiertos = hs.filter((h) => !(h.status && h.status.is_closed));
    const ejecutada = i.status && i.status.name === EJECUTADA;
    if (abiertos.length || (!hs.length && !ejecutada)) continue;
    const ya = avisos.find((a) => a.key === `seguir-${i.id}`);
    if (ya) { ya.extra = [...(ya.extra || []), 'finalizar']; ya.meta.push('todas sus Tareas están cerradas: puedes finalizarla'); continue; }
    avisos.push({
      key: `finalizar-${i.id}`, nivel: ejecutada ? 'o' : 'g', titulo: `Lista para cerrar: ${i.subject}`, grupo: 'Listas para cerrar', asunto: i.subject, personas: { asignado: nombre(i.assigned_to, me) }, tiques: [tique(gp, i)],
      meta: [i.fixed_version ? i.fixed_version.name : 'sin versión', hs.length ? `sus ${hs.length} Tarea(s) están cerradas` : 'en Ejecutada - Pdte de Validar'], accion: 'finalizar',
    });
  }
  for (const a of avisos) {
    const i = empezados.find((x) => a.key === `seguir-${x.id}`);
    if (i && !(a.extra || []).includes('finalizar')) a.extra = [...(a.extra || []), 'finalizar'];
  }

  const orden = { r: 0, o: 1, g: 2 };
  avisos.sort((a, b) => orden[a.nivel] - orden[b.nivel]);
  return { op: avisos, total: issues.length, bimestre: bimestreDe(hoy) };
}

module.exports = { cargarOp, bimestreDe, finDeBimestre, esSoporteFuncional, SIN_EMPEZAR };
