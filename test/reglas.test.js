'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { crearFake, st, cfs } = require('./fake-gpsae');
const { cargarLotes, estadoConjunto } = require('../src/main/bandeja/lotes');
const { cargarSsl } = require('../src/main/bandeja/ssl');
const { cargarOp, bimestreDe, finDeBimestre } = require('../src/main/bandeja/op');
const { parseMatriz, analizarMatriz, claveComponente } = require('../src/main/bandeja/matriz');
const { parseResultado, parseFormulario } = require('../src/main/versiones');
const { filters } = require('../src/main/gpsae');
const { num, dmyToIso, daysSince } = require('../src/main/util');

const HOY = new Date(2026, 11, 9); // 09-12-2026
const ME = { id: 1, firstname: 'Usuario', lastname: 'de Prueba' };
const T = (id, name) => ({ id, name });

test('utilidades', () => {
  assert.equal(num('148,50'), 148.5);
  assert.equal(num('1.234,5'), 1234.5);
  assert.equal(num('32.5'), 32.5);
  assert.equal(dmyToIso('04-12-2026 (Plan)'), '2026-12-04');
  assert.equal(daysSince('2026-12-02T10:00:00Z', HOY), 7);
  const f = filters([['status_id', 'o'], ['cf_623', '=', ['A', 'B']]]);
  assert.deepEqual(f['f[]'], ['status_id', 'cf_623']);
  assert.deepEqual(f['v[cf_623][]'], ['A', 'B']);
});

test('estado conjunto de una OT SWF con varias OT', () => {
  const o = (s) => ({ status: st(s) });
  assert.equal(estadoConjunto([o('Final'), o('En curso')]), 'En curso');
  assert.equal(estadoConjunto([o('Cancelada'), o('Final')]), 'Final');
  assert.equal(estadoConjunto([o('Cancelada')]), 'Cancelada');
  assert.equal(estadoConjunto([o('Bloqueo por Terceros'), o('Final')]), 'En curso');
});

function datosLotes() {
  const otswf = (id, status, extra = {}) => ({ id, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st(status), subject: `OT SWF ${id}`, custom_fields: cfs(extra), updated_on: '2026-12-01T00:00:00Z' });
  const ot = (id, status, parent, extra = {}, upd = '2026-11-25T00:00:00Z') => ({
    id, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st(status, ['Final', 'Cancelada'].includes(status)), subject: `OT ${id}`, parent: parent ? { id: parent } : undefined,
    custom_fields: cfs({ 623: 'STO', ...extra }), updated_on: upd, assigned_to: { id: 50, name: 'GPI - SWF (SAE) Demandas' },
  });
  return [
    otswf(100, 'Pte. Aprobación', { 1057: '0', 1241: '2026-12-31' }),
    ot(101, 'Propuesta', 100, { 1057: '32.5', 1241: '2026-12-31' }),
    otswf(200, 'En curso', { 1057: '120', 1241: '2026-12-31', 1265: '2026-12-31' }),
    ot(201, 'Ejecutada - Pdte de Validar', 200, { 1057: '100', 1241: '2026-12-31', 1265: '2027-01-15' }),
    ot(202, 'Final', 200, { 1057: '48.5', 1241: '2026-12-31', 1265: '2026-12-20' }),
    { id: 203, _proj: 'ej-swf-sae-25', tracker: T(2, 'Tarea'), status: st('En curso'), subject: 'hija abierta', parent: { id: 201 } },
    ot(301, 'Valoración', null, {}, '2026-12-08T00:00:00Z'),
    otswf(500, 'En curso', { 1057: '0' }),
    ot(400, 'En curso', 500, { 1057: '0' }),
    ot(401, 'Asignada responsable', 400, {}),
  ].map((i) => (i.id === 101 ? { ...i, attachments: [{ filename: 'Calculadora_Detalle_OT101_20261201.xlsx' }] } : i.id === 201 ? { ...i, attachments: [{ filename: 'otra cosa.pdf' }] } : i))
    .map((i) => (i.id === 301 ? { ...i, assigned_to: { id: 7, name: 'Marta Ejemplo Uno' } } : [101, 201].includes(i.id) ? { ...i, assigned_to: ME } : i));
}

