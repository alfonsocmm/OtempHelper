'use strict';
// Motor de cambios de la Fase 2: prepara (solo lectura) y aplica (tras confirmación) cambios sobre tiques de GpSAE.
//
// Reglas (CLAUDE.md / FASE2.md):
// - No se codifica el workflow. Si el destino está entre los estados permitidos del tique (include=allowed_statuses),
//   es un paso. Si no, el camino completo se calcula ANTES de confirmar con datos reales: estados permitidos de otros
//   tiques del mismo proyecto y tracker que ya están en cada estado intermedio (camino más corto, sin pasar por
//   estados cerrados). Así se ve entero en la vista previa y no se improvisa: al aplicar, cada paso debe coincidir
//   con el previsto y estar permitido en el propio tique; si no, se para.
// - Solo se rellenan los campos obligatorios VACÍOS del estado de cada paso (leídos del formulario de edición
//   recalculado) y los que pida expresamente la acción. Nunca se tocan opcionales.
// - Antes de escribir se relee el tique (si cambió desde la vista previa, se para); después se relee y se comprueba.
// - Si en un paso posterior aparecen obligatorios vacíos o GpSAE responde 422, se PAUSA para pedirlos y confirmar otra vez.
// - Un tique no se cierra con hijos abiertos que no se cierren antes en el mismo plan.
const { campoApi, vacio } = require('../sesion-html');
const { fold } = require('../util');

const MAX_PASOS = 8;

// Flujos documentados (CLAUDE.md, leídos del formulario de edición con el usuario de la OP en dic-2026). Solo se usan
// como previsión cuando no hay tiques de muestra para calcular el camino; cada paso se comprueba en GpSAE al aplicar.
const FLUJO_OT = ['Nueva', 'Asignada responsable', 'Valoración', 'Propuesta', 'En curso', 'Ejecutada - Pdte de Validar', 'Final'];
const FLUJOS = {
  2: ['Nueva', 'Asignada responsable', 'En curso', 'Ejecutada - Pdte de Validar', 'Final'], // Tarea (op-25, Lote 3/4)
  19: FLUJO_OT, // OT (Lote 3/4)
  219: FLUJO_OT, // OT OTEMP (op-25)
};
const AVISO_DOCUMENTADO = 'Parte del camino se ha previsto con el flujo documentado de este tipo de tique (no hay otros tiques en esos estados para comprobarlo). Al aplicar, GpSAE confirma cada paso; si alguno no está permitido, se para y te lo dice.';

class MotorError extends Error {}

const nombreTique = (i) => `${i.tracker ? i.tracker.name : 'Tique'} #${i.id}`;
const resumen = (gp, i) => ({ id: i.id, label: nombreTique(i), asunto: i.subject, estado: i.status && i.status.name, url: gp.issueUrl(i.id) });

/** Busca en los campos del formulario el que corresponde a una clave: id de formulario, «cf_1057», «assigned_to_id» o etiqueta. */
function buscarCampo(campos, clave) {
  const k = String(clave);
  const cfm = /^cf_(\d+)$/.exec(k);
  return campos.find((c) => c.id === k)
    || (cfm && campos.find((c) => c.id === `issue_custom_field_values_${cfm[1]}`))
    || campos.find((c) => c.id === `issue_${k}`)
    || campos.find((c) => fold(c.label) === fold(k))
    || null;
}

/** Valor legible de un campo (texto de la opción en los combos). */
function legible(campo, valor) {
  if (vacio(valor)) return '';
  if (!campo || !campo.opciones) return Array.isArray(valor) ? valor.join(', ') : String(valor);
  const t = (v) => (campo.opciones.find((o) => String(o.value) === String(v)) || { text: v }).text;
  return Array.isArray(valor) ? valor.map(t).join(', ') : t(valor);
}

/** Cuerpo de la API a partir de { idFormulario: valor }. */
function cuerpo(valores) {
  const out = {};
  const cfs = [];
  for (const [id, v] of Object.entries(valores)) {
    const a = campoApi(id);
    if (!a) continue;
    if (a.cf) cfs.push({ id: a.cf, value: v });
    else out[a.clave] = v;
  }
  if (cfs.length) out.custom_fields = cfs;
  return out;
}

