'use strict';
// Paso 3 de la Fase 2: aprobar y devolver valoración, con un Redmine simulado a nivel HTTP. Nunca se toca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');
const { crearGestor } = require('../src/main/acciones');

const ESTADOS = [
  [2, 'Asignada responsable'], [3, 'Valoración'], [4, 'Propuesta'], [5, 'En curso'], [6, 'Ejecutada - Pdte de Validar'], [7, 'Final', true],
  [249, 'Pte. Estimación/Análisis'], [250, 'Pte. Aprobación'], [251, 'Pte. Planificación'],
].map(([id, name, c]) => ({ id, name, is_closed: Boolean(c) }));
const OT = { id: 19, name: 'OT' };
const SWF = { id: 218, name: 'OT SWF' };
const RESP = 'issue_custom_field_values_1243';
const ASIG = 'issue_assigned_to_id';
const CONTRATO = 'Contrato SWF EMPLEO L4 SAE';

function escenario({ opPuedeDevolver = false } = {}) {
  const oblig = ['cf_1057', 'assigned_to_id', 'cf_1243', 'cf_1283'];
  const rm = crearRedmine({
    estados: ESTADOS,
    workflow: {
      19: { 4: [5, 3], 3: [4], 5: [6] },
      218: { 250: opPuedeDevolver ? [251, 249] : [251], 249: [250] },
    },
    campos: {
      1290: { label: 'Fecha de aprobación', tipo: 'fecha' },
      1057: { label: 'Unidades HBS', tipo: 'texto' },
      1243: { label: 'Responsable OT', tipo: 'select', opciones: [['7', 'Ana Pruebas'], ['8', 'Luis Prueba']] },
      1283: { label: 'Contrato asociado', tipo: 'select', opciones: [[CONTRATO, CONTRATO]] },
      1241: { label: 'Fecha fin estimada (inicial)', tipo: 'fecha' },
    },
    requeridos: { 218: { 250: oblig, 249: oblig, 251: [...oblig, 'cf_1290'] } },
    issues: [
      { id: 500, tracker: SWF, status_id: 250, subject: 'OT SWF', assigned_to_id: 900, cf: { 1057: '', 1283: CONTRATO } },
      { id: 400, tracker: OT, status_id: 4, subject: 'OT propuesta', assigned_to_id: 7, parent_id: 500 },
      { id: 501, tracker: SWF, status_id: 250, subject: 'OT SWF sin contrato', assigned_to_id: 900, cf: { 1057: '3' } },
      { id: 401, tracker: OT, status_id: 4, subject: 'OT de OT SWF sin contrato', parent_id: 501 },
      { id: 410, tracker: OT, status_id: 5, subject: 'OT intermedia', parent_id: 500 },
      { id: 402, tracker: OT, status_id: 4, subject: 'OT anidada', parent_id: 410 },
      { id: 403, tracker: OT, status_id: 5, subject: 'OT ya en curso', parent_id: 500 },
    ],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const ctx = (id) => ({ gp, hoy: new Date(2026, 11, 9), aviso: { key: `aprobar-${id}`, accion: 'aprobar', titulo: 'x', tiques: [{ id, label: `OT #${id}` }] } });
  return { rm, gp, g, ctx };
}

test('aprobar: OT SWF a Pte. Planificación con los valores por defecto y luego la OT a En curso', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx(400), 'aprobar', {});
  assert.equal(plan.bloqueado, false);
  assert.deepEqual(plan.cambios.map((c) => [c.tique.id, c.destino.name]), [[500, 'Pte. Planificación'], [400, 'En curso']]);
  const swf = Object.fromEntries(plan.cambios[0].campos.map((c) => [c.label, c]));
  assert.deepEqual(Object.keys(swf).sort(), ['Asignado a', 'Fecha de aprobación', 'Responsable OT', 'Unidades HBS']);
  assert.equal(swf['Fecha de aprobación'].valor, '2026-12-09');
  assert.equal(swf['Unidades HBS'].valor, '0');
  assert.equal(swf['Responsable OT'].valor, '');
  assert.equal(swf['Asignado a'].valor, '900', 'Asignado a con su valor actual');
  assert.ok(!swf['Contrato asociado'], 'el contrato informado no se muestra');
  assert.equal(plan.cambios[1].nota, 'Se aprueba la valoración.');
  assert.equal(rm.escrituras.length, 0);

  const r = await g.aplicar(plan.id, { valores: { 0: { [RESP]: '8' }, 1: { [ASIG]: '900' } }, notas: { 1: 'Se aprueba la valoración.' } });
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios.map((c) => c.resultado)));
  const [w1, w2] = rm.escrituras;
  assert.equal(w1.id, 500);
  assert.equal(w1.status_id, 251);
  assert.deepEqual(w1.custom_fields.sort((a, b) => a.id - b.id), [{ id: 1057, value: '0' }, { id: 1243, value: '8' }, { id: 1290, value: '2026-12-09' }]);
  assert.ok(!('assigned_to_id' in w1), 'Asignado a sin cambiar no se envía');
  assert.deepEqual(w2, { id: 400, status_id: 5, assigned_to_id: '900', notes: 'Se aprueba la valoración.' }, 'en la OT sí se cambió el asignado');
});

test('aprobar: OT anidada (OT → OT → OT SWF), contrato vacío y OT que ya no está en Propuesta', async () => {
  const { rm, g, ctx } = escenario();
  const anidada = await g.preparar(ctx(402), 'aprobar', {});
  assert.deepEqual(anidada.cambios.map((c) => c.tique.id), [500, 402]);

  const sinContrato = await g.preparar(ctx(401), 'aprobar', {});
  assert.equal(sinContrato.bloqueado, true);
  assert.match(sinContrato.cambios[0].bloqueo, /«Contrato asociado» está vacío en OT SWF #501: debe informarlo la SWF/);
  const r = await g.aplicar(sinContrato.id, {});
  assert.equal(r.estado, 'error');
  assert.match(r.error, /bloqueados/);

  await assert.rejects(g.preparar(ctx(403), 'aprobar', {}), /ya no está en «Propuesta»/);
  assert.equal(rm.escrituras.length, 0);
});

test('devolver: OT a Valoración con motivo; la OT SWF se queda si la OP no puede devolverla', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx(400), 'devolver', {});
  assert.deepEqual(plan.cambios.map((c) => [c.tique.id, c.destino.name]), [[400, 'Valoración']]);
  assert.match(plan.avisos[0], /OT SWF #500 se queda en «Pte. Aprobación».*Lo hará la SWF/);
  await assert.rejects(g.aplicar(plan.id, { notas: { 0: 'Se devuelve la valoración. Motivo: ' } }), /Completa el comentario/);
  const r = await g.aplicar(plan.id, { notas: { 0: 'Se devuelve la valoración. Motivo: falta desglose.' } });
  assert.equal(r.estado, 'hecho');
  assert.deepEqual(rm.escrituras, [{ id: 400, status_id: 3, notes: 'Se devuelve la valoración. Motivo: falta desglose.' }]);
});

test('devolver: si GpSAE permite a la OP devolver la OT SWF, se incluye (antes que la OT)', async () => {
  const { g, ctx } = escenario({ opPuedeDevolver: true });
  const plan = await g.preparar(ctx(400), 'devolver', {});
  assert.deepEqual(plan.cambios.map((c) => [c.tique.id, c.destino.name]), [[500, 'Pte. Estimación/Análisis'], [400, 'Valoración']]);
  assert.deepEqual(plan.avisos, []);
});
