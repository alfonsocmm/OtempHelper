'use strict';
// API simulada de preload para ver la interfaz en un navegador (sin Electron ni GpSAE).
window.otemp = {
  config: async () => window.__CFG,
  // Como el proceso principal: solo se guardan las claves editables (limpiarConfig) y se mezclan con la configuración
  guardarConfig: async (patch) => {
    for (const [k, v] of Object.entries(window.__LIMPIAR(patch))) window.__CFG[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...window.__CFG[k], ...v } : v;
    return true;
  },
  guardarSecreto: async () => true,
  probarGpsae: async () => window.__CFG.usuario,
  cargarPersonas: async () => [{ id: 1, name: 'Usuario de Prueba', op: true, yo: true }, { id: 7, name: 'Marta Ejemplo Uno', op: true, yo: false }, { id: 8, name: 'Pedro Ejemplo Dos', op: true, yo: false }, { id: 50, name: 'Persona SWF Ejemplo', op: false, yo: false }],
  cargarApps: async () => [{ nombre: 'STO', abiertas: 4, lotes: ['Lote 4'] }, { nombre: 'Keycloak', abiertas: 2, lotes: ['Lote 4'] }],
  exclusionesCoinciden: async () => [{ regla: 'coordinacion', texto: 'Coordinación', id: 1115763, label: 'OT #1115763', asunto: '[COORDINACIÓN] Coordinación 2612', estado: 'Asignada responsable', lote: 'Lote 4', url: 'https://gp/issues/1115763' }, { regla: 'backlog', texto: 'Backlog', id: 1099800, label: 'OT #1099800', asunto: 'BACKLOG', estado: 'Valoración', lote: 'Lote 4', url: 'https://gp/issues/1099800' }],
  cache: async (b) => window.__DATOS[b],
  cargar: async (b) => new Promise((r) => setTimeout(() => r({ ...window.__DATOS[b], at: new Date().toISOString() }), 600)),
  noAplica: async () => true,
  // Fase 2: plan de ejemplo para revisar la ventana de confirmación (en la consola: abrirAccion('demo'))
  prepararAccion: async (tipo, datos) => new Promise((r) => setTimeout(() => r(ultimoPlan = (tipo === 'demo' || tipo === 'aprobar' ? planDemo() : tipo === 'devolver' ? planDevolver() : tipo === 'validar' ? planValidar() : ['trasladar', 'fechas', 'hbs'].includes(tipo) ? planDatos(tipo) : tipo === 'relacionar' ? planRelacionar(datos) : tipo === 'cerrar' ? planCerrar() : tipo === 'empezar' ? planEmpezar() : tipo === 'finalizar' ? planFinalizar() : planNota(tipo, datos))), 500)),
  aplicarAccion: async (_id, valores, notas, omitir = []) => new Promise((r) => setTimeout(() => {
    const p = JSON.parse(JSON.stringify(ultimoPlan || planDemo()));
    p.cambios.forEach((c, k) => {
      if (omitir.includes(k)) { c.resultado = { estado: 'omitido' }; return; }
      c.confirmados = valores[k] || {};
      c.nota = notas[k] ?? c.nota;
      c.log = [{ de: c.tique.estado, a: c.destino.name, nota: Boolean(c.nota) }];
      c.resultado = { estado: 'hecho' };
    });
    r({ estado: 'hecho', plan: p });
  }, 900)),
  descartarAccion: async () => true,
  buscarLote: async (c) => new Promise((r) => setTimeout(() => r(LOTE_DEMO.filter((x) => (!c.texto || (x.asunto + ' ' + x.id).toLowerCase().includes(String(c.texto).replace('#', '').toLowerCase()))
    && (!c.lote || x.lote === (c.lote === 'lote3' ? 'Lote 3' : 'Lote 4')) && (!c.abiertos || x.estado !== 'Final')
    && (!c.aplicacion || x.aplicacion.toLowerCase().includes(c.aplicacion.toLowerCase())))), 400)),
  sugerenciasLote: async () => new Promise((r) => setTimeout(() => r([{ ...LOTE_DEMO[0], motivo: 'coincide: sto, firma' }, { ...LOTE_DEMO[1], motivo: 'coincide: sto' }]), 600)),
  diagnostico: async () => new Promise((r) => setTimeout(() => r({
    at: new Date().toISOString(),
    conclusion: { rest: 'basic', html: true, obligatorios: true, allowed: true, texto: 'Basta con usuario y contraseña: la API REST los acepta y la web también. No hace falta la clave de API.' },
    pasos: [
      { id: 'basic', titulo: 'API REST con usuario y contraseña (HTTP Basic)', ok: true, detalle: ['Conectado como Usuario de Prueba (prueba).'] },
      { id: 'apikey', titulo: 'API REST con clave de API (alternativa)', ok: null, detalle: ['No hay clave de API guardada: no se prueba.'] },
      { id: 'allowed', titulo: 'Estados permitidos por la API (include=allowed_statuses)', ok: true, detalle: ['OT #1115457 (Propuesta) → Propuesta, En curso, Valoración, Cancelada', 'OT SWF #1112990 (Pte. Aprobación) → Pte. Aprobación, Pte. Planificación, Pte. Estimación/Análisis'] },
      { id: 'login', titulo: 'Inicio de sesión en la web de GpSAE (formulario de Redmine)', ok: true, detalle: ['Sesión iniciada.'] },
      { id: 'formulario', titulo: 'Formulario de edición: obligatorios del estado destino y combos', ok: true, detalle: ['Tique de prueba: OT SWF #1112990 (Pte. Aprobación).', 'Obligatorios en el estado actual: Asunto, Asignado a, Unidades HBS, Contrato asociado, Tipo OT, Responsable OT.', 'Obligatorios al pasar a «Pte. Planificación»: … (nuevos: Fecha de aprobación).', 'Asignado a: 6 opciones: …', 'Responsable OT (cf_1300): 3 opciones: …'] },
    ],
  }), 800)),
  abrir: async (u) => console.log('abrir', u),
};

