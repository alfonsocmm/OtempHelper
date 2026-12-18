'use strict';
// Paso 2 de la Fase 2: acciones que solo añaden un comentario (nota) a un tique.
// comentar (SSL, Oficina de Proyectos), responder (OT en Valoración de los Lotes) y pedir a la SWF (calculadora y/o fecha fin).
// El tique sale siempre del aviso de la bandeja (no de un id que mande la interfaz).

const { crearPersonas } = require('../bandeja/comun');

const CALC = 'calculadora de detalle';
const NOMENCLATURA = 'AAAAMMDD-NNNN-Calculadora de detalle vWWrZZ';

/** Texto por defecto de «Pedir a la SWF» (FASE2.md §4.E); si faltan las dos cosas, una sola nota. */
function textoPedir(faltan, estadoOt) {
  const calc = faltan.some((f) => f.startsWith(CALC));
  const fecha = faltan.some((f) => /fecha fin/i.test(f));
  const motivo = estadoOt === 'Propuesta' ? 'Para poder aprobar la valoración, por favor ' : 'Por favor, ';
  if (calc && fecha) return `Buenos días. ${motivo}adjuntad la calculadora de detalle (${NOMENCLATURA}) e informad la Fecha fin estimada (inicial) y (actual) de la OT. Gracias.`;
  if (calc) return `Buenos días. ${motivo}adjuntad la calculadora de detalle (${NOMENCLATURA}). Gracias.`;
  if (fecha) return 'Buenos días. Por favor, informad la Fecha fin estimada (inicial) y (actual) de la OT. Gracias.';
  return '';
}

function principal(aviso) {
  const t = aviso && aviso.tiques && aviso.tiques[0];
  if (!t) throw new Error('El aviso no tiene tique');
  return t;
}

function exigir(aviso, ...acciones) {
  if (!aviso) throw new Error('El aviso ya no está en la bandeja: actualiza el bloque y vuelve a intentarlo.');
  // La acción puede ser la principal del aviso o una secundaria (p. ej. «Pedir a la SWF» dentro de «Pendiente de validar»)
  const secundarias = (aviso.extra || []).filter((x) => typeof x === 'string');
  if (!acciones.some((x) => x === aviso.accion || secundarias.includes(x))) throw new Error('Esta acción no corresponde a este aviso');
}

const TIPOS = {
  async comentar({ aviso }) {
    exigir(aviso, 'comentar');
    const t = principal(aviso);
    return { titulo: 'Añadir comentario', subtitulo: `${t.label} · ${aviso.titulo}`, specs: [{ id: t.id, nota: '' }], notaObligatoria: true };
  },

  // Responder y reasignar: se propone devolver el tique a quien lo asignó (combo con los asignables de GpSAE; se puede elegir otro
  // o dejarlo como está, y entonces no se envía).
  async responder({ aviso }) {
    exigir(aviso, 'responder');
    const t = principal(aviso);
    const d = aviso.devolverA;
    return {
      titulo: 'Responder y reasignar', subtitulo: `${t.label} · ${aviso.titulo}`,
      specs: [{ id: t.id, nota: '', propuestos: { assigned_to_id: d ? String(d.id) : null } }],
      notaObligatoria: true,
      avisos: [d ? `Se propone devolverlo a ${d.name}, que te lo asignó. Puedes elegir a otra persona o dejar el asignado actual.` : 'Puedes reasignarlo a otra persona o dejar el asignado actual.'],
    };
  },

  // Pedir a la SWF (calculadora y/o fecha fin): comentario + asignar la OT a la SWF, para que vea que tiene una acción pendiente.
  // En «Ejecutada - Pdte de Validar» no se puede asignar a la SWF: la OT vuelve a «En curso».
  async pedir({ gp, aviso, me }) {
    exigir(aviso, 'pedir');
    const t = principal(aviso);
    const faltan = aviso.faltan || [];
    const i = await gp.issue(t.id, 'journals');
    if (!i) throw new Error(`No existe el tique #${t.id}`);
    const swf = aQuienPedir(i, crearPersonas(me));
    const spec = { id: i.id, nota: textoPedir(faltan, i.status.name), propuestos: { assigned_to_id: swf ? String(swf.valor) : null } };
    const avisos = [];
    if (i.status.name === EJECUTADA) {
      spec.destino = 'En curso';
      avisos.push(`La OT está en «${EJECUTADA}», donde no se puede asignar a la SWF: vuelve a «En curso» para que la SWF tenga la acción pendiente.`);
    }
    avisos.push(swf
      ? `Se propone asignarla a ${swf.texto} para que la SWF vea que tiene una acción pendiente. Puedes elegir a otra persona o grupo.`
      : `Ya está asignada a ${i.assigned_to ? i.assigned_to.name : 'nadie'}: puedes dejarla así o elegir a otra persona o grupo de la SWF.`);
    if (aviso.pedida) avisos.push('Ya se pidió antes (consta en los comentarios): este comentario lo recuerda.');
    return {
      titulo: `Pedir a la SWF ${faltan.join(' y ')}`,
      subtitulo: `${t.label} · ${aviso.asunto || aviso.titulo}`,
      specs: [spec],
      notaObligatoria: true,
      avisos,
    };
  },
};

const EJECUTADA = 'Ejecutada - Pdte de Validar';

/**
 * A quién asignar la OT al pedir algo a la SWF (null = ya está asignada fuera de la OP: se deja).
 * Por orden: el último asignado que no era de la OP (histórico), el autor si no es de la OP o el grupo de demandas de la SWF
 * del lote (por su nombre; si GpSAE no lo ofrece como asignable, se queda el actual).
 */
function aQuienPedir(i, personas) {
  if (i.assigned_to && !personas.esOP(i.assigned_to)) return null;
  for (const j of [...(i.journals || [])].reverse()) {
    const d = (j.details || []).find((x) => x.name === 'assigned_to_id' && x.old_value);
    if (!d) continue;
    // El histórico solo trae el id: se da por bueno si no es una persona de la OP conocida (el combo mostrará su nombre)
    const u = { id: Number(d.old_value), name: '' };
    if (u.id && !(i.assigned_to && i.assigned_to.id === u.id) && !personas.esOP(u) && !esIdOp(u.id, i, personas)) return { valor: u.id, texto: 'quien la tenía antes en la SWF' };
  }
  if (i.author && !personas.esOP(i.author)) return { valor: i.author.id, texto: i.author.name };
  const grupo = /ceeta/i.test((i.project && i.project.name) || '') ? 'GPI - SWF (CEETA) Demandas' : 'GPI - SWF (SAE) Demandas';
  return { valor: grupo, texto: grupo };
}

/** ¿El id corresponde a alguien de la OP que aparece con nombre en el tique (autor, asignado o autor de notas)? */
function esIdOp(id, i, personas) {
  const conocidos = [i.author, i.assigned_to, ...(i.journals || []).map((j) => j.user)].filter(Boolean);
  const u = conocidos.find((x) => Number(x.id) === Number(id));
  return Boolean(u && personas.esOP(u));
}

module.exports = { TIPOS, textoPedir };
