'use strict';
// Paso 5 de la Fase 2: trasladar a la OT SWF (Gestión de la Demanda) lo que dicen sus OT (Lote 3/4).
//  - trasladar: estado (aviso «Estado incoherente»). Se recalcula con las OT releídas; solo hacia delante.
//    Pasar a «Resuelta» es de la SWF: no se ofrece. La OT SWF no se retrocede desde la aplicación.
//  - fechas: Fecha fin estimada (inicial) y (actual) = la mayor de sus OT vivas (aviso «Fechas fin estimadas distintas»).
//  - hbs: Unidades HBS = suma de las HBS de sus OT vivas e Importe sin IVA (cf_1284) = suma del «Coste sin IVA» (cf_75)
//    de sus OT vivas (aviso «HBS e importe por trasladar»). Se ofrece en cuanto la SWF los informa, aunque la
//    valoración no esté aprobada todavía. Solo se proponen los que difieren.
// Solo se escribe en la OT SWF; las OT no se tocan. Fechas y HBS se muestran editables con el valor calculado.
const { isoDate, cf, num, fmtNum, isoToDmy } = require('../util');
const { TRACKER, CF } = require('../bandeja/comun');
const { estadoConjunto, estadoIncoherente, maxFecha, tieneCalculadora, propuestoPara, PROPUESTO } = require('../bandeja/lotes');

const ORDEN_SWF = ['Borrador', 'Nueva', 'Pte. Estimación/Análisis', 'Pte. Aprobación', 'Pte. Planificación', 'Planificada', 'En espera', 'En curso', 'Bloqueada', 'Resuelta', 'Validada', 'Cerrada (facturada)'];
const DE_LA_SWF = ['Resuelta'];

/** Relee la OT SWF y sus OT del aviso (los tiques del aviso: las OT y, al final, la OT SWF). */
async function leerAviso(gp, aviso, accion) {
  if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
  // También como acción secundaria (p. ej. «Trasladar estado» dentro de «Pendiente de validar»)
  if (aviso.accion !== accion && !(aviso.extra || []).includes(accion)) throw new Error('Esta acción no corresponde a este aviso');
  const leidos = await Promise.all((aviso.tiques || []).map((t) => gp.issue(t.id)));
  const swf = leidos.find((i) => i && i.tracker && i.tracker.id === TRACKER.OT_SWF);
  if (!swf) throw new Error('El aviso no tiene OT SWF');
  // Todas las OT de la OT SWF (no solo las del aviso), releídas; si no se pueden leer, las del aviso
  const hijas = await gp.issues({ parent_id: swf.id, status_id: '*', tracker_id: TRACKER.OT }).catch(() => []);
  const ots = hijas.length ? hijas : leidos.filter((i) => i && i.tracker && i.tracker.id === TRACKER.OT);
  if (!ots.length) throw new Error('El aviso no tiene OT');
  const vivas = ots.filter((o) => o.status.name !== 'Cancelada');
  return { swf, ots, vivas, n: ots.length > 1 ? ` (según sus ${ots.length} OT)` : '' };
}

const subtitulo = (swf) => `OT SWF #${swf.id} · ${swf.subject}`;
const sumaDe = (ots, id) => Math.round(ots.reduce((s, o) => s + (num(cf(o, id)) || 0), 0) * 100) / 100;
const hbsDe = (ots) => sumaDe(ots, CF.HBS);

