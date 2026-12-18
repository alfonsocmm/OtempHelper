'use strict';
// Proceso principal de OTEMP Helper (fase 1: bandeja de solo lectura).
// Todas las llamadas de red se hacen aquí (sin CORS); el renderer solo recibe datos ya procesados.
const { app, BrowserWindow, ipcMain, net, safeStorage, shell, Menu, session, dialog } = require('electron');
const { buscarActualizacion } = require('./actualizaciones');
const { diagnosticar } = require('./diagnostico');
const { SesionHtml } = require('./sesion-html');
const { crearMotor } = require('./acciones/motor');
const { crearGestor, avisosDe } = require('./acciones');
const path = require('path');
const { createStore, limpiarConfig } = require('./store');
const { GpSae, filters } = require('./gpsae');
const { leerVersiones } = require('./versiones');
const { cargarLotes } = require('./bandeja/lotes');
const { cargarSsl } = require('./bandeja/ssl');
const { cargarOp } = require('./bandeja/op');
const { cargarMatriz } = require('./bandeja/matriz');
const { LOTES, TRACKER, CF, PROY, EXCLUSIONES, crearExcluido, crearPersonas, fijarMiembrosOp, leerMiembrosOp } = require('./bandeja/comun');
const { cf } = require('./util');

let store;
let win;
let yo = null; // usuario actual de GpSAE (se resetea al cambiar credenciales)

const fetchImpl = (url, opts) => net.fetch(url, opts);

// Usuario y contraseña son obligatorios (API REST por Basic y sesión web). La clave de API solo se usa
// para la API REST si GpSAE no acepta Basic (gpsae.auth = 'apikey', lo decide «Guardar y probar» o el diagnóstico).
function credenciales() {
  const g = store.getConfig().gpsae;
  return { baseUrl: g.url, user: g.user, password: store.getSecret('gpsae.password'), apiKey: store.getSecret('gpsae.apikey'), auth: g.auth };
}

function cliente() {
  const c = credenciales();
  if (c.auth === 'apikey' && c.apiKey) return new GpSae({ baseUrl: c.baseUrl, apiKey: c.apiKey, fetchImpl });
  if (!(c.user && c.password)) throw new Error('Configura tu usuario y contraseña de GpSAE en Configuración.');
  return new GpSae({ baseUrl: c.baseUrl, user: c.user, password: c.password, fetchImpl });
}

// Sesión web aislada y en memoria (no persiste en disco) para leer formularios de edición.
function fetchHtml() {
  const ses = session.fromPartition('otemp-gpsae-html');
  return { ses, fetch: (url, opts) => ses.fetch(url, { ...opts, credentials: 'include' }) };
}

// Sesión web compartida por las acciones (se rehace al cambiar las credenciales).
let sesionWeb = null;
function obtenerSesionWeb() {
  const c = credenciales();
  if (!(c.user && c.password)) return null;
  const clave = `${c.baseUrl}|${c.user}|${c.password}`;
  if (!sesionWeb || sesionWeb._clave !== clave) {
    sesionWeb = new SesionHtml({ baseUrl: c.baseUrl, user: c.user, password: c.password, fetchHtml: fetchHtml().fetch });
    sesionWeb._clave = clave;
  }
  return sesionWeb;
}

let gestor = null;
function gestorAcciones() {
  if (!gestor) gestor = crearGestor({ crearMotor: () => crearMotor({ gp: cliente(), sesion: obtenerSesionWeb() }) });
  return gestor;
}

async function usuarioActual(gp) {
  if (!yo) yo = await gp.currentUser();
  await miembrosOp(gp);
  return yo;
}

