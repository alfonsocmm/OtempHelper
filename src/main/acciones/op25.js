'use strict';
// Paso 7 de la Fase 2: Oficina de Proyectos (op-25).
//  - cerrar: cierre de bimestres pasados (aviso «Tiques abiertos de bimestres pasados»). Todos sus tiques a «Final»,
//    de abajo arriba (Tareas antes que su OT OTEMP), cada uno con casilla y el comentario «Cierre del bimestre MMAA-MMAA
//    para facturación.». Un tique con hijos abiertos que no se cierran en el plan (de otra persona o de otro periodo) queda fuera, con aviso.
//  - empezar: «Pasar a En curso» un tique sin empezar. Si GpSAE pide la Versión prevista, se propone la del bimestre en curso;
//    Fecha fin estimada = último día del bimestre de la versión elegida (se recalcula al cambiarla); Unidades HBS = 0 sin mostrarlo.
//  - finalizar: llevar una OT OTEMP (o Tarea) a «Final» cuando está terminada (aviso «Listas para cerrar» o desde el seguimiento):
//    sus hijos abiertos antes, de abajo arriba, y el camino de estados que pida GpSAE (comprobado paso a paso).
const { isoDate } = require('../util');
const { TRACKER } = require('../bandeja/comun');
const { bimestreDe, finDeBimestre, SIN_EMPEZAR } = require('../bandeja/op');

const notaCierre = (i) => `Cierre del bimestre ${i.fixed_version ? i.fixed_version.name : ''} para facturación.`.replace('  ', ' ');
const etiqueta = (i) => `${i.tracker ? i.tracker.name : 'Tique'} #${i.id}`;

