'use strict';
/* global otemp */
// Interfaz de OTEMP Helper (bandeja + acciones de la Fase 2 con confirmación). Todo el contenido que viene de GpSAE se inserta como texto (nunca como HTML).

const $ = (s, r = document) => r.querySelector(s);

/** Crea un elemento: h('a', {class:'x', onclick: fn}, 'texto', otroNodo). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') throw new Error('html no permitido');
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
const svgRefresh = () => {
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2');
  const p1 = document.createElementNS(ns, 'polyline'); p1.setAttribute('points', '1 4 1 10 7 10');
  const p2 = document.createElementNS(ns, 'path'); p2.setAttribute('d', 'M3.51 15a9 9 0 1 0 .49-3.51');
  s.append(p1, p2);
  return s;
};
const hora = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '');
const dmy = (iso) => (iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : '');
const dm = (iso) => (iso ? iso.slice(8, 10) + '-' + iso.slice(5, 7) : '');

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), 3200);
}

// conTitulo: el título del tique como tooltip nativo (se ve al pasar el ratón; el enlace sigue funcionando igual)
const link = (t, conTitulo) => h('a', { href: '#', title: conTitulo && t.asunto ? `${t.label} · ${t.asunto}\n(clic para abrir en GpSAE)` : 'Abrir en GpSAE', onclick: (e) => { e.preventDefault(); otemp.abrir(t.url); } }, t.label);

// ---------------------------------------------------------------- estado
const S = {
  cfg: null,
  datos: {}, // bloque -> { ok, data, error, at }
  cargando: new Set(),
  filtroOrg: null, // null = todos
  matrizOrg: null,
  matrizVista: 'semana',
  vista: 'bandeja', // pestaña superior: bandeja | matriz | config
  bloque: null, // pestaña de bloque dentro de «Mi bandeja» (actuar | datos | ssl | op); se recuerda
  buscar: '', // texto del buscador de la cabecera (filtra todos los bloques y la matriz)
};

const SECCIONES = [
  { id: 'actuar', bloque: 'lotes', titulo: 'Te toca actuar · Lotes 3/4', sub: 'Todo lo asignado a tus personas: aprobar, validar, responder y reasignar', lista: (d) => d.actuar },
  { id: 'datos', bloque: 'lotes', titulo: 'Datos por trasladar o pedir · Lotes 3/4 → Gestión de la Demanda', sub: 'Estados, fechas fin estimadas, calculadora y HBS', lista: (d) => d.datos },
  { id: 'ssl', bloque: 'ssl', titulo: 'SSL - Soporte MGI · sin respuesta tuya en 7 días', sub: 'Tiques asignados a ti · última nota escrita por ti', lista: (d) => d.ssl },
  { id: 'op', bloque: 'op', titulo: 'Oficina de Proyectos · tus tareas', sub: '', lista: (d) => d.op },
];
const BLOQUE_DE = { actuar: 'lotes', datos: 'lotes', ssl: 'ssl', op: 'op', matriz: 'matriz' };
const MATRIZ = { id: 'matriz', bloque: 'matriz' };
const NOMBRE_BLOQUE = { actuar: 'Te toca actuar', datos: 'Datos por trasladar', ssl: 'SSL - Soporte MGI', op: 'Oficina de Proyectos', matriz: 'Matriz de entregas' };

// ---------------------------------------------------------------- carga
async function cargar(bloque) {
  if (S.cargando.has(bloque)) return;
  S.cargando.add(bloque);
  pintar();
  try {
    S.datos[bloque] = await otemp.cargar(bloque);
  } catch (e) {
    S.datos[bloque] = { ok: false, error: e.message, at: new Date().toISOString() };
  } finally {
    S.cargando.delete(bloque);
    pintar();
  }
}

function bloquesActivos() {
  const b = S.cfg.bloques;
  return [...new Set(Object.keys(BLOQUE_DE).filter((k) => b[k]).map((k) => BLOQUE_DE[k]))];
}

async function actualizarTodo() {
  await Promise.all(bloquesActivos().map(cargar));
}

// ---------------------------------------------------------------- pintado de avisos
// ---------------------------------------------------------------- buscador
const plegar = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Términos de búsqueda: todos deben aparecer («#1088740», «1088740», «firma validar»…). */
const terminos = () => plegar(S.buscar).replace(/#/g, ' ').split(/\s+/).filter(Boolean);
/** Todo el texto de un aviso en el que se busca: tiques (nº, tipo, estado), asunto, aplicación, grupo, personas, datos y comentario. */
function textoAviso(a) {
  const tq = (t) => [t.id, t.label, t.estado, t.asunto, t.lote];
  const extras = [].concat(a.extra || []).filter((e) => e && e.tiques).flatMap((e) => [e.texto, ...e.tiques.flatMap(tq)]);
  const p = a.personas || {};
  return plegar([a.titulo, a.asunto, a.app, a.grupo, ...(a.meta || []), ...a.tiques.flatMap(tq), ...extras, p.asignado, p.por, a.comentario && a.comentario.autor, a.comentario && a.comentario.texto].filter((x) => x != null).join(' · '));
}
function coincide(texto) {
  const ts = terminos();
  return ts.every((t) => texto.includes(t));
}
const filaMatrizCoincide = (f) => coincide(plegar([f.componente, f.version, f.tique, f.responsable, f.comentarios, f.semana && f.semana.desde].join(' · ')));

function filtrar(avisos) {
  return filtrarOrg(avisos).filter((a) => !S.buscar.trim() || coincide(textoAviso(a)));
}
function filtrarOrg(avisos) {
  if (!S.filtroOrg) return avisos;
  return avisos.filter((a) => !a.tiques.some((t) => t.lote) || a.tiques.some((t) => t.lote && (S.filtroOrg === 'SAE' ? t.lote === 'Lote 4' : t.lote === 'Lote 3')));
}

// Orden de los grupos de cada bloque (por urgencia del turno de la OP) y los que empiezan plegados.
const GRUPOS = {
  actuar: ['Valoración pendiente de aprobar', 'Pendiente de validar', 'OT en Valoración', 'Asignado a ti'],
  datos: ['Pedir a la SWF', 'Estado incoherente', 'Fechas fin estimadas distintas', 'HBS e importe por trasladar', 'OT sin OT SWF'],
  ssl: ['Esperan respuesta', 'Sin comentario de la OP en 7 días', 'Sin actividad en más de 6 meses'],
  op: ['Bimestres pasados', 'Listas para cerrar', 'Seguimiento', 'Sin relación con Lote 3/4', 'Sin empezar'],
};
const PLEGADOS = new Set(['actuar|Asignado a ti']);
// Lo que el usuario pliega o despliega se recuerda (localStorage; en memoria si no está disponible)
const memGrupos = new Map();
function leerGrupo(k) { try { return localStorage.getItem(k); } catch { return memGrupos.has(k) ? memGrupos.get(k) : null; } }
function guardarGrupo(k, v) { try { localStorage.setItem(k, v); } catch { memGrupos.set(k, v); } }
function grupoPlegado(sec, g) {
  const v = leerGrupo(`grupo:${sec}|${g}`);
  return v == null ? PLEGADOS.has(`${sec}|${g}`) : v === '1';
}

/** Línea de un tique: enlace (tipo e id) + texto, con el estado alineado a la derecha. */
function filaTique(t, texto, secundaria) {
  return h('div', { class: 'fila' + (secundaria ? ' sec' : '') },
    h('span', { class: 'izq' }, secundaria ? h('span', { class: 'rel' }, '↳') : null, link(t), texto ? h('span', { class: 't' }, texto) : null),
    t.estado ? h('span', { class: 'st' + (t.mal ? ' bad' : '') }, t.estado) : null);
}

function item(a, bloque) {
  const cuerpo = h('div', { class: 'cuerpo' });
  if (a.app) cuerpo.append(h('div', { class: 'fila-app' }, h('span', { class: 'app' }, a.app)));
  if (a.asunto && a.tiques.length) {
    // Ficha: tique principal con su asunto y estado; debajo, los relacionados (OT intermedia, OT SWF, OT de la OT SWF…)
    const iP = a.principal != null ? a.principal : 0;
    cuerpo.append(filaTique(a.tiques[iP], a.asunto));
    a.tiques.forEach((t, k) => { if (k !== iP) cuerpo.append(filaTique(t, t.asunto, true)); }); // relacionados, con su título
  } else {
    // Avisos que agrupan varios tiques (bimestres pasados, sin actividad…): título y la lista de tiques
    cuerpo.append(h('div', { class: 't' }, a.titulo));
    if (a.tiques.length) {
      const l = h('div', { class: 'links' });
      for (const t of a.tiques) { l.append(link(t)); if (t.estado) l.append(h('span', { class: 'st' + (t.mal ? ' bad' : '') }, t.estado)); }
      cuerpo.append(l);
    }
  }
  const p = a.personas;
  if (p && (p.asignado || p.por || p.cuando)) {
    cuerpo.append(h('div', { class: 'personas' },
      p.asignado ? h('span', null, 'Asignada a: ', h('b', null, p.asignado)) : null,
      p.por ? h('span', null, 'por: ', h('b', null, p.por)) : null,
      p.cuando ? h('span', null, p.cuando) : null));
  }
  const meta = (a.meta || []).filter(Boolean);
  if (meta.length) cuerpo.append(h('div', { class: 'meta' }, meta.join(' · ')));
  if (a.comentario) {
    const c = a.comentario;
    const txt = h('div', { class: 'com-txt' }, `«${c.texto}»`);
    const mas = h('button', { class: 'linkbtn', type: 'button', onclick: () => { const ab = com.classList.toggle('abierto'); mas.textContent = ab ? 'ver menos' : 'ver más'; } }, 'ver más');
    const com = h('div', { class: 'com' }, h('div', { class: 'com-de' }, `${c.autor}, ${c.hace}:`), txt, mas);
    cuerpo.append(com);
    // «ver más» solo si el texto no cabe en dos líneas
    requestAnimationFrame(() => { if (txt.scrollHeight <= txt.clientHeight + 2) mas.remove(); });
  }
  for (const ex of [].concat(a.extra || []).filter((e) => e.tiques && e.tiques.length)) {
    const l = h('div', { class: 'links' }, h('span', { class: 'lbl' + (ex.mal ? ' bad' : '') }, ex.texto));
    for (const t of ex.tiques) {
      l.append(link(t, true)); // hijos («impiden pasar a Final»…): título en el tooltip
      if (t.estado) l.append(h('span', { class: 'st' }, t.estado));
    }
    cuerpo.append(l);
  }
  const acciones = h('div', { class: 'actions' });
  if (a.noAplica) {
    acciones.append(h('button', {
      class: 'btn ghost', type: 'button', title: 'No volver a avisar de esta tarea',
      onclick: async () => { await otemp.noAplica(a.noAplica); S.cfg = await otemp.config(); toast('Marcada como «No aplica»'); cargar('op'); },
    }, 'No aplica'));
  }
  acciones.append(h('button', { class: 'btn', type: 'button', onclick: () => otemp.abrir(a.tiques[0].url) }, 'Abrir en GpSAE'));
  if (bloque) {
    for (const acc of [a.accion, ...(a.extra || [])].flatMap((x) => ACCIONES[x] || [])) {
      acciones.append(h('button', {
        class: acc.principal ? 'btn p' : 'btn', type: 'button', title: acc.ayuda,
        onclick: () => (acc.buscador ? abrirBuscador(a, bloque) : abrirAccion(acc.tipo, { bloque, key: a.key }, { titulo: acc.texto, alTerminar: () => cargar(bloque) })),
      }, acc.tipo === 'pedir' && a.pedida ? 'Volver a pedir' : acc.texto));
    }
  }
  return h('div', { class: 'item' }, h('span', { class: 'dot ' + a.nivel }), cuerpo, acciones);
}

// Acciones de la Fase 2 disponibles en cada tipo de aviso (se irán añadiendo en cada paso). Todas con vista previa y confirmación.
const ACCIONES = {
  comentar: [{ tipo: 'comentar', texto: 'Comentar', principal: true, ayuda: 'Añadir un comentario al tique' }],
  responder: [{ tipo: 'responder', texto: 'Responder', principal: true, ayuda: 'Añadir un comentario y, si quieres, reasignar el tique (por defecto, a quien te lo asignó)' }],
  pedir: [{ tipo: 'pedir', texto: 'Pedir a la SWF', principal: true, ayuda: 'Comentario pidiendo lo que falta y asignar la OT a la SWF (si está Ejecutada, vuelve a En curso)' }],
  aprobar: [
    { tipo: 'devolver', texto: 'Devolver', ayuda: 'Devolver la valoración a la SWF (OT a Valoración, con el motivo)' },
    { tipo: 'aprobar', texto: 'Aprobar', principal: true, ayuda: 'Aprobar la valoración (OT SWF a Pte. Planificación y OT a En curso)' },
  ],
  trasladar: [{ tipo: 'trasladar', texto: 'Trasladar estado', principal: true, ayuda: 'Pasar la OT SWF al estado que corresponde al de sus OT' }],
  fechas: [{ tipo: 'fechas', texto: 'Copiar fechas', principal: true, ayuda: 'Copiar a la OT SWF las fechas fin estimadas (inicial y actual) de sus OT' }],
  hbs: [{ tipo: 'hbs', texto: 'Trasladar HBS e importe', principal: true, ayuda: 'Poner en la OT SWF la suma de las Unidades HBS y del coste sin IVA de sus OT (Importe sin IVA)' }],
  relacionar: [{ tipo: 'relacionar', texto: 'Relacionar', principal: true, buscador: true, ayuda: 'Buscar el tique de Lote 3/4 y relacionarlo con la Tarea' }],
  cerrar: [{ tipo: 'cerrar', texto: 'Cerrar bimestre', principal: true, ayuda: 'Pasar a Final los tiques de bimestres pasados (de abajo arriba)' }],
  empezar: [{ tipo: 'empezar', texto: 'Pasar a En curso', principal: false, ayuda: 'Pasar el tique a En curso (versión del bimestre y fecha fin propuestas)' }],
  validar: [{ tipo: 'validar', texto: 'Validar', principal: true, ayuda: 'Pasar a Final los hijos ejecutados y la OT (con su Versión prevista); la OT SWF a Validada si está Resuelta' }],
  finalizar: [{ tipo: 'finalizar', texto: 'Finalizar', principal: false, ayuda: 'Pasar a Final el tique y sus Tareas abiertas, por los estados que pida GpSAE' }],
};

function cabecera(titulo, n, nivel, sub, d, bloque) {
  const btn = h('button', {
    class: 'btn-refresh' + (S.cargando.has(bloque) ? ' spin' : ''), type: 'button', title: 'Actualizar este bloque', 'aria-label': 'Actualizar este bloque',
    onclick: (e) => { e.stopPropagation(); cargar(bloque); },
  }, svgRefresh());
  return h('header', { onclick: (e) => e.currentTarget.parentElement.classList.toggle('closed') },
    h('h2', null, h('span', { class: 'toggle' }, '▾'), titulo, ' ', n != null ? h('span', { class: 'badge ' + nivel }, n) : null),
    h('span', { class: 'sec-right' }, h('span', { class: 'sub' }, sub), h('span', { class: 'sec-time', title: 'Última actualización' }, d ? hora(d.at) : ''), btn));
}

function cuerpoEstado(d, bloque) {
  if (S.cargando.has(bloque) && !d) return h('div', { class: 'msg' }, h('span', { class: 'spin-inline' }), 'Cargando…');
  if (!d) return h('div', { class: 'msg' }, 'Pulsa el botón de actualizar para cargar este bloque.');
  if (!d.ok) return h('div', { class: 'msg err' }, d.error);
  return null;
}

function seccionAvisos(s) {
  const d = S.datos[s.bloque];
  const avisos = d && d.ok ? filtrar(s.lista(d.data) || []) : null;
  const nivel = avisos && avisos.some((a) => a.nivel === 'r') ? 'r' : avisos && avisos.length ? 'o' : 'g';
  let sub = s.sub;
  if (s.id === 'ssl' && d && d.ok) {
    const n = d.data.ssl.filter((av) => av.key !== 'ssl-sin-actividad').length;
    sub = `${d.data.total} tique(s) asignados a ti · ${n} sin comentario tuyo en 7 días · ${d.data.sinActividad || 0} sin actividad en más de 6 meses`;
  }
  if (s.bloque === 'lotes' && d && d.ok && d.data.excluidas) sub += ` · ${d.data.excluidas} OT excluidas (Coordinación/Backlog)`;
  if (s.id === 'op' && d && d.ok) {
    const conAviso = new Set(d.data.op.flatMap((av) => av.tiques.map((t) => t.id))).size;
    sub = `Bimestre actual ${d.data.bimestre} · ${d.data.total} tique(s) abiertos · ${conAviso} con avisos · ${d.data.total - conAviso} al día (sin soporte funcional)`;
  }
  const body = h('div', { class: 'body' });
  const est = cuerpoEstado(d, s.bloque);
  if (est) body.append(est);
  if (d && d.ok && d.data.aviso) body.append(h('div', { class: 'msg' }, d.data.aviso));
  if (avisos) {
    if (!avisos.length && !d.data.aviso) body.append(h('div', { class: 'msg ok' }, '✓ Nada pendiente.'));
    pintarGrupos(body, avisos, s);
  }
  return h('section', { class: 'section', 'data-sec': s.id }, cabecera(s.titulo, avisos ? avisos.length : null, nivel, sub, d, s.bloque), body);
}

/** Avisos de un bloque agrupados (orden de GRUPOS; plegables, recordando lo que abre o cierra el usuario). */
function pintarGrupos(body, avisos, s) {
  const orden = GRUPOS[s.id] || [];
  const porGrupo = new Map();
  for (const a of avisos) {
    const g = a.grupo || '';
    if (!porGrupo.has(g)) porGrupo.set(g, []);
    porGrupo.get(g).push(a);
  }
  const pos = (g) => (orden.includes(g) ? orden.indexOf(g) : orden.length);
  const nivelRank = { r: 0, o: 1, g: 2, b: 3 };
  for (const g of [...porGrupo.keys()].sort((x, y) => pos(x) - pos(y))) {
    const lista = porGrupo.get(g).sort((x, y) => (nivelRank[x.nivel] ?? 9) - (nivelRank[y.nivel] ?? 9));
    if (!g || porGrupo.size === 1 && !orden.includes(g)) { lista.forEach((a) => body.append(item(a, s.bloque))); continue; }
    const nivel = lista.some((a) => a.nivel === 'r') ? 'r' : lista.some((a) => a.nivel === 'o') ? 'o' : 'g';
    const caja = h('div', { class: 'grupo' + (!S.buscar.trim() && grupoPlegado(s.id, g) ? ' closed' : '') });
    const cab = h('div', { class: 'grupo-h', onclick: () => { const c = caja.classList.toggle('closed'); guardarGrupo(`grupo:${s.id}|${g}`, c ? '1' : '0'); } },
      h('span', { class: 'toggle' }, '▾'), g, ' ', h('span', { class: 'badge ' + nivel }, lista.length));
    const b = h('div', { class: 'grupo-b' });
    lista.forEach((a) => b.append(item(a, s.bloque)));
    caja.append(cab, b);
    body.append(caja);
  }
}

// ---------------------------------------------------------------- matriz
function celdaEnv(f, k) {
  const e = f[k];
  const est = f.estados[k];
  const det = f.detectado && f.detectado[k];
  const box = h('div', { class: 'env' });
  if (est === 'hecho') box.append(h('span', { class: 'ok' }, '✓ ' + dm(e.fecha)));
  else if (est === 'plan') box.append(h('span', { class: 'plan' }, dm(e.fecha) + ' (Plan)'));
  else if (est === 'vencido') box.append(h('span', { class: 'late' }, dm(e.fecha) + ' (Plan) vencida'));
  else if (est === 'pendiente') box.append(h('span', { class: 'pend' }, e.raw || 'Vacío'));
  else box.append(h('span', { class: 'na' }, '—'));
  if (det && est !== 'hecho') box.append(h('span', { class: 'det', title: 'El script de versiones ya muestra esta versión en el entorno' }, 'Script: ' + det.version));
  else if (!det && est !== 'na' && f.script && f.script[k]) box.append(h('span', { class: 'na', title: 'Versión que muestra ahora el script de versiones en este entorno' }, 'Script: ' + f.script[k]));
  return box;
}

function tablaMatriz(filas, conSemana) {
  if (!filas.length) return h('div', { class: 'empty' }, conSemana ? '✓ No hay componentes de semanas anteriores sin desplegar.' : 'No hay entregas en la semana actual.');
  const cab = ['Componente', 'Versión', 'Tique', 'INT', 'PRE', 'PRO'];
  if (conSemana) cab.unshift('Semana');
  const tb = h('tbody');
  for (const f of filas) {
    const tr = h('tr');
    if (conSemana) tr.append(h('td', null, dm(f.semana.desde)));
    tr.append(
      h('td', null, h('a', { href: '#', title: 'Abrir la semana en la wiki de la matriz', onclick: (e) => { e.preventDefault(); otemp.abrir(f.url); } }, h('b', null, f.componente))),
      h('td', null, f.version),
      h('td', null, f.tiqueLink ? link(f.tiqueLink) : h('span', { class: 'late', title: 'La fila no tiene tique Entrega SW' }, 'Sin tique')),
      h('td', null, celdaEnv(f, 'int')), h('td', null, celdaEnv(f, 'pre')), h('td', null, celdaEnv(f, 'pro')),
    );
    tb.append(tr);
  }
  return h('div', { class: 'tblwrap' }, h('table', null, h('thead', null, h('tr', null, cab.map((c) => h('th', null, c)))), tb));
}

function seccionMatriz() {
  const d = S.datos.matriz;
  const body = h('div', { class: 'body' });
  const est = cuerpoEstado(d, 'matriz');
  let n = null;
  let sub = 'Fuentes: wiki de la matriz · script de versiones';
  if (est) body.append(est);
  if (d && d.ok) {
    const orgs = Object.keys(d.data.matriz);
    if (!S.matrizOrg || !orgs.includes(S.matrizOrg)) S.matrizOrg = orgs[0];
    const m = d.data.matriz[S.matrizOrg];
    n = orgs.reduce((s, o) => s + d.data.matriz[o].pendientes.length, 0);
    if (d.data.versionesError) sub = d.data.versionesError;
    else sub = `Script de versiones: ${d.data.versionesN} componentes leídos`;
    const tabs = h('div', { class: 'mtabs' },
      h('span', { class: 'mtab' + (S.matrizVista === 'semana' ? ' on' : ''), onclick: () => { S.matrizVista = 'semana'; pintar(); } }, `Esta semana · ${dm(m.semana.desde)} al ${dm(m.semana.hasta)} (${m.semana.filas.length})`),
      h('span', { class: 'mtab' + (S.matrizVista === 'prev' ? ' on' : ''), onclick: () => { S.matrizVista = 'prev'; pintar(); } }, `Semanas anteriores sin desplegar (${m.pendientes.length})`));
    const sw = h('div', { class: 'orgsw' }, orgs.map((o) => h('span', { class: 'chip' + (o === S.matrizOrg ? ' on' : ''), onclick: () => { S.matrizOrg = o; pintar(); } }, `${o} (${d.data.matriz[o].pendientes.length})`)),
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); otemp.abrir(m.wikiUrl); } }, 'Abrir wiki'));
    body.append(h('div', { class: 'mhead' }, tabs, sw));
    const fm = (filas) => (S.buscar.trim() ? filas.filter(filaMatrizCoincide) : filas);
    body.append(S.matrizVista === 'semana' ? tablaMatriz(fm(m.semana.filas), false) : tablaMatriz(fm(m.pendientes), true));
    body.append(h('div', { class: 'legend' },
      h('span', null, '✓ desplegado (fecha real)'), h('span', null, '(Plan) fecha planificada'), h('span', null, 'vencida: «(Plan)» con fecha ya pasada'),
      h('span', null, 'Pendiente / Vacío: sin desplegar'), h('span', null, '— no aplica'), h('span', null, 'Script: el script de versiones ya muestra esa versión')));
  }
  return h('section', { class: 'section', id: 'sec-matriz', 'data-sec': 'matriz' }, cabecera('Matriz de entregas', n, n ? 'o' : 'g', sub, d, 'matriz'), body);
}