// Miembros de la OP (rol «Oficina de Proyectos» en op-25): se leen de GpSAE una vez al día y se guardan en caché
// local; si GpSAE no deja leerlos, se usa la última lista guardada.
const miembrosCache = { at: 0, enCurso: null };
function miembrosOp(gp) {
  if (Date.now() - miembrosCache.at < 24 * 3600 * 1000) return Promise.resolve();
  if (!miembrosCache.at && !miembrosCache.cargado) {
    miembrosCache.cargado = true;
    const guardado = store.cacheGet('miembrosOp');
    if (guardado && Array.isArray(guardado.lista)) fijarMiembrosOp(guardado.lista);
  }
  if (!miembrosCache.enCurso) {
    miembrosCache.enCurso = leerMiembrosOp(gp)
      .then((lista) => {
        if (lista.length) {
          fijarMiembrosOp(lista);
          store.cacheSet('miembrosOp', { lista, at: new Date().toISOString() });
        }
        miembrosCache.at = Date.now();
      })
      .catch(() => { miembrosCache.at = Date.now() - 23 * 3600 * 1000; }) // se reintenta en una hora
      .finally(() => { miembrosCache.enCurso = null; });
  }
  return miembrosCache.enCurso;
}

// El script tarda ~20 s: se reutiliza su resultado durante 10 minutos y se lanza una sola consulta a la vez.
const versionesCache = { url: null, at: null, data: null, enCurso: null };
function versionesCacheadas(url) {
  const fresco = versionesCache.url === url && versionesCache.data && Date.now() - versionesCache.at < 10 * 60 * 1000;
  if (fresco) return Promise.resolve(versionesCache.data);
  if (versionesCache.enCurso && versionesCache.url === url) return versionesCache.enCurso;
  versionesCache.url = url;
  versionesCache.enCurso = leerVersiones(fetchImpl, url)
    .then((data) => {
      // Instantánea en disco: sirve para diagnosticar cruces y, más adelante, para fechar los cambios de versión
      try { store.cacheSet('versiones', [...new Map([...data.values()].map((x) => [x.nombre, x])).values()]); } catch {}
      return Object.assign(versionesCache, { data, at: Date.now() }).data;
    })
    .finally(() => { versionesCache.enCurso = null; });
  return versionesCache.enCurso;
}

/** Ids de las personas elegidas en Configuración (vacío = solo el usuario conectado). */
const idsPersonas = (cfg) => (cfg.personas || []).map((p) => Number(p.id)).filter(Boolean);

const BLOQUES = {
  async lotes(gp, cfg, me) {
    return cargarLotes(gp, { apps: cfg.aplicaciones, personas: idsPersonas(cfg), me, organismos: cfg.organismos, exclusiones: cfg.exclusiones });
  },
  async ssl(gp, cfg, me) {
    return cargarSsl(gp, { me, personas: idsPersonas(cfg) });
  },
  async op(gp, cfg, me) {
    return cargarOp(gp, { me, personas: idsPersonas(cfg), noAplica: cfg.noAplica });
  },
  async matriz(gp, cfg) {
    let versionesError = null;
    const versiones = versionesCacheadas(cfg.versiones.url).catch((e) => {
      versionesError = e.name === 'AbortError'
        ? 'Script de versiones: no ha respondido en 90 s'
        : `Script de versiones no disponible (¿VPN / red interna?): ${e.message}`;
      return null;
    });
    const r = await cargarMatriz(gp, { organismos: cfg.organismos, versiones });
    const v = await versiones;
    const nombres = v ? new Set([...v.values()].map((x) => x.nombre)).size : 0;
    return { ...r, versionesError, versionesN: nombres, versionesAt: versionesCache.at };
  },
};

function hostsPermitidos() {
  const cfg = store.getConfig();
  return [cfg.gpsae.url, cfg.saeclic.url, cfg.versiones.url].map((u) => {
    try {
      return new URL(u).host;
    } catch {
      return null;
    }
  });
}