let ultimoPlan = null;

function planDemo() {
  const personas = ['Pérez Ruiz, Laura', 'Gómez Navarro, Daniel', 'Torres Medina, Lucía', 'Responsable A', 'Responsable B', 'Responsable C', 'Responsable D', 'Responsable E', 'Responsable F', 'Responsable G', 'Responsable H', 'Responsable I', 'Responsable J', 'Responsable K', 'Responsable L', 'Responsable M', 'Responsable N', 'Responsable O'];
  const ops = personas.map((t, i) => ({ value: String(100 + i), text: t }));
  return {
    id: 'demo', titulo: 'Aprobar valoración', subtitulo: 'OT #1115457 · STO - Conexión del STO con Port@firma', notaObligatoria: false,
    cambios: [
      { spec: { id: 1115457, nota: 'Se aprueba la valoración.' }, tique: { id: 1115457, label: 'OT #1115457', asunto: 'STO - Conexión del STO con Port@firma', estado: 'Propuesta', url: 'https://gp/issues/1115457' },
        destino: { id: 5, name: 'En curso' }, pasos: [{ desde: 'Propuesta', hacia: 'En curso', verificado: true }], campos: [], avisos: [], nota: 'Se aprueba la valoración.' },
      { spec: { id: 1112990 }, tique: { id: 1112990, label: 'OT SWF #1112990', asunto: 'Conexión del STO con Port@firma', estado: 'Pte. Aprobación', url: 'https://gp/issues/1112990' },
        destino: { id: 251, name: 'Pte. Planificación' }, pasos: [{ desde: 'Pte. Aprobación', hacia: 'Pte. Planificación', verificado: true }], avisos: [],
        campos: [
          { id: 'issue_custom_field_values_1290', label: 'Fecha de aprobación', tipo: 'fecha', obligatorio: true, valor: '2026-12-09' },
          { id: 'issue_custom_field_values_1243', label: 'Responsable OT', tipo: 'select', obligatorio: true, valor: '', opciones: ops },
          { id: 'issue_custom_field_values_1057', label: 'Unidades HBS', tipo: 'texto', obligatorio: true, pedido: true, actual: '', valor: '0' },
        ] },
    ],
  };
}