// ---------------------------------------------------------------- pintado general
function kpis() {
  const cnt = (bloque, f) => (S.datos[bloque] && S.datos[bloque].ok ? f(S.datos[bloque].data) : null);
  const k = [
    ['r', cnt('lotes', (d) => filtrar(d.actuar).length), 'Te toca actuar (lotes)', () => irABloque('actuar')],
    ['o', cnt('lotes', (d) => filtrar(d.datos).length), 'Datos por trasladar o pedir', () => irABloque('datos')],
    ['o', cnt('ssl', (d) => d.ssl.length), 'SSL sin respuesta 7 días', () => irABloque('ssl')],
    ['b', cnt('matriz', (d) => Object.values(d.matriz).reduce((s, m) => s + m.pendientes.length, 0)), 'Componentes sin desplegar', () => irABloque('matriz')],
  ];
  // Cada indicador lleva a su pestaña
  return k.map(([c, n, t, ir]) => h('div', { class: 'kpi ' + c + ' clic', role: 'button', tabindex: '0', title: 'Ver ' + t, onclick: ir, onkeydown: (e) => { if (e.key === 'Enter') ir(); } }, h('b', null, n == null ? '—' : n), h('span', null, t)));
}

function pintar() {
  if (!S.cfg) return;
  const main = $('#secciones');
  const abiertas = new Set([...main.querySelectorAll('.section.closed')].map((s) => s.dataset.sec));
  $('#kpis').replaceChildren(...kpis());
  main.replaceChildren();
  const q = S.buscar.trim();
  if (q) main.append(resultadosBusqueda(q));
  // Una pestaña por bloque (también la Matriz de entregas); se ve solo el elegido. Las pestañas van en la barra fija con el buscador.
  const secs = [...SECCIONES, MATRIZ].filter((s) => S.cfg.bloques[s.id]);
  if (!secs.length) {
    $('#btabs').replaceChildren();
    main.append(h('div', { class: 'msg' }, 'Activa algún bloque en «Bloques».'));
  } else {
    if (!S.bloque) S.bloque = leerGrupo('pestana-bloque');
    if (!secs.some((s) => s.id === S.bloque)) S.bloque = secs[0].id;
    // Buscando: si la pestaña elegida no tiene coincidencias y otra sí, se pasa a esa
    if (q && !nAvisos(secs.find((s) => s.id === S.bloque))) {
      const otra = secs.find((s) => nAvisos(s) > 0);
      if (otra) S.bloque = otra.id;
    }
    $('#btabs').replaceChildren(pestanasBloques(secs));
    main.append(S.bloque === 'matriz' ? seccionMatriz() : seccionAvisos(secs.find((s) => s.id === S.bloque)));
  }
  main.querySelectorAll('.section').forEach((s) => abiertas.has(s.dataset.sec) && s.classList.add('closed'));


  const ats = Object.values(S.datos).map((d) => d.at).filter(Boolean).sort();
  const sync = $('#sync span');
  sync.textContent = S.cargando.size ? 'Actualizando…' : ats.length ? `GpSAE · actualizado ${hora(ats[ats.length - 1])}` : 'Sin actualizar';
  pintarFiltros();
}