test('lotes: avisos de turno OTEMP y datos por trasladar', async () => {
  const gp = crearFake(datosLotes());
  const r = await cargarLotes(gp, { apps: ['STO'], personas: [1, 7], me: ME, hoy: HOY, organismos: ['SAE'] });
  const claves = (l) => l.map((a) => a.key).sort();
  assert.deepEqual(claves(r.actuar), ['aprobar-101', 'info-301', 'validar-201']);
  const validar = r.actuar.find((a) => a.key === 'validar-201');
  assert.equal(validar.extra[0].tiques[0].id, 203, 'muestra el hijo abierto que impide pasar a Final');
  assert.equal(r.actuar.find((a) => a.key === 'aprobar-101').nivel, 'r', '14 días sin tocar → rojo');

  const k = claves(r.datos);
  assert.ok(k.includes('huerfana-301'), 'OT sin OT SWF padre');
  assert.ok(k.includes('pedir-201'), 'sin calculadora (solo hay un PDF)');
  assert.deepEqual(r.datos.find((a) => a.key === 'pedir-201').faltan, ['calculadora de detalle']);
  assert.ok(!k.includes('pedir-101'), 'la calculadora con nombre no oficial se reconoce');
  assert.ok(!k.includes('huerfana-401'), 'OT que cuelga de otra OT que cuelga de una OT SWF');
  assert.ok(r.actuar.find((a) => a.key === 'validar-201').meta.some((m) => /Resuelta/.test(m)), 'avisa de que la OT SWF no está en Resuelta');
  assert.ok(k.includes('estado-200'), 'OT Ejecutada → OT SWF debería estar Resuelta');
  assert.ok(!k.includes('estado-100'), 'Propuesta ↔ Pte. Aprobación es coherente');
  assert.ok(k.includes('fechas-200'), 'fecha actual 15-01-2027 ≠ 31-12-2026');
  assert.ok(k.includes('hbs-200'), '120 ≠ 100 + 48,5');
  assert.ok(k.includes('hbs-100'), 'HBS e importe se trasladan en cuanto la SWF los informa, aunque la OT esté en Propuesta');
  assert.ok(!k.includes('fechas-100'), 'las fechas, solo con la valoración aprobada');
  const est = r.datos.find((a) => a.key === 'estado-200');
  assert.equal(est.propuesto, 'Resuelta');
});

test('lotes: sin personas ni aplicaciones no consulta nada', async () => {
  const gp = crearFake([]);
  const r = await cargarLotes(gp, { apps: [], personas: [], me: null, hoy: HOY });
  assert.match(r.aviso, /personas o aplicaciones/);
  assert.equal(gp.llamadas.length, 0);
});

test('SSL: avisa si no hay nota tuya en 7 días', async () => {
  const issue = (id, journals, created = '2026-10-01T00:00:00Z') => ({ id, _proj: 'soporte-tic-sila', tracker: T(106, 'Operación'), status: st('Pendiente'), subject: `S${id}`, assigned_to: { id: 1 }, created_on: created, journals });
  const nota = (uid, fecha, notes = 'hola') => ({ user: { id: uid, name: uid === 1 ? 'Yo' : 'Gestión' }, created_on: fecha, notes });
  const gp = crearFake([
    issue(1, [nota(1, '2026-12-05T00:00:00Z')]), // reciente → sin aviso
    issue(2, [nota(1, '2026-11-16T00:00:00Z'), nota(9, '2026-12-05T00:00:00Z')]), // 23 días → rojo
    issue(3, [nota(1, '2026-11-28T00:00:00Z'), nota(1, '2026-12-08T00:00:00Z', '')]), // 11 días (la última sin texto no cuenta)
    issue(4, [], '2026-12-07T00:00:00Z'), // asignado hace 2 días → aún no
    issue(5, []), // nunca comentado
  ]);
  const r = await cargarSsl(gp, { me: ME, hoy: HOY });
  assert.equal(r.ssl[0].key, 'ssl-2', 'primero el que espera respuesta');
  assert.deepEqual(r.ssl.map((a) => a.key).sort(), ['ssl-2', 'ssl-3', 'ssl-5']);
  assert.equal(r.ssl.find((a) => a.key === 'ssl-2').nivel, 'r');
  const s2 = r.ssl.find((a) => a.key === 'ssl-2');
  assert.ok(s2.meta.includes('espera respuesta') && s2.comentario.autor === 'Gestión' && s2.grupo === 'Esperan respuesta');
});

test('Oficina de Proyectos: bimestres, relaciones con Lote 3/4 y notas', async () => {
  assert.equal(bimestreDe(HOY), '1126-1226');
  assert.equal(bimestreDe(new Date(2027, 1, 3)), '0127-0227');
  assert.equal(finDeBimestre('0127-0227'), '2027-02-28');
  const tarea = (id, version, rel = [], extra = {}) => ({
    id, _proj: 'op-25', tracker: T(2, 'Tarea'), status: st('En curso'), subject: `Tarea ${id}`, assigned_to: { id: 1 }, created_on: '2026-11-01T00:00:00Z',
    fixed_version: { id: 9, name: version }, relations: rel, journals: [{ user: { id: 1 }, created_on: '2026-12-01T00:00:00Z', notes: 'ok' }], custom_fields: cfs(extra), ...extra.__,
  });
  const issues = [
    tarea(10, '0926-1026'),
    tarea(11, '1126-1226', [{ issue_id: 11, issue_to_id: 500 }]),
    tarea(12, '1126-1226', [{ issue_id: 600, issue_to_id: 12 }], { 41: '2026-12-01' }),
    tarea(13, 'SF_HOR'),
    tarea(14, '1126-1226'),
    { id: 500, _proj: 'ej-swf-sae-25', project: { id: 44 }, tracker: T(19, 'OT'), status: st('En curso') },
    { id: 600, _proj: 'op-25', project: { id: 77 }, tracker: T(2, 'Tarea'), status: st('En curso') },
  ];
  const gp = crearFake(issues, { proyectos: { 'ej-swf-sae-25': 44, 'ej--swf-ceeta-25': 45 } });
  const r = await cargarOp(gp, { me: ME, hoy: HOY, noAplica: [14] });
  const k = r.op.map((a) => a.key);
  assert.equal(k[0], 'bimestres-pasados');
  assert.deepEqual(r.op[0].tiques.map((t) => t.id), [10]);
  assert.ok(!k.includes('sinrel-11'), 'relacionada con una OT del Lote 4');
  assert.ok(k.includes('sinrel-12'), 'su relación es con otra tarea de op-25');
  assert.ok(!k.includes('sinrel-14'), 'marcada «No aplica»');
  assert.ok(!k.some((x) => x.endsWith('-13')), 'soporte funcional fuera de alcance');
  assert.ok(k.includes('seguir-12'), 'fecha fin vencida');
  assert.ok(!k.includes('seguir-10') && !k.includes('sinrel-10'), 'los de bimestres pasados solo salen en el aviso de cierre');
  assert.equal(r.op.find((a) => a.key === 'seguir-12').meta.length, 1, 'tiene nota tuya hace 8 días: solo el motivo de la fecha');
});