// Plan de las acciones de nota (paso 2) a partir del aviso de los datos simulados
function planNota(tipo, { bloque, key }) {
  const todos = Object.values(window.__DATOS).flatMap((b) => (b && b.data ? [...(b.data.actuar || []), ...(b.data.datos || []), ...(b.data.ssl || []), ...(b.data.op || [])] : []));
  const a = todos.find((x) => x.key === key);
  const t = a.tiques[0];
  const nota = tipo === 'pedir' ? 'Buenos días. Por favor, adjuntad la calculadora de detalle (AAAAMMDD-NNNN-Calculadora de detalle vWWrZZ). Gracias.' : '';
  const d2 = a.devolverA;
  const asig = ['responder', 'pedir'].includes(tipo) ? [{ id: 'issue_assigned_to_id', label: 'Asignado a', tipo: 'select', pedido: true, obligatorio: false, actual: 'Usuario de Prueba', valor: tipo === 'pedir' ? '900' : d2 ? String(d2.id) : '1',
    opciones: [{ value: '1', text: 'Usuario de Prueba' }, { value: '50', text: 'Persona SWF Ejemplo' }, { value: '900', text: 'GPI - SWF (SAE) Demandas' }] }] : [];
  const ejecutada = tipo === 'pedir' && t.estado === 'Ejecutada - Pdte de Validar';
  return {
    id: 'demo-' + tipo, titulo: tipo === 'pedir' ? `Pedir a la SWF ${a.faltan.join(' y ')}` : tipo === 'responder' ? 'Responder y reasignar' : 'Añadir comentario',
    subtitulo: `${t.label} · ${a.titulo}`, notaObligatoria: true,
    avisos: tipo === 'pedir' ? [...(ejecutada ? ['La OT está en «Ejecutada - Pdte de Validar», donde no se puede asignar a la SWF: vuelve a «En curso» para que la SWF tenga la acción pendiente.'] : []), 'Se propone asignarla a GPI - SWF (SAE) Demandas para que la SWF vea que tiene una acción pendiente. Puedes elegir a otra persona o grupo.'] : tipo === 'responder' ? [d2 ? `Se propone devolverlo a ${d2.name}, que te lo asignó. Puedes elegir a otra persona o dejar el asignado actual.` : 'Puedes reasignarlo a otra persona o dejar el asignado actual.'] : [],
    cambios: [{ spec: { id: t.id, nota }, tique: { ...t, asunto: a.asunto || a.titulo }, destino: { id: 0, name: ejecutada ? 'En curso' : t.estado }, pasos: ejecutada ? [{ desde: t.estado, hacia: 'En curso', verificado: true }] : [], campos: asig, avisos: [], nota }],
  };
}

function planDevolver() {
  const nota = 'Se devuelve la valoración. Motivo: ';
  const asig = { id: 'issue_assigned_to_id', label: 'Asignado a', tipo: 'select', pedido: true, obligatorio: false, actual: 'Usuario de Prueba', valor: '1',
    opciones: [{ value: '1', text: 'Usuario de Prueba' }, { value: '900', text: 'GPI - SWF (SAE) Demandas' }, { value: '901', text: 'GPI - SWF (CEETA) Demandas' }] };
  return {
    id: 'demo-devolver', titulo: 'Devolver valoración a la SWF', subtitulo: 'OT #1115457 · [STO] Conexión del STO con Port@firma',
    notaObligatoria: true, notaPlantilla: nota,
    avisos: ['La OT SWF #1112990 se queda en «Pte. Aprobación»: tu rol no puede devolverla a «Pte. Estimación/Análisis». Lo hará la SWF.'],
    cambios: [{ spec: { id: 1115457, nota }, tique: { id: 1115457, label: 'OT #1115457', asunto: '[STO] Conexión del STO con Port@firma', estado: 'Propuesta', url: 'https://gp/issues/1115457' },
      destino: { id: 3, name: 'Valoración' }, pasos: [{ desde: 'Propuesta', hacia: 'Valoración', verificado: true }], campos: [asig], avisos: [], nota }],
  };
}