/** Avisos visibles de un bloque (filtros de organismo y buscador), o 0 si aún no se ha cargado. */
function nAvisos(s) {
  if (s.id === 'matriz') {
    const md = S.datos.matriz;
    if (!md || !md.ok) return 0;
    return S.buscar.trim() ? coincidenciasMatriz() : Object.values(md.data.matriz).reduce((n, m) => n + m.pendientes.length, 0);
  }
  const d = S.datos[s.bloque];
  return d && d.ok ? filtrar(s.lista(d.data) || []).length : 0;
}
function irABloque(id) {
  if (id === 'matriz' && !S.cfg.bloques.matriz) { S.cfg.bloques.matriz = true; otemp.guardarConfig({ bloques: S.cfg.bloques }); cargar('matriz'); }
  S.bloque = id;
  guardarGrupo('pestana-bloque', id);
  if (S.vista !== 'bandeja') mostrar('bandeja');
  else { pintar(); window.scrollTo({ top: 0 }); }
}
/** Pestañas de los bloques de «Mi bandeja», con su contador (rojo si hay algo urgente) y una marca mientras se cargan. */
function pestanasBloques(secs) {
  return h('div', { class: 'btabs', role: 'tablist' }, secs.map((s) => {
    const d = S.datos[s.bloque];
    const lista = d && d.ok ? (s.id === 'matriz' ? new Array(nAvisos(s)).fill({}) : filtrar(s.lista(d.data) || [])) : null;
    const nivel = s.id === 'matriz' ? (lista && lista.length ? 'b' : 'g') : lista && lista.some((a) => a.nivel === 'r') ? 'r' : lista && lista.length ? 'o' : 'g';
    return h('button', { class: 'btab' + (s.id === S.bloque ? ' on' : ''), type: 'button', role: 'tab', 'aria-selected': String(s.id === S.bloque), onclick: () => irABloque(s.id) },
      NOMBRE_BLOQUE[s.id],
      S.cargando.has(s.bloque) ? h('span', { class: 'spin-inline' }) : h('span', { class: 'badge ' + nivel }, lista ? lista.length : '—'));
  }));
}

