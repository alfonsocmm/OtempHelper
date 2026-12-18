'use strict';
// Genera test/ui/datos.js con avisos calculados por las reglas reales sobre datos simulados,
// para revisar la interfaz en un navegador sin conectarse a GpSAE (node test/ui/generar-datos.js).
const fs = require('fs');
const path = require('path');
const { crearFake, st, cfs } = require('../fake-gpsae');
const { cargarLotes } = require('../../src/main/bandeja/lotes');
const { cargarSsl } = require('../../src/main/bandeja/ssl');
const { cargarOp } = require('../../src/main/bandeja/op');
const { cargarMatriz } = require('../../src/main/bandeja/matriz');

const HOY = new Date(2026, 11, 9);
const ME = { id: 1, firstname: 'Usuario', lastname: 'de Prueba', login: 'prueba' };
const T = (id, name) => ({ id, name });
const ot = (id, status, parent, sub, extra, upd) => ({ id, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st(status, ['Final', 'Cancelada'].includes(status)), subject: sub, parent: parent ? { id: parent } : undefined, custom_fields: cfs(extra), updated_on: upd, assigned_to: { id: 50, name: 'GPI - SWF (SAE) Demandas' } });
const sw = (id, status, sub, extra) => ({ id, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st(status), subject: sub, custom_fields: cfs(extra) });
const issues = [
  sw(1112990, 'Pte. Aprobación', '[STO] Conexión del STO con Port@firma', { 1057: '0' }),
  { ...ot(1115457, 'Propuesta', 1112990, '[STO] Conexión del STO con Port@firma', { 623: 'STO', 1057: '32.5', 1241: '2026-12-10' }, '2026-11-20T00:00:00Z'), attachments: [{ filename: 'Calculadora de Detalle v3r03-1115457.xlsx' }], assigned_to: { id: 1, name: 'Usuario de Prueba' } },
  sw(1114205, 'En curso', '[Plataforma Microservicios] MS-Firma', { 1057: '60', 1241: '2026-12-31', 1265: '2026-12-31' }),
  { ...ot(1114210, 'Ejecutada - Pdte de Validar', 1114205, '[Plataforma Microservicios] MS-Firma: solicitudes de firma desde STO', { 623: 'Plataforma Microservicios', 1057: '60', 1241: '2026-12-31', 1265: '2027-01-15' }, '2026-12-04T00:00:00Z'), attachments: [], assigned_to: { id: 1, name: 'Usuario de Prueba' } },
  { id: 1114220, _proj: 'ej-swf-sae-25', tracker: T(2, 'Tarea'), status: st('En curso'), subject: 'Integración con Port@firma', parent: { id: 1114210 } },
  { ...ot(1114988, 'Valoración', null, '[Keycloak] Pantalla de login de Empresas', { 623: 'Keycloak' }, '2026-12-07T00:00:00Z'), assigned_to: { id: 1, name: 'Usuario de Prueba' } },
  { id: 1114230, _proj: 'ej-swf-sae-25', tracker: T(21, 'Defecto'), status: st('En curso'), subject: '[STO] Error al firmar con certificado caducado', parent: { id: 1114210 }, custom_fields: cfs({ 623: 'STO' }), assigned_to: { id: 1, name: 'Usuario de Prueba' }, author: { id: 50, name: 'Persona SWF Ejemplo' }, created_on: '2026-12-01T00:00:00Z',
    journals: [{ user: { id: 50, name: 'Persona SWF Ejemplo' }, created_on: '2026-12-03T00:00:00Z', notes: '¿Se mantiene el mensaje actual o lo cambiamos por el que propone Gestión?', details: [{ property: 'attr', name: 'assigned_to_id', old_value: '50', new_value: '1' }] }] },
  { id: 1109811, _proj: 'soporte-tic-sila', tracker: T(106, 'Operación'), status: st('Pendiente'), subject: 'Colectivos T-Activamos sin 14 T', assigned_to: { id: 1 }, created_on: '2026-10-01T00:00:00Z', custom_fields: cfs({ 1120: ['SILA'] }), journals: [{ user: { id: 1 }, created_on: '2026-11-16T00:00:00Z', notes: 'x' }, { user: { id: 9, name: 'Equipo de Gestión' }, created_on: '2026-12-05T00:00:00Z', notes: 'y' }] },
  { id: 1115690, _proj: 'op-25', tracker: T(2, 'Tarea'), status: st('En curso'), subject: '[Plataforma Microservicios] Validación MS-Firma', assigned_to: { id: 1 }, created_on: '2026-11-20T00:00:00Z', fixed_version: { name: '1126-1226' }, relations: [], custom_fields: [], journals: [{ user: { id: 1 }, created_on: '2026-12-02T00:00:00Z', notes: 'x' }] },
  { id: 1109120, _proj: 'op-25', tracker: T(2, 'Tarea'), status: st('En curso'), subject: 'Seguimiento OT de septiembre', assigned_to: { id: 1 }, created_on: '2026-09-20T00:00:00Z', fixed_version: { name: '0926-1026' }, relations: [{ issue_id: 1109120, issue_to_id: 1114210 }], custom_fields: cfs({ 41: '2026-10-31' }), journals: [] },
  { id: 1120001, _proj: 'op-25', tracker: T(2, 'Tarea'), status: st('Nueva'), subject: 'Revisión de la firma con Port@firma', assigned_to: { id: 1 }, created_on: '2026-12-08T00:00:00Z', relations: [{ issue_id: 1120001, issue_to_id: 1115457 }], custom_fields: [], journals: [{ user: { id: 1 }, created_on: '2026-12-09T00:00:00Z', notes: 'x' }] },
];
const wiki = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'matriz_sae.txt'), 'utf8');
const gp = crearFake(issues.map((i) => (i._proj === 'ej-swf-sae-25' ? { ...i, project: { id: 44 } } : i)), { proyectos: { 'ej-swf-sae-25': 44, 'ej--swf-ceeta-25': 45 }, wikis: { '31_Matriz_General_de_Entregas': wiki, '32_Matriz_General_de_Entregas_CEETA': wiki.replace(/PortalSAE/g, 'ORION') } });