test('matriz: semana actual y semanas anteriores sin desplegar', () => {
  const txt = fs.readFileSync(path.join(__dirname, 'fixtures', 'matriz_sae.txt'), 'utf8');
  const semanas = parseMatriz(txt);
  assert.equal(semanas.length, 3);
  assert.equal(semanas[0].filas[0].tique, null, '«--» = sin tique');
  assert.equal(semanas[2].filas[1].tique, 1115467);
  const versiones = new Map([[claveComponente('PORTALSAE'), { nombre: 'PORTALSAE', pro: { version: '1.12.0' } }]]);
  const r = analizarMatriz(semanas, { hoy: HOY, versiones });
  assert.equal(r.semana.desde, '2026-12-07');
  assert.deepEqual(r.semana.filas.map((f) => f.componente), ['STO']);
  const comp = r.pendientes.map((f) => f.componente).sort();
  assert.deepEqual(comp, ['Alta Empresas', 'PortalSAE'], 'Ms Firma no: su PRO está planificada para el 12-01-2027 (no vencida)');
  const portal = r.pendientes.find((f) => f.componente === 'PortalSAE');
  assert.deepEqual(portal.motivos, ['pro']);
  assert.equal(portal.detectado.pro.version, '1.12.0', 'el script ya muestra la versión en PRO');
  const alta = r.pendientes.find((f) => f.componente === 'Alta Empresas');
  assert.equal(alta.estados.pre, 'vencido');
  assert.equal(alta.estados.pro, 'pendiente', '«-» al final de la fila = aún no desplegado');
});

test('script de versiones: formulario y tablas', () => {
  const form = '<form><input type="checkbox" name="micro" value="MS-FIRMA"><input value="Candidaturas" name="front" type="checkbox"></form>';
  assert.deepEqual(parseFormulario(form), { micro: ['MS-FIRMA'], front: ['Candidaturas'] });
  const html = `<table><tr><th>Microservicio</th><th>Integración</th><th>Preproducción</th><th>Producción</th><th>Estado</th></tr>
    <tr><td>MS-FIRMA</td><td><div class="version">1.3.0</div><div class="commit">2ad4e86</div></td><td><div class="version">1.3.0</div></td><td>no disponible</td><td>OK</td></tr></table>`;
  const m = parseResultado(html);
  const f = m.get(claveComponente('Ms Firma'));
  assert.equal(f.int.version, '1.3.0');
  assert.equal(f.int.commit, '2ad4e86');
  assert.equal(f.pro, null);
});

test('script de versiones: frontales con identificador y formatos de versión reales', () => {
  const { normVersion } = require('../src/main/bandeja/matriz');
  const html = `<table><tr><th>Frontal</th><th>Integración</th><th>Preproducción</th><th>Producción</th></tr>
    <tr><td>Alta Empresas <small>altaempresas</small></td><td><div class="version">v1.6.0</div></td><td><div class="version">v1.6.0</div></td><td><div class="version">v1.5.3</div></td></tr>
    <tr><td>Portal SAE portalsae</td><td><div class="version">no encontrada</div></td><td></td><td><div class="version">N/A</div></td></tr></table>`;
  const m = parseResultado(html);
  assert.equal(m.get(claveComponente('Alta Empresas')).pre.version, 'v1.6.0');
  assert.equal(m.get(claveComponente('altaempresas')).nombre, 'Alta Empresas altaempresas');
  assert.ok(m.has(claveComponente('PortalSAE')));
  assert.equal(claveComponente('Ms Firma'), claveComponente('MS-FIRMA'));
  assert.notEqual(claveComponente('Cita Previa (Angular)'), claveComponente('MS-CITA-PREVIA'), 'el frontal no se confunde con el microservicio');
  assert.equal(normVersion('v1.18'), normVersion('1.18.0'));
  assert.equal(normVersion('N/A'), null);
  assert.equal(normVersion('no encontrada'), null);
});

test('estado incoherente OT ↔ OT SWF con casos reales', () => {
  const { estadoIncoherente } = require('../src/main/bandeja/lotes');
  const o = (s) => ({ status: st(s) });
  assert.equal(estadoIncoherente([o('Asignada responsable'), o('En curso')], 'En curso'), false, 'Demanda Genérica: basta con que case con una OT');
  assert.equal(estadoIncoherente([o('Bloqueo por Terceros')], 'Pte. Estimación/Análisis'), false, 'el bloqueo no permite deducir nada');
  assert.equal(estadoIncoherente([o('Ejecutada - Pdte de Validar')], 'En curso'), false, 'lo cubre «Pendiente de validar»');
  assert.equal(estadoIncoherente([o('Ejecutada - Pdte de Validar')], 'Pte. Planificación'), true, 'OT SWF atrasada: la OP la adelanta hasta En curso');
  assert.equal(estadoIncoherente([o('Asignada responsable')], 'Planificada'), true);
  assert.equal(estadoIncoherente([o('Valoración')], 'Pte. Aprobación'), true, 'valoración devuelta: la OT SWF debe volver a Pte. Estimación/Análisis');
});