/** Banda del buscador: cuántos avisos coinciden y en qué bloques; si es un número que no está, abrirlo en GpSAE. */
function coincidenciasMatriz() {
  const md = S.datos.matriz;
  if (!md || !md.ok) return 0;
  return Object.values(md.data.matriz).reduce((n, m) => n + [...m.semana.filas, ...m.pendientes].filter(filaMatrizCoincide).length, 0);
}
function resultadosBusqueda(q) {
  const partes = [];
  let total = 0;
  for (const s of SECCIONES) {
    const d = S.datos[s.bloque];
    if (!S.cfg.bloques[s.id] || !d || !d.ok) continue;
    const n = filtrar(s.lista(d.data) || []).length;
    if (n) partes.push(h('button', { class: 'linkbtn', type: 'button', onclick: () => irABloque(s.id) }, `${NOMBRE_BLOQUE[s.id]} (${n})`));
    total += n;
  }
  const nm = S.cfg.bloques.matriz ? coincidenciasMatriz() : 0;
  if (nm) partes.push(h('button', { class: 'linkbtn', type: 'button', onclick: () => irABloque('matriz') }, `Matriz de entregas (${nm})`));
  const num = /^#?(\d{4,})$/.exec(q);
  const caja = h('div', { class: 'buscar-res' },
    h('span', null, total + nm ? `${total + nm} resultado(s) para «${q}»:` : `Ningún aviso de la bandeja coincide con «${q}».`), ...partes);
  if (num && S.cfg.gpsae && S.cfg.gpsae.url) {
    const url = `${S.cfg.gpsae.url.replace(/\/+$/, '')}/issues/${num[1]}`;
    caja.append(h('button', { class: 'linkbtn', type: 'button', onclick: () => otemp.abrir(url) }, `Abrir #${num[1]} en GpSAE`));
  }
  caja.append(h('button', { class: 'linkbtn quitar', type: 'button', onclick: () => { $('#buscar').value = ''; S.buscar = ''; pintar(); } }, 'Quitar búsqueda'));
  return caja;
}

function pintarFiltros() {
  const fb = $('#f-bloques');
  fb.replaceChildren(...Object.keys(NOMBRE_BLOQUE).map((k) => h('div', { class: 'check' }, h('label', null,
    h('input', { type: 'checkbox', checked: S.cfg.bloques[k], onchange: async (e) => { S.cfg.bloques[k] = e.target.checked; await otemp.guardarConfig({ bloques: S.cfg.bloques }); pintar(); if (e.target.checked && !S.datos[BLOQUE_DE[k]]) cargar(BLOQUE_DE[k]); } }),
    NOMBRE_BLOQUE[k]))));
  const pers = S.cfg.personas || [];
  $('#f-personas').replaceChildren(...(pers.length ? pers.map((p) => h('span', { class: 'chip on' }, p.name)) : [h('span', { class: 'chip on' }, 'Solo yo')]));
  $('#f-apps').replaceChildren(...(S.cfg.aplicaciones.length ? S.cfg.aplicaciones.map((a) => h('span', { class: 'chip on' }, a)) : [h('span', { class: 'hint' }, 'Ninguna elegida')]));
  $('#f-org').replaceChildren(...[null, ...S.cfg.organismos].map((o) => h('span', { class: 'chip' + (S.filtroOrg === o ? ' on' : ''), onclick: () => { S.filtroOrg = o; pintar(); } }, o || 'Todos')));
}

function pintarUsuario() {
  const u = S.cfg.usuario;
  $('#user-name').textContent = u ? u.nombre : 'Sin conectar';
  $('#user-sub').textContent = u ? `OP · ${(S.cfg.personas || []).length || 1} persona(s) · ${S.cfg.aplicaciones.length} aplicaciones` : 'Configura GpSAE';
  $('#avatar').textContent = u ? u.nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() : '?';
}

// ---------------------------------------------------------------- pestañas
/** Vista: 'bandeja' (pestañas de bloque) o 'config' (botón de la cabecera). 'matriz' = pestaña de la Matriz en la bandeja. */
function mostrar(tab) {
  if (tab === 'matriz') return irABloque('matriz');
  S.vista = tab === 'config' ? 'config' : 'bandeja';
  $('#view-bandeja').hidden = S.vista === 'config';
  $('#view-config').hidden = S.vista !== 'config';
  $('#btn-config').classList.toggle('on', S.vista === 'config');
  $('#btn-config').setAttribute('aria-pressed', String(S.vista === 'config'));
  window.scrollTo({ top: 0 });
  if (S.vista === 'config') { pintarConfig(); return; }
  pintar();
}

// ---------------------------------------------------------------- configuración
function campo(label, input) {
  return h('div', { class: 'row' }, h('label', null, label), input);
}

