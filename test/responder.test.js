'use strict';
// «Responder y reasignar» (Te toca actuar): comentario + devolver el tique a quien lo asignó. Redmine simulado; nunca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');
const { crearGestor } = require('../src/main/acciones');

function escenario() {
  const rm = crearRedmine({
    estados: [{ id: 5, name: 'En curso', is_closed: false }],
    workflow: {},
    issues: [{ id: 800, tracker: { id: 2, name: 'Tarea' }, status_id: 5, subject: 'Tarea con pregunta', assigned_to_id: 7 }],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const ctx = (devolverA) => ({ gp, aviso: { key: 'asignado-800', accion: 'responder', titulo: 'x', tiques: [{ id: 800, label: 'Tarea #800' }], devolverA } });
  return { rm, g, ctx };
}

test('responder: propone devolver el tique a quien lo asignó y lo envía junto con el comentario', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx({ id: 8, name: 'Luis Prueba' }), 'responder', {});
  const asig = plan.cambios[0].campos.find((c) => c.id === 'issue_assigned_to_id');
  assert.equal(String(asig.valor), '8');
  assert.match(plan.avisos[0], /Luis Prueba/);
  const r = await g.aplicar(plan.id, { notas: { 0: 'Respondido: sí, adelante.' } });
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios.map((c) => c.resultado)));
  assert.equal(rm.escrituras.length, 1);
  assert.equal(String(rm.escrituras[0].assigned_to_id), '8');
  assert.equal(rm.escrituras[0].notes, 'Respondido: sí, adelante.');
});

test('responder: si quien lo asignó no es asignable, se deja el asignado actual y solo se comenta', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx({ id: 555, name: 'Ya no está' }), 'responder', {});
  assert.equal(String(plan.cambios[0].campos.find((c) => c.id === 'issue_assigned_to_id').valor), '7');
  const r = await g.aplicar(plan.id, { notas: { 0: 'Comentario' } });
  assert.equal(r.estado, 'hecho');
  assert.ok(!('assigned_to_id' in rm.escrituras[0]), 'no se envía el asignado si no cambia');
  assert.equal(rm.escrituras[0].notes, 'Comentario');
});