test('exclusiones de Coordinación y Backlog (configurables)', async () => {
  const otswf = { id: 900, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('Pte. Estimación/Análisis'), subject: '[COORDINACIÓN] Coordinación 2611', custom_fields: [] };
  const ot = (id, subject, parent) => ({ id, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st('Propuesta'), subject, parent: parent ? { id: parent } : undefined, custom_fields: cfs({ 623: 'OTRAS' }), updated_on: '2026-12-08T00:00:00Z', attachments: [], assigned_to: ME });
  const issues = [otswf, ot(901, 'Tareas del mes', 900), ot(902, 'BACKLOG ', null), ot(903, '[STO] Evolutivo', null)];
  const sin = await cargarLotes(crearFake(issues), { apps: ['OTRAS'], me: ME, hoy: HOY, organismos: ['SAE'] });
  assert.equal(sin.actuar.length, 3, 'por defecto no se excluye nada');
  const con = await cargarLotes(crearFake(issues), { apps: ['OTRAS'], me: ME, hoy: HOY, organismos: ['SAE'], exclusiones: { coordinacion: true, backlog: true } });
  assert.deepEqual(con.actuar.map((a) => a.key), ['aprobar-903'], 'fuera la OT que cuelga de la OT SWF de Coordinación y la de Backlog');
  assert.equal(con.excluidas, 2);
  assert.ok(!con.datos.some((a) => a.key.endsWith('-900')), 'la OT SWF excluida no genera avisos');
});

test('pedir fecha fin: vale la antigua «Fecha fin estimada» y no se pide en OT ejecutadas', async () => {
  const ot = (id, estado, cfv) => ({ id, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st(estado), subject: 'x' + id, custom_fields: cfs({ 623: 'OTRAS', ...cfv }), updated_on: '2026-12-08T00:00:00Z', attachments: [{ filename: 'Calculadora de detalle.xlsx' }] });
  const r = await cargarLotes(crearFake([ot(1, 'En curso', { 41: '2026-10-30' }), ot(2, 'Ejecutada - Pdte de Validar', {}), ot(3, 'En curso', {})]), { apps: ['OTRAS'], me: ME, hoy: HOY, organismos: ['SAE'] });
  const pedir = r.datos.filter((a) => a.key.startsWith('pedir-')).map((a) => a.key);
  assert.deepEqual(pedir, ['pedir-3']);
});

test('te toca actuar: hijos que valida la OP y OT en Valoración pasada por la propia OP', async () => {
  const otswf = { id: 700, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('En curso'), subject: 'S', custom_fields: [] };
  const base = { _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), custom_fields: cfs({ 623: 'OTRAS' }), updated_on: '2026-12-01T00:00:00Z', attachments: [{ filename: 'Calculadora de detalle.xlsx' }] };
  const issues = [
    otswf,
    { ...base, id: 701, status: st('Ejecutada - Pdte de Validar'), subject: 'A', parent: { id: 700 }, assigned_to: ME },
    { id: 702, _proj: 'ej-swf-sae-25', tracker: T(22, 'Entrega SW'), status: st('Ejecutada - Pdte de Validar'), subject: 'E', parent: { id: 701 }, custom_fields: [] },
    { id: 703, _proj: 'ej-swf-sae-25', tracker: T(21, 'Defecto'), status: st('Nueva'), subject: 'D', parent: { id: 701 }, custom_fields: [] },
    { ...base, id: 710, status: st('Valoración'), subject: 'B', parent: { id: 700 }, assigned_to: ME,
      journals: [{ user: ME, created_on: '2026-11-25T00:00:00Z', notes: '', details: [{ property: 'attr', name: 'status_id', old_value: '1', new_value: '2' }] }] },
  ];
  const r = await cargarLotes(crearFake(issues), { apps: ['OTRAS'], me: ME, hoy: HOY, organismos: ['SAE'] });
  const v = r.actuar.find((a) => a.key === 'validar-701');
  assert.deepEqual(v.extra.map((e) => e.tiques.map((t) => t.id)), [[702], [703]], 'primero los que valida la OP, luego los de la SWF');
  assert.ok(v.meta.some((m) => /sigue en En curso/.test(m)));
  const i = r.actuar.find((a) => a.key === 'info-710');
  assert.match(i.titulo, /asignada a la OP/);
  assert.equal(i.personas.por, 'ti');
  assert.match(i.personas.cuando, /pasó a Valoración/);
  assert.ok(i.meta.some((m) => /¿falta pasársela a la SWF\?/.test(m)));
  assert.equal(i.grupo, 'OT en Valoración');
});

