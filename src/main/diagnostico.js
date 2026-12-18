'use strict';
// Paso 0 de la Fase 2: diagnóstico de SOLO LECTURA contra GpSAE.
// Comprueba si basta con usuario y contraseña (API REST por Basic + sesión HTML) o hace falta además la clave de API,
// si funciona include=allowed_statuses y si se puede leer el formulario de edición (obligatorios y combos).
// No escribe nada en GpSAE: solo GET y el inicio de sesión (POST /login).
const { GpSae, filters } = require('./gpsae');
const { SesionHtml } = require('./sesion-html');
const { LOTES, TRACKER } = require('./bandeja/comun');

const ESTADO = { PTE_APROBACION: 250, PTE_PLANIFICACION: 251 };

const paso = (id, titulo) => ({ id, titulo, ok: null, detalle: [] });

async function probarRest(gp) {
  try {
    const u = await gp.currentUser();
    return { ok: true, usuario: `${u.firstname} ${u.lastname}`.trim(), login: u.login, id: u.id };
  } catch (e) {
    return { ok: false, status: e.status, error: e.message };
  }
}

/** Busca tiques de muestra abiertos: una OT de lote y una OT SWF (preferentemente en «Pte. Aprobación»). */
async function muestras(gp, organismos) {
  const lotes = LOTES.filter((l) => organismos.includes(l.org));
  let ot = null;
  let otSwf = null;
  for (const l of lotes) {
    if (!ot) [ot] = await gp.get('/issues.json', filters([['status_id', 'o'], ['tracker_id', '=', TRACKER.OT]], { project_id: l.id, limit: 1, sort: 'updated_on:desc' })).then((d) => d.issues || []);
    if (!otSwf) [otSwf] = await gp.get('/issues.json', filters([['status_id', '=', ESTADO.PTE_APROBACION], ['tracker_id', '=', TRACKER.OT_SWF]], { project_id: l.demanda, limit: 1, sort: 'updated_on:desc' })).then((d) => d.issues || []);
  }
  for (const l of lotes) {
    if (!otSwf) [otSwf] = await gp.get('/issues.json', filters([['status_id', 'o'], ['tracker_id', '=', TRACKER.OT_SWF]], { project_id: l.demanda, limit: 1, sort: 'updated_on:desc' })).then((d) => d.issues || []);
  }
  return { ot: ot || null, otSwf: otSwf || null };
}

const nombreTique = (i) => `${i.tracker.name} #${i.id} (${i.status.name})`;
const resumenOpciones = (ops, n = 6) => {
  const v = ops.filter((o) => o.value !== '');
  return `${v.length} opciones${v.length ? `: ${v.slice(0, n).map((o) => o.text).join(', ')}${v.length > n ? '…' : ''}` : ''}`;
};

/**
 * Ejecuta el diagnóstico. Devuelve { pasos, conclusion: { rest: 'basic'|'apikey'|null, html: bool, obligatorios: bool, allowed: bool, texto } }.
 * fetchRest: fetch sin cookies (API REST). fetchHtml: fetch que conserva cookies de una sesión aislada.
 */
