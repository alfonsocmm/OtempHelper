'use strict';
// Paso 6 de la Fase 2: buscador de Lote 3/4 y relación «relacionada con», con un Redmine simulado. Nunca se toca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');
const { crearGestor } = require('../src/main/acciones');
const { buscar, sugerencias } = require('../src/main/acciones/relacionar');

const ESTADOS = [[1, 'Nueva'], [5, 'En curso'], [7, 'Final', true]].map(([id, name, c]) => ({ id, name, is_closed: Boolean(c) }));
const OT = { id: 19, name: 'OT' };
const TAREA = { id: 2, name: 'Tarea' };
const ENTREGA = { id: 22, name: 'Entrega SW' };
const PROYECTO = { id: 215, name: 'Proyecto' };
const L4 = 40;
const L3 = 30;
const OP = 25;

function escenario() {
  const rm = crearRedmine({
    estados: ESTADOS,
    workflow: {},
    proyectos: { 'ej-swf-sae-25': L4, 'ej--swf-ceeta-25': L3, 'op-25': OP },
    campos: { 623: { label: 'Aplicación', tipo: 'texto' }, 1228: { label: 'Organismo', tipo: 'texto' } },
    issues: [
      { id: 100, project_id: OP, tracker: TAREA, status_id: 5, subject: '[STO] Revisión de la firma con Port@firma', cf: { 1228: 'SAE' }, description: 'Ver #900003' },
      { id: 101, project_id: OP, tracker: TAREA, status_id: 5, subject: 'Tarea ya relacionada', cf: { 1228: 'SAE' } },
      { id: 900001, project_id: L4, tracker: OT, status_id: 5, subject: '[STO] Conexión del STO con Port@firma', cf: { 623: 'STO' } },
      { id: 900002, project_id: L4, tracker: ENTREGA, status_id: 7, subject: 'STO v2.1.0 firma', cf: { 623: 'STO' } },
      { id: 900003, project_id: L4, tracker: TAREA, status_id: 5, subject: 'Pruebas integración', cf: { 623: 'Plataforma Microservicios' } },
      { id: 800001, project_id: L3, tracker: OT, status_id: 5, subject: 'Firma en RSCL', cf: { 623: 'RSCL' } },
      { id: 700001, project_id: OP, tracker: TAREA, status_id: 5, subject: 'Firma: otra tarea de op-25' },
      { id: 600001, project_id: L4, tracker: PROYECTO, status_id: 5, subject: 'Proyecto de firma' },
    ],
    relaciones: [{ id: 1, issue_id: 101, issue_to_id: 900001, relation_type: 'relates' }],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const ctx = (id) => ({ gp, aviso: { key: `sinrel-${id}`, accion: 'relacionar', titulo: 'x', tiques: [{ id, label: `Tarea #${id}` }] } });
  return { rm, gp, g, ctx };
}

test('buscar: por texto en los dos lotes, por lote, tracker, aplicación, abiertos y por número', async () => {
  const { gp, rm } = escenario();
  const ids = (rs) => rs.map((r) => r.id).sort();
  assert.deepEqual(ids(await buscar(gp, { texto: 'firma' })), [800001, 900001], 'abiertos de Lote 3 y 4; ni op-25 ni cerrados');
  assert.deepEqual(ids(await buscar(gp, { texto: 'firma', abiertos: false })), [800001, 900001, 900002], 'nunca tiques Proyecto');
  assert.deepEqual(ids(await buscar(gp, { texto: 'firma', lote: 'lote3' })), [800001]);
  assert.deepEqual(ids(await buscar(gp, { tracker: 22, abiertos: false })), [900002]);
  assert.deepEqual(ids(await buscar(gp, { aplicacion: 'microserv' })), [900003]);
  const [r] = await buscar(gp, { texto: '#900002' });
  assert.equal(r.lote, 'Lote 4');
  assert.equal(r.estado, 'Final');
  assert.deepEqual(await buscar(gp, { texto: '700001' }), [], 'un tique de op-25 no sale');
  assert.equal(rm.escrituras.length, 0);
});

test('sugerencias: tique citado primero y luego por palabras del asunto en el lote del organismo', async () => {
  const { gp } = escenario();
  const tarea = await gp.issue(100);
  const s = await sugerencias(gp, tarea);
  assert.equal(s[0].id, 900003);
  assert.match(s[0].motivo, /citado como #900003/);
  assert.equal(s[1].id, 900001, 'comparte «sto», «firma» y «port@firma»');
  assert.ok(!s.some((x) => x.id === 800001), 'organismo SAE: solo Lote 4');
});

test('relacionar: vista previa y relación creada en GpSAE tras confirmar', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx(100), 'relacionar', { con: 900001 });
  assert.equal(plan.bloqueado, false);
  assert.equal(plan.cambios[0].relacion.con.label, 'OT #900001');
  assert.equal(rm.escrituras.length, 0);
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios[0].resultado));
  assert.deepEqual(rm.escrituras, [{ id: 100, relacion: { issue_to_id: 900001, relation_type: 'relates' } }]);
});

test('relacionar: bloquea si ya están relacionados, si no es de Lote 3/4 o si es un tique Proyecto', async () => {
  const { rm, g, ctx } = escenario();
  const ya = await g.preparar(ctx(101), 'relacionar', { con: 900001 });
  assert.match(ya.cambios[0].bloqueo, /ya está relacionado/);
  await assert.rejects(g.preparar(ctx(100), 'relacionar', { con: 700001 }), /no es de Lote 3 ni de Lote 4/);
  const proy = await g.preparar(ctx(100), 'relacionar', { con: 600001 });
  assert.match(proy.cambios[0].bloqueo, /tracker Proyecto/);
  await assert.rejects(g.preparar(ctx(100), 'relacionar', {}), /Elige el tique/);
  assert.equal(rm.escrituras.length, 0);
});