test('SSL: los tiques sin actividad en más de 6 meses van en un aviso agrupado', async () => {
  const { cargarSsl } = require('../src/main/bandeja/ssl');
  const i = (id, upd) => ({ id, _proj: 'soporte-tic-sila', tracker: T(205, 'AGR'), status: st('En curso'), subject: `S${id}`, assigned_to: { id: 1 }, created_on: '2024-01-01T00:00:00Z', updated_on: upd, journals: [] });
  const r = await cargarSsl(crearFake([i(1, '2026-11-20T00:00:00Z'), i(2, '2025-01-01T00:00:00Z'), i(3, '2024-06-01T00:00:00Z')]), { me: ME, hoy: HOY });
  assert.deepEqual(r.ssl.map((a) => a.key), ['ssl-1', 'ssl-sin-actividad']);
  assert.deepEqual(r.ssl[1].tiques.map((t) => t.id), [3, 2], 'el más antiguo primero');
  assert.equal(r.sinActividad, 2);
});

test('matriz: semana con ancla mal escrita en la wiki se fecha por el título', () => {
  const { parseMatriz, analizarMatriz } = require('../src/main/bandeja/matriz');
  const txt = [
    'h3(#Semana-07-12-2026-11-12-2026). Semana del 07-12-2026 al 11-12-2026',
    '| STO| v22.3.0 | 07-12-2026 | X | c | #1111395| 11-12-2026 (Plan) | 15-12-2026 (Plan) | 17-12-2026 (Plan) |',
    'h3(#Semana-12-10-2026-09-16-2026). Semana del 12-10-2026 al 16-10-2026',
    '| Alta Empresas| v1.5.3 | 15-10-2026 | X | c | #1107060| 19-10-2026 | 20-10-2026 | 21-10-2026 |',
  ].join('\n');
  const s = parseMatriz(txt);
  assert.deepEqual([s[1].desde, s[1].hasta], ['2026-10-12', '2026-10-16']);
  const r = analizarMatriz(s, { hoy: new Date('2026-12-09T10:00:00') });
  assert.deepEqual(r.semana.filas.map((f) => f.componente), ['STO'], 'la semana de octubre no se cuela en la actual');
});

test('matriz: versión de Keycloak «21.1.1-3.6.1» y componente con sufijo («Cita Previa Angular»)', () => {
  const { normVersion, analizarMatriz, parseMatriz } = require('../src/main/bandeja/matriz');
  assert.equal(normVersion('21.1.1-3.6.1'), '3.6.1');
  const v = (int, pre, pro) => ({ int: { version: int }, pre: { version: pre }, pro: { version: pro } });
  const versiones = new Map([['keycloak', v('21.1.1-3.6.1', '21.1.1-3.6.1', '21.1.1-3.5.6')], ['citaprevia', v('3.3.3', '3.3.3', '3.3.2')]]);
  const txt = ['h3(#S). Semana del 16-11-2026 al 20-11-2026',
    '| Keycloak| v3.6.1 | 19-11-2026 | X | c | #1| 23-11-2026 | 26-11-2026 | 03-12-2026 (Plan) |',
    '| Cita Previa Angular| v3.3.3 | 19-11-2026 | X | c | #2| 23-11-2026 (Plan) | - | - |'].join('\n');
  const [k, c] = analizarMatriz(parseMatriz(txt), { hoy: new Date('2026-12-09T10:00:00'), versiones }).pendientes;
  assert.deepEqual(Object.keys(k.detectado), ['int', 'pre'], 'en PRO sigue la 3.5.6');
  assert.deepEqual(Object.keys(c.detectado), ['int', 'pre']);
});

test('lotes: «Te toca actuar» por persona asignada; «Datos» por asignada, autor o aplicación', async () => {
  const SWF = { id: 50, name: 'GPI - SWF (SAE) Demandas' };
  const otswf = (id, extra = {}) => ({ id, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('Pte. Planificación'), subject: 'S' + id, custom_fields: cfs({ 1057: '0' }), updated_on: '2026-12-01T00:00:00Z', assigned_to: SWF, ...extra });
  const ot = (id, estado, parent, extra = {}) => ({ id, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st(estado), subject: 'OT' + id, parent: parent ? { id: parent } : undefined,
    custom_fields: cfs({ 623: 'OTRA', 1057: '10' }), updated_on: '2026-12-08T00:00:00Z', attachments: [], assigned_to: SWF, ...extra });
  const issues = [
    otswf(800), otswf(810), otswf(820, { author: ME }), otswf(830), otswf(840),
    ot(801, 'Propuesta', 800, { assigned_to: ME }),             // asignada a mí: actuar (+ datos)
    ot(811, 'En curso', 810, { author: { id: 7, name: 'Marta' } }), // creada por una persona elegida: solo datos
    ot(821, 'En curso', 820),                                    // su OT SWF la creé yo: solo datos
    ot(831, 'En curso', 830, { custom_fields: cfs({ 623: 'STO', 1057: '10' }) }), // de mi aplicación: solo datos
    ot(841, 'Propuesta', 840),                                   // de nadie: no sale
  ];
  const r = await cargarLotes(crearFake(issues), { apps: ['STO'], personas: [1, 7], me: ME, hoy: HOY, organismos: ['SAE'] });
  assert.deepEqual(r.actuar.map((a) => a.key), ['aprobar-801']);
  const ids = new Set(r.datos.map((a) => Number(a.key.split('-')[1])));
  for (const id of [811, 821, 831]) assert.ok(ids.has(id), `la OT ${id} sale en Datos`);
  for (const id of [810, 820, 830]) assert.ok(ids.has(id), `la OT SWF ${id} sale en Datos`);
  assert.ok(!ids.has(841) && !ids.has(840), 'la OT de nadie no sale');

  // Por defecto (sin personas elegidas) solo cuenta el usuario conectado
  const solo = await cargarLotes(crearFake(issues), { apps: [], personas: [], me: ME, hoy: HOY, organismos: ['SAE'] });
  const idsSolo = new Set(solo.datos.map((a) => Number(a.key.split('-')[1])));
  assert.ok(!idsSolo.has(811) && !idsSolo.has(831) && idsSolo.has(821));
});