const TIPOS = {
  async trasladar({ gp, aviso, hoy = new Date() }) {
    const { swf, ots, vivas, n } = await leerAviso(gp, aviso, 'trasladar');
    const actual = swf.status.name;
    const conj = estadoConjunto(ots);
    // OT SWF en «Pte. Estimación/Análisis» cuya OT ya tiene la calculadora de detalle (aunque siga en valoración) → «Pte. Aprobación»
    if (actual === 'Pte. Estimación/Análisis' && !(conj && estadoIncoherente(ots, actual))) {
      const conAdj = await Promise.all(ots.map((o) => gp.issue(o.id, 'attachments')));
      const calc = conAdj.filter((o) => o && tieneCalculadora(o));
      if (!calc.length) throw new Error(`Ninguna OT de la OT SWF #${swf.id} tiene aún la calculadora de detalle: actualiza la bandeja.`);
      return {
        titulo: 'Trasladar estado a la OT SWF', subtitulo: subtitulo(swf),
        specs: [{ id: swf.id, destino: 'Pte. Aprobación', propuestos: { assigned_to_id: null }, noMostrar: ['Contrato asociado'] }],
        avisos: [`La SWF ha subido la calculadora de detalle (${calc.map((o) => `OT #${o.id}`).join(', ')}): la OT SWF pasa de «${actual}» a «Pte. Aprobación».`],
      };
    }
    if (!conj || !estadoIncoherente(ots, actual)) throw new Error(`La OT SWF #${swf.id} ya es coherente con sus OT («${actual}»): actualiza la bandeja.`);
    // Resuelta es de la SWF: si la OT SWF se ha quedado atrás, la OP la adelanta hasta «En curso»
    const destino = propuestoPara(conj, actual);
    if (DE_LA_SWF.includes(destino)) throw new Error(`Pasar la OT SWF a «${destino}» le corresponde a la SWF: la aplicación no lo hace.`);
    if (destino !== 'Descartada') {
      const a = ORDEN_SWF.indexOf(actual);
      const d = ORDEN_SWF.indexOf(destino);
      if (a < 0) throw new Error(`La OT SWF #${swf.id} está en «${actual}»: revísala en GpSAE (la aplicación no la mueve desde ese estado).`);
      if (a > d) throw new Error(`La OT SWF #${swf.id} («${actual}») va por delante de sus OT («${conj}»): revísalo en GpSAE; la aplicación no la retrocede.`);
    }
    const avisos = PROPUESTO[conj] === destino
      ? [`Las OT están en «${conj}»${n}: la OT SWF debería estar en «${destino}».`]
      : [`Las OT están en «${conj}»${n}: la OT SWF debería estar en «${PROPUESTO[conj]}», pero eso le corresponde a la SWF. Se adelanta hasta «${destino}», pasando por los estados intermedios que pida GpSAE.`];
    const spec = {
      id: swf.id,
      destino,
      // Solo se usan si GpSAE los pide y están vacíos (p. ej. al pasar a «Pte. Planificación»)
      predeterminados: { 'Fecha de aprobación': isoDate(hoy), 'Unidades HBS': String(hbsDe(vivas)) },
      propuestos: { assigned_to_id: null },
      noMostrar: ['Contrato asociado'],
    };
    return { titulo: 'Trasladar estado a la OT SWF', subtitulo: subtitulo(swf), specs: [spec], avisos };
  },

  async fechas({ gp, aviso }) {
    const { swf, vivas, n } = await leerAviso(gp, aviso, 'fechas');
    const ini = maxFecha(vivas.map((o) => cf(o, CF.FIN_INICIAL)));
    const act = maxFecha(vivas.map((o) => cf(o, CF.FIN_ACTUAL)));
    const propuestos = {};
    if (ini && ini !== cf(swf, CF.FIN_INICIAL)) propuestos[`cf_${CF.FIN_INICIAL}`] = ini;
    if (act && act !== cf(swf, CF.FIN_ACTUAL)) propuestos[`cf_${CF.FIN_ACTUAL}`] = act;
    if (!Object.keys(propuestos).length) throw new Error(`Las fechas de la OT SWF #${swf.id} ya coinciden con las de sus OT: actualiza la bandeja.`);
    const avisos = [`Fechas de las OT${n}: inicial ${isoToDmy(ini) || '—'} · actual ${isoToDmy(act) || '—'} (la mayor de las OT no canceladas).`];
    return { titulo: 'Copiar fechas fin estimadas a la OT SWF', subtitulo: subtitulo(swf), specs: [{ id: swf.id, propuestos }], avisos };
  },

  async hbs({ gp, aviso }) {
    const { swf, vivas, n } = await leerAviso(gp, aviso, 'hbs');
    const sumaHbs = sumaDe(vivas, CF.HBS);
    const sumaCoste = sumaDe(vivas, CF.COSTE);
    if (!(sumaHbs > 0) && !(sumaCoste > 0)) throw new Error('Las OT no tienen Unidades HBS ni coste sin IVA: no hay nada que trasladar.');
    const propuestos = {};
    const avisos = [];
    if (sumaHbs > 0 && Math.abs(sumaHbs - (num(cf(swf, CF.HBS)) || 0)) > 0.005) {
      propuestos[`cf_${CF.HBS}`] = String(sumaHbs);
      avisos.push(`Suma de las HBS de sus OT${n} = ${fmtNum(sumaHbs)} (${vivas.map((o) => `OT #${o.id}: ${fmtNum(num(cf(o, CF.HBS)) || 0)}`).join(' · ')}).`);
    }
    if (sumaCoste > 0 && Math.abs(sumaCoste - (num(cf(swf, CF.IMPORTE)) || 0)) > 0.005) {
      propuestos[`cf_${CF.IMPORTE}`] = String(sumaCoste);
      avisos.push(`Suma del coste sin IVA de sus OT${n} = ${fmtNum(sumaCoste)} (${vivas.map((o) => `OT #${o.id}: ${fmtNum(num(cf(o, CF.COSTE)) || 0)}`).join(' · ')}) → «Importe sin IVA» de la OT SWF.`);
    }
    if (!Object.keys(propuestos).length) throw new Error(`Las Unidades HBS y el importe de la OT SWF #${swf.id} ya coinciden: actualiza la bandeja.`);
    return { titulo: 'Trasladar HBS e importe a la OT SWF', subtitulo: subtitulo(swf), specs: [{ id: swf.id, propuestos }], avisos };
  },
};

module.exports = { TIPOS };