function pintarConfig() {
  const c = S.cfg;
  const v = $('#view-config');
  const estado = (id) => h('span', { class: 'status', id });
  const setEstado = (id, txt, cls) => { const e = $('#' + id); e.textContent = txt; e.className = 'status ' + (cls || ''); };

  // --- GpSAE
  const url = h('input', { type: 'url', value: c.gpsae.url });
  const user = h('input', { type: 'text', value: c.gpsae.user, autocomplete: 'off' });
  const pass = h('input', { type: 'password', placeholder: c.secretos.gpsaePassword ? '•••••• guardada (escribe para cambiarla)' : '', autocomplete: 'off' });
  const key = h('input', { type: 'password', placeholder: c.secretos.gpsaeApikey ? '•••••• guardada (escribe para cambiarla)' : 'Solo si GpSAE no acepta usuario y contraseña en la API', autocomplete: 'off' });
  const quitarKey = c.secretos.gpsaeApikey ? h('label', { class: 'check' }, h('span', null, h('input', { type: 'checkbox' }), ' Borrar la clave de API guardada')) : null;
  const guardarGp = h('button', { class: 'btn p', type: 'button', onclick: async () => {
    try {
      if (!user.value.trim()) return setEstado('st-gp', 'El usuario es obligatorio', 'err');
      if (!pass.value && !S.cfg.secretos.gpsaePassword) return setEstado('st-gp', 'La contraseña es obligatoria', 'err');
      await otemp.guardarConfig({ gpsae: { url: url.value.trim(), user: user.value.trim() } });
      if (pass.value) await otemp.guardarSecreto('gpsae.password', pass.value);
      if (key.value) await otemp.guardarSecreto('gpsae.apikey', key.value);
      else if (quitarKey && quitarKey.querySelector('input').checked) await otemp.guardarSecreto('gpsae.apikey', '');
      pass.value = ''; key.value = '';
      setEstado('st-gp', 'Probando conexión…');
      const u = await otemp.probarGpsae();
      S.cfg = await otemp.config();
      pintarUsuario();
      setEstado('st-gp', `✓ Conectado como ${u.nombre} (${u.login})${u.aviso ? ' · ' + u.aviso : ''}`, 'ok');
    } catch (e) {
      setEstado('st-gp', limpiarError(e), 'err');
    }
  } }, 'Guardar y probar');

  // --- Diagnóstico (paso 0 de la Fase 2, solo lectura)
  const resDiag = h('div', { class: 'diag', hidden: true });
  const icono = (ok) => (ok === true ? '✓' : ok === false ? '✗' : '–');
  const pintarDiag = (r) => {
    resDiag.hidden = false;
    resDiag.replaceChildren(
      ...r.pasos.map((p) => h('div', { class: 'diag-paso ' + (p.ok === true ? 'ok' : p.ok === false ? 'err' : 'na') },
        h('b', null, `${icono(p.ok)} ${p.titulo}`), h('ul', null, p.detalle.map((d) => h('li', null, d))))),
      h('div', { class: 'diag-concl' }, h('b', null, 'Conclusión: '), r.conclusion.texto));
  };
  const lanzarDiag = h('button', { class: 'btn', type: 'button', onclick: async () => {
    lanzarDiag.disabled = true;
    setEstado('st-diag', 'Comprobando GpSAE (solo lectura)…');
    try {
      const r = await otemp.diagnostico();
      pintarDiag(r);
      S.cfg = await otemp.config();
      setEstado('st-diag', `Hecho a las ${hora(r.at)}`, 'ok');
    } catch (e) {
      setEstado('st-diag', limpiarError(e), 'err');
    } finally {
      lanzarDiag.disabled = false;
    }
  } }, 'Ejecutar diagnóstico');

  // --- Personas (de quién son los tiques que se ven)
  const filaPersona = (p, marcada) => h('label', null, h('input', { type: 'checkbox', checked: marcada, value: p.id, 'data-name': p.name }), p.name,
    h('small', null, p.yo ? ' · tú' : p.op ? ' · OP' : ''));
  const listaPers = h('div', { class: 'applist' }, (c.personas || []).map((p) => filaPersona(p, true)));
  const cargarPers = h('button', { class: 'btn', type: 'button', onclick: async () => {
    setEstado('st-pers', 'Leyendo los miembros de la Oficina de Proyectos…');
    try {
      const ps = await otemp.cargarPersonas();
      const elegidas = new Set((S.cfg.personas || []).map((p) => p.id));
      const sinElegir = !elegidas.size;
      listaPers.replaceChildren(...ps.map((p) => filaPersona(p, elegidas.has(p.id) || (sinElegir && p.yo))));
      setEstado('st-pers', `${ps.length} personas (${ps.filter((p) => p.op).length} de la OP)`, 'ok');
    } catch (e) {
      setEstado('st-pers', limpiarError(e), 'err');
    }
  } }, 'Cargar personas de GpSAE');
  const guardarPers = h('button', { class: 'btn p', type: 'button', onclick: async () => {
    const sel = [...listaPers.querySelectorAll('input:checked')].map((i) => ({ id: Number(i.value), name: i.dataset.name }));
    // Guardar una lista con solo el usuario conectado equivale a «solo yo»
    const soloYo = sel.length === 1 && S.cfg.usuario && sel[0].id === S.cfg.usuario.id;
    await otemp.guardarConfig({ personas: soloYo ? [] : sel });
    S.cfg = await otemp.config();
    pintarUsuario(); pintar();
    setEstado('st-pers', sel.length && !soloYo ? `✓ ${sel.length} personas guardadas` : '✓ Solo tus tiques', 'ok');
    // Los avisos dependen de las personas: se recargan los bloques de GpSAE con el filtro nuevo
    for (const b of ['lotes', 'ssl', 'op']) if (bloquesActivos().includes(b)) cargar(b);
  } }, 'Guardar personas');

  // --- Aplicaciones
  const lista = h('div', { class: 'applist' }, c.aplicaciones.map((a) => h('label', null, h('input', { type: 'checkbox', checked: true, value: a }), a)));
  const cargarApps = h('button', { class: 'btn', type: 'button', onclick: async () => {
    setEstado('st-apps', 'Leyendo las OT de los lotes…');
    try {
      const apps = await otemp.cargarApps();
      const elegidas = new Set(S.cfg.aplicaciones);
      lista.replaceChildren(...apps.map((a) => h('label', null, h('input', { type: 'checkbox', checked: elegidas.has(a.nombre), value: a.nombre }), a.nombre, h('small', null, ` · ${a.abiertas} abiertas · ${a.lotes.join(', ')}`))));
      setEstado('st-apps', `${apps.length} aplicaciones encontradas`, 'ok');
    } catch (e) {
      setEstado('st-apps', limpiarError(e), 'err');
    }
  } }, 'Cargar aplicaciones de GpSAE');
  const guardarApps = h('button', { class: 'btn p', type: 'button', onclick: async () => {
    const sel = [...lista.querySelectorAll('input:checked')].map((i) => i.value);
    await otemp.guardarConfig({ aplicaciones: sel });
    S.cfg = await otemp.config();
    pintarUsuario(); pintar();
    setEstado('st-apps', `✓ ${sel.length} aplicaciones guardadas`, 'ok');
  } }, 'Guardar aplicaciones');

  // --- Organismos
  const orgs = ['SAE', 'CEETA'].map((o) => h('label', { class: 'check' }, h('span', null, h('input', { type: 'checkbox', value: o, checked: c.organismos.includes(o) }), ` ${o}`)));
  const guardarOrg = h('button', { class: 'btn p', type: 'button', onclick: async () => {
    const sel = orgs.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
    if (!sel.length) return setEstado('st-org', 'Elige al menos uno', 'err');
    await otemp.guardarConfig({ organismos: sel });
    S.cfg = await otemp.config(); pintar();
    setEstado('st-org', '✓ Guardado', 'ok');
  } }, 'Guardar');

  // --- Exclusiones (Coordinación / Backlog)
  const REGLAS = [
    ['coordinacion', 'Excluir las OT SWF y OT de Coordinación', 'Asunto con «coordinación»: [COORDINACIÓN] Coordinación AAMM, [GESTIÓN] AAMM Tareas de coordinación… Se excluyen también las OT que cuelgan de ellas.'],
    ['backlog', 'Excluir las OT y OT SWF de Backlog', 'Asunto con «backlog»: BACKLOG, [STO] [BACKLOG], [ORION] Backlog…'],
  ];
  const excl = REGLAS.map(([k, txt, ayuda]) => h('label', { class: 'check', style: 'align-items:flex-start;justify-content:flex-start' },
    h('input', { type: 'checkbox', 'data-regla': k, checked: Boolean(c.exclusiones && c.exclusiones[k]) }),
    h('span', null, h('b', null, txt), h('br'), h('small', { class: 'hint' }, ayuda))));
  const previa = h('div', { class: 'applist', hidden: true });
  const verExcl = h('button', { class: 'btn', type: 'button', onclick: async () => {
    setEstado('st-ex', 'Buscando en GpSAE…');
    try {
      const l = await otemp.exclusionesCoinciden();
      previa.hidden = false;
      previa.replaceChildren(...(l.length ? l.map((t) => h('div', null, h('span', { class: 'app' }, t.texto), ' ', link(t), ' ', h('small', null, `${t.lote} · ${t.estado} · ${t.asunto}`))) : [h('span', { class: 'hint' }, 'Ningún tique abierto coincide.')]));
      setEstado('st-ex', `${l.length} tique(s) abiertos coinciden ahora`, 'ok');
    } catch (e) {
      setEstado('st-ex', limpiarError(e), 'err');
    }
  } }, 'Ver qué tiques coinciden');
  const guardarExcl = h('button', { class: 'btn p', type: 'button', onclick: async () => {
    const ex = Object.fromEntries(excl.map((l) => l.querySelector('input')).map((i) => [i.dataset.regla, i.checked]));
    await otemp.guardarConfig({ exclusiones: ex });
    S.cfg = await otemp.config();
    setEstado('st-ex', '✓ Guardado. Se aplica en la próxima carga de los Lotes.', 'ok');
    cargar('lotes');
  } }, 'Guardar');

  // --- SaeClic
  const cuentas = h('div', { class: 'cb' });
  const filaCuenta = (cu = { alias: '', user: '' }) => {
    const alias = h('input', { type: 'text', value: cu.alias, placeholder: 'Nombre de la cuenta' });
    const u = h('input', { type: 'text', value: cu.user, placeholder: 'Usuario' });
    const p = h('input', { type: 'password', placeholder: c.secretos.saeclic[cu.alias] ? '•••••• guardada' : 'Contraseña' });
    const fila = h('div', { class: 'cuenta' }, alias, u, p, h('button', { class: 'btn ghost', type: 'button', onclick: () => fila.remove() }, 'Quitar'));
    fila._datos = () => ({ alias: alias.value.trim(), user: u.value.trim(), pass: p.value });
    return fila;
  };
  c.saeclic.cuentas.forEach((cu) => cuentas.append(filaCuenta(cu)));
  const guardarSc = h('button', { class: 'btn p', type: 'button', onclick: async () => {
    try {
      const filas = [...cuentas.querySelectorAll('.cuenta')].map((f) => f._datos()).filter((f) => f.alias);
      for (const f of filas) if (f.pass) await otemp.guardarSecreto(`saeclic.${f.alias}`, f.pass);
      const quitadas = S.cfg.saeclic.cuentas.filter((x) => !filas.some((f) => f.alias === x.alias));
      for (const q of quitadas) await otemp.guardarSecreto(`saeclic.${q.alias}`, '');
      await otemp.guardarConfig({ saeclic: { cuentas: filas.map(({ alias, user }) => ({ alias, user })) } });
      S.cfg = await otemp.config();
      setEstado('st-sc', '✓ Cuentas guardadas', 'ok');
      pintarConfig();
    } catch (e) {
      setEstado('st-sc', limpiarError(e), 'err');
    }
  } }, 'Guardar cuentas');

  // --- Script de versiones
  const vurl = h('input', { type: 'url', value: c.versiones.url });
  const guardarV = h('button', { class: 'btn p', type: 'button', onclick: async () => { await otemp.guardarConfig({ versiones: { url: vurl.value.trim() } }); S.cfg = await otemp.config(); setEstado('st-v', '✓ Guardado', 'ok'); } }, 'Guardar');

  const cif = c.cifrado;
  const volver = h('div', { class: 'cfg-top' }, h('button', { class: 'btn', type: 'button', onclick: () => mostrar('bandeja') }, '← Volver a Mi bandeja'), h('h2', null, 'Configuración'));
  v.replaceChildren(volver, ...[
    !cif.available ? h('div', { class: 'warn' }, 'Este sistema no ofrece cifrado seguro: no se podrán guardar contraseñas.') : null,
    cif.weak ? h('div', { class: 'warn' }, 'Aviso: en este Linux no hay llavero del sistema disponible; las contraseñas se guardarían con un cifrado débil.') : null,
    h('div', { class: 'card' }, h('h2', null, 'GpSAE'), h('div', { class: 'cb' },
      campo('URL', url), campo('Usuario', user), campo('Contraseña', pass), campo('Clave de API (opcional)', key), quitarKey,
      h('div', { class: 'btns' }, guardarGp, estado('st-gp')),
      h('p', { class: 'hint' }, 'Usuario y contraseña son obligatorios: se usan para la API y para leer en la web de GpSAE los campos obligatorios de cada cambio de estado. La clave de API solo hace falta si GpSAE no acepta usuario y contraseña en la API. Se guardan cifradas con el llavero del sistema operativo. La aplicación solo escribe en GpSAE desde las acciones de la bandeja, siempre con vista previa y tras pulsar «Confirmar».'))),
    h('div', { class: 'card' }, h('h2', null, 'Diagnóstico de acceso a GpSAE'), h('div', { class: 'cb' },
      h('div', { class: 'btns' }, lanzarDiag, estado('st-diag')), resDiag,
      h('p', { class: 'hint' }, 'Solo lectura: comprueba la API con usuario y contraseña (y con la clave, si la hay), los estados permitidos de una OT y una OT SWF, el inicio de sesión en la web (un único intento) y la lectura del formulario de edición de una OT SWF. No modifica nada en GpSAE.'))),
    h('div', { class: 'card' }, h('h2', null, 'Mis personas (tiques asignados o creados)'), h('div', { class: 'cb' },
      h('div', { class: 'btns' }, cargarPers, guardarPers, estado('st-pers')), listaPers,
      h('p', { class: 'hint' }, 'Sin elegir nadie, solo se ven tus tiques. «Te toca actuar», SSL y Oficina de Proyectos: tiques asignados a estas personas. «Datos por trasladar o pedir»: OT u OT SWF asignadas a ellas o creadas por ellas, o de tus aplicaciones.'))),
    h('div', { class: 'card' }, h('h2', null, 'Mis aplicaciones (campo «Aplicación» de los Lotes 3/4)'), h('div', { class: 'cb' },
      h('div', { class: 'btns' }, cargarApps, guardarApps, estado('st-apps')), lista,
      h('p', { class: 'hint' }, 'Solo se usan en «Datos por trasladar o pedir»: sale la OT si es de una de estas aplicaciones, aunque no esté asignada a tus personas.'))),
    h('div', { class: 'card' }, h('h2', null, 'Tiques excluidos de los avisos de Lotes 3/4'), h('div', { class: 'cb' },
      ...excl, h('div', { class: 'btns' }, verExcl, guardarExcl, estado('st-ex')), previa,
      h('p', { class: 'hint' }, 'Se excluyen por el asunto, así que las nuevas de cada mes quedan excluidas sin tocar nada.'))),
    h('div', { class: 'card' }, h('h2', null, 'Organismos'), h('div', { class: 'cb' }, h('div', { class: 'btns' }, ...orgs, guardarOrg, estado('st-org')),
      h('p', { class: 'hint' }, 'SAE: Lote 4 y Matriz SAE. CEETA: Lote 3 y Matriz CEETA.'))),
    h('div', { class: 'card' }, h('h2', null, 'Cuentas de SaeClic'), cuentas, h('div', { class: 'cb' },
      h('div', { class: 'btns' }, h('button', { class: 'btn', type: 'button', onclick: () => cuentas.append(filaCuenta()) }, 'Añadir cuenta'), guardarSc, estado('st-sc')),
      h('p', { class: 'hint' }, 'Se guardan ya, pero se usarán en la fase 3 (fechas de despliegue PRE/PRO). La aplicación solo leerá solicitudes; nunca crea, reabre ni cancela.'))),
    h('div', { class: 'card' }, h('h2', null, 'Script de versiones desplegadas'), h('div', { class: 'cb' }, campo('URL', vurl), h('div', { class: 'btns' }, guardarV, estado('st-v')),
      h('p', { class: 'hint' }, 'Solo accesible desde la red interna. Si no responde, la matriz se muestra igualmente sin esa información.'))),
  ].filter(Boolean));
}

