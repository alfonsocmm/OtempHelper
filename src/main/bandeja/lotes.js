'use strict';
// Bloques «Te toca actuar» y «Datos por trasladar o pedir» (Lotes 3/4 ↔ Gestión de la Demanda).
const { filters } = require('../gpsae');
const { cf, num, fmtNum, isoToDmy, daysSince, mapLimit } = require('../util');
const { LOTES, TRACKER, CF, crearPersonas, crearExcluido, tique, nivelPorDias, haceDias, nombre, comentario } = require('./comun');

// Grupos de la ficha (la interfaz los ordena y pliega): «Te toca actuar» y «Datos por trasladar o pedir»
const G = {
  aprobar: 'Valoración pendiente de aprobar', validar: 'Pendiente de validar', valoracion: 'OT en Valoración', asignado: 'Asignado a ti',
  pedir: 'Pedir a la SWF', estado: 'Estado incoherente', fechas: 'Fechas fin estimadas distintas', hbs: 'HBS e importe por trasladar', huerfana: 'OT sin OT SWF',
};

const ORDEN = ['Nueva', 'Asignada responsable', 'Valoración', 'Propuesta', 'En curso', 'Ejecutada - Pdte de Validar', 'Final'];
const EQUIVALE = { 'Bloqueo por Terceros': 'En curso' };

/** Estados de la OT SWF compatibles con el estado (conjunto) de sus OT. */
const ESPERADO = {
  Nueva: ['Nueva', 'Borrador'],
  'Asignada responsable': ['Pte. Estimación/Análisis'],
  Valoración: ['Pte. Estimación/Análisis'],
  Propuesta: ['Pte. Aprobación'],
  'En curso': ['Pte. Planificación', 'Planificada', 'En curso', 'En espera', 'Bloqueada'],
  'Ejecutada - Pdte de Validar': ['Resuelta'],
  Final: ['Validada', 'Cerrada (facturada)'],
  Cancelada: ['Descartada', 'Cancelada'],
};
/** Estados de la OT SWF que no van por detrás de unas OT ejecutadas (a partir de aquí, pasar a Resuelta es de la SWF). */
const AL_DIA_EJECUTADA = ['En curso', 'En espera', 'Bloqueada', 'Resuelta', 'Validada', 'Cerrada (facturada)'];
/** Estado que se propondría en la OT SWF (primer paso compatible). */
const PROPUESTO = {
  Nueva: 'Nueva',
  'Asignada responsable': 'Pte. Estimación/Análisis',
  Valoración: 'Pte. Estimación/Análisis',
  Propuesta: 'Pte. Aprobación',
  'En curso': 'Pte. Planificación',
  'Ejecutada - Pdte de Validar': 'Resuelta',
  Final: 'Validada',
  Cancelada: 'Descartada',
};
const CON_CALCULADORA = ['Propuesta', 'En curso', 'Ejecutada - Pdte de Validar'];
const sumaCf = (ots, id) => Math.round(ots.reduce((s, k) => s + (num(cf(k, id)) || 0), 0) * 100) / 100;
const PTE_ESTIMACION = 'Pte. Estimación/Análisis';
const EN_VALORACION = ['Asignada responsable', 'Valoración'];
const RE_CALC = /calculadora.*detalle/i;
const RE_PIDE_CALC = /calculadora/i;
const RE_HOJA = /\.(xlsx|xls|ods)$/i;

const estadoDe = (i) => (i && i.status ? i.status.name : '');

/** Estado que debe reflejar una OT SWF con varias OT: el menos avanzado de las no canceladas. */
function estadoConjunto(ots) {
  const vivas = ots.filter((o) => estadoDe(o) !== 'Cancelada');
  if (!vivas.length) return ots.length ? 'Cancelada' : null;
  let min = null;
  for (const o of vivas) {
    const e = EQUIVALE[estadoDe(o)] || estadoDe(o);
    const k = ORDEN.indexOf(e);
    if (k < 0) continue;
    if (min === null || k < min) min = k;
  }
  return min === null ? null : ORDEN[min];
}