function planValidar() {
  const t = (id, tr, asunto) => ({ id, label: `${tr} #${id}`, asunto, estado: 'Ejecutada - Pdte de Validar', url: 'https://gp/issues/' + id });
  const fin = { id: 7, name: 'Final' };
  const paso = (desde, hacia) => [{ desde, hacia, verificado: true }];
  return {
    id: 'demo-validar', titulo: 'Validar trabajo entregado', subtitulo: 'OT #1114210 · [Plataforma Microservicios] MS-Firma: solicitudes de firma desde STO',
    avisos: ['La OT SWF #1114205 está en «En curso»: debe pasarla la SWF a «Resuelta»; después podrás validarla.'],
    cambios: [
      { spec: { opcional: true, dependeDe: [] }, tique: t(1114211, 'Tarea', 'Desarrollo MS-Firma'), destino: fin, pasos: paso('Ejecutada - Pdte de Validar', 'Final'), campos: [], avisos: [] },
      { spec: { opcional: true, dependeDe: [] }, tique: t(1114212, 'Entrega SW', 'MS-Firma v1.3.0'), destino: fin, pasos: paso('Ejecutada - Pdte de Validar', 'Final'), campos: [], avisos: [] },
      { spec: { nota: 'Trabajo validado.', dependeDe: [0, 1] }, tique: t(1114210, 'OT', 'MS-Firma: solicitudes de firma desde STO'), destino: fin, pasos: paso('Ejecutada - Pdte de Validar', 'Final'), avisos: [], nota: 'Trabajo validado.',
        campos: [{ id: 'issue_fixed_version_id', label: 'Versión prevista', tipo: 'select', pedido: true, obligatorio: false, actual: '[Plataforma Microservicios] Pendiente de versionar', valor: '501',
          opciones: [{ value: '500', text: '[Plataforma Microservicios] v1.3.0' }, { value: '501', text: '[Plataforma Microservicios] Pendiente de versionar' }, { value: '502', text: '[COORDINACIÓN] Coordinación 2612' }] }] },
    ],
  };
}

