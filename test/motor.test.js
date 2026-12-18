'use strict';
// Pruebas del motor de acciones (Fase 2) con un Redmine simulado a nivel HTTP. Nunca se toca GpSAE real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { crearRedmine } = require('./fake-redmine');
const { GpSae } = require('../src/main/gpsae');
const { SesionHtml } = require('../src/main/sesion-html');
const { crearMotor } = require('../src/main/acciones/motor');

const E = {
  NUEVA: 1, ASIGNADA: 2, VALORACION: 3, PROPUESTA: 4, EN_CURSO: 5, EJECUTADA: 6, FINAL: 7, CANCELADA: 8,
  PTE_ESTIMACION: 249, PTE_APROBACION: 250, PTE_PLANIFICACION: 251,
};
const ESTADOS = [
  [E.NUEVA, 'Nueva'], [E.ASIGNADA, 'Asignada responsable'], [E.VALORACION, 'Valoración'], [E.PROPUESTA, 'Propuesta'], [E.EN_CURSO, 'En curso'],
  // «Bloqueo por Terceros» colocado entre Ejecutada y Final en el orden global: el camino no debe pasar por él
  [E.EJECUTADA, 'Ejecutada - Pdte de Validar'], [9, 'Bloqueo por Terceros'], [E.FINAL, 'Final', true], [E.CANCELADA, 'Cancelada', true],
  [E.PTE_ESTIMACION, 'Pte. Estimación/Análisis'], [E.PTE_APROBACION, 'Pte. Aprobación'], [E.PTE_PLANIFICACION, 'Pte. Planificación'],
].map(([id, name, is_closed]) => ({ id, name, is_closed: Boolean(is_closed) }));

const T = { OT: { id: 19, name: 'OT' }, TAREA: { id: 2, name: 'Tarea' }, OT_SWF: { id: 218, name: 'OT SWF' }, PROYECTO: { id: 215, name: 'Proyecto' } };
const CF = { FECHA_APROB: 'issue_custom_field_values_1290', HBS: 'issue_custom_field_values_1057', RESP: 'issue_custom_field_values_1243', FIN: 'issue_custom_field_values_1241' };

function escenario(extra = {}) {
  const rm = crearRedmine({
    estados: ESTADOS,
    workflow: {
      19: { [E.PROPUESTA]: [E.EN_CURSO, E.VALORACION], [E.EN_CURSO]: [E.EJECUTADA], [E.EJECUTADA]: [E.FINAL, E.EN_CURSO], [E.VALORACION]: [E.PROPUESTA] },
      2: { [E.ASIGNADA]: [E.EN_CURSO, 9], [E.EN_CURSO]: [E.EJECUTADA, 9], [9]: [E.EN_CURSO], [E.EJECUTADA]: [E.FINAL] },
      218: { [E.PTE_ESTIMACION]: [E.PTE_APROBACION], [E.PTE_APROBACION]: [E.PTE_PLANIFICACION] },
      215: { [E.EN_CURSO]: [E.FINAL] },
    },
    campos: {
      1290: { label: 'Fecha de aprobación', tipo: 'fecha' },
      1057: { label: 'Unidades HBS', tipo: 'texto' },
      1243: { label: 'Responsable OT', tipo: 'select', opciones: [['7', '<< yo mismo >>'], ['7', 'Ana Pruebas'], ['8', 'Luis Prueba']] },
      1241: { label: 'Fecha fin estimada (inicial)', tipo: 'fecha' },
    },
    requeridos: {
      218: { [E.PTE_APROBACION]: ['cf_1057', 'assigned_to_id'], [E.PTE_PLANIFICACION]: ['cf_1057', 'assigned_to_id', 'cf_1243', 'cf_1290'] },
    },
    issues: [
      { id: 200, tracker: T.OT_SWF, status_id: E.PTE_APROBACION, subject: 'OT SWF en aprobación', assigned_to_id: 900, cf: { 1057: '5' } },
      { id: 201, tracker: T.OT_SWF, status_id: E.PTE_ESTIMACION, subject: 'OT SWF en estimación', assigned_to_id: 900, cf: { 1057: '5' } },
      { id: 100, tracker: T.OT, status_id: E.EJECUTADA, subject: 'OT ejecutada' },
      { id: 101, tracker: T.TAREA, status_id: E.EJECUTADA, subject: 'Tarea hija', parent_id: 100 },
      { id: 102, tracker: T.TAREA, status_id: E.ASIGNADA, subject: 'Tarea sin empezar' },
      // Muestras para calcular caminos (otros tiques en estados intermedios)
      { id: 103, tracker: T.OT, status_id: E.EJECUTADA, subject: 'Otra OT ejecutada sin hijos' },
      { id: 104, tracker: T.TAREA, status_id: E.EN_CURSO, subject: 'Tarea en curso' },
      { id: 300, tracker: T.PROYECTO, status_id: E.EN_CURSO, subject: 'Proyecto' },
      { id: 105, tracker: T.OT, status_id: E.PROPUESTA, subject: 'OT propuesta sin calculadora', assigned_to_id: 900 },
      { id: 106, tracker: T.OT, status_id: E.EJECUTADA, subject: 'OT ejecutada sin calculadora', assigned_to_id: 7 },
    ],
    ...extra,
  });
  const gp = new GpSae({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchImpl: rm.fetchRest });
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  return { rm, gp, motor: crearMotor({ gp, sesion }) };
}