function limpiarError(e) {
  return String(e && e.message ? e.message : e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

// ---------------------------------------------------------------- acciones (Fase 2): ventana de confirmación
// Flujo: preparar (solo lectura, en el proceso principal) → vista previa con los obligatorios editables →
// «Confirmar y aplicar» → resultado (o pausa si GpSAE pide más datos en un paso posterior). Nada se escribe antes de confirmar.
const ACC = { plan: null, opts: {}, ov: null };

function overlayAccion() {
  if (ACC.ov) return ACC.ov;
  const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true' },
    h('div', { class: 'modal' },
      h('header', null, h('h3', { id: 'acc-t' }), h('p', { id: 'acc-s' })),
      h('div', { class: 'mb', id: 'acc-b' }),
      h('footer', null, h('small', { id: 'acc-m' }), h('div', { class: 'btns', id: 'acc-f', style: 'display:flex;gap:8px' }))));
  ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarAccion(); });
  document.body.append(ov);
  return (ACC.ov = ov);
}

function cerrarAccion() {
  const p = ACC.plan;
  if (p && !ACC.terminado) otemp.descartarAccion(p.id).catch(() => {});
  if (ACC.ov) ACC.ov.classList.remove('on');
  const fin = ACC.terminado && ACC.opts.alTerminar;
  ACC.plan = null; ACC.terminado = false;
  if (fin) ACC.opts.alTerminar();
}

function mensajeAccion(txt, cls) {
  const m = $('#acc-m');
  m.textContent = txt || '';
  m.className = cls || '';
}

function botonesAccion(...bs) {
  $('#acc-f').replaceChildren(...bs.filter(Boolean));
}

/** Abre la ventana para una acción: tipo registrado en el proceso principal + datos mínimos (p. ej. { id }). */
async function abrirAccion(tipo, datos, opts = {}) {
  ACC.opts = opts; ACC.terminado = false; ACC.plan = null;
  overlayAccion().classList.add('on');
  $('#acc-t').textContent = opts.titulo || 'Preparando…';
  $('#acc-s').textContent = 'Leyendo el tique en GpSAE (estados permitidos y campos obligatorios)…';
  $('#acc-b').replaceChildren(h('p', { class: 'hint' }, 'Solo lectura: todavía no se cambia nada.'));
  mensajeAccion('');
  botonesAccion(h('button', { class: 'btn', type: 'button', onclick: cerrarAccion }, 'Cancelar'));
  try {
    pintarPlan(await otemp.prepararAccion(tipo, datos));
  } catch (e) {
    $('#acc-s').textContent = '';
    mensajeAccion(limpiarError(e), 'err');
  }
}

// ---- Buscador de Lote 3/4 (paso 6): solo lectura; al elegir un tique se abre la confirmación de la relación
const TRACKERS_LOTE = [[19, 'OT'], [2, 'Tarea'], [22, 'Entrega SW'], [99, 'AR'], [21, 'Defecto'], [111, 'Release']];

