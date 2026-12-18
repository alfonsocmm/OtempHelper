'use strict';
// Registro de acciones de la Fase 2 y gestión de planes preparados.
// La interfaz pide «preparar» una acción (tipo + datos mínimos, p. ej. el id del aviso); el proceso principal
// construye el plan, lo guarda y devuelve una vista previa. Para aplicar, la interfaz solo envía el id del plan
// y los valores que el usuario ha confirmado en los campos mostrados: nunca un cambio arbitrario.
const crypto = require('crypto');

/**
 * TIPOS[tipo] = async ({ gp, me, cfg }, datos) => ({ titulo, subtitulo, specs: [spec…], notaObligatoria? })
 * spec: { id, destino?, propuestos?, ocultos?, nota?, notaEditable? } (ver motor.preparar).
 * Se irán añadiendo en los pasos 2-7 (comentar, pedir, aprobar, devolver, validar, trasladar…).
 */
const TIPOS = {
  ...require('./notas').TIPOS, // paso 2: comentar, responder, pedir
  ...require('./valoracion').TIPOS, // paso 3: aprobar, devolver
  ...require('./validar').TIPOS, // paso 4: validar
  ...require('./trasladar').TIPOS, // paso 5: trasladar, fechas, hbs
  ...require('./relacionar').TIPOS, // paso 6: relacionar
  ...require('./op25').TIPOS, // paso 7: cerrar, empezar
};

/** Avisos de un bloque de la bandeja (resultado guardado en caché por bandeja:cargar). */
function avisosDe(resultado) {
  const d = resultado && resultado.ok ? resultado.data : null;
  if (!d) return [];
  return [...(d.actuar || []), ...(d.datos || []), ...(d.ssl || []), ...(d.op || [])];
}

const CADUCIDAD = 30 * 60 * 1000; // un plan sin aplicar caduca a los 30 minutos

function crearGestor({ crearMotor }) {
  const planes = new Map();

  function limpiar() {
    const ahora = Date.now();
    for (const [id, p] of planes) if (ahora - p.creado > CADUCIDAD) planes.delete(id);
  }

  async function preparar(ctx, tipo, datos) {
    limpiar();
    const def = TIPOS[tipo];
    if (!def) throw new Error(`Acción desconocida: ${tipo}`);
    const { titulo, subtitulo, specs, notaObligatoria, notaPlantilla, avisos } = await def(ctx, datos || {});
    const motor = crearMotor();
    const plan = await motor.prepararPlan({ titulo, subtitulo, specs });
    plan.id = crypto.randomUUID();
    plan.notaObligatoria = Boolean(notaObligatoria);
    plan.notaPlantilla = notaPlantilla || null; // texto de partida que hay que completar (p. ej. el motivo al devolver)
    plan.avisos = avisos || [];
    planes.set(plan.id, { plan, motor, creado: Date.now() });
    return plan;
  }

  /** entrada: { valores: { k: { idCampo: valor } }, notas: { k: texto } } (k = índice del cambio en el plan). */
  async function aplicar(planId, entrada = {}) {
    const p = planes.get(planId);
    if (!p) throw new Error('La vista previa ha caducado o ya no existe: vuelve a preparar la acción.');
    const { plan, motor } = p;
    if (p.aplicando) throw new Error('El plan ya se está aplicando');
    const notas = entrada.notas || {};
    for (const [k, t] of Object.entries(notas)) {
      const c = plan.cambios[Number(k)];
      // Solo se acepta comentario donde la acción lo prevé (la ventana solo lo muestra ahí)
      if (!c || c.spec.notaEditable === false || c.spec.nota === undefined) continue;
      if (c.resultado && c.resultado.estado === 'hecho') continue;
      c.nota = String(t || '').slice(0, 20000);
    }
    // Cambios opcionales desmarcados (solo antes de empezar a aplicar): se omiten con los que dependen de ellos
    if (Array.isArray(entrada.omitir) && !plan.cambios.some((c) => c.log && c.log.length)) {
      const omit = new Set(entrada.omitir.map(Number).filter((k) => plan.cambios[k] && plan.cambios[k].spec.opcional));
      for (let cambio = true; cambio;) {
        cambio = false;
        plan.cambios.forEach((c, k) => {
          if (!omit.has(k) && (c.spec.dependeDe || []).some((d) => omit.has(d))) { omit.add(k); cambio = true; }
        });
      }
      plan.cambios.forEach((c, k) => { c.omitido = omit.has(k); });
      if (plan.cambios.every((c) => c.omitido)) throw new Error('No hay nada marcado para aplicar');
    }
    const conNota = plan.cambios.filter((c) => !c.omitido).filter((c) => c.spec.nota !== undefined && !(c.resultado && c.resultado.estado === 'hecho'));
    if (plan.notaObligatoria && conNota.some((c) => !String(c.nota || '').trim())) throw new Error('El comentario es obligatorio');
    if (plan.notaPlantilla && conNota.some((c) => String(c.nota || '').trim() === plan.notaPlantilla.trim())) throw new Error('Completa el comentario (por ejemplo, el motivo)');
    p.aplicando = true;
    try {
      const r = await motor.aplicarPlan(plan, entrada.valores || {});
      if (r.estado === 'hecho') planes.delete(planId);
      return { ...r, plan };
    } finally {
      p.aplicando = false;
    }
  }

  return { preparar, aplicar, descartar: (id) => planes.delete(id), _planes: planes };
}

module.exports = { TIPOS, crearGestor, avisosDe };