test('motor: un paso con obligatorios vacíos del destino y valor propuesto; no toca lo ya informado', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 200, destino: 'Pte. Planificación', propuestos: { 'Fecha de aprobación': '2026-12-09' }, nota: 'Se aprueba la valoración.' });
  assert.equal(c.bloqueo, undefined);
  assert.deepEqual(c.pasos.map((p) => [p.hacia, p.verificado]), [['Pte. Planificación', true]]);
  // Solo los obligatorios vacíos: Fecha de aprobación (con el valor propuesto) y Responsable OT; HBS y Asignado a ya tienen valor
  assert.deepEqual(c.campos.map((x) => [x.label, x.valor]), [['Responsable OT', ''], ['Fecha de aprobación', '2026-12-09']]);
  // «<< yo mismo >>» duplicado se elimina
  assert.deepEqual(c.campos[0].opciones.filter((o) => o.value).map((o) => o.text), ['Ana Pruebas', 'Luis Prueba']);
  assert.equal(rm.escrituras.length, 0, 'preparar no escribe');

  const r = await motor.aplicar(c, { [CF.RESP]: '8' });
  assert.equal(r.estado, 'hecho', r.error);
  assert.equal(rm.escrituras.length, 1);
  const w = rm.escrituras[0];
  assert.equal(w.status_id, E.PTE_PLANIFICACION);
  assert.deepEqual(w.custom_fields.sort((a, b) => a.id - b.id), [{ id: 1243, value: '8' }, { id: 1290, value: '2026-12-09' }]);
  assert.equal(w.notes, 'Se aprueba la valoración.');
  assert.ok(!('assigned_to_id' in w), 'no se envían campos que no se han pedido');
  assert.equal(rm.issue(200).status_id, E.PTE_PLANIFICACION);
});

test('motor: camino de varios pasos sin workflow codificado y pausa por obligatorios del paso final', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 201, destino: E.PTE_PLANIFICACION, propuestos: { cf_1290: '2026-12-09' } });
  assert.deepEqual(c.pasos.map((p) => [p.hacia, p.verificado]), [['Pte. Aprobación', true], ['Pte. Planificación', false]]);
  let r = await motor.aplicar(c, {});
  assert.equal(r.estado, 'pausa');
  assert.deepEqual(r.campos.map((x) => x.label), ['Responsable OT']);
  assert.equal(rm.issue(201).status_id, E.PTE_APROBACION, 'el primer paso ya está hecho');
  r = await motor.aplicar(c, { [CF.RESP]: '7' });
  assert.equal(r.estado, 'hecho', r.error);
  assert.deepEqual(rm.escrituras.map((w) => w.status_id), [E.PTE_APROBACION, E.PTE_PLANIFICACION]);
  assert.equal(rm.escrituras[0].custom_fields, undefined, 'el dato de la acción va en el último paso');
  assert.deepEqual(rm.escrituras[1].custom_fields.map((x) => x.id).sort(), [1243, 1290]);
});

