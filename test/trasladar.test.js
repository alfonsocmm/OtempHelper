'use strict';
// Paso 5 de la Fase 2: trasladar estado, fechas y HBS a la OT SWF, con un Redmine simulado. Nunca se toca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');
const { crearGestor } = require('../src/main/acciones');

const ESTADOS = [
  [3, 'Valoración'], [4, 'Propuesta'], [5, 'En curso'], [6, 'Ejecutada - Pdte de Validar'], [29, 'Cancelada', true], [7, 'Final', true],
  [1, 'Nueva'], [249, 'Pte. Estimación/Análisis'], [250, 'Pte. Aprobación'], [251, 'Pte. Planificación'], [252, 'Planificada'], [89, 'Resuelta'],
].map(([id, name, c]) => ({ id, name, is_closed: Boolean(c) }));
const OT = { id: 19, name: 'OT' };
const SWF = { id: 218, name: 'OT SWF' };
const CONTRATO = 'Contrato SWF EMPLEO L4 SAE';

function escenario() {
  const oblig = ['cf_1057', 'assigned_to_id', 'cf_1283'];
  const rm = crearRedmine({
    estados: ESTADOS,
    workflow: { 218: { 1: [249], 249: [250], 250: [251], 251: [252], 252: [5] } },
    campos: {
      1290: { label: 'Fecha de aprobación', tipo: 'fecha' },
      1057: { label: 'Unidades HBS', tipo: 'numero' },
      1284: { label: 'Importe sin IVA', tipo: 'numero' },
      75: { label: 'Coste sin IVA', tipo: 'numero' },
      1283: { label: 'Contrato asociado', tipo: 'select', opciones: [[CONTRATO, CONTRATO]] },
      1241: { label: 'Fecha fin estimada (inicial)', tipo: 'fecha' },
      1265: { label: 'Fecha fin estimada (actual)', tipo: 'fecha' },
    },
    requeridos: { 218: { 1: oblig, 249: oblig, 250: oblig, 251: [...oblig, 'cf_1290'] } },
    issues: [
      // OT SWF en Pte. Estimación con sus OT ya en curso (se aprobaron sin pasar la OT SWF)
      { id: 800, tracker: SWF, status_id: 249, subject: 'OT SWF atrasada', assigned_to_id: 900, cf: { 1283: CONTRATO, 1057: '3', 1241: '2026-12-01' } },
      { id: 850, tracker: SWF, status_id: 250, subject: 'Otra OT SWF (muestra para el camino)', cf: { 1283: CONTRATO } },
      { id: 810, tracker: OT, status_id: 5, subject: 'OT 1', parent_id: 800, cf: { 1057: '10,5', 1241: '2026-12-15', 1265: '2027-01-10' } },
      { id: 811, tracker: OT, status_id: 5, subject: 'OT 2', parent_id: 800, cf: { 1057: '4', 1241: '2026-12-20' } },
      { id: 812, tracker: OT, status_id: 29, subject: 'OT cancelada', parent_id: 800, cf: { 1057: '99', 1241: '2027-06-30' } },
      // OT SWF por delante de su OT
      { id: 801, tracker: SWF, status_id: 251, subject: 'OT SWF adelantada', cf: { 1283: CONTRATO } },
      { id: 820, tracker: OT, status_id: 3, subject: 'OT en valoración', parent_id: 801 },
      // OT ejecutada con OT SWF en curso: Resuelta es de la SWF
      { id: 802, tracker: SWF, status_id: 5, subject: 'OT SWF en curso', cf: { 1283: CONTRATO } },
      { id: 830, tracker: OT, status_id: 6, subject: 'OT ejecutada', parent_id: 802 },
      { id: 831, tracker: OT, status_id: 7, subject: 'OT final', parent_id: 802 },
      // OT ejecutada con la OT SWF atrasada en Pte. Planificación (caso real dic-2026: OT #1088740 / OT SWF #1091478)
      { id: 803, tracker: SWF, status_id: 251, subject: 'OT SWF atrasada en Pte. Planificación', assigned_to_id: 900, cf: { 1283: CONTRATO, 1057: '3', 1290: '2026-11-01' } },
      { id: 840, tracker: OT, status_id: 6, subject: 'OT ejecutada', parent_id: 803 },
      { id: 851, tracker: SWF, status_id: 252, subject: 'Muestra OT SWF planificada', cf: { 1283: CONTRATO } },
      // OT SWF en Pte. Estimación con su OT aún en valoración, pero con HBS y coste ya informados
      { id: 804, tracker: SWF, status_id: 249, subject: 'OT SWF sin HBS ni importe', assigned_to_id: 900, cf: { 1283: CONTRATO, 1057: '0', 1284: '' } },
      { id: 860, tracker: OT, status_id: 3, subject: 'OT en valoración con coste', parent_id: 804, cf: { 1057: '25,5', 75: '1234,56' } },
    ],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const ctx = (accion, ids) => ({ gp, hoy: new Date(2026, 11, 9), aviso: { key: `${accion}-${ids.at(-1)}`, accion, titulo: 'x', tiques: ids.map((id) => ({ id })) } });
  return { rm, g, ctx };
}

test('trasladar: OT SWF atrasada pasa por el camino hasta Pte. Planificación y pide la fecha de aprobación', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx('trasladar', [810, 811, 812, 800]), 'trasladar', {});
  assert.equal(plan.bloqueado, false, JSON.stringify(plan.cambios[0].bloqueo));
  const c = plan.cambios[0];
  assert.equal(c.destino.name, 'Pte. Planificación');
  assert.deepEqual(c.pasos.map((p) => p.hacia), ['Pte. Aprobación', 'Pte. Planificación']);
  assert.match(plan.avisos[0], /según sus 3 OT/);
  assert.ok(!c.campos.some((x) => x.label === 'Unidades HBS'), 'HBS informadas: no se tocan');
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'pausa', 'la Fecha de aprobación la pide GpSAE en el último paso');
  assert.equal(r.plan.cambios[0].resultado.campos[0].label, 'Fecha de aprobación');
  assert.equal(r.plan.cambios[0].resultado.campos[0].valor, '2026-12-09');
  const r2 = await g.aplicar(plan.id, { valores: { 0: { issue_custom_field_values_1290: '2026-12-09' } } });
  assert.equal(r2.estado, 'hecho', JSON.stringify(r2.plan.cambios[0].resultado));
  assert.deepEqual(rm.escrituras.map((w) => [w.id, w.status_id]), [[800, 250], [800, 251]]);
  assert.deepEqual(rm.escrituras.flatMap((w) => w.custom_fields || []).sort((a, b) => a.id - b.id), [{ id: 1290, value: '2026-12-09' }]);
});