function abrirBuscador(aviso, bloque) {
  ACC.opts = {}; ACC.terminado = false; ACC.plan = null;
  overlayAccion().classList.add('on');
  const tarea = aviso.tiques[0];
  $('#acc-t').textContent = 'Buscar tique de Lote 3/4';
  $('#acc-s').textContent = `Para relacionar con ${tarea.label} · ${aviso.titulo.replace(/^Sin tique de Lote 3\/4 relacionado: /, '')}`;
  const texto = h('input', { type: 'search', placeholder: 'Texto del asunto o número de tique', style: 'flex:2;min-width:180px' });
  const lote = h('select', null, h('option', { value: '' }, 'Lote 3 y 4'), h('option', { value: 'lote4' }, 'Lote 4 (SAE)'), h('option', { value: 'lote3' }, 'Lote 3 (CEETA)'));
  const tracker = h('select', null, h('option', { value: '' }, 'Cualquier tipo'), TRACKERS_LOTE.map(([id, n]) => h('option', { value: id }, n)));
  const app = h('input', { type: 'search', placeholder: 'Aplicación', style: 'flex:1;min-width:110px' });
  const abiertos = h('input', { type: 'checkbox', checked: true });
  const lista = h('div', { class: 'resultados' });
  const elegir = (r) => abrirAccion('relacionar', { bloque, key: aviso.key, con: r.id }, { titulo: 'Relacionar', alTerminar: () => cargar(bloque) });
  const pintar = (rs, vacio) => lista.replaceChildren(...(rs.length ? rs.map((r) => h('div', { class: 'res-item' },
    h('div', null, h('div', null, link(r), ` · ${r.asunto}`),
      h('small', null, [r.lote, r.estado, r.aplicacion, r.version, r.motivo].filter(Boolean).join(' · '))),
    h('button', { class: 'btn p', type: 'button', onclick: () => elegir(r) }, 'Elegir'))) : [h('p', { class: 'hint' }, vacio)]));
  const buscar = async () => {
    mensajeAccion('Buscando en GpSAE…');
    try {
      const rs = await otemp.buscarLote({ texto: texto.value, lote: lote.value, tracker: tracker.value, aplicacion: app.value, abiertos: abiertos.checked });
      $('#acc-r').textContent = `Resultados (${rs.length})`;
      pintar(rs, 'Sin resultados. Prueba con otras palabras, el número del tique o quitando filtros.');
      mensajeAccion(rs.length >= 25 ? 'Se muestran los 25 más recientes de cada lote: afina la búsqueda si no está.' : 'Solo lectura: nada se guarda hasta que elijas y confirmes.');
    } catch (e) { mensajeAccion(limpiarError(e), 'err'); }
  };
  texto.addEventListener('keydown', (e) => { if (e.key === 'Enter') buscar(); });
  app.addEventListener('keydown', (e) => { if (e.key === 'Enter') buscar(); });
  $('#acc-b').replaceChildren(
    h('div', { class: 'buscador' }, texto, lote, tracker, app, h('label', { class: 'chk' }, abiertos, ' Solo abiertos'), h('button', { class: 'btn', type: 'button', onclick: buscar }, 'Buscar')),
    h('h4', { id: 'acc-r', class: 'lbl-nota', style: 'margin:12px 0 6px' }, 'Sugerencias'), lista);
  lista.replaceChildren(h('p', { class: 'hint' }, 'Buscando sugerencias a partir de la Tarea…'));
  mensajeAccion('Solo lectura: nada se guarda hasta que elijas y confirmes.');
  botonesAccion(h('button', { class: 'btn', type: 'button', onclick: cerrarAccion }, 'Cancelar'));
  otemp.sugerenciasLote(bloque, aviso.key)
    .then((rs) => pintar(rs, 'No hay sugerencias: busca por texto, número, aplicación o tipo.'))
    .catch((e) => lista.replaceChildren(h('p', { class: 'hint' }, 'No se han podido calcular sugerencias: ' + limpiarError(e))));
  setTimeout(() => texto.focus(), 50);
}

function controlCampo(c, k, valor) {
  const attrs = { 'data-k': k, 'data-id': c.id };
  if (c.opciones) {
    const ops = c.opciones.filter((o) => o.value !== '');
    if (ops.length > 15) {
      // Combo con búsqueda: se escribe para filtrar y solo vale un valor de la lista
      const dl = `dl-${k}-${c.id}`;
      const actual = ops.find((o) => String(o.value) === String(valor));
      const inp = h('input', { ...attrs, list: dl, value: actual ? actual.text : '', placeholder: 'Escribe para buscar…', autocomplete: 'off' });
      inp._valor = () => { const o = ops.find((x) => x.text === inp.value.trim()); return o ? o.value : inp.value.trim() ? null : ''; };
      return [inp, h('datalist', { id: dl }, ops.map((o) => h('option', { value: o.text })))];
    }
    const sel = h('select', attrs, h('option', { value: '' }, '— Elige —'), ops.map((o) => h('option', { value: o.value, selected: String(o.value) === String(valor) }, o.text)));
    sel._valor = () => sel.value;
    return [sel];
  }
  const inp = h('input', { ...attrs, type: c.tipo === 'fecha' ? 'date' : 'text', value: valor ?? '' });
  inp._valor = () => inp.value.trim();
  return [inp];
}

function pintarCambio(c, k, plan) {
  const r = c.resultado;
  const hecho = r && r.estado === 'hecho';
  const omitido = r && r.estado === 'omitido';
  const resTxt = !r ? '' : hecho ? '✓ Aplicado' : omitido ? '— Omitido' : r.estado === 'pausa' ? '⏸ Faltan datos' : '✗ Error';
  // Casilla para los cambios opcionales (p. ej. hijos al validar), solo antes de empezar a aplicar
  const empezado = plan.cambios.some((x) => x.log && x.log.length);
  const casilla = c.spec && c.spec.opcional && !r && !empezado
    ? h('input', { type: 'checkbox', 'data-omit': k, checked: !c.omitido, title: 'Desmárcalo para no aplicar este cambio (ni los que dependen de él)', onchange: () => marcarOmitidos(plan), style: 'margin-right:6px' })
    : null;
  const filas = [];
  if (c.pasos && c.pasos.length) {
    filas.push(h('tr', null, h('td', { style: 'width:30%;color:var(--gray-500)' }, 'Estado'), h('td', null, h('span', { class: 'old' }, c.tique.estado), ' → ', h('span', { class: 'new' }, c.destino.name))));
    const chips = [c.tique.estado, ...c.pasos.map((p) => p.hacia)];
    filas.push(h('tr', null, h('td', { style: 'color:var(--gray-500)' }, `Camino (${c.pasos.length} paso${c.pasos.length > 1 ? 's' : ''})`),
      h('td', null, h('div', { class: 'steps' }, chips.flatMap((s, i) => [i ? h('span', null, '→') : null, h('span', { class: 's' + (i === chips.length - 1 ? ' end' : '') + (i > 0 && !c.pasos[i - 1].verificado ? ' prev' : ''), title: i > 0 && !c.pasos[i - 1].verificado ? 'Se confirma al aplicar' : '' }, s)])))));
  } else if (c.relacion) {
    filas.push(h('tr', null, h('td', { style: 'width:30%;color:var(--gray-500)' }, 'Relación nueva'), h('td', null, 'relacionada con ', link(c.relacion.con), ` · ${c.relacion.con.asunto || ''} (${c.relacion.con.estado})`)));
  } else if (!c.bloqueo) {
    filas.push(h('tr', null, h('td', { style: 'width:30%;color:var(--gray-500)' }, 'Estado'), h('td', null, `${c.tique.estado} (sin cambio)`)));
  }
  const conf = c.confirmados || {};
  const visibles = (c.campos || []).filter((x) => !x.oculto);
  const ocultos = (c.campos || []).filter((x) => x.oculto);
  const req = visibles.length && !hecho ? h('div', { class: 'req' },
    h('div', { class: 'rh' }, `Datos para «${c.destino ? c.destino.name : ''}»`),
    visibles.map((x) => h('div', { class: 'rf' },
      h('label', null, x.label, ' ', x.obligatorio ? h('b', null, '*') : null),
      h('div', null, ...controlCampo(x, k, x.id in conf ? conf[x.id] : x.valor),
        x.actual ? h('small', null, `Actual: ${x.actual}`) : x.obligatorio && !x.pedido ? h('small', null, 'Obligatorio en el estado destino y ahora vacío.') : null))),
    ocultos.length ? h('div', { class: 'rf', style: 'grid-template-columns:1fr' }, h('small', null, ocultos.map((x) => `${x.label} = ${x.valor} (se rellena automáticamente)`).join(' · '))) : null) : null;
  const notaVisible = Boolean(c.spec && c.spec.nota !== undefined);
  const editableNota = notaVisible && !hecho && !(c.log && c.log.some((l) => l.nota)) && c.spec.notaEditable !== false;
  return h('div', { class: 'change' + (omitido || c.omitido ? ' omitido' : ''), 'data-cambio': k },
    h('div', { class: 'h' }, h('span', null, casilla, link(c.tique), ` · ${c.tique.asunto || ''}`), h('span', { class: 'res ' + (hecho ? 'ok' : r && r.estado === 'pausa' ? 'pausa' : omitido ? '' : r ? 'err' : '') }, resTxt)),
    filas.length ? h('table', null, filas) : null,
    c.bloqueo ? h('div', { class: 'blocked' }, c.bloqueo, c.hijos ? h('div', null, c.hijos.flatMap((t) => [' ', link(t), ` (${t.estado})`])) : null) : null,
    ...(c.avisos || []).map((a) => h('div', { class: 'warn' }, a)),
    r && r.estado !== 'hecho' && (r.error || r.mensaje) ? h('div', { class: r.estado === 'pausa' ? 'warn' : 'blocked' }, r.error || r.mensaje) : null,
    req,
    notaVisible ? h('div', { style: 'margin:8px 12px' }, h('label', { class: 'lbl-nota' }, plan.notaObligatoria ? 'Comentario (obligatorio)' : 'Comentario que se añadirá'),
      editableNota ? h('textarea', { 'data-nota': k }, c.nota || '') : h('div', { class: 'hint' }, c.nota || '(sin comentario)')) : null,
    c.log && c.log.length ? h('div', { class: 'log' }, c.log.map((l) => h('div', null, `✓ ${l.de === l.a ? `guardado en «${l.a}»` : `${l.de} → ${l.a}`}${l.nota ? ' · comentario añadido' : ''}`))) : null);
}