test('motor: valida los combos y las fechas antes de escribir', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 200, destino: 'Pte. Planificación', propuestos: { 'Fecha de aprobación': '2026-12-09' } });
  let r = await motor.aplicar(c, { [CF.RESP]: '999' });
  assert.equal(r.estado, 'error');
  assert.match(r.error, /elige un valor de la lista/);
  r = await motor.aplicar(c, { [CF.RESP]: '8', [CF.FECHA_APROB]: '09-12-2026' });
  assert.match(r.error, /fecha no válida/);
  r = await motor.aplicar(c, { [CF.RESP]: '8', issue_subject: 'otro' });
  assert.match(r.error, /Campo no previsto/);
  assert.equal(rm.escrituras.length, 0);
});

test('motor: si el tique cambia tras la vista previa, no escribe', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 102, destino: 'En curso' });
  rm.tocar(102, { subject: 'cambiado por otra persona' });
  const r = await motor.aplicar(c, {});
  assert.equal(r.estado, 'error');
  assert.ok(r.conflicto);
  assert.equal(rm.escrituras.length, 0);
});

test('motor: no cierra con hijos abiertos salvo que el plan los cierre antes (de abajo arriba)', async () => {
  const { rm, motor } = escenario();
  const solo = await motor.preparar({ id: 100, destino: 'Final' });
  assert.match(solo.bloqueo, /1 hijo\(s\) abiertos/);
  assert.deepEqual(solo.hijos.map((h) => h.id), [101]);

  const plan = await motor.prepararPlan({ titulo: 'Validar', specs: [{ id: 101, destino: 'Final' }, { id: 100, destino: 'Final', nota: 'Trabajo validado.' }] });
  assert.equal(plan.bloqueado, false);
  const r = await motor.aplicarPlan(plan);
  assert.equal(r.estado, 'hecho', JSON.stringify(plan.cambios.map((c) => c.resultado)));
  assert.deepEqual(rm.escrituras.map((w) => [w.id, w.status_id]), [[101, E.FINAL], [100, E.FINAL]]);
});

test('motor: nunca escribe en tiques de tracker Proyecto', async () => {
  const { rm, gp, motor } = escenario();
  const c = await motor.preparar({ id: 300, destino: 'Final' });
  assert.match(c.bloqueo, /tracker Proyecto/);
  assert.equal((await motor.aplicar(c)).estado, 'error');
  await assert.rejects(gp.actualizarTique(300, { notes: 'x' }), /tracker Proyecto/);
  await assert.rejects(gp.send('PUT', '/projects/1.json', {}), /Escritura no permitida/);
  assert.equal(rm.escrituras.length, 0);
});

test('motor: detecta lo que GpSAE ignora en silencio y los caminos imposibles', async () => {
  const { motor } = escenario({ ignorados: { 2: { [E.EN_CURSO]: ['cf_1241'] } } });
  const c = await motor.preparar({ id: 102, destino: 'En curso', propuestos: { 'Fecha fin estimada (inicial)': '2026-12-31' } });
  const r = await motor.aplicar(c, {});
  assert.equal(r.estado, 'error');
  assert.match(r.error, /«Fecha fin estimada \(inicial\)» no se ha guardado/);

  const { motor: m2 } = escenario();
  const imposible = await m2.preparar({ id: 200, destino: 'Pte. Estimación/Análisis' });
  assert.match(imposible.bloqueo, /no puede llegar a «Pte. Estimación\/Análisis»/);
});

test('motor: solo nota (sin cambio de estado) y 422 sin formulario', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 102, nota: 'Buenos días.' });
  assert.deepEqual(c.pasos, []);
  const r = await motor.aplicar(c, {});
  assert.equal(r.estado, 'hecho', r.error);
  assert.deepEqual(rm.escrituras, [{ id: 102, notes: 'Buenos días.' }]);
  assert.deepEqual(rm.issue(102).notas, ['Buenos días.']);

  // Sin sesión web: no se conocen los obligatorios; el 422 de GpSAE se muestra como error
  const e2 = escenario();
  const sinWeb = crearMotor({ gp: e2.gp, sesion: null });
  const c2 = await sinWeb.preparar({ id: 200, destino: 'Pte. Planificación' });
  const r2 = await sinWeb.aplicar(c2, {});
  assert.equal(r2.estado, 'error');
  assert.match(r2.error, /Fecha de aprobación no puede estar en blanco/);
});

