'use strict';
// Paso 4 de la Fase 2: validar, con un Redmine simulado a nivel HTTP. Nunca se toca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');
const { crearGestor } = require('../src/main/acciones');

const ESTADOS = [[5, 'En curso'], [6, 'Ejecutada - Pdte de Validar'], [89, 'Resuelta'], [253, 'Validada'], [7, 'Final', true]]
  .map(([id, name, c]) => ({ id, name, is_closed: Boolean(c) }));
const OT = { id: 19, name: 'OT' };
const TAREA = { id: 2, name: 'Tarea' };
const ENTREGA = { id: 22, name: 'Entrega SW' };
const SWF = { id: 218, name: 'OT SWF' };

function escenario() {
  const rm = crearRedmine({
    estados: ESTADOS,
    workflow: { 19: { 5: [6], 6: [7] }, 2: { 5: [6], 6: [7] }, 22: { 6: [7] }, 218: { 5: [89], 89: [253] } },
    issues: [
      { id: 600, tracker: SWF, status_id: 89, subject: 'OT SWF resuelta' },
      { id: 700, tracker: OT, status_id: 6, subject: 'OT ejecutada', parent_id: 600 },
      { id: 701, tracker: TAREA, status_id: 6, subject: 'Tarea', parent_id: 700 },
      { id: 702, tracker: ENTREGA, status_id: 6, subject: 'Entrega SW', parent_id: 700 },
      { id: 703, tracker: TAREA, status_id: 6, subject: 'Tarea con hija', parent_id: 700 },
      { id: 704, tracker: TAREA, status_id: 6, subject: 'Nieta', parent_id: 703 },
      { id: 790, tracker: OT, status_id: 6, subject: 'Otra OT ejecutada sin hijos (muestra para el camino)' },
      { id: 610, tracker: SWF, status_id: 5, subject: 'OT SWF en curso' },
      { id: 710, tracker: OT, status_id: 6, subject: 'OT con hijo de la SWF', parent_id: 610 },
      { id: 711, tracker: TAREA, status_id: 5, subject: 'Tarea aún en curso', parent_id: 710 },
      { id: 712, tracker: TAREA, status_id: 6, subject: 'Tarea ejecutada', parent_id: 710 },
      { id: 730, tracker: OT, status_id: 6, subject: 'OT sin hijos', parent_id: 610 },
      { id: 620, tracker: SWF, status_id: 89, subject: 'OT SWF con dos OT' },
      { id: 720, tracker: OT, status_id: 6, subject: 'OT ejecutada', parent_id: 620 },
      { id: 721, tracker: OT, status_id: 5, subject: 'Otra OT en curso', parent_id: 620 },
    ],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const ctx = (id) => ({ gp, aviso: { key: `validar-${id}`, accion: 'validar', titulo: 'x', tiques: [{ id, label: `OT #${id}` }] } });
  return { rm, g, ctx };
}

test('validar: hijos y nietos de abajo arriba, la OT y la OT SWF resuelta a Validada', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx(700), 'validar', {});
  assert.equal(plan.bloqueado, false, JSON.stringify(plan.cambios.map((c) => c.bloqueo)));
  assert.deepEqual(plan.cambios.map((c) => [c.tique.id, c.destino.name, Boolean(c.spec.opcional)]), [
    [701, 'Final', true], [702, 'Final', true], [704, 'Final', true], [703, 'Final', true], [700, 'Final', false], [600, 'Validada', false],
  ]);
  const r = await g.aplicar(plan.id, { notas: { 4: 'Trabajo validado.' } });
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios.map((c) => c.resultado && c.resultado.error)));
  assert.deepEqual(rm.escrituras.map((w) => [w.id, w.status_id]), [[701, 7], [702, 7], [704, 7], [703, 7], [700, 7], [600, 253]]);
  assert.equal(rm.escrituras[4].notes, 'Trabajo validado.');
});

test('validar: desmarcar un hijo omite también la OT y la OT SWF (dependen de él)', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx(700), 'validar', {});
  const r = await g.aplicar(plan.id, { omitir: [3] }); // 703
  assert.equal(r.estado, 'hecho');
  assert.deepEqual(rm.escrituras.map((w) => w.id), [701, 702, 704]);
  assert.deepEqual(r.plan.cambios.map((c) => c.resultado.estado), ['hecho', 'hecho', 'hecho', 'omitido', 'omitido', 'omitido']);
});

test('validar: un hijo en manos de la SWF impide cerrar la OT; se validan los ejecutados', async () => {
  const { rm, g, ctx } = escenario();
  const plan = await g.preparar(ctx(710), 'validar', {});
  assert.deepEqual(plan.cambios.map((c) => c.tique.id), [712]);
  assert.match(plan.avisos[0], /no puede pasar a «Final»: 1 hijo\(s\) siguen en manos de la SWF: Tarea #711 \(En curso\)/);
  assert.equal((await g.aplicar(plan.id, {})).estado, 'hecho');
  assert.deepEqual(rm.escrituras.map((w) => w.id), [712]);
});

test('validar: OT SWF sin «Resuelta» o con otras OT abiertas no se valida (aviso)', async () => {
  const { g, ctx } = escenario();
  const a = await g.preparar(ctx(730), 'validar', {});
  assert.deepEqual(a.cambios.map((c) => c.tique.id), [730]);
  assert.match(a.avisos.join(' '), /OT SWF #610 está en «En curso»: debe pasarla la SWF a «Resuelta»/);
  const b = await g.preparar(ctx(720), 'validar', {});
  assert.deepEqual(b.cambios.map((c) => c.tique.id), [720]);
  assert.match(b.avisos.join(' '), /OT SWF #620 tiene 1 OT más sin cerrar \(OT #721\)/);
  await assert.rejects(g.preparar({ ...ctx(711), aviso: { ...ctx(711).aviso } }, 'validar', {}), /no es una OT|ya no está/);
});

test('validar: «Versión prevista» como combo en la OT y propuesta en los hijos que no la tienen', async () => {
  const rm = crearRedmine({
    estados: ESTADOS,
    workflow: { 19: { 6: [7] }, 2: { 6: [7] } },
    versiones: [[10, '[STO] v22.3.0'], [11, '[STO] Pendiente de versionar']],
    issues: [
      { id: 800, tracker: OT, status_id: 6, subject: 'OT con versión', fixed_version_id: 11 },
      { id: 801, tracker: TAREA, status_id: 6, subject: 'Tarea sin versión', parent_id: 800 },
      { id: 890, tracker: OT, status_id: 6, subject: 'Muestra para el camino' },
    ],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const plan = await g.preparar({ gp, aviso: { key: 'validar-800', accion: 'validar', titulo: 'x', tiques: [{ id: 800, label: 'OT #800' }] } }, 'validar', {});
  const [hija, ot] = plan.cambios;
  const vOt = ot.campos.find((c) => c.id === 'issue_fixed_version_id');
  assert.ok(vOt && vOt.opciones.some((o) => o.text === '[STO] v22.3.0'), 'combo con las versiones');
  assert.equal(String(vOt.valor), '11', 'con la versión actual');
  assert.equal(String(hija.campos.find((c) => c.id === 'issue_fixed_version_id').valor), '11', 'el hijo sin versión toma la de la OT');
  const r = await g.aplicar(plan.id, { valores: { 1: { issue_fixed_version_id: '10' } }, notas: { 1: 'Trabajo validado.' } });
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios.map((c) => c.resultado && c.resultado.error)));
  assert.equal(String(rm.issue(800).fixed_version_id), '10');
  assert.equal(String(rm.issue(801).fixed_version_id), '11');
});