/**
 * ¿El estado de la OT SWF no casa con ninguna de sus OT vivas?
 * - Con varias OT (Demanda Genérica) basta con que case con alguna (p. ej. OT SWF En curso con una OT en curso y otra recién asignada).
 * - «Bloqueo por Terceros» es lateral: no permite deducir nada.
 * - Si todas las OT vivas están en «Ejecutada - Pdte de Validar», ya lo cubre el aviso «Pendiente de validar».
 */
function estadoIncoherente(ots, estadoOtSwf) {
  const vivas = ots.filter((o) => estadoDe(o) !== 'Cancelada');
  const conocidas = (vivas.length ? vivas : ots).map(estadoDe).filter((e) => e !== 'Bloqueo por Terceros' && ESPERADO[e]);
  if (!conocidas.length) return false;
  // OT ejecutadas: pasar a Resuelta es de la SWF (lo recuerda «Pendiente de validar»); solo es incoherente si la OT SWF se ha quedado atrás (antes de En curso)
  if (conocidas.every((e) => e === 'Ejecutada - Pdte de Validar')) return !AL_DIA_EJECUTADA.includes(estadoOtSwf);
  return !conocidas.some((e) => ESPERADO[e].includes(estadoOtSwf));
}

/**
 * Estado al que la OP puede llevar la OT SWF: el que corresponde a sus OT, salvo «Resuelta» (le corresponde a la SWF):
 * entonces la OP la adelanta hasta «En curso» y la SWF la pasa a Resuelta.
 */
const propuestoPara = (conj, actual) => (PROPUESTO[conj] === 'Resuelta' && !AL_DIA_EJECUTADA.includes(actual) ? 'En curso' : PROPUESTO[conj]);

const maxFecha =(vals) => vals.filter(Boolean).sort().pop() || null;

function tieneCalculadora(issue) {
  return (issue.attachments || []).some((a) => RE_CALC.test(a.filename) && RE_HOJA.test(a.filename));
}

/**
 * Qué tiques son «míos» (decisión de la OP, dic-2026):
 * - «Te toca actuar»: OT asignadas a una de las personas elegidas (por defecto, yo).
 * - «Datos por trasladar o pedir»: la OT (o su OT SWF) está asignada a una de esas personas o la creó una de ellas,
 *   o la OT es de una de mis aplicaciones. Basta con cualquiera de los tres.
 */
function crearFiltro({ personas = [], apps = [], me }) {
  const ids = new Set((personas.length ? personas : me ? [me.id] : []).map(Number));
  const de = (u) => Boolean(u && ids.has(Number(u.id)));
  const asignada = (i) => Boolean(i) && de(i.assigned_to);
  const creada = (i) => Boolean(i) && de(i.author);
  const deApp = (i) => Boolean(i) && apps.includes(cf(i, CF.APLICACION));
  return { ids: [...ids], asignada, creada, deApp, propia: (i) => asignada(i) || creada(i), enDatos: (i) => asignada(i) || creada(i) || deApp(i) };
}

