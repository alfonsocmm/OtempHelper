'use strict';
// Paso 7 de la Fase 2: cerrar bimestre y pasar a En curso (op-25), con un Redmine simulado. Nunca se toca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');
const { crearGestor } = require('../src/main/acciones');

const ESTADOS = [[1, 'Nueva'], [2, 'Asignada responsable'], [5, 'En curso'], [6, 'Ejecutada - Pdte de Validar'], [7, 'Final', true]]
  .map(([id, name, c]) => ({ id, name, is_closed: Boolean(c) }));
const TAREA = { id: 2, name: 'Tarea' };
const OTEMP = { id: 219, name: 'OT OTEMP' };
const V_PASADA = 30; // 0926-1026
const V_ACTUAL = 31; // 1126-1226
const V_SIGUIENTE = 32; // 0127-0227

function escenario() {
  const rm = crearRedmine({
    estados: ESTADOS,
    // Final solo desde Ejecutada; En curso desde Asignada responsable
    workflow: { 2: { 1: [2], 2: [5], 5: [6], 6: [7] }, 219: { 1: [2], 2: [5], 5: [6], 6: [7] } },
    versiones: [[V_PASADA, '0926-1026'], [V_ACTUAL, '1126-1226'], [V_SIGUIENTE, '0127-0227']],
    campos: { 41: { label: 'Fecha fin estimada', tipo: 'fecha' }, 1057: { label: 'Unidades HBS', tipo: 'numero' } },
    requeridos: {
      2: { 2: ['fixed_version_id', 'cf_41', 'cf_1057'], 5: ['fixed_version_id', 'cf_41', 'cf_1057'], 6: ['fixed_version_id', 'cf_41', 'cf_1057'], 7: ['fixed_version_id', 'cf_41', 'cf_1057'] },
      219: { 2: ['fixed_version_id'], 5: ['fixed_version_id'], 6: ['fixed_version_id'], 7: ['fixed_version_id'] },
    },
    issues: [
      // Bimestre pasado: OT OTEMP con dos Tareas (una en curso, otra ejecutada) y una Tarea suelta
      { id: 300, tracker: OTEMP, status_id: 5, subject: 'OT OTEMP Sep - Oct', fixed_version_id: V_PASADA },
      { id: 301, tracker: TAREA, status_id: 5, subject: 'Tarea 1', parent_id: 300, fixed_version_id: V_PASADA, cf: { 41: '2026-10-31', 1057: '0' } },
      { id: 302, tracker: TAREA, status_id: 6, subject: 'Tarea 2', parent_id: 300, fixed_version_id: V_PASADA, cf: { 41: '2026-10-31', 1057: '0' } },
      { id: 303, tracker: TAREA, status_id: 5, subject: 'Tarea suelta', fixed_version_id: V_PASADA, cf: { 41: '2026-10-31', 1057: '' } },
      // OT OTEMP pasada con una Tarea de otra persona (no está en el aviso)
      { id: 310, tracker: OTEMP, status_id: 5, subject: 'OT OTEMP con tarea ajena', fixed_version_id: V_PASADA },
      { id: 311, tracker: TAREA, status_id: 5, subject: 'Tarea de otra persona', parent_id: 310, fixed_version_id: V_PASADA, cf: { 41: '2026-10-31', 1057: '0' } },
      // Sin empezar
      { id: 400, tracker: TAREA, status_id: 1, subject: 'Tarea nueva' },
      { id: 401, tracker: TAREA, status_id: 5, subject: 'Tarea ya en curso', fixed_version_id: V_ACTUAL, cf: { 41: '2026-12-31', 1057: '0' } },
      // OT OTEMP del bimestre en curso con una Tarea ya cerrada y otra en curso (finalizar)
      { id: 320, tracker: OTEMP, status_id: 5, subject: 'OT OTEMP Nov - Dic', fixed_version_id: V_ACTUAL },
      { id: 321, tracker: TAREA, status_id: 7, subject: 'Tarea cerrada', parent_id: 320, fixed_version_id: V_ACTUAL, cf: { 41: '2026-12-31', 1057: '0' } },
      { id: 322, tracker: TAREA, status_id: 5, subject: 'Tarea en curso', parent_id: 320, fixed_version_id: V_ACTUAL, cf: { 41: '2026-12-31', 1057: '0' } },
      // Muestras para el camino (estados intermedios)
      { id: 900, tracker: TAREA, status_id: 2, subject: 'Muestra asignada', fixed_version_id: V_ACTUAL, cf: { 41: '2026-12-31', 1057: '0' } },
      { id: 901, tracker: TAREA, status_id: 6, subject: 'Muestra ejecutada', fixed_version_id: V_ACTUAL, cf: { 41: '2026-12-31', 1057: '0' } },
      { id: 902, tracker: OTEMP, status_id: 6, subject: 'Muestra OT OTEMP ejecutada', fixed_version_id: V_ACTUAL },
    ],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const hoy = new Date(2026, 11, 10);
  const cerrar = (ids) => ({ gp, hoy, aviso: { key: 'bimestres-pasados', accion: 'cerrar', titulo: 'x', tiques: ids.map((id) => ({ id })) } });
  const empezar = (id, extra) => ({ gp, hoy, aviso: extra ? { key: `seguir-${id}`, accion: 'comentar', extra: ['empezar'], tiques: [{ id }] } : { key: `empezar-${id}`, accion: 'empezar', tiques: [{ id }] } });
  return { rm, gp, g, cerrar, empezar };
}

test('cerrar: Tareas antes que su OT OTEMP, todas a Final pasando por Ejecutada, con el comentario de cierre', async () => {
  const { rm, g, cerrar } = escenario();
  const plan = await g.preparar(cerrar([300, 301, 302, 303, 310]), 'cerrar', {});
  assert.equal(plan.bloqueado, false, JSON.stringify(plan.cambios.map((c) => c.bloqueo)));
  assert.deepEqual(plan.cambios.map((c) => c.tique.id), [301, 302, 300, 303]);
  assert.match(plan.avisos.join(' '), /OT OTEMP #310 no se cierra: tiene hijos abiertos.*Tarea #311/);
  assert.deepEqual(plan.cambios[2].spec.dependeDe, [0, 1]);
  assert.equal(plan.cambios[0].nota, 'Cierre del bimestre 0926-1026 para facturación.');
  // La Tarea suelta tiene las HBS vacías: GpSAE las pide y se envían a 0 sin mostrarlas
  assert.equal(plan.cambios[3].campos.find((c) => c.label === 'Unidades HBS').oculto, true);
  const final = await g.aplicar(plan.id, {});
  assert.equal(final.estado, 'hecho', JSON.stringify(final.plan.cambios.map((c) => c.resultado)));
  const finales = rm.escrituras.filter((w) => w.status_id === 7).map((w) => w.id);
  assert.deepEqual(finales, [301, 302, 300, 303]);
  assert.equal(rm.escrituras.filter((w) => w.notes).length, 4, 'un comentario de cierre por tique, una sola vez');
  assert.ok(rm.escrituras.some((w) => w.id === 303 && (w.custom_fields || []).some((c) => c.id === 1057 && c.value === '0')));
});

test('cerrar: desmarcar una Tarea deja también su OT OTEMP abierta', async () => {
  const { rm, g, cerrar } = escenario();
  const plan = await g.preparar(cerrar([300, 301, 302]), 'cerrar', {});
  const r = await g.aplicar(plan.id, { omitir: [0] });
  assert.equal(r.estado, 'hecho');
  assert.deepEqual([...new Set(rm.escrituras.map((w) => w.id))], [302]);
});

test('empezar: Versión prevista = bimestre en curso, fecha fin = fin del bimestre y HBS 0 oculto', async () => {
  const { rm, g, empezar } = escenario();
  const plan = await g.preparar(empezar(400), 'empezar', {});
  assert.equal(plan.bloqueado, false, JSON.stringify(plan.cambios[0].bloqueo));
  const c = plan.cambios[0];
  assert.deepEqual(c.pasos.map((p) => p.hacia), ['Asignada responsable', 'En curso']);
  const campos = Object.fromEntries(c.campos.map((x) => [x.label, x]));
  assert.equal(campos['Versión prevista'].valor, String(V_ACTUAL));
  assert.equal(campos['Fecha fin estimada'].valor, '2026-12-31');
  assert.equal(campos['Fecha fin estimada'].fechaFinDe, 'issue_fixed_version_id');
  assert.equal(campos['Unidades HBS'].oculto, true);
  // El usuario elige la versión siguiente y su fecha fin
  const r = await g.aplicar(plan.id, { valores: { 0: { issue_fixed_version_id: String(V_SIGUIENTE), issue_custom_field_values_41: '2027-02-28' } } });
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios[0].resultado));
  assert.deepEqual(rm.escrituras[0], { id: 400, status_id: 2, fixed_version_id: String(V_SIGUIENTE), custom_fields: [{ id: 41, value: '2027-02-28' }, { id: 1057, value: '0' }] });
  assert.deepEqual(rm.escrituras[1], { id: 400, status_id: 5 });
});

test('empezar: desde el aviso de seguimiento (extra) y error si ya está en curso', async () => {
  const { g, empezar } = escenario();
  const plan = await g.preparar(empezar(400, true), 'empezar', {});
  assert.equal(plan.cambios[0].destino.name, 'En curso');
  await assert.rejects(g.preparar(empezar(401), 'empezar', {}), /ya no está sin empezar/);
});

test('finalizar: OT OTEMP del bimestre con sus Tareas abiertas antes, hasta Final por Ejecutada', async () => {
  const { rm, gp, g } = escenario();
  const ctx = { gp, aviso: { key: 'finalizar-320', accion: 'finalizar', titulo: 'x', tiques: [{ id: 320 }] } };
  const plan = await g.preparar(ctx, 'finalizar', {});
  assert.equal(plan.bloqueado, false, JSON.stringify(plan.cambios.map((c) => c.bloqueo)));
  assert.deepEqual(plan.cambios.map((c) => [c.tique.id, Boolean(c.spec.opcional)]), [[322, true], [320, false]]);
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'hecho', JSON.stringify(r.plan.cambios.map((c) => c.resultado && c.resultado.error)));
  assert.deepEqual(rm.escrituras.map((w) => [w.id, w.status_id]), [[322, 6], [322, 7], [320, 6], [320, 7]]);
  await assert.rejects(g.preparar({ gp, aviso: { key: 'empezar-400', accion: 'empezar', tiques: [{ id: 400 }] } }, 'finalizar', {}), /no corresponde/);
});