/** Comprueba que un valor es aceptable para el campo (combos: solo valores de la lista; fechas aaaa-mm-dd). */
function validar(campo, valor) {
  if (campo.obligatorio && vacio(valor)) return `«${campo.label}» es obligatorio`;
  if (vacio(valor)) return null;
  if (campo.opciones) {
    const ok = new Set(campo.opciones.map((o) => String(o.value)));
    if ([].concat(valor).some((v) => !ok.has(String(v)))) return `«${campo.label}»: elige un valor de la lista`;
  }
  if (campo.tipo === 'fecha' && !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return `«${campo.label}»: fecha no válida`;
  if (campo.tipo === 'numero' && !/^-?\d+([.,]\d+)?$/.test(String(valor).trim())) return `«${campo.label}»: número no válido`;
  return null;
}

/** ¿Coincide lo guardado con lo enviado? Números comparados como números («0» = «0.0», «148,5» = «148.50»). */
function mismoValor(real, enviado) {
  const norm = (x) => [].concat(x ?? '').map((s) => {
    const t = String(s).trim();
    return /^-?\d+([.,]\d+)?$/.test(t) ? String(Number(t.replace(',', '.'))) : t;
  }).sort().join('|');
  return norm(real) === norm(enviado);
}

/** «Fecha de aprobación no puede estar en blanco» → campos del formulario mencionados. */
function camposDeErrores(errores, campos) {
  return campos.filter((c) => errores.some((e) => fold(e).startsWith(fold(c.label) + ' ')));
}

function crearMotor({ gp, sesion }) {
  let estadosCache = null;
  async function estados() {
    if (!estadosCache) {
      const l = await gp.issueStatuses();
      estadosCache = new Map(l.map((s, pos) => [s.id, { ...s, pos }]));
    }
    return estadosCache;
  }
  async function resolverEstado(e) {
    const m = await estados();
    if (typeof e === 'number' || /^\d+$/.test(String(e))) return m.get(Number(e)) || null;
    return [...m.values()].find((s) => fold(s.name) === fold(e)) || null;
  }

  // Transiciones observadas en otros tiques del mismo proyecto y tracker (unión de hasta 3 muestras por estado).
  const transCache = new Map();
  async function transicionesObservadas(issue, estadoId) {
    const k = `${issue.project ? issue.project.id : ''}|${issue.tracker.id}|${estadoId}`;
    if (transCache.has(k)) return transCache.get(k);
    const d = await gp.get('/issues.json', { project_id: issue.project ? issue.project.id : undefined, tracker_id: issue.tracker.id, status_id: estadoId, limit: 4, sort: 'updated_on:desc' });
    const muestras = (d.issues || []).filter((x) => x.id !== issue.id).slice(0, 3);
    let r = null;
    for (const mu of muestras) {
      const x = await gp.issue(mu.id, 'allowed_statuses');
      if (x && Array.isArray(x.allowed_statuses)) r = [...new Set([...(r || []), ...x.allowed_statuses.map((s) => s.id)])];
    }
    transCache.set(k, r);
    return r;
  }

  /**
   * Camino de estados [actual, …, destino] o null. Un paso si el destino está permitido en el propio tique;
   * si no, el camino más corto según las transiciones observadas en otros tiques (sin pasar por estados cerrados).
   * conMuestrasEnInicio: el propio tique no ofrece aún los estados de cierre (tiene hijos que el plan cerrará antes).
   */
  async function planCamino(issue, destino, { conMuestrasEnInicio = false } = {}) {
    const m = await estados();
    const inicio = issue.status.id;
    const propios = (issue.allowed_statuses || []).map((s) => s.id);
    if (propios.includes(destino.id)) return [inicio, destino.id];
    const prev = new Map([[inicio, null]]);
    let frontera = [inicio];
    for (let prof = 0; prof < MAX_PASOS && frontera.length; prof++) {
      const siguiente = [];
      for (const x of frontera) {
        let ady = x === inicio ? propios : await transicionesObservadas(issue, x);
        if (x === inicio && conMuestrasEnInicio) ady = [...new Set([...propios, ...((await transicionesObservadas(issue, x)) || [])])];
        const orden = (ady || []).filter((y) => y !== x).sort((a, b) => ((m.get(a) || {}).pos ?? 999) - ((m.get(b) || {}).pos ?? 999));
        for (const y of orden) {
          if (prev.has(y)) continue;
          const s = m.get(y);
          if (y !== destino.id && (!s || s.is_closed)) continue;
          prev.set(y, x);
          if (y === destino.id) {
            const camino = [y];
            for (let z = x; z != null; z = prev.get(z)) camino.unshift(z);
            return camino;
          }
          siguiente.push(y);
        }
      }
      frontera = siguiente;
    }
    return caminoDocumentado(issue, destino, propios, conMuestrasEnInicio);
  }

  /**
   * Último recurso cuando no hay tiques de muestra en los estados intermedios (p. ej. OT OTEMP: casi nunca pasan por
   * Valoración/Propuesta): el flujo documentado del tracker (CLAUDE.md, leído de GpSAE en dic-2026). Es solo una
   * PREVISIÓN: el primer paso tiene que estar permitido en el propio tique y, al aplicar, cada paso se comprueba con
   * los estados permitidos reales; si GpSAE no lo permite, se para.
   */
  async function caminoDocumentado(issue, destino, propios, sinPrimerPaso) {
    const flujo = FLUJOS[issue.tracker.id];
    if (!flujo) return null;
    const ids = [];
    for (const n of flujo) {
      const s = await resolverEstado(n);
      if (!s) return null;
      ids.push(s.id);
    }
    const ini = ids.indexOf(issue.status.id);
    const fin = ids.indexOf(destino.id);
    if (ini < 0 || fin <= ini) return null;
    // Se salta hasta el estado más avanzado del flujo que el tique permite ya (sin pasar del destino)
    let desde = ini;
    for (let k = fin; k > ini; k--) if (propios.includes(ids[k])) { desde = k; break; }
    if (desde === ini && !sinPrimerPaso) return null;
    const camino = [issue.status.id, ...ids.slice(desde === ini ? ini + 1 : desde, fin + 1)];
    camino.documentado = true;
    return camino;
  }

  /** Huella de lo que importa de un tique para detectar cambios ajenos (sin los campos que Redmine recalcula en el padre). */
  const huella = (i) => JSON.stringify([
    i.status && i.status.id, i.assigned_to && i.assigned_to.id, i.subject, i.fixed_version && i.fixed_version.id, i.tracker && i.tracker.id,
    (i.custom_fields || []).map((c) => [c.id, c.value]).sort((a, b) => a[0] - b[0]),
  ]);

  async function leer(id) {
    const i = await gp.issue(id, 'allowed_statuses');
    if (!i) throw new MotorError(`No existe el tique #${id}`);
    if (!Array.isArray(i.allowed_statuses)) throw new MotorError('GpSAE no informa de los estados permitidos (allowed_statuses)');
    return i;
  }

  async function hijosAbiertos(id) {
    return gp.issues({ parent_id: id, status_id: 'o' });
  }

  async function formulario(id, estadoId) {
    if (!sesion) return null;
    try {
      return await sesion.formulario(id, estadoId);
    } catch {
      return null;
    }
  }

  /**
   * Campos a mostrar en un paso: obligatorios vacíos (con su valor por defecto si la acción lo define) + los que pide la acción.
   * spec.predeterminados: { clave: valor } solo para obligatorios vacíos. spec.noMostrar: [clave] que no se piden (ver bloqueoNoMostrar).
   */
  function camposPaso(form, propuestos, ocultos, paso, spec = {}) {
    if (!form) return [];
    const out = new Map();
    const pred = Object.entries(spec.predeterminados || {}).map(([k, v]) => [buscarCampo(form.campos, k), v]).filter(([c]) => c);
    for (const c of form.campos) {
      if (c.id === 'issue_status_id' || !c.obligatorio || !vacio(c.valor)) continue;
      const p = pred.find(([x]) => x.id === c.id);
      out.set(c.id, { ...c, actual: '', valor: p ? opcion(c, p[1]) : '', paso, obligatorio: true });
    }
    for (const [clave, v] of Object.entries(propuestos || {})) {
      const c = buscarCampo(form.campos, clave);
      if (!c) continue;
      const base = out.get(c.id) || { ...c, actual: legible(c, c.valor), paso, pedido: true };
      // null = mostrarlo con su valor actual para que el usuario pueda cambiarlo. Un valor que no está entre las opciones
      // (p. ej. reasignar a quien ya no es asignable) no se propone: se deja el actual.
      const fuera = v !== null && c.opciones && !vacio(v) && !c.opciones.some((o) => String(o.value) === String(v)) && opcion(c, v) === '';
      out.set(c.id, { ...base, valor: v === null || fuera ? (base.valor !== '' && base.valor != null ? base.valor : c.valor ?? '') : opcion(c, v) });
    }
    for (const clave of ocultos || []) {
      const c = buscarCampo(form.campos, clave);
      if (c && out.has(c.id)) out.get(c.id).oculto = true;
    }
    // Fecha que depende de la versión elegida (op-25: último día del bimestre MMAA-MMAA); la ventana la recalcula
    if (spec.finDeVersion) {
      const f = buscarCampo([...out.values()], spec.finDeVersion.fecha);
      const v = buscarCampo(form.campos, spec.finDeVersion.version);
      if (f && v) f.fechaFinDe = v.id;
    }
    return [...out.values()].map(({ selected, ...c }) => c);
  }
  /** Un valor por defecto puede darse por el texto de la opción (p. ej. la versión «1226-1226»): se traduce a su valor. */
  function opcion(c, v) {
    if (!c.opciones || c.opciones.some((o) => String(o.value) === String(v))) return v;
    const o = c.opciones.find((x) => x.text === v);
    return o ? o.value : '';
  }

  /** Obligatorios vacíos que la acción no quiere pedir (p. ej. «Contrato asociado»): se avisa en vez de fallar al guardar. */
  function bloqueoNoMostrar(campos, spec, tique) {
    const malos = (spec.noMostrar || []).map((k) => buscarCampo(campos, k)).filter((c) => c && c.obligatorio && !c.pedido && vacio(c.valor));
    return malos.length ? `${malos.map((c) => `«${c.label}»`).join(', ')} está vacío en ${tique.label}: debe informarlo la SWF antes de seguir.` : null;
  }

  /**
   * Prepara (solo lectura) el cambio de un tique.
   * spec: { id, destino?: id|nombre (por defecto, el estado actual), propuestos?: { clave: valor }, ocultos?: [clave], nota?, notaEditable? }
   * cerradosAntes: ids que el mismo plan cierra antes (hijos).
   */
  async function preparar(spec, { cerradosAntes = new Set() } = {}) {
    const i = await leer(spec.id);
    const tq = resumen(gp, i);
    if (i.tracker && i.tracker.id === 215) return { spec, tique: tq, bloqueo: 'Es un tique de tracker Proyecto: la aplicación no lo modifica.' };
    if (spec.relacion) return prepararRelacion(spec, i, tq);
    const destino = spec.destino != null ? await resolverEstado(spec.destino) : await resolverEstado(i.status.id);
    if (!destino) return { spec, tique: tq, bloqueo: `Estado destino desconocido: ${spec.destino}` };
    const cambio = { spec, tique: tq, esperado: i.updated_on, huella: huella(i), destino: { id: destino.id, name: destino.name, cerrado: Boolean(destino.is_closed) }, pasos: [], campos: [], avisos: [], nota: spec.nota || '' };
    const m = await estados();
    const nombre = (id) => (m.get(id) || { name: `estado ${id}` }).name;
    const ponerCamino = (camino, verificados) => {
      cambio.camino = camino;
      cambio.pasos = camino.slice(1).map((id, k) => ({ desde: nombre(camino[k]), hacia: nombre(id), id, verificado: k < verificados }));
    };

    let esperaHijos = false;
    if (destino.is_closed) {
      const todos = await hijosAbiertos(i.id);
      const hijos = todos.filter((h) => !cerradosAntes.has(h.id));
      if (hijos.length) {
        cambio.hijos = hijos.map((h) => resumen(gp, h));
        cambio.bloqueo = `No se puede pasar a «${destino.name}» con ${hijos.length} hijo(s) abiertos que no se cierran antes.`;
        return cambio;
      }
      esperaHijos = todos.length > 0;
    }
    if (esperaHijos && i.status.id !== destino.id) {
      // GpSAE no ofrece los estados de cierre mientras haya hijos abiertos: camino previsto con otros tiques y comprobado al aplicar
      const camino = await planCamino(i, destino, { conMuestrasEnInicio: true });
      if (!camino) {
        cambio.bloqueo = `No se ha podido determinar el camino de «${i.status.name}» a «${destino.name}» (no hay otros tiques de este tipo en los estados intermedios para comprobarlo).`;
        return cambio;
      }
      ponerCamino(camino, 0);
      if (camino.documentado) cambio.avisos.push(AVISO_DOCUMENTADO);
      cambio.hijosEnPlan = true;
      cambio.avisos.push(`Se cerrará después de sus hijos; al aplicar, GpSAE confirmará cada paso hasta «${destino.name}» y, si pide más datos obligatorios, se te pedirán.`);
      const form = await formulario(i.id);
      cambio.campos = camposPaso(form, spec.propuestos, spec.ocultos, 0, spec).filter((c) => c.pedido);
      cambio.formOk = Boolean(form);
      return cambio;
    }

    let form;
    if (i.status.id === destino.id) {
      // Sin cambio de estado (nota, fechas, HBS…): formulario del estado actual
      form = await formulario(i.id);
      cambio.camino = [i.status.id];
    } else {
      const camino = await planCamino(i, destino);
      if (!camino) {
        cambio.bloqueo = `Desde «${i.status.name}» tu rol no puede llegar a «${destino.name}» (estados permitidos ahora: ${i.allowed_statuses.filter((s) => s.id !== i.status.id).map((s) => s.name).join(', ') || 'ninguno'}).`;
        return cambio;
      }
      ponerCamino(camino, 1);
      if (camino.documentado) cambio.avisos.push(AVISO_DOCUMENTADO);
      else if (camino.length > 2) cambio.avisos.push('Camino previsto con los estados permitidos de otros tiques del mismo tipo. Al aplicar se comprueba cada paso; si GpSAE no lo permite o pide más datos obligatorios, se para y te lo dice.');
      form = await formulario(i.id, camino[1]);
    }
    if (!form && sesion) cambio.avisos.push('No se ha podido leer el formulario de GpSAE: no se conocen los obligatorios de este cambio. Si falta alguno, GpSAE lo dirá al guardar y se te pedirá.');
    // Lo que pide la acción se muestra ya y se guarda en el último paso; si el primero ya es el destino, todo va junto.
    cambio.campos = camposPaso(form, spec.propuestos, spec.ocultos, 0, spec);
    const noMostrar = bloqueoNoMostrar(cambio.campos, spec, tq);
    if (noMostrar) {
      cambio.bloqueo = noMostrar;
      return cambio;
    }
    if (form) {
      const sinCampo = Object.keys(spec.propuestos || {}).filter((k) => !buscarCampo(form.campos, k));
      if (sinCampo.length) cambio.avisos.push(`No se pueden editar ahora: ${sinCampo.join(', ')}. Se pedirán en el paso en que GpSAE los permita.`);
    }
    if (cambio.pasos.length > 1 && cambio.campos.some((c) => c.pedido)) cambio.avisos.push('Los datos de la acción se guardarán en el último paso.');
    cambio.formOk = Boolean(form);
    return cambio;
  }

  /** Cambio que solo crea una relación (sin estado ni campos). spec.relacion = { con, tipo = 'relates' }. */
  async function prepararRelacion(spec, i, tq) {
    const tipo = spec.relacion.tipo || 'relates';
    const cambio = { spec, tique: tq, esperado: i.updated_on, huella: huella(i), destino: { id: i.status.id, name: i.status.name }, pasos: [], campos: [], avisos: [], nota: '' };
    let otro;
    try {
      otro = await gp.issue(spec.relacion.con);
    } catch {
      otro = null;
    }
    if (!otro) return { ...cambio, bloqueo: `No existe el tique #${spec.relacion.con}` };
    cambio.relacion = { tipo, con: resumen(gp, otro) };
    if (otro.id === i.id) cambio.bloqueo = 'No se puede relacionar un tique consigo mismo.';
    else if (otro.tracker && otro.tracker.id === 215) cambio.bloqueo = 'El otro tique es de tracker Proyecto: la aplicación no lo modifica.';
    else if (await relacionados(i.id, otro.id)) cambio.bloqueo = `${tq.label} ya está relacionado con ${nombreTique(otro)}.`;
    return cambio;
  }
  async function relacionados(id, conId) {
    const r = (await gp.issue(id, 'relations')).relations || [];
    return r.some((x) => [x.issue_id, x.issue_to_id].includes(Number(conId)));
  }
  async function aplicarRelacion(cambio) {
    const log = cambio.log || (cambio.log = []);
    if (cambio.hecho) return { estado: 'hecho', log, tique: cambio.tique };
    const i = await gp.issue(cambio.tique.id);
    if (i.updated_on !== cambio.esperado && huella(i) !== cambio.huella) {
      return { estado: 'error', error: `El tique ${nombreTique(i)} ha cambiado en GpSAE desde que se preparó. Vuelve a prepararlo.`, conflicto: true, log };
    }
    const con = cambio.relacion.con.id;
    if (!(await relacionados(i.id, con))) {
      try {
        await gp.relacionar(i.id, con, cambio.relacion.tipo);
      } catch (e) {
        return { estado: 'error', error: e.message, log };
      }
      if (!(await relacionados(i.id, con))) return { estado: 'error', error: 'GpSAE no muestra la relación después de crearla.', log };
      log.push({ paso: 0, relacion: con, at: new Date().toISOString() });
    }
    cambio.hecho = true;
    return { estado: 'hecho', log, tique: resumen(gp, i) };
  }

  /** Prepara un plan de varios cambios en orden (p. ej. hijos de abajo arriba y luego el padre). */
  async function prepararPlan({ titulo, subtitulo, specs }) {
    const cerradosAntes = new Set();
    const cambios = [];
    for (const s of specs) {
      // Un tique que solo se cerraría si se aplica un cambio opcional cuenta como cerrado antes (si se omite, se omite él también)
      const c = await preparar(s, { cerradosAntes });
      cambios.push(c);
      if (!c.bloqueo && c.destino && c.destino.cerrado) cerradosAntes.add(c.tique.id);
    }
    return { titulo, subtitulo, cambios, bloqueado: cambios.some((c) => c.bloqueo) };
  }

  /**
   * Aplica un cambio preparado. `valores`: { idFormulario: valor } que el usuario ha confirmado (de los campos mostrados).
   * Devuelve { estado: 'hecho' | 'pausa' | 'error', log, tique, campos? (si pausa), error? }.
   * Se puede volver a llamar tras una pausa con los nuevos valores: continúa desde el estado actual del tique.
   */
  async function aplicar(cambio, valores = {}) {
    const log = cambio.log || (cambio.log = []);
    if (cambio.bloqueo) return { estado: 'error', error: cambio.bloqueo, log };
    if (cambio.relacion) return aplicarRelacion(cambio);
    const destino = await resolverEstado(cambio.destino.id);
    const propuestos = cambio.spec.propuestos || {};
    const conocidos = new Map((cambio.campos || []).map((c) => [c.id, c]));
    const todos = { ...(cambio.confirmados || {}), ...valores };
    // Lo mostrado en la confirmación sin tocar vale con su valor propuesto (y los ocultos, con el suyo)
    for (const c of conocidos.values()) if (!(c.id in todos)) todos[c.id] = c.valor;
    for (const [id, v] of Object.entries(todos)) {
      const c = conocidos.get(id);
      if (!c) return { estado: 'error', error: `Campo no previsto: ${id}`, log };
      const e = validar(c, v);
      if (e) return { estado: 'error', error: e, log };
    }
    // Números con coma decimal (es-ES) → punto, que es lo que admite Redmine
    for (const [id, v] of Object.entries(todos)) {
      const c = conocidos.get(id);
      if (c && c.tipo === 'numero' && typeof v === 'string') todos[id] = v.trim().replace(',', '.');
    }
    cambio.confirmados = todos;

    for (let n = 0; n < MAX_PASOS; n++) {
      const i = await leer(cambio.tique.id);
      const esperado = cambio.ultimo || cambio.esperado;
      if (i.updated_on !== esperado) {
        // Excepción: el padre de hijos cerrados en este mismo plan cambia porque Redmine lo recalcula (% realizado, fechas…).
        // Se acepta solo si nada de lo que importa ha cambiado y aún no hemos escrito en él.
        // (también cualquier tique de un plan en el que ya se ha escrito antes: p. ej. la OT SWF tras pasar su OT a Final)
        const recalculo = (cambio.hijosEnPlan || cambio.previosAplicados) && !cambio.ultimo && huella(i) === cambio.huella;
        if (!recalculo) return { estado: 'error', error: `El tique ${nombreTique(i)} ha cambiado en GpSAE desde que se preparó (ahora en «${i.status.name}»). Vuelve a prepararlo.`, conflicto: true, log };
        cambio.esperado = i.updated_on;
      }
      let sig = null;
      if (i.status.id !== destino.id) {
        const idx = (cambio.camino || []).indexOf(i.status.id);
        if (idx < 0) return { estado: 'error', error: `${nombreTique(i)} está en «${i.status.name}», fuera del camino previsto. Vuelve a prepararlo.`, log };
        sig = await resolverEstado(cambio.camino[idx + 1]);
        if (!i.allowed_statuses.some((s) => s.id === sig.id)) {
          return { estado: 'error', error: `GpSAE no permite ahora el paso previsto «${i.status.name} → ${sig.name}» en ${nombreTique(i)}. No se ha seguido.`, log };
        }
      } else if (cambio.hecho) {
        return { estado: 'hecho', log, tique: resumen(gp, i) };
      }
      const ultimoPaso = !sig || sig.id === destino.id;

      // Obligatorios vacíos de este paso que aún no tenemos
      const form = await formulario(i.id, sig ? sig.id : undefined);
      const nuevos = [];
      if (form) {
        const pedidos = camposPaso(form, ultimoPaso ? propuestos : {}, cambio.spec.ocultos, n, cambio.spec);
        const noMostrar = bloqueoNoMostrar(pedidos.filter((c) => !(c.id in todos)), cambio.spec, cambio.tique);
        if (noMostrar) return { estado: 'error', error: noMostrar, log };
        for (const c of pedidos) {
          if (c.id in todos) continue;
          if (c.oculto) { todos[c.id] = c.valor; conocidos.set(c.id, c); continue; }
          nuevos.push(c); // obligatorio vacío o dato de la acción aún sin confirmar
        }
      }
      if (nuevos.length) {
        cambio.campos = [...conocidos.values(), ...nuevos];
        return { estado: 'pausa', mensaje: `Para pasar a «${sig ? sig.name : destino.name}» GpSAE pide más datos obligatorios.`, campos: nuevos, log };
      }

      // Valores de este paso: los obligatorios del formulario del paso + (en el último) los de la acción
      const delPaso = {};
      const noEditables = [];
      for (const [id, v] of Object.entries(todos)) {
        const c = conocidos.get(id);
        const esDeAccion = c && c.pedido;
        const enForm = form ? form.campos.some((f) => f.id === id) : true;
        if (!enForm) {
          if (esDeAccion && ultimoPaso) noEditables.push(c.label);
          continue;
        }
        const requerido = form && form.campos.some((f) => f.id === id && f.obligatorio && vacio(f.valor));
        if (esDeAccion && !ultimoPaso && !requerido) continue;
        if (log.some((l) => l.enviados && id in l.enviados)) continue; // ya guardado en un paso anterior
        // Un dato de la acción que no ha cambiado no se envía (p. ej. «Asignado a» que se deja como estaba)
        const enEsteForm = form && form.campos.find((f) => f.id === id);
        if (esDeAccion && !requerido && enEsteForm && mismoValor(enEsteForm.valor, v)) continue;
        delPaso[id] = v;
      }
      if (noEditables.length) return { estado: 'error', error: `Tu rol no puede modificar ${noEditables.map((l) => `«${l}»`).join(', ')} en «${destino.name}».`, log };
      const body = { ...cuerpo(delPaso) };
      if (sig) body.status_id = sig.id;
      if (ultimoPaso && cambio.nota && !log.some((l) => l.nota)) body.notes = cambio.nota;
      if (!sig && !Object.keys(delPaso).length && !body.notes) return { estado: 'hecho', log, tique: resumen(gp, i) };

      let tras;
      try {
        tras = await gp.actualizarTique(i.id, body, { esperado: i.updated_on });
      } catch (e) {
        if (e.status === 422 && form) {
          const faltan = camposDeErrores(e.errores || [], form.campos).filter((c) => !(c.id in todos) || vacio(todos[c.id]));
          if (faltan.length) {
            const nuevosC = faltan.map((c) => ({ ...c, actual: legible(c, c.valor), valor: '', obligatorio: true, paso: n }));
            nuevosC.forEach((c) => conocidos.set(c.id, c));
            cambio.campos = [...conocidos.values()];
            return { estado: 'pausa', mensaje: e.message, campos: nuevosC, log };
          }
        }
        return { estado: 'error', error: e.message, log, conflicto: Boolean(e.conflicto) };
      }

      // Comprobar lo aplicado (Redmine ignora en silencio lo que el rol no puede cambiar)
      const fallos = [];
      if (sig && (!tras.status || tras.status.id !== sig.id)) fallos.push(`el estado sigue en «${tras.status ? tras.status.name : '?'}»`);
      for (const [id, v] of Object.entries(delPaso)) {
        const a = campoApi(id);
        const c = conocidos.get(id);
        let real;
        if (a.cf) real = ((tras.custom_fields || []).find((x) => x.id === a.cf) || {}).value;
        else if (/_id$/.test(a.clave)) real = (tras[a.clave.replace(/_id$/, '')] || {}).id;
        else real = tras[a.clave];
        if (!mismoValor(real, v)) fallos.push(`«${c ? c.label : id}» no se ha guardado`);
      }
      log.push({ paso: n, de: i.status.name, a: tras.status && tras.status.name, enviados: delPaso, nota: Boolean(body.notes), at: new Date().toISOString() });
      cambio.ultimo = tras.updated_on;
      if (fallos.length) return { estado: 'error', error: `GpSAE no ha aplicado todo el cambio en ${nombreTique(tras)}: ${fallos.join('; ')}.`, log };
      if (!sig || sig.id === destino.id) {
        cambio.hecho = true;
        return { estado: 'hecho', log, tique: resumen(gp, tras) };
      }
    }
    return { estado: 'error', error: `Demasiados pasos para llegar a «${destino.name}»`, log };
  }

  /**
   * Aplica un plan en orden; se para en la primera pausa o error. Se puede volver a llamar para continuar.
   * Los cambios marcados `omitido` (el usuario desmarcó un cambio opcional, o depende de uno desmarcado) se saltan.
   */
  async function aplicarPlan(plan, valoresPorCambio = {}) {
    if (plan.bloqueado) return { estado: 'error', error: 'El plan tiene cambios bloqueados', plan };
    for (let k = 0; k < plan.cambios.length; k++) {
      const c = plan.cambios[k];
      if (c.resultado && ['hecho', 'omitido'].includes(c.resultado.estado)) continue;
      if (c.omitido) { c.resultado = { estado: 'omitido', log: [] }; continue; }
      c.previosAplicados = plan.cambios.slice(0, k).some((x) => x.log && x.log.length);
      const r = await aplicar(c, valoresPorCambio[k] || {});
      c.resultado = r;
      if (r.estado !== 'hecho') return { estado: r.estado, en: k, plan };
    }
    return { estado: 'hecho', plan };
  }

  return { preparar, prepararPlan, aplicar, aplicarPlan, planCamino, resolverEstado, hijosAbiertos };
}

module.exports = { crearMotor, MotorError, buscarCampo, cuerpo, validar, camposDeErrores, mismoValor };