function planDatos(tipo) {
  const swf = { id: 1112990, label: 'OT SWF #1112990', asunto: '[STO] Conexión del STO con Port@firma', estado: 'Pte. Estimación/Análisis', url: 'https://gp/issues/1112990' };
  const fecha = (id, label, actual, valor) => ({ id: 'issue_custom_field_values_' + id, label, tipo: 'fecha', pedido: true, obligatorio: false, actual, valor });
  if (tipo === 'trasladar') return {
    id: 'demo-trasladar', titulo: 'Trasladar estado a la OT SWF', subtitulo: 'OT SWF #1112990 · ' + swf.asunto,
    avisos: ['Las OT están en «En curso»: la OT SWF debería estar en «Pte. Planificación».'],
    cambios: [{ spec: {}, tique: swf, destino: { id: 251, name: 'Pte. Planificación' },
      pasos: [{ desde: 'Pte. Estimación/Análisis', hacia: 'Pte. Aprobación', verificado: true }, { desde: 'Pte. Aprobación', hacia: 'Pte. Planificación', verificado: false }],
      campos: [{ id: 'issue_custom_field_values_1290', label: 'Fecha de aprobación', tipo: 'fecha', obligatorio: true, actual: '', valor: '2026-12-09' }],
      avisos: ['Camino previsto con los estados permitidos de otros tiques del mismo tipo. Al aplicar se comprueba cada paso; si GpSAE no lo permite o pide más datos obligatorios, se para y te lo dice.'] }],
  };
  const t = { ...swf, estado: 'En curso' };
  if (tipo === 'fechas') return {
    id: 'demo-fechas', titulo: 'Copiar fechas fin estimadas a la OT SWF', subtitulo: 'OT SWF #1112990 · ' + swf.asunto,
    avisos: ['Fechas de las OT: inicial 20-12-2026 · actual 10-01-2027 (la mayor de las OT no canceladas).'],
    cambios: [{ spec: {}, tique: t, destino: { id: 19, name: 'En curso' }, pasos: [], avisos: [],
      campos: [fecha(1241, 'Fecha fin estimada (inicial)', '01-12-2026', '2026-12-20'), fecha(1265, 'Fecha fin estimada (actual)', '', '2027-01-10')] }],
  };
  return {
    id: 'demo-hbs', titulo: 'Trasladar HBS e importe a la OT SWF', subtitulo: 'OT SWF #1112990 · ' + swf.asunto,
    avisos: ['Suma de las HBS de sus OT (según sus 2 OT) = 14,50 (OT #1115457: 10,50 · OT #1115460: 4,00).', 'Suma del coste sin IVA de sus OT (según sus 2 OT) = 6043,10 (OT #1115457: 4376,90 · OT #1115460: 1666,20) → «Importe sin IVA» de la OT SWF.'],
    cambios: [{ spec: {}, tique: t, destino: { id: 19, name: 'En curso' }, pasos: [], avisos: [],
      campos: [{ id: 'issue_custom_field_values_1057', label: 'Unidades HBS', tipo: 'numero', pedido: true, obligatorio: false, actual: '3', valor: '14.5' }, { id: 'issue_custom_field_values_1284', label: 'Importe sin IVA', tipo: 'numero', pedido: true, obligatorio: false, actual: '', valor: '6043.1' }] }],
  };
}

const LOTE_DEMO = [
  { id: 1115457, label: 'OT #1115457', asunto: '[STO] Conexión del STO con Port@firma', estado: 'En curso', lote: 'Lote 4', aplicacion: 'STO', version: '[STO] v2.1.0', url: 'https://gp/issues/1115457' },
  { id: 1115470, label: 'Entrega SW #1115470', asunto: 'STO v2.1.0', estado: 'Ejecutada - Pdte de Validar', lote: 'Lote 4', aplicacion: 'STO', version: '[STO] v2.1.0', url: 'https://gp/issues/1115470' },
  { id: 1114210, label: 'OT #1114210', asunto: '[Plataforma Microservicios] MS-Firma: solicitudes de firma desde STO', estado: 'Ejecutada - Pdte de Validar', lote: 'Lote 4', aplicacion: 'Plataforma Microservicios', version: '', url: 'https://gp/issues/1114210' },
  { id: 1109901, label: 'OT #1109901', asunto: 'Firma electrónica en RSCL', estado: 'En curso', lote: 'Lote 3', aplicacion: 'RSCL', version: '[RSCL] v3.0.0', url: 'https://gp/issues/1109901' },
];

function planRelacionar(datos) {
  const con = LOTE_DEMO.find((x) => x.id === datos.con) || LOTE_DEMO[0];
  return {
    id: 'demo-relacionar', titulo: 'Relacionar con un tique de Lote 3/4', subtitulo: 'Tarea #1120001 · Revisión de la firma con Port@firma',
    avisos: [`Se creará la relación «relacionada con» entre la Tarea #1120001 y ${con.label} (${con.lote}, ${con.estado}). Se verá en los dos tiques.`],
    cambios: [{ spec: { relacion: { con: con.id } }, tique: { id: 1120001, label: 'Tarea #1120001', asunto: 'Revisión de la firma con Port@firma', estado: 'En curso', url: 'https://gp/issues/1120001' },
      destino: { id: 5, name: 'En curso' }, pasos: [], campos: [], avisos: [], relacion: { tipo: 'relates', con } }],
  };
}