test('gestor de planes: solo aplica planes preparados, con nota obligatoria y una sola vez', async () => {
  const { TIPOS, crearGestor } = require('../src/main/acciones');
  const { rm, gp } = escenario();
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  TIPOS.__prueba = async (_ctx, { id }) => ({ titulo: 'Prueba', specs: [{ id, nota: '' }], notaObligatoria: true });
  try {
    const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
    await assert.rejects(g.preparar({}, 'no-existe', {}), /Acción desconocida/);
    const plan = await g.preparar({}, '__prueba', { id: 102 });
    await assert.rejects(g.aplicar(plan.id, { notas: { 0: '   ' } }), /comentario es obligatorio/);
    const r = await g.aplicar(plan.id, { notas: { 0: 'Hecho.' } });
    assert.equal(r.estado, 'hecho');
    assert.deepEqual(rm.escrituras, [{ id: 102, notes: 'Hecho.' }]);
    await assert.rejects(g.aplicar(plan.id, {}), /caducado o ya no existe/);
    await assert.rejects(g.aplicar('inventado', {}), /caducado o ya no existe/);
  } finally {
    delete TIPOS.__prueba;
  }
});

test('motor: camino de varios pasos calculado antes de confirmar, sin pasar por estados laterales', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 102, destino: 'Final', nota: 'Cierre del bimestre.' });
  assert.equal(c.bloqueo, undefined, c.bloqueo);
  // El orden global pondría «Bloqueo por Terceros» justo antes de Final: el camino real lo evita
  assert.deepEqual(c.pasos.map((p) => [p.hacia, p.verificado]), [['En curso', true], ['Ejecutada - Pdte de Validar', false], ['Final', false]]);
  assert.equal(rm.escrituras.length, 0);
  const r = await motor.aplicar(c, {});
  assert.equal(r.estado, 'hecho', r.error);
  assert.deepEqual(rm.escrituras.map((w) => w.status_id), [E.EN_CURSO, E.EJECUTADA, E.FINAL]);
  assert.deepEqual(rm.escrituras.map((w) => Boolean(w.notes)), [false, false, true], 'el comentario va una sola vez, en el último paso');
});

test('motor: si GpSAE no permite el paso previsto, se para sin improvisar', async () => {
  const { rm, motor } = escenario();
  const c = await motor.preparar({ id: 102, destino: 'Final' });
  rm.workflow[2][E.EN_CURSO] = [9]; // a partir de ahora, desde En curso solo se permite Bloqueo por Terceros
  const r = await motor.aplicar(c, {});
  assert.equal(r.estado, 'error');
  assert.match(r.error, /no permite ahora el paso previsto «En curso → Ejecutada - Pdte de Validar»/);
  assert.deepEqual(rm.escrituras.map((w) => w.status_id), [E.EN_CURSO], 'solo se dio el primer paso, verificado');
});

test('motor: el padre recalculado por cerrar sus hijos no es un conflicto; un cambio ajeno sí', async () => {
  const { rm, motor } = escenario();
  const plan = await motor.prepararPlan({ titulo: 'Validar', specs: [{ id: 101, destino: 'Final' }, { id: 100, destino: 'Final' }] });
  assert.deepEqual(plan.cambios[1].pasos.map((p) => p.hacia), ['Final']);
  assert.equal((await motor.aplicar(plan.cambios[0])).estado, 'hecho');
  rm.tocar(100, { subject: 'cambiado por otra persona' });
  const r = await motor.aplicar(plan.cambios[1]);
  assert.equal(r.estado, 'error');
  assert.ok(r.conflicto);
  assert.deepEqual(rm.escrituras.map((w) => w.id), [101]);
});

test('motor: comparación de lo guardado', () => {
  const { mismoValor } = require('../src/main/acciones/motor');
  assert.ok(mismoValor('0.0', '0'));
  assert.ok(mismoValor('148.5', '148,50'));
  assert.ok(mismoValor(900, '900'));
  assert.ok(mismoValor(['b', 'a'], ['a', 'b']));
  assert.ok(!mismoValor('2026-12-09', '2026-12-10'));
  assert.ok(!mismoValor('', '5'));
});