test('SSL y op-25: tiques asignados a las personas elegidas', async () => {
  const nota = (uid, fecha) => ({ user: { id: uid, name: 'U' + uid }, created_on: fecha, notes: 'x' });
  const i = (id, asig, journals) => ({ id, _proj: 'soporte-tic-sila', tracker: T(106, 'Operación'), status: st('Pendiente'), subject: 'S' + id, assigned_to: asig, created_on: '2026-10-01T00:00:00Z', updated_on: '2026-12-01T00:00:00Z', journals });
  const issues = [i(1, { id: 1, name: 'Yo' }, []), i(2, { id: 7, name: 'Marta' }, [nota(7, '2026-12-08T00:00:00Z')]), i(3, { id: 7, name: 'Marta' }, [nota(99, '2026-12-01T00:00:00Z')]), i(4, { id: 99, name: 'Otro' }, [])];
  const r = await cargarSsl(crearFake(issues), { me: ME, personas: [1, 7], hoy: HOY });
  assert.deepEqual(r.ssl.map((a) => a.key).sort(), ['ssl-1', 'ssl-3'], 'la nota reciente de Marta cuenta en su tique; el de otra persona no sale');
  assert.equal(r.ssl.find((a) => a.key === 'ssl-3').personas.asignado, 'Marta');
  const yo = await cargarSsl(crearFake(issues), { me: ME, hoy: HOY });
  assert.deepEqual(yo.ssl.map((a) => a.key), ['ssl-1'], 'sin personas elegidas, solo los míos');
});

test('te toca actuar: todo lo asignado a mis personas, con quién lo asignó y su último comentario', async () => {
  const SWFU = { id: 50, name: 'Persona SWF' };
  const asignacion = (de, fecha, nota = '') => ({ user: de, created_on: fecha, notes: nota, details: [{ property: 'attr', name: 'assigned_to_id', old_value: '50', new_value: '1' }] });
  const issues = [
    { id: 900, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('En curso'), subject: 'S', custom_fields: [] },
    { id: 901, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st('En curso'), subject: 'OT en curso con pregunta', parent: { id: 900 }, custom_fields: cfs({ 623: 'X', 41: '2026-12-31' }), attachments: [{ filename: 'Calculadora de detalle.xlsx' }],
      updated_on: '2026-12-08T00:00:00Z', assigned_to: ME, journals: [asignacion(SWFU, '2026-12-01T00:00:00Z', '¿Podéis confirmar el alcance?')] },
    { id: 902, _proj: 'ej-swf-sae-25', tracker: T(2, 'Tarea'), status: st('En curso'), subject: 'Tarea asignada', parent: { id: 901 }, custom_fields: [], assigned_to: ME, author: SWFU, created_on: '2026-12-07T00:00:00Z', journals: [] },
    { id: 903, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st('Ejecutada - Pdte de Validar'), subject: 'OT por validar', custom_fields: cfs({ 623: 'X' }), assigned_to: ME, updated_on: '2026-12-08T00:00:00Z' },
    { id: 904, _proj: 'ej-swf-sae-25', tracker: T(22, 'Entrega SW'), status: st('Ejecutada - Pdte de Validar'), subject: 'Hija que se valida con su OT', parent: { id: 903 }, custom_fields: [], assigned_to: ME, journals: [] },
  ];
  const r = await cargarLotes(crearFake(issues), { apps: [], personas: [], me: ME, hoy: HOY, organismos: ['SAE'] });
  assert.deepEqual(r.actuar.map((a) => a.key).sort(), ['asignado-901', 'asignado-902', 'validar-903']);
  const a = r.actuar.find((x) => x.key === 'asignado-901');
  assert.deepEqual(a.devolverA, { id: 50, name: 'Persona SWF' });
  assert.equal(a.accion, 'responder');
  assert.equal(a.nivel, 'r', 'la pregunta lleva 8 días sin respuesta');
  assert.deepEqual(a.personas, { asignado: 'ti', por: 'Persona SWF', cuando: 'hace 8 días' });
  assert.match(a.comentario.texto, /confirmar el alcance/);
  assert.equal(a.grupo, 'Asignado a ti');
  assert.equal(a.asunto, 'OT en curso con pregunta');
  const t = r.actuar.find((x) => x.key === 'asignado-902');
  assert.deepEqual(t.tiques.map((x) => x.id), [902, 901], 'enlaza también su padre');
  assert.deepEqual(t.devolverA, { id: 50, name: 'Persona SWF' }, 'nació asignado: se devuelve a su autor');
});