const TIPOS = {
  async cerrar({ gp, aviso, hoy = new Date() }) {
    if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
    if (aviso.accion !== 'cerrar') throw new Error('Esta acción no corresponde a este aviso');
    const hoyIso = isoDate(hoy);
    // Releídos: siguen abiertos y de un bimestre ya terminado
    const leidos = await Promise.all(aviso.tiques.map((t) => gp.issue(t.id)));
    const abiertos = leidos.filter((i) => i && i.status && !i.status.is_closed && i.tracker.id !== TRACKER.PROYECTO);
    const enPlazo = abiertos.filter((i) => {
      const fin = finDeBimestre(i.fixed_version && i.fixed_version.name);
      return fin && fin < hoyIso;
    });
    if (!enPlazo.length) throw new Error('Ya no quedan tiques abiertos de bimestres pasados: actualiza la bandeja.');

    // Hijos abiertos de cada uno; fuera los que tienen hijos que no se cierran en este plan (y, en cadena, sus padres)
    const hijos = new Map(await Promise.all(enPlazo.map(async (i) => [i.id, await gp.issues({ parent_id: i.id, status_id: 'o' })])));
    const enPlan = new Set(enPlazo.map((i) => i.id));
    const avisos = [];
    for (let cambio = true; cambio;) {
      cambio = false;
      for (const i of enPlazo) {
        if (!enPlan.has(i.id)) continue;
        const fuera = hijos.get(i.id).filter((h) => !enPlan.has(h.id));
        if (fuera.length) {
          enPlan.delete(i.id);
          cambio = true;
          avisos.push(`${etiqueta(i)} no se cierra: tiene hijos abiertos que no entran en este cierre (${fuera.map((h) => `${etiqueta(h)}, ${h.status.name}`).join('; ')}).`);
        }
      }
    }
    // Orden de abajo arriba: primero los que no tienen hijos pendientes en el plan
    const specs = [];
    const indice = new Map();
    const pendientes = enPlazo.filter((i) => enPlan.has(i.id));
    while (pendientes.length) {
      const k = pendientes.findIndex((i) => hijos.get(i.id).every((h) => indice.has(h.id)));
      const [i] = pendientes.splice(k < 0 ? 0 : k, 1);
      indice.set(i.id, specs.length);
      specs.push({
        id: i.id, destino: 'Final', opcional: true, nota: notaCierre(i), notaEditable: false,
        // Si GpSAE los pide vacíos: HBS 0 sin mostrarlo y fecha fin = último día del bimestre del tique
        predeterminados: { 'Unidades HBS': '0', 'Fecha fin estimada': finDeBimestre(i.fixed_version.name) },
        ocultos: ['Unidades HBS'],
        dependeDe: hijos.get(i.id).map((h) => indice.get(h.id)).filter((x) => x != null),
      });
    }
    if (!specs.length) throw new Error(avisos.join(' '));
    const periodos = [...new Set(enPlazo.filter((i) => enPlan.has(i.id)).map((i) => i.fixed_version.name))].sort();
    avisos.unshift(`Se pasan a «Final» ${specs.length} tique(s) de ${periodos.join(', ')}, de abajo arriba. Desmarca los que aún no quieras cerrar (tampoco se cerrará su OT OTEMP). Si GpSAE pide datos obligatorios vacíos, se te pedirán.`);
    return { titulo: 'Cerrar bimestre para facturación', subtitulo: periodos.join(', '), specs, avisos };
  },

  // Finalizar: llevar una OT OTEMP (o una Tarea) hasta «Final» cuando el trabajo está hecho, aunque su bimestre no haya
  // terminado. Primero sus hijos abiertos (de abajo arriba, con casilla) y después el tique, por los estados que haga falta
  // (En curso → Ejecutada - Pdte de Validar → Final), cada paso comprobado en GpSAE.
  async finalizar({ gp, aviso }) {
    if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
    if (aviso.accion !== 'finalizar' && !(aviso.extra || []).includes('finalizar')) throw new Error('Esta acción no corresponde a este aviso');
    const i = await gp.issue(aviso.tiques[0].id);
    if (!i || ![TRACKER.TAREA, TRACKER.OT_OTEMP].includes(i.tracker.id)) throw new Error('El tique del aviso no es una Tarea ni una OT OTEMP');
    if (i.status.is_closed) throw new Error(`${etiqueta(i)} ya está cerrado («${i.status.name}»): actualiza la bandeja.`);
    const specs = [];
    const avisos = [];
    const predet = (x) => ({ 'Unidades HBS': '0', ...(finDeBimestre(x.fixed_version && x.fixed_version.name) ? { 'Fecha fin estimada': finDeBimestre(x.fixed_version.name) } : {}) });
    // Hijos abiertos (y nietos), de abajo arriba
    async function hijos(id, prof = 0) {
      const out = [];
      for (const h of await gp.issues({ parent_id: id, status_id: 'o' })) {
        if (h.tracker && h.tracker.id === TRACKER.PROYECTO) continue;
        const deps = prof < 3 ? await hijos(h.id, prof + 1) : [];
        specs.push({ id: h.id, destino: 'Final', opcional: true, predeterminados: predet(h), ocultos: ['Unidades HBS'], dependeDe: deps });
        out.push(specs.length - 1);
      }
      return out;
    }
    const deps = await hijos(i.id);
    if (deps.length) avisos.push(`${etiqueta(i)} tiene ${specs.length} tique(s) abiertos: se pasan antes a «Final». Desmarca los que aún no estén terminados (entonces ${etiqueta(i)} tampoco se cerrará).`);
    specs.push({ id: i.id, destino: 'Final', nota: 'Trabajo finalizado.', predeterminados: predet(i), ocultos: ['Unidades HBS'], dependeDe: deps });
    avisos.push('Se pasa por los estados intermedios que pida GpSAE (normalmente «Ejecutada - Pdte de Validar» y después «Final»). Si GpSAE pide datos obligatorios vacíos, se te pedirán.');
    return { titulo: 'Finalizar', subtitulo: `${etiqueta(i)} · ${i.subject}`, specs, avisos };
  },

  async empezar({ gp, aviso, hoy = new Date() }) {
    if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
    if (aviso.accion !== 'empezar' && !(aviso.extra || []).includes('empezar')) throw new Error('Esta acción no corresponde a este aviso');
    const i = await gp.issue(aviso.tiques[0].id);
    if (!i || ![TRACKER.TAREA, TRACKER.OT_OTEMP].includes(i.tracker.id)) throw new Error('El tique del aviso no es una Tarea ni una OT OTEMP');
    if (!SIN_EMPEZAR.includes(i.status.name)) throw new Error(`${etiqueta(i)} ya no está sin empezar (ahora «${i.status.name}»): actualiza la bandeja.`);
    const bim = bimestreDe(hoy);
    const version = i.fixed_version ? i.fixed_version.name : bim;
    return {
      titulo: 'Pasar a En curso',
      subtitulo: `${etiqueta(i)} · ${i.subject}`,
      specs: [{
        id: i.id,
        destino: 'En curso',
        predeterminados: { 'Versión prevista': bim, 'Fecha fin estimada': finDeBimestre(version) || '', 'Unidades HBS': '0' },
        ocultos: ['Unidades HBS'],
        finDeVersion: { fecha: 'Fecha fin estimada', version: 'Versión prevista' },
      }],
      avisos: [],
    };
  },
};

module.exports = { TIPOS };