async function cargarLotes(gp, { apps = [], personas = [], me, hoy = new Date(), organismos = ['SAE', 'CEETA'], exclusiones = {} }) {
  const lotes = LOTES.filter((l) => organismos.includes(l.org));
  const filtro = crearFiltro({ personas, apps, me });
  if (!filtro.ids.length && !apps.length) return { actuar: [], datos: [], aviso: 'Elige personas o aplicaciones en Configuración para ver los avisos de los Lotes 3/4.' };
  const personasOp = crearPersonas(me);
  const excluido = crearExcluido(exclusiones);

  // 1. OT abiertas de cada lote asignadas a mis personas, creadas por ellas o de mis aplicaciones (una consulta por criterio).
  //    Lo asignado se consulta con cualquier tracker: la SWF puede asignar una Tarea, un Defecto… con una pregunta.
  const criterios = [];
  if (filtro.ids.length) criterios.push(['assigned_to_id', '=', filtro.ids.map(String)], ['author_id', '=', filtro.ids.map(String)]);
  if (apps.length) criterios.push([`cf_${CF.APLICACION}`, '=', apps]);
  const porLote = await mapLimit(lotes, 2, async (l) => {
    const listas = await mapLimit(criterios, 3, (c) => gp.issues(filters([['status_id', 'o'], ...(c[0] === 'assigned_to_id' ? [] : [['tracker_id', '=', TRACKER.OT]]), c], { project_id: l.id })));
    return listas.flat().map((o) => ({ ...o, _lote: l }));
  });
  const todos = [...new Map(porLote.flat().map((o) => [o.id, o])).values()];
  const esOt = (i) => i.tracker && i.tracker.id === TRACKER.OT;
  const ots = todos.filter(esOt);
  const otrosAsignados = todos.filter((i) => !esOt(i) && filtro.asignada(i));

  // 1b. OT SWF abiertas asignadas a mis personas o creadas por ellas, y sus OT (aunque no cumplan ningún criterio)
  const hijas = new Map();
  if (filtro.ids.length) {
    const idsLote = new Map(
      (await mapLimit(lotes, 2, (l) => gp.get(`/projects/${l.id}.json`).then((d) => [d.project.id, l]).catch(() => null))).filter(Boolean),
    );
    const porGd = await mapLimit(lotes, 2, async (l) => {
      const listas = await mapLimit(criterios.slice(0, 2), 2, (c) => gp.issues(filters([['status_id', 'o'], ['tracker_id', '=', TRACKER.OT_SWF], c], { project_id: l.demanda })));
      return listas.flat().map((p) => ({ p, l }));
    });
    const vistas = new Set(ots.map((o) => o.id));
    const unicas = [...new Map(porGd.flat().map((x) => [x.p.id, x])).values()];
    for (const [id, kids, l] of await mapLimit(unicas, 4, async ({ p, l }) => [p.id, await gp.issues({ parent_id: p.id, status_id: '*', tracker_id: TRACKER.OT }), l])) {
      hijas.set(id, kids);
      for (const k of kids) {
        if (k.status && k.status.is_closed) continue;
        // Las OT de una OT SWF de GD SAE pueden estar en el Lote 3 (contrato L3): el lote sale del proyecto de la OT
        const lote = (k.project && idsLote.get(k.project.id)) || (idsLote.size ? null : l);
        if (!lote || vistas.has(k.id)) continue;
        vistas.add(k.id);
        ots.push({ ...k, _lote: lote });
      }
    }
  }

  // 2. Antecesores hasta la OT SWF (hay OT que cuelgan de otra OT: OT → OT → OT SWF) y todas las OT hijas de cada OT SWF
  const padrePorId = new Map();
  let pendientes = ots.map((o) => o.parent && o.parent.id).filter(Boolean);
  for (let nivel = 0; nivel < 4 && pendientes.length; nivel++) {
    const nuevos = await gp.issuesByIds(pendientes.filter((id) => !padrePorId.has(id)));
    nuevos.forEach((p) => padrePorId.set(p.id, p));
    pendientes = nuevos.filter((p) => p.tracker && p.tracker.id !== TRACKER.OT_SWF && p.parent).map((p) => p.parent.id);
  }
  /** OT SWF de la que cuelga una OT (directamente o a través de otras OT), o null. */
  const otSwfDe = (o) => {
    let p = o.parent ? padrePorId.get(o.parent.id) : null;
    for (let i = 0; p && i < 4; i++) {
      if (p.tracker && p.tracker.id === TRACKER.OT_SWF) return p;
      if (!p.tracker || p.tracker.id !== TRACKER.OT || !p.parent) return null;
      p = padrePorId.get(p.parent.id);
    }
    return null;
  };
  const otSwf = [...new Map(ots.map(otSwfDe).filter(Boolean).map((p) => [p.id, p])).values()];
  for (const [id, kids] of await mapLimit(otSwf.filter((p) => !hijas.has(p.id)), 4, async (p) => [p.id, await gp.issues({ parent_id: p.id, status_id: '*', tracker_id: TRACKER.OT })])) hijas.set(id, kids);

  // Te toca actuar: solo OT asignadas a mis personas. Datos: la OT cumple algún criterio o su OT SWF es de mis personas.
  const enActuar = (o) => filtro.asignada(o);
  const enDatos = (o) => filtro.enDatos(o) || filtro.propia(otSwfDe(o));

  // 3. Adjuntos (y comentarios, para saber si ya se pidió) de las OT que ya deberían tener calculadora: las que están en
  //    Propuesta o más avanzadas y las que están en valoración con su OT SWF en «Pte. Estimación/Análisis» (la OT SWF avanza
  //    cuando la SWF sube la calculadora). Además, hijos abiertos de las OT por validar.
  const enEstimacion = (o) => estadoDe(otSwfDe(o)) === PTE_ESTIMACION && EN_VALORACION.includes(estadoDe(o));
  const conCalc = ots.filter((o) => (CON_CALCULADORA.includes(estadoDe(o)) || enEstimacion(o)) && enDatos(o));
  const adjuntos = new Map(await mapLimit(conCalc, 4, async (o) => [o.id, await gp.issue(o.id, 'attachments,journals')]));
  // OT de las OT SWF en «Pte. Estimación/Análisis» que no son mías (la calculadora puede estar en cualquiera)
  const deEstimacion = otSwf.filter((p) => estadoDe(p) === PTE_ESTIMACION && !excluido(p))
    .flatMap((p) => (hijas.get(p.id) || []).filter((k) => !(k.status && k.status.is_closed) && !adjuntos.has(k.id)));
  for (const [id, i] of await mapLimit(deEstimacion, 4, async (k) => [k.id, await gp.issue(k.id, 'attachments,journals')])) adjuntos.set(id, i);
  /** OT con calculadora de detalle bajo una OT SWF (entre las leídas). */
  const conCalculadoraEn = (p) => {
    const bajo = new Set([...(hijas.get(p.id) || []).map((k) => k.id), ...ots.filter((o) => (otSwfDe(o) || {}).id === p.id).map((o) => o.id)]);
    return [...adjuntos.values()].filter((i) => bajo.has(i.id) && tieneCalculadora(i));
  };
  const misIdsCalc = new Set(filtro.ids);
  /** Última petición de la calculadora en los comentarios de la OT (nota de alguien de la OP que la menciona). */
  const peticionCalc = (o) => {
    const js = ((adjuntos.get(o.id) || {}).journals) || [];
    const j = [...js].reverse().find((x) => x.notes && RE_PIDE_CALC.test(x.notes) && x.user && (misIdsCalc.has(Number(x.user.id)) || personasOp.esOP(x.user)));
    return j ? { fecha: j.created_on, user: j.user, dias: daysSince(j.created_on, hoy) } : null;
  };
  const textoPeticion = (pc) => (pc ? `calculadora pedida ${haceDias(pc.dias)} (${isoToDmy(pc.fecha.slice(0, 10))}) por ${nombre(pc.user, me)}` : 'no consta en los comentarios que se haya pedido la calculadora');
  const porValidar = ots.filter((o) => estadoDe(o) === 'Ejecutada - Pdte de Validar' && enActuar(o));
  const abiertos = new Map(await mapLimit(porValidar, 4, async (o) => [o.id, await gp.issues({ parent_id: o.id, status_id: 'o' })]));
  // Histórico de lo asignado a mis personas (salvo lo que ya se tramita): quién lo asignó y qué escribió
  const conHistorial = [...ots.filter((o) => enActuar(o) && !['Propuesta', 'Ejecutada - Pdte de Validar'].includes(estadoDe(o))), ...otrosAsignados];
  const historial = new Map(await mapLimit(conHistorial, 4, async (o) => [o.id, (await gp.issue(o.id, 'journals')).journals || []]));
  const misIds = new Set(filtro.ids);
  /** Quién asignó el tique a una de mis personas (último cambio de «Asignado a»), o su autor si nació asignado. */
  const quienAsigno = (i, js) => {
    const j = [...js].reverse().find((x) => (x.details || []).some((dd) => dd.name === 'assigned_to_id' && misIds.has(Number(dd.new_value))));
    return j ? { user: j.user, fecha: j.created_on } : { user: i.author, fecha: i.created_on || i.updated_on };
  };
  /** Persona a la que se propone devolver el tique al responder (si no fue una de mis personas). */
  const devolverA = (q) => (q.user && q.user.id && !misIds.has(Number(q.user.id)) ? { id: q.user.id, name: q.user.name } : null);
  /** Aviso de un tique asignado a mis personas fuera de los estados que tramita la OP: puede traer una pregunta. */
  const avisoAsignado = (i, tiques) => {
    const js = historial.get(i.id) || [];
    const q = quienAsigno(i, js);
    const dA = daysSince(q.fecha, hoy);
    const notas = js.filter((j) => j.notes && j.notes.trim());
    const ultima = notas[notas.length - 1];
    const espera = ultima && !(ultima.user && misIds.has(Number(ultima.user.id)));
    const mio = i.assigned_to && me && i.assigned_to.id === me.id;
    return {
      key: `asignado-${i.id}`, nivel: espera ? nivelPorDias(daysSince(ultima.created_on, hoy)) : 'g',
      titulo: `${mio ? 'Asignado a ti' : `Asignado a ${i.assigned_to.name}`}: ${i.subject}`, grupo: G.asignado, asunto: i.subject, app: app(i), tiques,
      personas: { asignado: nombre(i.assigned_to, me), por: nombre(q.user, me), cuando: haceDias(dA) },
      comentario: espera ? comentario(ultima, hoy, me) : null,
      meta: notas.length ? [] : ['sin comentarios'],
      accion: 'responder', devolverA: devolverA(q),
    };
  };

  const app = (o) => cf(o, CF.APLICACION);
  const actuar = [];
  const datos = [];

  let excluidas = 0;
  for (const o of ots) {
    if (excluido(o) || excluido(otSwfDe(o))) { excluidas++; continue; }
    const p = otSwfDe(o);
    const intermedia = o.parent && p && o.parent.id !== p.id ? padrePorId.get(o.parent.id) : null;
    const d = daysSince(o.updated_on, hoy);
    const base = [tique(gp, o, { lote: o._lote.nombre })];
    if (intermedia) base.push(tique(gp, intermedia));
    if (p) base.push(tique(gp, p));
    const e = estadoDe(o);

    if (!enActuar(o)) {
      // no es de «Te toca actuar»
    } else if (e === 'Propuesta') {
      actuar.push({
        key: `aprobar-${o.id}`, nivel: nivelPorDias(d), titulo: `Valoración pendiente de aprobar: ${o.subject}`, grupo: G.aprobar, asunto: o.subject, app: app(o), tiques: base,
        personas: { asignado: nombre(o.assigned_to, me), cuando: `actualizada ${haceDias(d)}` },
        meta: [`HBS ${fmtNum(num(cf(o, CF.HBS)))}`, cf(o, CF.FIN_INICIAL) ? `fin estimada ${isoToDmy(cf(o, CF.FIN_INICIAL))}` : 'sin fecha fin estimada'],
        accion: 'aprobar',
      });
    } else if (e === 'Ejecutada - Pdte de Validar') {
      const hijos = abiertos.get(o.id) || [];
      const meta = [];
      // Hijos en «Ejecutada - Pdte de Validar» los valida la propia OP; el resto siguen en manos de la SWF
      const hijosValidar = hijos.filter((x) => estadoDe(x) === 'Ejecutada - Pdte de Validar');
      const hijosSwf = hijos.filter((x) => estadoDe(x) !== 'Ejecutada - Pdte de Validar');
      const extra = [];
      if (hijosValidar.length) extra.push({ texto: `Valida antes ${hijosValidar.length} hijo(s) (pasar a Final):`, tiques: hijosValidar.map((x) => tique(gp, x)) });
      if (hijosSwf.length) extra.push({ texto: `${hijosSwf.length} hijo(s) aún en manos de la SWF impiden pasar a Final:`, tiques: hijosSwf.map((x) => tique(gp, x)), mal: true });
      let atrasada = false;
      if (p && estadoDe(p) !== 'Resuelta') {
        base[base.length - 1] = { ...base[base.length - 1], mal: true }; // copia: el mismo tique sale en otros avisos
        atrasada = !AL_DIA_EJECUTADA.includes(estadoDe(p));
        meta.push(atrasada
          ? `la OT SWF se ha quedado en ${estadoDe(p)}: puedes adelantarla hasta En curso («Trasladar estado»); después la SWF la pasa a Resuelta`
          : `la OT SWF sigue en ${estadoDe(p)}: la SWF debería pasarla a Resuelta`);
      }
      // Sin calculadora: se puede pedir desde aquí (la acción devuelve la OT a En curso para asignársela a la SWF)
      const conAdj = adjuntos.get(o.id);
      const sinCalc = conAdj && !tieneCalculadora(conAdj);
      if (sinCalc) meta.unshift(`falta la calculadora de detalle: ${textoPeticion(peticionCalc(o))}`);
      actuar.push({
        key: `validar-${o.id}`, nivel: nivelPorDias(d), titulo: `Pendiente de validar: ${o.subject}`, grupo: G.validar, asunto: o.subject, app: app(o), tiques: base,
        personas: { asignado: nombre(o.assigned_to, me), cuando: `actualizada ${haceDias(d)}` },
        meta,
        extra: extra.length || sinCalc || atrasada ? [...extra, ...(atrasada ? ['trasladar'] : []), ...(sinCalc ? ['pedir'] : [])] : null,
        ...(atrasada ? { propuesto: 'En curso' } : {}),
        ...(sinCalc ? { faltan: ['calculadora de detalle'], pedida: Boolean(peticionCalc(o)) } : {}),
        accion: 'validar',
      });
    } else if (e === 'Valoración') {
      const js = historial.get(o.id) || [];
      const cambio = [...js].reverse().find((j) => (j.details || []).some((x) => x.name === 'status_id'));
      const nota = [...js].reverse().find((j) => j.notes && j.notes.trim());
      const quien = cambio && cambio.user;
      const porOp = quien && personasOp.esOP(quien);
      const dC = cambio ? daysSince(cambio.created_on, hoy) : d;
      const meta = porOp ? ['sigue asignada a la OP: ¿falta pasársela a la SWF?'] : ['la SWF te la ha pasado: ¿le falta información?'];
      actuar.push({
        key: `info-${o.id}`, nivel: nivelPorDias(dC), titulo: porOp ? `OT en Valoración asignada a la OP: ${o.subject}` : `La SWF te ha pasado la OT: ${o.subject}`, grupo: G.valoracion, asunto: o.subject, app: app(o), tiques: base,
        personas: { asignado: nombre(o.assigned_to, me), por: quien ? nombre(quien, me) : 'la SWF', cuando: `pasó a Valoración ${haceDias(dC)}` },
        comentario: nota && (!cambio || nota.created_on >= cambio.created_on) ? comentario(nota, hoy, me) : null,
        meta,
        accion: 'responder', devolverA: devolverA(quienAsigno(o, js)),
      });
    } else {
      actuar.push(avisoAsignado(o, base));
    }

    if (!enDatos(o)) continue;
    if (!p) {
      datos.push({ key: `huerfana-${o.id}`, nivel: 'o', titulo: `OT sin OT SWF: ${o.subject}`, grupo: G.huerfana, asunto: o.subject, app: app(o), tiques: base, meta: ['el modelo exige que cuelgue (directamente o a través de otra OT) de una OT SWF de Gestión de la Demanda'] });
    }
    // OT en valoración con su OT SWF en «Pte. Estimación/Análisis»: hace falta la calculadora para que la OT SWF avance.
    // Se pide en la OT de más arriba (si cuelga de otra OT mía, en esa) y solo si ninguna OT de la OT SWF la tiene ya.
    const pideEnEstimacion = enEstimacion(o) && !conCalculadoraEn(p).length && !(o.parent && ots.some((x) => x.id === o.parent.id && enEstimacion(x)));
    if (CON_CALCULADORA.includes(e) || pideEnEstimacion) {
      // Un único aviso por OT con todo lo que hay que pedir a la SWF
      const faltan = [];
      const conAdj = adjuntos.get(o.id);
      if (conAdj && !tieneCalculadora(conAdj)) faltan.push('calculadora de detalle');
      // La fecha solo hace falta mientras la OT no está ejecutada. Las OT anteriores a abr-2026 usan el campo «Fecha fin estimada» (cf_41) en lugar de la inicial.
      if (CON_CALCULADORA.includes(e) && e !== 'Ejecutada - Pdte de Validar' && !cf(o, CF.FIN_INICIAL) && !cf(o, CF.FIN_ESTIMADA)) faltan.push('fecha fin estimada (inicial)');
      if (faltan.length) {
        // Si ya se pidió la calculadora (comentario de la OP), cuándo y por quién; el nivel sube con los días de espera
        const pc = faltan.includes('calculadora de detalle') ? peticionCalc(o) : null;
        const meta = [`falta: ${faltan.join(', ')}`];
        if (faltan.includes('calculadora de detalle')) meta.push(textoPeticion(pc));
        if (pideEnEstimacion) meta.push(`la OT SWF sigue en ${PTE_ESTIMACION} hasta que la SWF suba la calculadora`);
        if (!(num(cf(o, CF.HBS)) > 0) && !(num(cf(o, CF.COSTE)) > 0)) meta.push('la OT aún no tiene Unidades HBS ni coste sin IVA: no hay nada que trasladar a la OT SWF');
        datos.push({
          key: `pedir-${o.id}`, nivel: pc ? (pc.dias >= 7 ? 'r' : 'g') : 'o', titulo: `Pedir a la SWF ${faltan.join(' y ')}: ${o.subject}`, grupo: G.pedir, asunto: o.subject, app: app(o), tiques: base,
          personas: { asignado: nombre(o.assigned_to, me) }, meta, accion: 'pedir', faltan, pedida: Boolean(pc),
        });
      }
    }
  }

  // Otros tiques de los lotes (Tarea, Defecto, Entrega SW…) asignados a mis personas; no los hijos en Ejecutada
  const sinPadre = otrosAsignados.map((i) => i.parent && i.parent.id).filter((id) => id && !padrePorId.has(id));
  if (sinPadre.length) (await gp.issuesByIds(sinPadre)).forEach((x) => padrePorId.set(x.id, x));
  // (los que se validan con su OT); los que siguen en manos de la SWF sí salen, porque pueden traer una pregunta
  const yaSalen = new Set(actuar.flatMap((a) => (a.extra || []).filter((x) => x.tiques && !x.mal).flatMap((x) => x.tiques.map((t) => t.id))));
  for (const i of otrosAsignados) {
    if (yaSalen.has(i.id) || excluido(i)) continue;
    const padre = i.parent ? padrePorId.get(i.parent.id) : null;
    actuar.push(avisoAsignado(i, [tique(gp, i, { lote: i._lote.nombre }), ...(padre ? [tique(gp, padre)] : [])]));
  }

  // Comparaciones por OT SWF (una vez por OT SWF aunque tenga varias OT mías)
  for (const p of otSwf) {
    if (excluido(p)) continue;
    const kids = hijas.get(p.id) || [];
    if (!kids.length) continue;
    if (!filtro.propia(p) && !kids.some((k) => filtro.enDatos(k))) continue;
    const vivas = kids.filter((k) => estadoDe(k) !== 'Cancelada');
    const links = [...kids.map((k) => tique(gp, k)), tique(gp, p, { mal: true })];
    const apps1 = [...new Set(kids.map(app).filter(Boolean))].join(', ');
    const n = kids.length > 1 ? ` (según sus ${kids.length} OT)` : '';

    const conj = estadoConjunto(kids);
    if (estadoIncoherente(kids, estadoDe(p))) {
      datos.push({
        key: `estado-${p.id}`, nivel: 'o', titulo: `Estado incoherente: ${p.subject}`, grupo: G.estado, asunto: p.subject, principal: links.length - 1, app: apps1, tiques: links,
        meta: [`OT: ${conj}${n}`, `OT SWF: ${estadoDe(p)}`, `debería estar en ${ESPERADO[conj].join(' / ')}`,
          ...(PROPUESTO[conj] === 'Resuelta' ? [propuestoPara(conj, estadoDe(p)) === 'Resuelta' ? 'pasarla a Resuelta le corresponde a la SWF' : 'la OP la adelanta hasta En curso; Resuelta la pasa la SWF'] : [])],
        propuesto: propuestoPara(conj, estadoDe(p)), accion: propuestoPara(conj, estadoDe(p)) === 'Resuelta' ? null : 'trasladar',
      });
    } else if (estadoDe(p) === PTE_ESTIMACION && conCalculadoraEn(p).length) {
      // La SWF ya ha subido la calculadora (aunque la OT siga en valoración): la OT SWF puede pasar a «Pte. Aprobación»
      const calc = conCalculadoraEn(p);
      const enlaces = [...links];
      for (const c of calc) if (!kids.some((k) => k.id === c.id)) enlaces.splice(enlaces.length - 1, 0, tique(gp, c));
      datos.push({
        key: `estado-${p.id}`, nivel: 'o', titulo: `La SWF ha subido la calculadora: ${p.subject}`, grupo: G.estado, asunto: p.subject, principal: enlaces.length - 1, app: apps1, tiques: enlaces,
        meta: [`calculadora de detalle en ${calc.map((c) => `OT #${c.id}`).join(', ')}`, `OT: ${conj}${n}`, `OT SWF: ${PTE_ESTIMACION} → debería pasar a Pte. Aprobación`],
        propuesto: 'Pte. Aprobación', accion: 'trasladar', porCalculadora: true,
      });
    }

    // HBS e importe: en cuanto la SWF los informa en la OT, aunque la valoración no esté aprobada todavía
    const sumaHbs = sumaCf(vivas, CF.HBS);
    const sumaCoste = sumaCf(vivas, CF.COSTE);
    const hbs = num(cf(p, CF.HBS)) || 0;
    const importe = num(cf(p, CF.IMPORTE)) || 0;
    const difHbs = sumaHbs > 0 && Math.abs(sumaHbs - hbs) > 0.005;
    const difImporte = sumaCoste > 0 && Math.abs(sumaCoste - importe) > 0.005;
    if (difHbs || difImporte) {
      const meta = [];
      if (difHbs) meta.push(`Unidades HBS: OT SWF ${fmtNum(hbs)} · suma de sus OT = ${fmtNum(sumaHbs)}`);
      if (difImporte) meta.push(`Importe sin IVA: OT SWF ${fmtNum(importe)} · coste sin IVA de sus OT = ${fmtNum(sumaCoste)}`);
      datos.push({
        key: `hbs-${p.id}`, nivel: 'g', titulo: `${difHbs && difImporte ? 'HBS e importe' : difHbs ? 'Unidades HBS' : 'Importe'} por trasladar: ${p.subject}`, grupo: G.hbs, asunto: p.subject, principal: links.length - 1, app: apps1, tiques: links,
        meta, accion: 'hbs',
      });
    }

    // Las fechas se trasladan una vez aprobada la valoración (OT en curso o más avanzada)
    const aprobada = conj && ORDEN.indexOf(conj) >= ORDEN.indexOf('En curso');
    if (!aprobada) continue;
    const ini = maxFecha(vivas.map((k) => cf(k, CF.FIN_INICIAL)));
    const act = maxFecha(vivas.map((k) => cf(k, CF.FIN_ACTUAL)));
    const pIni = cf(p, CF.FIN_INICIAL);
    const pAct = cf(p, CF.FIN_ACTUAL);
    if ((ini && ini !== pIni) || (act && act !== pAct)) {
      datos.push({
        key: `fechas-${p.id}`, nivel: 'o', titulo: `Fechas fin estimadas distintas: ${p.subject}`, grupo: G.fechas, asunto: p.subject, principal: links.length - 1, app: apps1, tiques: links,
        meta: [`OT${n}: inicial ${isoToDmy(ini) || '—'} · actual ${isoToDmy(act) || '—'}`, `OT SWF: inicial ${isoToDmy(pIni) || '—'} · actual ${isoToDmy(pAct) || '—'}`],
        accion: 'fechas',
      });
    }

  }

  const orden = { r: 0, o: 1, g: 2 };
  const ord = (a, b) => orden[a.nivel] - orden[b.nivel];
  return { actuar: actuar.sort(ord), datos: datos.sort(ord), total: ots.length, excluidas };
}

module.exports = { cargarLotes, estadoConjunto, estadoIncoherente, tieneCalculadora, maxFecha, propuestoPara, ESPERADO, PROPUESTO };