test('calculadora: OT SWF en Pte. Estimación avanza si la OT la tiene; si no, se pide; y se mira si ya se pidió', async () => {
  const SWF = { id: 50, name: 'GPI - SWF (SAE) Demandas' };
  const otswf = (id) => ({ id, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('Pte. Estimación/Análisis'), subject: 'S' + id, custom_fields: [], assigned_to: SWF, author: ME });
  const ot = (id, estado, parent, extra = {}) => ({ id, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st(estado), subject: 'OT' + id, parent: parent ? { id: parent } : undefined,
    custom_fields: cfs({ 623: 'X', 41: '2026-12-31' }), updated_on: '2026-12-08T00:00:00Z', attachments: [], assigned_to: SWF, author: ME, journals: [], ...extra });
  const pedida = { user: ME, created_on: '2026-12-01T00:00:00Z', notes: 'Por favor, adjuntad la calculadora de detalle.' };
  const issues = [
    otswf(1000), ot(1001, 'Valoración', 1000, { attachments: [{ filename: 'Calculadora_Detalle_OT1001.xlsx' }] }), // con calculadora → avanzar
    otswf(1010), ot(1011, 'Valoración', 1010), ot(1012, 'Asignada responsable', 1011),                        // sin calculadora → pedir en la de arriba
    otswf(1020), ot(1021, 'Valoración', 1020, { journals: [pedida] }),                                          // ya pedida hace 8 días
    { id: 1030, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('En curso'), subject: 'S1030', custom_fields: [], assigned_to: SWF },
    ot(1031, 'Ejecutada - Pdte de Validar', 1030, { assigned_to: ME }),                                         // por validar sin calculadora
  ];
  const r = await cargarLotes(crearFake(issues), { apps: [], personas: [], me: ME, hoy: HOY, organismos: ['SAE'] });
  const av = r.datos.find((a) => a.key === 'estado-1000');
  assert.equal(av.propuesto, 'Pte. Aprobación');
  assert.equal(av.accion, 'trasladar');
  assert.ok(!r.datos.some((a) => a.key === 'pedir-1001'));
  assert.ok(r.datos.some((a) => a.key === 'pedir-1011'), 'se pide en la OT de arriba');
  assert.ok(!r.datos.some((a) => a.key === 'pedir-1012'));
  assert.ok(r.datos.find((a) => a.key === 'pedir-1011').meta.some((m) => /no consta/.test(m)));
  const p = r.datos.find((a) => a.key === 'pedir-1021');
  assert.equal(p.pedida, true);
  assert.equal(p.nivel, 'r', 'pedida hace 8 días sin respuesta');
  assert.ok(p.meta.some((m) => /calculadora pedida hace 8 días \(01-12-2026\) por ti/.test(m)), p.meta.join(' | '));
  const v = r.actuar.find((a) => a.key === 'validar-1031');
  assert.ok(v.extra.includes('pedir'), 'se puede pedir desde «Pendiente de validar»');
  assert.deepEqual(v.faltan, ['calculadora de detalle']);
  assert.match(v.meta[0], /falta la calculadora de detalle/);
  assert.ok(r.datos.find((a) => a.key === 'pedir-1011').meta.some((m) => /no tiene Unidades HBS ni coste/.test(m)), 'explica por qué no hay nada que trasladar');
});

test('HBS e importe: se trasladan a la OT SWF aunque la OT esté en valoración (caso real OT #1107612)', async () => {
  const otswf = { id: 1100, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('Pte. Estimación/Análisis'), subject: 'S1100', custom_fields: cfs({ 1057: '0', 1284: '' }), author: ME };
  const ot = { id: 1101, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st('Asignada responsable'), subject: 'OT1101', parent: { id: 1100 },
    custom_fields: cfs({ 623: 'X', 1057: '25.5', 75: '1234.56' }), updated_on: '2026-12-08T00:00:00Z', attachments: [], author: ME, journals: [] };
  const r = await cargarLotes(crearFake([otswf, ot]), { apps: [], personas: [], me: ME, hoy: HOY, organismos: ['SAE'] });
  const a = r.datos.find((x) => x.key === 'hbs-1100');
  assert.ok(a, r.datos.map((x) => x.key).join(','));
  assert.equal(a.accion, 'hbs');
  assert.match(a.titulo, /^HBS e importe por trasladar/);
  assert.ok(a.meta.some((m) => /Importe sin IVA: OT SWF 0,00 · coste sin IVA de sus OT = 1234,56/.test(m)), a.meta.join(' | '));
  assert.ok(r.datos.some((x) => x.key === 'pedir-1101'), 'y sigue pidiendo la calculadora');
});

test('op-25: OT OTEMP con todas sus Tareas cerradas → «Listas para cerrar» (Finalizar)', async () => {
  const v = { id: 31, name: '1126-1226' };
  const i = (id, tracker, estado, extra = {}) => ({ id, _proj: 'op-25', tracker, status: st(estado, estado === 'Final'), subject: 'T' + id, assigned_to: { id: 1, name: 'Yo' }, fixed_version: v, created_on: '2026-12-08T00:00:00Z', updated_on: '2026-12-08T00:00:00Z', custom_fields: [], journals: [{ user: { id: 1 }, created_on: '2026-12-08T00:00:00Z', notes: 'x' }], relations: [], ...extra });
  const issues = [
    i(1, T(219, 'OT OTEMP'), 'En curso'), i(2, T(2, 'Tarea'), 'Final', { parent: { id: 1 } }),
    i(3, T(219, 'OT OTEMP'), 'En curso'), i(4, T(2, 'Tarea'), 'En curso', { parent: { id: 3 } }),
    i(5, T(219, 'OT OTEMP'), 'En curso'), // recién creada, sin Tareas: aún no
  ];
  const r = await cargarOp(crearFake(issues, { proyectos: {} }), { me: ME, hoy: HOY });
  const keys = r.op.map((a) => a.key);
  assert.ok(keys.includes('finalizar-1'));
  assert.ok(!keys.includes('finalizar-3') && !keys.includes('finalizar-5'));
  assert.equal(r.op.find((a) => a.key === 'finalizar-1').grupo, 'Listas para cerrar');
});