test('paso 2: comentar, responder y pedir a la SWF desde el aviso de la bandeja', async () => {
  const { crearGestor } = require('../src/main/acciones');
  const { textoPedir } = require('../src/main/acciones/notas');
  const { rm, gp } = escenario();
  const sesion = new SesionHtml({ baseUrl: 'https://gp', user: 'op.user', password: 'secreta', fetchHtml: rm.fetchHtml });
  const g = crearGestor({ crearMotor: () => crearMotor({ gp, sesion }) });
  const tq = (id, estado) => ({ id, label: `OT #${id}`, estado, url: `https://gp/issues/${id}` });

  // Pedir: texto por defecto según lo que falta y el estado de la OT; una sola nota si faltan las dos cosas
  const ME = { id: 7, name: 'Ana Pruebas' };
  const aviso = { key: 'pedir-105', accion: 'pedir', titulo: 'Pedir…', faltan: ['calculadora de detalle', 'fecha fin estimada (inicial)'], tiques: [tq(105, 'Propuesta'), tq(200, 'Pte. Aprobación')] };
  const plan = await g.preparar({ gp, me: ME, aviso }, 'pedir', {});
  assert.equal(plan.cambios.length, 1);
  assert.equal(plan.cambios[0].tique.id, 105);
  assert.match(plan.avisos.join(' '), /Ya está asignada a GPI - SWF \(SAE\) Demandas/, 'ya la tiene la SWF: se deja');
  assert.match(plan.cambios[0].nota, /^Buenos días\. Para poder aprobar la valoración, por favor adjuntad la calculadora de detalle \(AAAAMMDD-NNNN-Calculadora de detalle vWWrZZ\) e informad la Fecha fin estimada/);
  assert.deepEqual(plan.cambios[0].pasos, [], 'no cambia el estado');
  const r = await g.aplicar(plan.id, { notas: { 0: plan.cambios[0].nota } });
  assert.equal(r.estado, 'hecho');
  assert.deepEqual(rm.escrituras, [{ id: 105, notes: plan.cambios[0].nota }]);

  // OT en «Ejecutada - Pdte de Validar» asignada a la OP: vuelve a En curso y se asigna a la SWF (no se puede asignar en Ejecutada)
  const avisoE = { key: 'validar-106', accion: 'validar', extra: ['pedir'], titulo: 'Validar…', faltan: ['calculadora de detalle'], pedida: true, tiques: [tq(106, 'Ejecutada - Pdte de Validar')] };
  const pe = await g.preparar({ gp, me: ME, aviso: avisoE }, 'pedir', {});
  assert.deepEqual(pe.cambios[0].pasos.map((p) => p.hacia), ['En curso']);
  const asig = pe.cambios[0].campos.find((c) => c.id === 'issue_assigned_to_id');
  assert.equal(asig.valor, '900', 'se propone el grupo de demandas de la SWF');
  assert.match(pe.avisos.join(' '), /vuelve a «En curso»/);
  assert.match(pe.avisos.join(' '), /Ya se pidió antes/);
  const re = await g.aplicar(pe.id, { notas: { 0: pe.cambios[0].nota } });
  assert.equal(re.estado, 'hecho', re.error);
  assert.equal(rm.issue(106).status_id, E.EN_CURSO);
  assert.equal(String(rm.issue(106).assigned_to_id), '900');
  rm.escrituras.pop();

  assert.equal(textoPedir(['calculadora de detalle'], 'En curso'), 'Buenos días. Por favor, adjuntad la calculadora de detalle (AAAAMMDD-NNNN-Calculadora de detalle vWWrZZ). Gracias.');
  assert.equal(textoPedir(['fecha fin estimada (inicial)'], 'Propuesta'), 'Buenos días. Por favor, informad la Fecha fin estimada (inicial) y (actual) de la OT. Gracias.');

  // Comentar: comentario obligatorio; la acción debe corresponder al aviso; sin aviso (bandeja desactualizada) no se prepara
  const c = await g.preparar({ aviso: { key: 'ssl-102', accion: 'comentar', titulo: 'x', tiques: [tq(102, 'Asignada responsable')] } }, 'comentar', {});
  await assert.rejects(g.aplicar(c.id, { notas: { 0: '' } }), /comentario es obligatorio/);
  await assert.rejects(g.preparar({ aviso: { key: 'k', accion: 'comentar', tiques: [tq(102)] } }, 'pedir', {}), /no corresponde/);
  await assert.rejects(g.preparar({ aviso: undefined }, 'responder', {}), /ya no está en la bandeja/);
  assert.equal(rm.escrituras.length, 1);
});