function planCerrar() {
  const t = (id, tr, asunto, estado) => ({ id, label: `${tr} #${id}`, asunto, estado, url: 'https://gp/issues/' + id });
  const fin = { id: 7, name: 'Final', cerrado: true };
  const nota = 'Cierre del bimestre 0926-1026 para facturación.';
  const pasos = (e) => (e === 'En curso' ? [{ desde: 'En curso', hacia: 'Ejecutada - Pdte de Validar', verificado: true }, { desde: 'Ejecutada - Pdte de Validar', hacia: 'Final', verificado: false }] : [{ desde: e, hacia: 'Final', verificado: true }]);
  const c = (tq, dep) => ({ spec: { opcional: true, nota, notaEditable: false, dependeDe: dep }, tique: tq, destino: fin, pasos: pasos(tq.estado), campos: [], avisos: [], nota });
  return {
    id: 'demo-cerrar', titulo: 'Cerrar bimestre para facturación', subtitulo: '0926-1026',
    avisos: ['Se pasan a «Final» 3 tique(s) de 0926-1026, de abajo arriba. Desmarca los que aún no quieras cerrar (tampoco se cerrará su OT OTEMP). Si GpSAE pide datos obligatorios vacíos, se te pedirán.'],
    cambios: [
      c(t(1101501, 'Tarea', 'Seguimiento entregas STO', 'En curso'), []),
      c(t(1101502, 'Tarea', 'Informe mensual de despliegues', 'Ejecutada - Pdte de Validar'), []),
      c(t(1101500, 'OT OTEMP', 'OT OTEMP Sep - Oct', 'En curso'), [0, 1]),
    ],
  };
}

function planEmpezar() {
  const ver = { id: 'issue_fixed_version_id', label: 'Versión prevista', tipo: 'select', obligatorio: true, actual: '', valor: '31',
    opciones: [{ value: '30', text: '0926-1026' }, { value: '31', text: '1126-1226' }, { value: '32', text: '0127-0227' }] };
  const fecha = { id: 'issue_custom_field_values_41', label: 'Fecha fin estimada', tipo: 'fecha', obligatorio: true, actual: '', valor: '2026-12-31', fechaFinDe: 'issue_fixed_version_id' };
  return {
    id: 'demo-empezar', titulo: 'Pasar a En curso', subtitulo: 'Tarea #1120001 · Revisión de la firma con Port@firma', avisos: [],
    cambios: [{ spec: {}, tique: { id: 1120001, label: 'Tarea #1120001', asunto: 'Revisión de la firma con Port@firma', estado: 'Nueva', url: 'https://gp/issues/1120001' },
      destino: { id: 5, name: 'En curso' }, pasos: [{ desde: 'Nueva', hacia: 'Asignada responsable', verificado: true }, { desde: 'Asignada responsable', hacia: 'En curso', verificado: false }],
      campos: [ver, fecha, { id: 'issue_custom_field_values_1057', label: 'Unidades HBS', tipo: 'numero', obligatorio: true, oculto: true, valor: '0' }],
      avisos: ['Los datos de la acción se guardarán en el último paso.'] }],
  };
}

function planFinalizar() {
  const t = (id, tr, asunto, estado) => ({ id, label: `${tr} #${id}`, asunto, estado, url: 'https://gp/issues/' + id });
  const fin = { id: 7, name: 'Final', cerrado: true };
  return {
    id: 'demo-finalizar', titulo: 'Finalizar', subtitulo: 'OT OTEMP #1120001 · Coordinación Nov - Dic',
    avisos: ['Se pasa por los estados intermedios que pida GpSAE (normalmente «Ejecutada - Pdte de Validar» y después «Final»). Si GpSAE pide datos obligatorios vacíos, se te pedirán.'],
    cambios: [{ spec: { nota: 'Trabajo finalizado.', dependeDe: [] }, tique: t(1120001, 'OT OTEMP', 'Coordinación Nov - Dic', 'En curso'), destino: fin, campos: [], avisos: [], nota: 'Trabajo finalizado.',
      pasos: [{ desde: 'En curso', hacia: 'Ejecutada - Pdte de Validar', verificado: true }, { desde: 'Ejecutada - Pdte de Validar', hacia: 'Final', verificado: false }] }],
  };
}