/** Fecha fin ligada a la versión (op-25): al elegir otra versión MMAA-MMAA se propone el último día de ese bimestre. */
function vincularFechas(plan) {
  plan.cambios.forEach((c, k) => (c.campos || []).filter((x) => x.fechaFinDe).forEach((x) => {
    const fecha = $('#acc-b').querySelector(`[data-k="${k}"][data-id="${x.id}"]`);
    const ver = $('#acc-b').querySelector(`[data-k="${k}"][data-id="${x.fechaFinDe}"]`);
    if (!fecha || !ver) return;
    const recalcular = () => {
      const txt = ver.tagName === 'SELECT' ? (ver.selectedOptions[0] || {}).text || '' : ver.value;
      const m = /(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(txt);
      if (!m) return;
      const d = new Date(2000 + Number(m[4]), Number(m[3]), 0);
      fecha.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    ver.addEventListener('change', recalcular);
  }));
}

function pintarPlan(plan, estado) {
  ACC.plan = plan;
  $('#acc-t').textContent = plan.titulo || 'Confirmar cambios';
  $('#acc-s').textContent = plan.subtitulo || '';
  $('#acc-b').replaceChildren(...(plan.avisos || []).map((a) => h('div', { class: 'warn' }, a)), ...plan.cambios.map((c, k) => pintarCambio(c, k, plan)),
    h('p', { class: 'hint' }, 'Solo se rellenan los campos obligatorios del estado destino y los de esta acción. Tras cada paso se vuelve a leer el tique para comprobar el resultado.'));
  vincularFechas(plan);
  const cerrar = h('button', { class: 'btn', type: 'button', onclick: cerrarAccion }, estado === 'hecho' ? 'Cerrar' : 'Cancelar');
  if (estado === 'hecho') {
    ACC.terminado = true;
    mensajeAccion('✓ Cambios aplicados y comprobados en GpSAE.', '');
    return botonesAccion(cerrar);
  }
  if (plan.bloqueado) {
    mensajeAccion('No se puede aplicar: revisa los bloqueos.', 'err');
    return botonesAccion(cerrar);
  }
  if (estado === 'error') {
    const algoHecho = plan.cambios.some((c) => c.log && c.log.length);
    ACC.terminado = algoHecho; // si ya se cambió algo, hay que recargar al cerrar
    return botonesAccion(cerrar);
  }
  const ok = h('button', { class: 'btn p', type: 'button', onclick: () => confirmarAccion(ok) }, estado === 'pausa' ? 'Confirmar y seguir' : 'Confirmar y aplicar');
  mensajeAccion(estado === 'pausa' ? 'Parte del cambio ya está hecho: completa los datos para seguir.' : 'Nada se guarda en GpSAE hasta que pulses «Confirmar».', estado === 'pausa' ? 'err' : '');
  botonesAccion(cerrar, ok);
}

/** Desmarcar un cambio opcional omite también los que dependen de él (se ve atenuado). */
function omitidos(plan) {
  const omit = new Set([...$('#acc-b').querySelectorAll('input[data-omit]')].filter((i) => !i.checked).map((i) => Number(i.dataset.omit)));
  for (let otra = true; otra;) {
    otra = false;
    plan.cambios.forEach((c, k) => { if (!omit.has(k) && (c.spec.dependeDe || []).some((d) => omit.has(d))) { omit.add(k); otra = true; } });
  }
  return omit;
}
function marcarOmitidos(plan) {
  const omit = omitidos(plan);
  $('#acc-b').querySelectorAll('[data-cambio]').forEach((el) => el.classList.toggle('omitido', omit.has(Number(el.dataset.cambio))));
  mensajeAccion(omit.size ? `${omit.size} cambio(s) no se aplicarán.` : 'Nada se guarda en GpSAE hasta que pulses «Confirmar».');
}

async function confirmarAccion(btn) {
  const plan = ACC.plan;
  const valores = {};
  const notas = {};
  const omitir = [...omitidos(plan)];
  let faltan = 0;
  for (const el of $('#acc-b').querySelectorAll('[data-id]')) {
    const k = el.dataset.k;
    if (omitir.includes(Number(k))) continue;
    const c = plan.cambios[k];
    const campo = c.campos.find((x) => x.id === el.dataset.id);
    const v = el._valor();
    const mal = v === null || (campo.obligatorio && v === '');
    el.classList.toggle('mal', mal);
    if (mal) { faltan++; continue; }
    (valores[k] = valores[k] || {})[el.dataset.id] = v;
  }
  for (const t of $('#acc-b').querySelectorAll('textarea[data-nota]')) {
    if (omitir.includes(Number(t.dataset.nota))) continue;
    const mal = (plan.notaObligatoria && !t.value.trim()) || (plan.notaPlantilla && t.value.trim() === plan.notaPlantilla.trim());
    t.classList.toggle('mal', mal);
    if (mal) faltan++;
    notas[t.dataset.nota] = t.value;
  }
  if (faltan) return mensajeAccion(`Faltan ${faltan} dato(s) obligatorios o hay valores que no están en la lista.`, 'err');
  btn.disabled = true;
  mensajeAccion('Aplicando en GpSAE…');
  try {
    const r = await otemp.aplicarAccion(plan.id, valores, notas, omitir);
    pintarPlan(r.plan, r.estado);
    if (r.estado === 'error') {
      const c = r.plan.cambios[r.en];
      mensajeAccion((c && c.resultado && c.resultado.error) || r.error || 'Error al aplicar', 'err');
    }
  } catch (e) {
    btn.disabled = false;
    mensajeAccion(limpiarError(e), 'err');
  }
}

// ---------------------------------------------------------------- arranque
async function iniciar() {
  S.cfg = await otemp.config();
  if (S.cfg.version) {
    $('#app-version').textContent = `v${S.cfg.version}`;
    $('#app-version').title = `Versión ${S.cfg.version}`;
    document.title = `OTEMP Helper ${S.cfg.version}`;
  }
  $('#btn-config').addEventListener('click', () => mostrar(S.vista === 'config' ? 'bandeja' : 'config'));
  // La barra fija (buscador + pestañas) queda justo debajo de la cabecera, mida lo que mida
  const ajustarCabecera = () => document.documentElement.style.setProperty('--hdr', $('header.app').offsetHeight + 'px');
  new ResizeObserver(ajustarCabecera).observe($('header.app'));
  ajustarCabecera();
  $('#btn-actualizar').addEventListener('click', actualizarTodo);
  // Buscador: filtra al escribir (sin consultar GpSAE); Ctrl/Cmd+F lo enfoca y Esc lo vacía
  const caja = $('#buscar');
  let espera = null;
  caja.addEventListener('input', () => {
    clearTimeout(espera);
    espera = setTimeout(() => {
      S.buscar = caja.value;
      if (S.buscar.trim() && !$('#view-config').hidden) mostrar('bandeja');
      pintar();
      window.scrollTo({ top: 0 });
    }, 150);
  });
  caja.addEventListener('keydown', (e) => { if (e.key === 'Escape') { caja.value = ''; S.buscar = ''; pintar(); } });
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !document.querySelector('.overlay.on')) { e.preventDefault(); caja.focus(); caja.select(); }
  });
  for (const b of ['lotes', 'ssl', 'op', 'matriz']) {
    const c = await otemp.cache(b);
    if (c) S.datos[b] = c;
  }
  pintarUsuario();
  pintar();
  if (!S.cfg.secretos.gpsae) {
    mostrar('config');
    toast('Configura tu acceso a GpSAE para empezar');
    return;
  }
  try {
    await otemp.probarGpsae();
    S.cfg = await otemp.config();
    pintarUsuario();
    actualizarTodo();
  } catch (e) {
    toast(limpiarError(e));
  }
}

iniciar();
