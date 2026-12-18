'use strict';
// Paso 4 de la Fase 2: validar una OT de Lote 3/4 en «Ejecutada - Pdte de Validar» (aviso «Pendiente de validar»).
//
// Decisión D (FASE2.md): se muestran todos los hijos abiertos (y nietos) con casillas:
//  - los que están en «Ejecutada - Pdte de Validar» los valida la OP → marcados por defecto, pasan a «Final» de abajo arriba;
//  - los que siguen en manos de la SWF (cualquier otro estado) bloquean: ni ellos ni sus antecesores se validan,
//    y entonces no se ofrece pasar la OT a «Final».
// Si se desmarca un hijo, tampoco se cierra su padre ni la OT (dependen de él).
// OT SWF: si está en «Resuelta» y no tiene otras OT sin cerrar → «Validada» después de la OT. Si no está en «Resuelta»,
// se avisa de que debe pasarla la SWF (la OP no lo hace).
// «Versión prevista»: se muestra siempre en la OT como combo (con su valor actual) y en los hijos que no la tienen (con la de la OT).
const { TRACKER } = require('../bandeja/comun');
const { otSwfDe } = require('./valoracion');

const EJECUTADA = 'Ejecutada - Pdte de Validar';
const RESUELTA = 89;
const VALIDADA = 253;
const MAX_PROF = 4;

async function arbol(gp, id, prof = 0) {
  const hijos = await gp.issues({ parent_id: id, status_id: 'o' });
  return Promise.all(hijos.map(async (h) => ({ issue: h, hijos: prof < MAX_PROF ? await arbol(gp, h.id, prof + 1) : [] })));
}

const etiqueta = (i) => `${i.tracker ? i.tracker.name : 'Tique'} #${i.id}`;

const TIPOS = {
  async validar({ gp, aviso }) {
    if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
    if (aviso.accion !== 'validar') throw new Error('Esta acción no corresponde a este aviso');
    const t = aviso.tiques && aviso.tiques[0];
    const ot = t && (await gp.issue(t.id));
    if (!ot || !ot.tracker || ot.tracker.id !== TRACKER.OT) throw new Error('El tique del aviso no es una OT');
    if (ot.status.name !== EJECUTADA) throw new Error(`La OT #${ot.id} ya no está en «${EJECUTADA}» (ahora «${ot.status.name}»): actualiza la bandeja.`);

    const specs = [];
    const avisos = [];
    const enManosSwf = [];
    // Recorrido de abajo arriba: devuelve el índice del spec del nodo, o null si no se puede validar
    function recorrer(nodo) {
      const deps = nodo.hijos.map(recorrer);
      const i = nodo.issue;
      if (i.status.name !== EJECUTADA) {
        enManosSwf.push(`${etiqueta(i)} (${i.status.name})`);
        return null;
      }
      if (deps.some((d) => d === null)) {
        avisos.push(`${etiqueta(i)} no se puede validar: tiene hijos que siguen en manos de la SWF.`);
        return null;
      }
      // Hijo sin «Versión prevista»: se propone la de la OT (combo con las versiones que ofrece GpSAE)
      const version = i.fixed_version ? null : versionOt;
      specs.push({ id: i.id, destino: 'Final', opcional: true, dependeDe: deps, ...(i.fixed_version ? {} : { propuestos: { fixed_version_id: version } }) });
      return specs.length - 1;
    }
    const versionOt = ot.fixed_version ? String(ot.fixed_version.id) : null;
    const deps = (await arbol(gp, ot.id)).map(recorrer);

    if (enManosSwf.length) {
      avisos.unshift(`La OT no puede pasar a «Final»: ${enManosSwf.length} hijo(s) siguen en manos de la SWF: ${enManosSwf.join(', ')}. Puedes validar ya los que están ejecutados.`);
      if (!specs.length) throw new Error(avisos[0].replace('. Puedes validar ya los que están ejecutados.', '.'));
      return { titulo: 'Validar trabajo entregado', subtitulo: `OT #${ot.id} · ${ot.subject}`, specs, avisos };
    }

    // «Versión prevista» de la OT siempre a la vista (combo con su valor actual) para poder informarla o cambiarla al validar
    specs.push({ id: ot.id, destino: 'Final', nota: 'Trabajo validado.', dependeDe: deps, propuestos: { fixed_version_id: null } });
    const iOt = specs.length - 1;

    const swf = await otSwfDe(gp, ot);
    if (!swf) {
      avisos.push('La OT no cuelga de ninguna OT SWF.');
    } else if (swf.status.id !== RESUELTA) {
      avisos.push(`La OT SWF #${swf.id} está en «${swf.status.name}»: debe pasarla la SWF a «Resuelta»; después podrás validarla.`);
    } else {
      const otras = (await gp.issues({ parent_id: swf.id, status_id: 'o', tracker_id: TRACKER.OT })).filter((o) => o.id !== ot.id);
      if (otras.length) avisos.push(`La OT SWF #${swf.id} tiene ${otras.length} OT más sin cerrar (${otras.map(etiqueta).join(', ')}): se validará cuando terminen.`);
      else specs.push({ id: swf.id, destino: VALIDADA, dependeDe: [iOt] });
    }
    return { titulo: 'Validar trabajo entregado', subtitulo: `OT #${ot.id} · ${ot.subject}`, specs, avisos };
  },
};

module.exports = { TIPOS };