test('matriz: «-» al final de la fila es «sin desplegar»; antes de un entorno con dato, «no aplica»', () => {
  const txt = ['h3(#Semana-16-11-2026-20-11-2026). Semana del 16-11-2026 al 20-11-2026',
    '| Cita Previa (Angular)| v3.3.3 | 18-11-2026 | X | Defecto | #1113957 | 18-11-2026 | 06-12-2026 | - |',
    '| PortalSAE | v1.12.0 | 18-11-2026 | X | c | #1 | - | - | Pendiente |',
    '| Ms Algo | v1.0.0 | 18-11-2026 | X | c | #2 | 18-11-2026 | N/A | 20-11-2026 |'].join('\n');
  const r = analizarMatriz(parseMatriz(txt), { hoy: HOY });
  const cita = r.pendientes.find((f) => /Cita Previa/.test(f.componente));
  assert.ok(cita, 'Cita Previa (Angular) sale como pendiente');
  assert.deepEqual(cita.motivos, ['pro']);
  const portal = r.pendientes.find((f) => f.componente === 'PortalSAE');
  assert.deepEqual([portal.estados.int, portal.estados.pre, portal.motivos], ['na', 'na', ['pro']]);
  assert.ok(!r.pendientes.some((f) => f.componente === 'Ms Algo'), '«N/A» no cuenta como pendiente');
});

test('pendiente de validar con la OT SWF atrasada ofrece «Trasladar estado» hasta En curso', async () => {
  const issues = [
    { id: 1091478, _proj: 'des_gd_sae_dgil', tracker: T(218, 'OT SWF'), status: st('Pte. Planificación'), subject: 'S', custom_fields: [] },
    { id: 1088740, _proj: 'ej-swf-sae-25', tracker: T(19, 'OT'), status: st('Ejecutada - Pdte de Validar'), subject: 'OT', parent: { id: 1091478 }, assigned_to: ME,
      custom_fields: cfs({ 623: 'X' }), updated_on: '2026-12-10T00:00:00Z', attachments: [{ filename: 'Calculadora de detalle.xlsx' }] },
  ];
  const r = await cargarLotes(crearFake(issues), { apps: [], personas: [], me: ME, hoy: HOY, organismos: ['SAE'] });
  const v = r.actuar.find((a) => a.key === 'validar-1088740');
  assert.ok(v.extra.includes('trasladar'));
  assert.equal(v.propuesto, 'En curso');
  assert.match(v.meta.join(' '), /adelantarla hasta En curso/);
  const e = r.datos.find((a) => a.key === 'estado-1091478');
  assert.equal(e.propuesto, 'En curso');
  assert.equal(e.accion, 'trasladar');
});

test('configuración: «personas» se puede guardar (antes se descartaba) y se limpia', () => {
  const { limpiarConfig } = require('../src/main/store');
  const r = limpiarConfig({ personas: [{ id: '7', name: 'Marta' }, { id: 7, name: 'Marta' }, { id: 'x' }, { id: 12, name: 'Ana' }], usuario: { id: 1 }, secretos: 'no' });
  assert.deepEqual(r, { personas: [{ id: 7, name: 'Marta' }, { id: 12, name: 'Ana' }] }, 'sin duplicados ni ids no válidos; claves no editables fuera');
  assert.deepEqual(limpiarConfig({ personas: [] }), { personas: [] }, '«solo yo» se guarda como lista vacía');
  assert.deepEqual(limpiarConfig({ bloques: { ssl: false } }), { bloques: { ssl: false } });
});

test('miembros de la OP: rol «Oficina de Proyectos» en op-25, por id', async () => {
  const { leerMiembrosOp, crearPersonas } = require('../src/main/bandeja/comun');
  const gp = { get: async (ruta, q) => {
    assert.equal(ruta, '/projects/op-25/memberships.json');
    return q.offset ? { memberships: [], total_count: 3 } : { total_count: 3, memberships: [
      { user: { id: 7, name: 'Marta Ejemplo Uno' }, roles: [{ name: 'GPI - Oficina de Proyectos' }] },
      { group: { id: 70, name: 'GPI - Oficina de Proyectos - Soporte Funcional' }, roles: [{ name: 'GPI - Oficina de Proyectos' }] },
      { user: { id: 8, name: 'Jefatura Ejemplo' }, roles: [{ name: 'GPI - Jefatura Sv. Informática' }] },
    ] };
  } };
  const lista = await leerMiembrosOp(gp);
  assert.deepEqual(lista.map((m) => m.id), [7, 70]);
  const p = crearPersonas(ME, lista);
  assert.ok(p.esOP({ id: 7, name: 'Otro nombre' }) && p.esOP({ id: 70 }) && p.esOP({ id: ME.id }));
  assert.ok(!p.esOP({ id: 8, name: 'Jefatura Ejemplo' }) && !p.esOP({ id: 50, name: 'Persona SWF' }));
});
