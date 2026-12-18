'use strict';
// Paso 3 de la Fase 2: aprobar y devolver la valoración de una OT de Lote 3/4 (aviso «Valoración pendiente de aprobar»).
//
// Aprobar (CLAUDE.md, valores por defecto decididos por la OP):
//   1. OT SWF (Gestión de la Demanda): «Pte. Aprobación» → «Pte. Planificación» (si está en «Pte. Estimación/Análisis»,
//      el motor calcula el camino). Fecha de aprobación = hoy y Unidades HBS = 0 si están vacías (editables);
//      Responsable OT solo si está vacío (combo de GpSAE); Asignado a con su valor actual (combo con búsqueda);
//      Contrato asociado no se muestra (si está vacío, se avisa). Las fechas fin estimadas no se tocan.
//   2. OT (lote): «Propuesta» → «En curso», con comentario (editable) y Asignado a con su valor actual.
//   Primero la OT SWF: si GpSAE pide datos o falla, la OT aún no se ha tocado.
// Devolver: OT → «Valoración» con el motivo (obligatorio). La OT SWF solo se devuelve a «Pte. Estimación/Análisis»
//   si GpSAE lo permite a tu rol; si no (lo habitual), se queda en «Pte. Aprobación» y se avisa de que lo hará la SWF.
const { isoDate } = require('../util');
const { TRACKER } = require('../bandeja/comun');

const ESTADO_SWF = { ESTIMACION: 249, APROBACION: 250, PLANIFICACION: 251 };
const PLANTILLA_DEVOLVER = 'Se devuelve la valoración. Motivo: ';

/** OT SWF de una OT subiendo por los padres (puede haber OT que cuelgan de otra OT). */
async function otSwfDe(gp, ot) {
  let p = ot.parent ? await gp.issue(ot.parent.id) : null;
  for (let n = 0; p && n < 4; n++) {
    if (p.tracker && p.tracker.id === TRACKER.OT_SWF) return p;
    if (!p.tracker || p.tracker.id !== TRACKER.OT || !p.parent) return null;
    p = await gp.issue(p.parent.id);
  }
  return null;
}

/** Lee la OT del aviso y comprueba que sigue siendo una OT en «Propuesta». */
async function otDelAviso(gp, aviso) {
  if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
  if (aviso.accion !== 'aprobar') throw new Error('Esta acción no corresponde a este aviso');
  const t = aviso.tiques && aviso.tiques[0];
  const ot = t && (await gp.issue(t.id));
  if (!ot || !ot.tracker || ot.tracker.id !== TRACKER.OT) throw new Error('El tique del aviso no es una OT');
  if (ot.status.name !== 'Propuesta') throw new Error(`La OT #${ot.id} ya no está en «Propuesta» (ahora «${ot.status.name}»): actualiza la bandeja.`);
  return ot;
}

const TIPOS = {
  async aprobar({ gp, aviso, hoy = new Date() }) {
    const ot = await otDelAviso(gp, aviso);
    const swf = await otSwfDe(gp, ot);
    const specs = [];
    const avisos = [];
    if (!swf) {
      avisos.push('La OT no cuelga de ninguna OT SWF: solo se aprueba la OT.');
    } else if ([ESTADO_SWF.ESTIMACION, ESTADO_SWF.APROBACION].includes(swf.status.id)) {
      specs.push({
        id: swf.id,
        destino: ESTADO_SWF.PLANIFICACION,
        predeterminados: { 'Fecha de aprobación': isoDate(hoy), 'Unidades HBS': '0' },
        propuestos: { assigned_to_id: null },
        noMostrar: ['Contrato asociado'],
      });
    } else {
      avisos.push(`La OT SWF #${swf.id} ya está en «${swf.status.name}»: no se modifica.`);
    }
    specs.push({ id: ot.id, destino: 'En curso', propuestos: { assigned_to_id: null }, nota: 'Se aprueba la valoración.' });
    return { titulo: 'Aprobar valoración', subtitulo: `OT #${ot.id} · ${ot.subject}`, specs, avisos };
  },

  async devolver({ gp, aviso }) {
    const ot = await otDelAviso(gp, aviso);
    const swf = await otSwfDe(gp, ot);
    const specs = [{ id: ot.id, destino: 'Valoración', propuestos: { assigned_to_id: null }, nota: PLANTILLA_DEVOLVER }];
    const avisos = [];
    if (swf && swf.status.id === ESTADO_SWF.APROBACION) {
      const conPermitidos = await gp.issue(swf.id, 'allowed_statuses');
      if ((conPermitidos.allowed_statuses || []).some((s) => s.id === ESTADO_SWF.ESTIMACION)) {
        specs.unshift({ id: swf.id, destino: ESTADO_SWF.ESTIMACION });
      } else {
        avisos.push(`La OT SWF #${swf.id} se queda en «Pte. Aprobación»: tu rol no puede devolverla a «Pte. Estimación/Análisis». Lo hará la SWF.`);
      }
    }
    return { titulo: 'Devolver valoración a la SWF', subtitulo: `OT #${ot.id} · ${ot.subject}`, specs, avisos, notaObligatoria: true, notaPlantilla: PLANTILLA_DEVOLVER };
  },
};

module.exports = { TIPOS, otSwfDe, PLANTILLA_DEVOLVER };