(async () => {
  const at = new Date().toISOString();
  const apps = ['STO', 'Plataforma Microservicios', 'Keycloak'];
  const datos = {
    lotes: { ok: true, at, data: await cargarLotes(gp, { apps, me: ME, hoy: HOY, organismos: ['SAE'] }) },
    ssl: { ok: true, at, data: await cargarSsl(gp, { me: ME, hoy: HOY }) },
    op: { ok: true, at, data: await cargarOp(gp, { me: ME, hoy: HOY }) },
    matriz: { ok: true, at, data: { ...(await cargarMatriz(gp, { hoy: HOY, versiones: new Map([['portalsae', { pro: { version: '1.12.0' } }]]) })), versionesError: null, versionesN: 54 } },
  };
  const cfg = { version: require('../../package.json').version, gpsae: { url: 'https://gp', user: 'prueba', auth: 'password' }, saeclic: { url: '', cuentas: [{ alias: 'cuenta-oficina', user: 'cuenta.oficina' }] }, versiones: { url: 'https://v' }, aplicaciones: apps, personas: [], organismos: ['SAE', 'CEETA'], bloques: { actuar: true, datos: true, ssl: true, op: true, matriz: true }, noAplica: [], secretos: { gpsae: true, saeclic: { 'cuenta-oficina': true } }, cifrado: { available: true }, usuario: { id: 1, nombre: 'Usuario de Prueba', login: 'prueba' } };
  fs.writeFileSync(path.join(__dirname, 'datos.js'), `window.__DATOS=${JSON.stringify(datos)};window.__CFG=${JSON.stringify(cfg)};\n`
    // El mismo filtro de claves editables que el proceso principal (config:guardar), para que la vista lo reproduzca
    + `const CONFIG_EDITABLE=${JSON.stringify(require('../../src/main/store').CONFIG_EDITABLE)};window.__LIMPIAR=${require('../../src/main/store').limpiarConfig.toString()};\n`);
  generarVista();
  console.log('ok', Object.fromEntries(Object.entries(datos.lotes.data).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.length])));
})();

function generarVista() {
// vista.html = index.html real con la API simulada, todo en línea (sin CSP) para abrirlo como un único fichero
const R = (...p) => fs.readFileSync(path.join(__dirname, ...p), "utf8");
const idx = R("..", "..", "src", "renderer", "index.html");
const datosJs = R("datos.js");
fs.writeFileSync(path.join(__dirname, "vista.html"), idx
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, "")
  .replace("<link rel=\"stylesheet\" href=\"styles.css\">", () => "<style>" + R("..", "..", "src", "renderer", "styles.css") + "</style>")
  .replace("<script src=\"app.js\"></script>", () => "<script>" + datosJs + "</script><script>" + R("mock.js") + "</script><script>" + R("..", "..", "src", "renderer", "app.js") + "</script>"));
}