function registrarIpc() {
  ipcMain.handle('config:obtener', () => {
    const cfg = store.getConfig();
    return {
      ...cfg,
      secretos: {
        gpsae: store.hasSecret('gpsae.password') || (cfg.gpsae.auth === 'apikey' && store.hasSecret('gpsae.apikey')),
        gpsaePassword: store.hasSecret('gpsae.password'),
        gpsaeApikey: store.hasSecret('gpsae.apikey'),
        saeclic: Object.fromEntries(cfg.saeclic.cuentas.map((c) => [c.alias, store.hasSecret(`saeclic.${c.alias}`)])),
      },
      cifrado: store.encryptionStatus(),
      version: app.getVersion(),
      usuario: yo ? { id: yo.id, nombre: `${yo.firstname} ${yo.lastname}`.trim(), login: yo.login } : null,
    };
  });

  ipcMain.handle('config:guardar', (_e, patch) => {
    // Antes faltaba «personas» en la lista de claves editables: la selección de personas no se guardaba (dic-2026)
    const limpio = limpiarConfig(patch);
    if (limpio.gpsae) yo = null;
    store.saveConfig(limpio);
    return true;
  });

  ipcMain.handle('secreto:guardar', (_e, { clave, valor }) => {
    if (!/^(gpsae\.(password|apikey)|saeclic\.[\w .@-]{1,60})$/.test(clave || '')) throw new Error('Clave de secreto no válida');
    store.setSecret(clave, valor);
    if (clave.startsWith('gpsae.')) yo = null;
    return true;
  });

  // Prueba primero usuario y contraseña (Basic); si GpSAE no los acepta en la API y hay clave, prueba la clave.
  // Guarda en gpsae.auth el método que funciona (solo configuración local).
  ipcMain.handle('gpsae:probar', async () => {
    yo = null;
    const c = credenciales();
    if (!(c.user && c.password)) throw new Error('Configura tu usuario y contraseña de GpSAE en Configuración.');
    let me;
    let aviso = null;
    try {
      me = await new GpSae({ baseUrl: c.baseUrl, user: c.user, password: c.password, fetchImpl }).currentUser();
      if (c.auth !== 'password') store.saveConfig({ gpsae: { auth: 'password' } });
    } catch (e) {
      if (!c.apiKey) throw e;
      me = await new GpSae({ baseUrl: c.baseUrl, apiKey: c.apiKey, fetchImpl }).currentUser();
      if (c.auth !== 'apikey') store.saveConfig({ gpsae: { auth: 'apikey' } });
      aviso = `La API no acepta usuario y contraseña (${e.message}); se usa la clave de API.`;
    }
    yo = me;
    return { id: me.id, nombre: `${me.firstname} ${me.lastname}`.trim(), login: me.login, metodo: store.getConfig().gpsae.auth, aviso };
  });

  // Paso 0 de la Fase 2: diagnóstico de solo lectura (API Basic / clave, allowed_statuses, sesión web y formulario).
  ipcMain.handle('gpsae:diagnostico', async () => {
    const c = credenciales();
    const { ses, fetch } = fetchHtml();
    await ses.clearStorageData();
    try {
      const r = await diagnosticar({ ...c, organismos: store.getConfig().organismos, fetchRest: fetchImpl, fetchHtml: fetch });
      if (r.conclusion.rest === 'basic' && c.auth !== 'password') store.saveConfig({ gpsae: { auth: 'password' } });
      if (r.conclusion.rest === 'apikey' && c.auth !== 'apikey') store.saveConfig({ gpsae: { auth: 'apikey' } });
      yo = null;
      return r;
    } finally {
      await ses.clearStorageData(); // en el paso 0 no se conserva la sesión web
    }
  });

  // Valores del campo «Aplicación» (cf_623) usados en las OT de los lotes, con número de OT abiertas.
  ipcMain.handle('apps:cargar', async () => {
    const gp = cliente();
    const cfg = store.getConfig();
    const cuenta = new Map();
    for (const l of LOTES.filter((x) => cfg.organismos.includes(x.org))) {
      const ots = await gp.issues(filters([['status_id', '*'], ['tracker_id', '=', TRACKER.OT]], { project_id: l.id, sort: 'updated_on:desc' }));
      for (const o of ots) {
        const v = cf(o, CF.APLICACION);
        if (!v) continue;
        const c = cuenta.get(v) || { nombre: v, abiertas: 0, total: 0, lotes: new Set() };
        c.total++;
        if (!o.status.is_closed) c.abiertas++;
        c.lotes.add(l.nombre);
        cuenta.set(v, c);
      }
    }
    return [...cuenta.values()].map((c) => ({ ...c, lotes: [...c.lotes] })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  });

  // Personas que se pueden elegir: miembros del proyecto de la Oficina de Proyectos (op-25), marcando los de la OP.
  // Si GpSAE no deja leer los miembros, se sacan de los asignados y autores de sus tiques abiertos.
  ipcMain.handle('personas:cargar', async () => {
    const gp = cliente();
    const me = await usuarioActual(gp);
    const op = crearPersonas(me);
    const vistos = new Map();
    const add = (u) => { if (u && u.id && u.name && !vistos.has(u.id)) vistos.set(u.id, { id: u.id, name: u.name }); };
    try {
      for (let offset = 0; offset < 1000; offset += 100) {
        const r = await gp.get(`/projects/${PROY.op}/memberships.json`, { limit: 100, offset });
        (r.memberships || []).forEach((m) => add(m.user));
        if (offset + 100 >= (r.total_count || 0)) break;
      }
    } catch {
      const issues = await gp.issues({ project_id: PROY.op, status_id: 'o' });
      issues.forEach((i) => { add(i.assigned_to); add(i.author); });
    }
    add({ id: me.id, name: `${me.firstname} ${me.lastname}`.trim() });
    return [...vistos.values()]
      .map((u) => ({ ...u, op: op.esOP(u), yo: u.id === me.id }))
      .sort((a, b) => (b.yo - a.yo) || (b.op - a.op) || a.name.localeCompare(b.name, 'es'));
  });

  // Vista previa de las exclusiones: OT y OT SWF abiertas cuyo asunto coincide (en los lotes y en Gestión de la Demanda).
  ipcMain.handle('exclusiones:coinciden', async () => {
    const gp = cliente();
    const cfg = store.getConfig();
    const palabras = { coordinacion: 'coordinaci', backlog: 'backlog' };
    const out = [];
    for (const l of LOTES.filter((x) => cfg.organismos.includes(x.org))) {
      for (const [proyecto, tracker] of [[l.demanda, TRACKER.OT_SWF], [l.id, TRACKER.OT]]) {
        for (const [regla, palabra] of Object.entries(palabras)) {
          const issues = await gp.issues(filters([['status_id', 'o'], ['tracker_id', '=', tracker], ['subject', '~', palabra]], { project_id: proyecto }));
          for (const i of issues) {
            if (!crearExcluido({ [regla]: true })(i)) continue;
            out.push({ regla, texto: EXCLUSIONES[regla].texto, id: i.id, label: `${i.tracker.name} #${i.id}`, asunto: i.subject, estado: i.status.name, lote: l.nombre, url: gp.issueUrl(i.id) });
          }
        }
      }
    }
    return out;
  });

  // ---- Acciones (Fase 2): preparar = solo lectura; aplicar = escritura tras confirmación del usuario en la ventana
  // datos = { bloque, key }: el aviso (y su tique) se toma de la última carga del bloque, no de lo que mande la interfaz.
  ipcMain.handle('accion:preparar', async (_e, { tipo, datos } = {}) => {
    const gp = cliente();
    const me = await usuarioActual(gp);
    const bloque = datos && datos.bloque;
    if (!['lotes', 'ssl', 'op'].includes(bloque)) throw new Error('Bloque no válido');
    const aviso = avisosDe(store.cacheGet(bloque)).find((a) => a.key === String(datos.key || ''));
    return gestorAcciones().preparar({ gp, me, cfg: store.getConfig(), aviso }, String(tipo || ''), datos);
  });
  // Buscador de Lote 3/4 para relacionar (solo lectura). Las sugerencias parten de la Tarea del aviso guardado en caché.
  ipcMain.handle('lote:buscar', async (_e, criterios = {}) => require('./acciones/relacionar').buscar(cliente(), criterios || {}));
  ipcMain.handle('lote:sugerencias', async (_e, { bloque, key } = {}) => {
    const rel = require('./acciones/relacionar');
    const gp = cliente();
    const aviso = avisosDe(store.cacheGet(String(bloque || ''))).find((a) => a.key === String(key || ''));
    return rel.sugerencias(gp, await rel.tareaDelAviso(gp, aviso));
  });
  ipcMain.handle('accion:aplicar', (_e, { planId, valores, notas, omitir } = {}) => gestorAcciones().aplicar(String(planId || ''), { valores, notas, omitir }));
  ipcMain.handle('accion:descartar', (_e, planId) => gestorAcciones().descartar(String(planId || '')));

  ipcMain.handle('bandeja:cache', (_e, bloque) => store.cacheGet(bloque));

  ipcMain.handle('bandeja:cargar', async (_e, bloque) => {
    if (!BLOQUES[bloque]) throw new Error('Bloque desconocido');
    try {
      const gp = cliente();
      const me = await usuarioActual(gp);
      const cfg = store.getConfig();
      const data = await BLOQUES[bloque](gp, cfg, me);
      const r = { ok: true, data, at: new Date().toISOString() };
      store.cacheSet(bloque, r);
      return r;
    } catch (e) {
      return { ok: false, error: e.message, at: new Date().toISOString() };
    }
  });

  ipcMain.handle('noaplica:marcar', (_e, id) => {
    const cfg = store.getConfig();
    const n = Number(id);
    if (!Number.isInteger(n)) return false;
    store.saveConfig({ noAplica: [...new Set([...cfg.noAplica, n])] });
    return true;
  });

  ipcMain.handle('abrir', (_e, url) => {
    let u;
    try {
      u = new URL(url);
    } catch {
      return false;
    }
    if (!['https:', 'http:'].includes(u.protocol) || !hostsPermitidos().includes(u.host)) return false;
    shell.openExternal(u.toString());
    return true;
  });
}

function crearVentana() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: `OTEMP Helper ${app.getVersion()}`,
    backgroundColor: '#f6f8f6',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Ningún enlace navega dentro de la ventana: los tiques se abren en el navegador del sistema.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

// Al arrancar: si hay una release más nueva en GitHub, ofrece descargarla o seguir con la actual.
// Repositorio en package.json → actualizaciones.github ('propietario/repositorio'); vacío = no se comprueba.
// OTEMP_SIN_ACTUALIZACIONES=1 desactiva la comprobación (desarrollo).
async function comprobarActualizacion() {
  if (process.env.OTEMP_SIN_ACTUALIZACIONES) return;
  const pkg = require('../../package.json');
  const nueva = await buscarActualizacion({ fetchImpl, repo: pkg.actualizaciones && pkg.actualizaciones.github, versionActual: app.getVersion() });
  if (!nueva || !win || win.isDestroyed()) return;
  const notas = nueva.notas.length > 900 ? `${nueva.notas.slice(0, 900)}…` : nueva.notas;
  const { response } = await dialog.showMessageBox(win, {
    type: 'info',
    title: 'Nueva versión de OTEMP Helper',
    message: `Hay una nueva versión: ${nueva.version} (tienes la ${app.getVersion()}).`,
    detail: [notas && `Novedades:\n${notas}`, 'Actualizar descarga la nueva versión desde GitHub y cierra la aplicación para que la instales.'].filter(Boolean).join('\n\n'),
    buttons: ['Actualizar', `Continuar con la ${app.getVersion()}`],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (response !== 0) return;
  let u;
  try { u = new URL(nueva.descarga); } catch { return; }
  if (u.protocol !== 'https:' || !/(^|\.)github(usercontent)?\.com$/.test(u.hostname)) return;
  await shell.openExternal(u.toString());
  app.quit();
}

app.whenReady().then(() => {
  store = createStore({ dir: app.getPath('userData'), safeStorage });
  registrarIpc();
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  crearVentana();
  win.webContents.once('did-finish-load', () => { comprobarActualizacion().catch(() => {}); });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) crearVentana();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