test('finalizar: sin tiques de muestra en los estados intermedios se usa el flujo documentado, comprobado al aplicar', async () => {
  const rm = crearRedmine({
    estados: [[1, 'Nueva'], [2, 'Asignada responsable'], [3, 'Valoración'], [4, 'Propuesta'], [5, 'En curso'], [6, 'Ejecutada - Pdte de Validar'], [7, 'Final', true]].map(([id, name, c]) => ({ id, name, is_closed: Boolean(c) })),
    workflow: { 219: { 1: [2], 2: [3], 3: [4], 4: [5], 5: [6], 6: [7] } },
    issues: [{ id: 330, tracker: OTEMP, status_id: 2, subject: 'OT OTEMP recién asignada' }],
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const plan = await g.preparar({ gp, aviso: { key: 'seguir-330', accion: 'comentar', extra: ['finalizar'], tiques: [{ id: 330 }] } }, 'finalizar', {});
  const c = plan.cambios[0];
  assert.equal(c.bloqueo, undefined);
  assert.deepEqual(c.pasos.map((p) => p.hacia), ['Valoración', 'Propuesta', 'En curso', 'Ejecutada - Pdte de Validar', 'Final']);
  assert.ok(c.avisos.some((a) => /flujo documentado/.test(a)));
  const r = await g.aplicar(plan.id, {});
  assert.equal(r.estado, 'hecho', r.plan.cambios[0].resultado && r.plan.cambios[0].resultado.error);
  assert.deepEqual(rm.escrituras.map((w) => w.status_id), [3, 4, 5, 6, 7]);
});