test('trasladar: no retrocede la OT SWF ni la pasa a Resuelta', async () => {
  const { rm, g, ctx } = escenario();
  await assert.rejects(g.preparar(ctx('trasladar', [820, 801]), 'trasladar', {}), /va por delante de sus OT.*no la retrocede/);
  await assert.rejects(g.preparar(ctx('trasladar', [830, 831, 802]), 'trasladar', {}), /«Resuelta» le corresponde a la SWF/);
  assert.equal(rm.escrituras.length, 0);
});

test('fechas: copia a la OT SWF la mayor de las OT vivas, solo las que cambian', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx('fechas', [810, 811, 812, 800]), 'fechas', {});
  const campos = Object.fromEntries(plan.cambios[0].campos.map((c) => [c.label, c.valor]));
  assert.deepEqual(campos, { 'Fecha fin estimada (inicial)': '2026-12-20', 'Fecha fin estimada (actual)': '2027-01-10' });
  assert.equal(plan.cambios[0].pasos.length, 0, 'sin cambio de estado');
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios[0].resultado));
  assert.deepEqual(rm.escrituras[0].custom_fields.sort((a, b) => a.id - b.id), [{ id: 1241, value: '2026-12-20' }, { id: 1265, value: '2027-01-10' }]);
  assert.ok(!('status_id' in rm.escrituras[0]));
});

test('hbs: suma de las OT vivas, editable; error si ya coincide', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx('hbs', [810, 811, 812, 800]), 'hbs', {});
  assert.equal(plan.cambios[0].campos[0].valor, '14.5');
  assert.match(plan.avisos[0], /14,50 \(OT #810: 10,50 · OT #811: 4,00\)/);
  const r = await g.aplicar(plan.id, { valores: { 0: { issue_custom_field_values_1057: '14,5' } } });
  assert.equal(r.estado, 'hecho');
  assert.deepEqual(rm.escrituras[0].custom_fields, [{ id: 1057, value: '14.5' }], 'la coma decimal se envía como punto');
  await assert.rejects(g.preparar(ctx('hbs', [810, 811, 800]), 'hbs', {}), /no hay nada|ya coinciden/);
});

test('hbs: también el coste sin IVA de las OT → Importe sin IVA de la OT SWF, aunque la OT siga en valoración', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx('hbs', [860, 804]), 'hbs', {});
  assert.equal(plan.titulo, 'Trasladar HBS e importe a la OT SWF');
  assert.deepEqual(plan.cambios[0].campos.map((c) => [c.label, c.valor]), [['Unidades HBS', '25.5'], ['Importe sin IVA', '1234.56']]);
  assert.equal(plan.cambios[0].pasos.length, 0, 'sin cambio de estado');
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios[0].resultado));
  assert.deepEqual(rm.escrituras[0].custom_fields.sort((a, b) => a.id - b.id), [{ id: 1057, value: '25.5' }, { id: 1284, value: '1234.56' }]);
  assert.ok(!('status_id' in rm.escrituras[0]));
});

test('trasladar: OT ejecutada con la OT SWF atrasada → la OP la adelanta hasta En curso (Resuelta es de la SWF), desde «Pendiente de validar»', async () => {
  const { rm, g, ctx } = escenario();
  const c0 = ctx('validar', [840, 803]);
  c0.aviso.extra = ['trasladar'];
  const plan = await g.preparar(c0, 'trasladar', {});
  assert.equal(plan.bloqueado, false, JSON.stringify(plan.cambios[0].bloqueo));
  assert.equal(plan.cambios[0].destino.name, 'En curso');
  assert.deepEqual(plan.cambios[0].pasos.map((p) => p.hacia), ['Planificada', 'En curso']);
  assert.match(plan.avisos[0], /le corresponde a la SWF\. Se adelanta hasta «En curso»/);
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios[0].resultado));
  assert.deepEqual(rm.escrituras.map((w) => [w.id, w.status_id]), [[803, 252], [803, 5]]);
});