async function diagnosticar({ baseUrl, user, password, apiKey, organismos = ['SAE', 'CEETA'], fetchRest, fetchHtml }) {
  const pasos = [];
  const concl = { rest: null, html: false, obligatorios: false, allowed: false };

  // 1. API REST con usuario y contraseña (HTTP Basic)
  const p1 = paso('basic', 'API REST con usuario y contraseña (HTTP Basic)');
  pasos.push(p1);
  let basic = null;
  if (!user || !password) {
    p1.ok = false;
    p1.detalle.push('Faltan el usuario o la contraseña en Configuración.');
  } else {
    basic = await probarRest(new GpSae({ baseUrl, user, password, fetchImpl: fetchRest }));
    p1.ok = basic.ok;
    p1.detalle.push(basic.ok ? `Conectado como ${basic.usuario} (${basic.login}).` : basic.error);
  }

  // 2. API REST con clave de API (solo si hay una guardada; es la alternativa)
  const p2 = paso('apikey', 'API REST con clave de API (alternativa)');
  pasos.push(p2);
  let key = null;
  if (!apiKey) {
    p2.detalle.push('No hay clave de API guardada: no se prueba.');
  } else {
    key = await probarRest(new GpSae({ baseUrl, apiKey, fetchImpl: fetchRest }));
    p2.ok = key.ok;
    p2.detalle.push(key.ok ? `Conectado como ${key.usuario} (${key.login}).` : key.error);
    if (basic && basic.ok && key.ok && basic.id !== key.id) p2.detalle.push('Atención: la clave de API pertenece a otro usuario distinto del de la contraseña.');
  }
  concl.rest = basic && basic.ok ? 'basic' : key && key.ok ? 'apikey' : null;

  // 3. Estados permitidos por la API (include=allowed_statuses)
  const p3 = paso('allowed', 'Estados permitidos por la API (include=allowed_statuses)');
  pasos.push(p3);
  let tiques = { ot: null, otSwf: null };
  let allowedSwf = null;
  if (!concl.rest) {
    p3.detalle.push('No se prueba: la API REST no acepta ninguna de las credenciales.');
  } else {
    const gp = concl.rest === 'basic' ? new GpSae({ baseUrl, user, password, fetchImpl: fetchRest }) : new GpSae({ baseUrl, apiKey, fetchImpl: fetchRest });
    try {
      tiques = await muestras(gp, organismos);
      const lista = [tiques.ot, tiques.otSwf].filter(Boolean);
      if (!lista.length) p3.detalle.push('No se ha encontrado ninguna OT ni OT SWF abierta para probar.');
      let alguno = false;
      let todos = true;
      for (const t of lista) {
        const i = await gp.issue(t.id, 'allowed_statuses');
        if (Array.isArray(i.allowed_statuses)) {
          alguno = true;
          p3.detalle.push(`${nombreTique(i)} → ${i.allowed_statuses.map((s) => s.name).join(', ') || '(ninguno)'}`);
          if (t === tiques.otSwf) allowedSwf = i.allowed_statuses;
        } else {
          todos = false;
          p3.detalle.push(`${nombreTique(i)}: la respuesta no trae «allowed_statuses» (¿Redmine < 5?).`);
        }
      }
      p3.ok = lista.length ? alguno && todos : null;
      concl.allowed = Boolean(p3.ok);
    } catch (e) {
      p3.ok = false;
      p3.detalle.push(e.message);
    }
  }

  // 4. Inicio de sesión HTML (un único intento; se omite si Basic ya dijo 401, para no bloquear la cuenta)
  const p4 = paso('login', 'Inicio de sesión en la web de GpSAE (formulario de Redmine)');
  pasos.push(p4);
  const ses = new SesionHtml({ baseUrl, user, password, fetchHtml });
  if (!user || !password) {
    p4.ok = false;
    p4.detalle.push('Faltan el usuario o la contraseña.');
  } else if (basic && basic.status === 401) {
    p4.ok = false;
    p4.detalle.push('No se intenta: GpSAE ya ha rechazado este usuario y contraseña en la API (401). Revísalos antes de repetir, para no bloquear la cuenta.');
  } else {
    try {
      await ses.iniciar();
      p4.ok = true;
      p4.detalle.push('Sesión iniciada.');
      concl.html = true;
    } catch (e) {
      p4.ok = false;
      p4.detalle.push(e.message);
    }
  }

  // 5. Formulario de edición: obligatorios del estado destino y combos
  const p5 = paso('formulario', 'Formulario de edición: obligatorios del estado destino y combos');
  pasos.push(p5);
  if (!concl.html) {
    p5.detalle.push('No se prueba: no hay sesión en la web.');
  } else if (!tiques.otSwf) {
    p5.detalle.push('No se ha encontrado ninguna OT SWF abierta para probar.');
  } else {
    const t = tiques.otSwf;
    try {
      const actual = await ses.formulario(t.id);
      const destino = t.status.id === ESTADO.PTE_APROBACION ? ESTADO.PTE_PLANIFICACION : null;
      const f = destino ? await ses.formulario(t.id, destino) : actual;
      const oblig = (x) => x.campos.filter((c) => c.obligatorio).map((c) => c.label);
      p5.detalle.push(`Tique de prueba: ${nombreTique(t)}.`);
      p5.detalle.push(`Obligatorios en el estado actual: ${oblig(actual).join(', ') || '(ninguno)'}.`);
      if (destino) {
        const nuevos = oblig(f).filter((l) => !oblig(actual).includes(l));
        const quitados = oblig(actual).filter((l) => !oblig(f).includes(l));
        const cambios = [nuevos.length ? `nuevos: ${nuevos.join(', ')}` : '', quitados.length ? `dejan de pedirse (no editables en el destino): ${quitados.join(', ')}` : ''].filter(Boolean).join('; ');
        p5.detalle.push(`Obligatorios al pasar a «Pte. Planificación»: ${oblig(f).join(', ') || '(ninguno)'}${cambios ? ` (${cambios})` : ' (sin cambios: puede que GpSAE no recalcule con issue[status_id])'}.`);
        if (f.estado && Number(f.estado.value) !== destino) p5.detalle.push(`Aviso: el formulario no ha tomado el estado destino (muestra «${f.estado.text}»).`);
      } else {
        p5.detalle.push('La OT SWF no está en «Pte. Aprobación»: no se prueba el recálculo por estado destino.');
      }
      const st = actual.selects.issue_status_id;
      if (st) {
        p5.detalle.push(`Combo de estados: ${st.opciones.map((o) => o.text).join(', ')}.`);
        if (allowedSwf) {
          const a = new Set(allowedSwf.map((s) => String(s.id)));
          const h = new Set(st.opciones.map((o) => String(o.value)));
          const igual = a.size === h.size && [...a].every((x) => h.has(x));
          p5.detalle.push(igual ? 'Coincide con allowed_statuses de la API.' : 'No coincide del todo con allowed_statuses de la API.');
        }
      }
      const asig = f.selects.issue_assigned_to_id;
      p5.detalle.push(asig ? `Asignado a: ${resumenOpciones(asig.opciones)}.` : 'Asignado a: no hay combo (¿sin permiso para cambiarlo?).');
      const resp = f.campos.find((c) => /responsable ot/i.test(c.label));
      if (resp) {
        const s = f.selects[resp.id];
        p5.detalle.push(`Responsable OT (${resp.id.replace('issue_custom_field_values_', 'cf_')}): ${s ? resumenOpciones(s.opciones) : 'campo de texto, sin combo'}.`);
      } else {
        p5.detalle.push('Responsable OT: no aparece en el formulario.');
      }
      p5.ok = f.campos.length > 0;
      concl.obligatorios = p5.ok;
    } catch (e) {
      p5.ok = false;
      p5.detalle.push(e.message);
    }
  }

  // Conclusión
  if (concl.rest === 'basic' && concl.html) concl.texto = 'Basta con usuario y contraseña: la API REST los acepta y la web también. No hace falta la clave de API.';
  else if (concl.rest === 'apikey' && concl.html) concl.texto = 'La API REST no acepta usuario y contraseña, pero sí la clave: harán falta ambas cosas (usuario/contraseña para la web y clave de API para la API).';
  else if (concl.rest && !concl.html) concl.texto = 'La API REST funciona, pero no se ha podido entrar en la web: los obligatorios y los combos se tomarían de la tabla fija (respaldo).';
  else concl.texto = 'No se ha podido conectar con GpSAE con las credenciales guardadas.';
  return { pasos, conclusion: concl, at: new Date().toISOString() };
}

module.exports = { diagnosticar, ESTADO };
