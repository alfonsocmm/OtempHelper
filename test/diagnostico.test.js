'use strict';
// Pruebas del paso 0 (diagnóstico) y del lector del formulario de edición, con un GpSAE simulado (sin red).
const test = require('node:test');
const assert = require('node:assert/strict');
const { diagnosticar } = require('../src/main/diagnostico');
const { parseFormulario, tokenCsrf, SesionHtml } = require('../src/main/sesion-html');

const BASE = 'https://gp';
const USER = { id: 7, login: 'op.user', firstname: 'Ana', lastname: 'Pruebas' };
const OT = { id: 100, tracker: { id: 19, name: 'OT' }, status: { id: 5, name: 'Propuesta' } };
const OTSWF = { id: 200, tracker: { id: 218, name: 'OT SWF' }, status: { id: 250, name: 'Pte. Aprobación' } };
const ALLOWED = [{ id: 250, name: 'Pte. Aprobación' }, { id: 251, name: 'Pte. Planificación' }, { id: 249, name: 'Pte. Estimación/Análisis' }];

const LOGIN_HTML = `<html><head><meta name="csrf-token" content="tok&amp;123"></head><body><div id="login-form"><form action="/login" method="post"></form></div></body></html>`;
const conCabecera = (cuerpo) => `<html><body><div id="loggedas">Conectado como <a>op.user</a></div>${cuerpo}</body></html>`;

function formHtml(destino) {
  const oblig = (txt) => `${txt}<span class="required"> *</span>`;
  return conCabecera(`<form id="issue-form"><div id="all_attributes">
    <p><label for="issue_status_id">${oblig('Estado')}</label><select id="issue_status_id" name="issue[status_id]">
      ${ALLOWED.map((s) => `<option value="${s.id}"${s.id === (destino || 250) ? ' selected="selected"' : ''}>${s.name}</option>`).join('')}</select></p>
    <p><label for="issue_assigned_to_id">${oblig('Asignado a')}</label><select id="issue_assigned_to_id" name="issue[assigned_to_id]">
      <option value="">&nbsp;</option><option value="7" selected="selected">&lt;&lt; mí &gt;&gt;</option>
      <optgroup label="Grupos"><option value="900">GPI - SWF (SAE) Demandas</option></optgroup></select></p>
    <p><label for="issue_custom_field_values_1057">${oblig('Unidades HBS')}</label><input id="issue_custom_field_values_1057"></p>
    <p><label for="issue_custom_field_values_1300">${oblig('Responsable OT')}</label><select id="issue_custom_field_values_1300"><option value=""></option><option value="Pérez Ruiz, Laura">Pérez Ruiz, Laura</option></select></p>
    ${destino === 251 ? `<p><label for="issue_custom_field_values_1290">${oblig('Fecha de aprobación')}</label><input></p>` : ''}
    <p><label for="issue_custom_field_values_1241">Fecha fin estimada (inicial)</label><input></p>
  </div></form>`);
}

/** GpSAE simulado: REST (Basic o clave) y web con cookie de sesión. Registra todas las peticiones. */
function crearServidor({ basicOk = true, keyOk = true, conAllowed = true } = {}) {
  const peticiones = [];
  let sesion = false;
  const json = (o, status = 200) => ({ status, ok: status < 400, headers: { get: () => 'application/json' }, json: async () => o, text: async () => JSON.stringify(o) });
  const html = (t, status = 200) => ({ status, ok: status < 400, headers: { get: () => 'text/html' }, text: async () => t });

  const fetchRest = async (url, opts = {}) => {
    const u = new URL(url);
    peticiones.push({ tipo: 'rest', metodo: opts.method || 'GET', ruta: u.pathname });
    const hd = opts.headers || {};
    const auth = hd.Authorization ? basicOk && hd.Authorization === 'Basic ' + Buffer.from('op.user:secreta').toString('base64') : hd['X-Redmine-API-Key'] ? keyOk : false;
    if (!auth) return json({}, 401);
    if (u.pathname === '/users/current.json') return json({ user: USER });
    if (u.pathname === '/issues.json') {
      const tr = u.searchParams.get('v[tracker_id][]');
      return json({ issues: tr === '218' ? [OTSWF] : [OT], total_count: 1 });
    }
    const m = /^\/issues\/(\d+)\.json$/.exec(u.pathname);
    if (m) {
      const i = Number(m[1]) === OT.id ? OT : OTSWF;
      return json({ issue: conAllowed ? { ...i, allowed_statuses: ALLOWED } : i });
    }
    return json({}, 404);
  };

  const fetchHtml = async (url, opts = {}) => {
    const u = new URL(url);
    const metodo = opts.method || 'GET';
    peticiones.push({ tipo: 'html', metodo, ruta: u.pathname, query: u.search, body: opts.body });
    if (u.pathname === '/login' && metodo === 'GET') return html(LOGIN_HTML);
    if (u.pathname === '/login' && metodo === 'POST') {
      const b = new URLSearchParams(opts.body);
      if (b.get('authenticity_token') === 'tok&123' && b.get('username') === 'op.user' && b.get('password') === 'secreta') {
        sesion = true;
        return html(conCabecera('<h2>Mi página</h2>'));
      }
      return html(`${LOGIN_HTML}<div class="flash error" id="flash_error">Usuario o contraseña inválido.</div>`);
    }
    if (!sesion) return html(LOGIN_HTML);
    if (u.pathname === '/my/account') return html(conCabecera(''));
    const m = /^\/issues\/(\d+)\/edit$/.exec(u.pathname);
    if (m) return html(formHtml(Number(u.searchParams.get('issue[status_id]')) || null));
    return html('', 404);
  };
  return { fetchRest, fetchHtml, peticiones };
}

const base = { baseUrl: BASE, user: 'op.user', password: 'secreta', organismos: ['SAE'] };

test('formulario de edición: obligatorios, combos y entidades', () => {
  const f = parseFormulario(formHtml(251));
  assert.deepEqual(f.campos.filter((c) => c.obligatorio).map((c) => c.label), ['Estado', 'Asignado a', 'Unidades HBS', 'Responsable OT', 'Fecha de aprobación']);
  assert.equal(f.campos.find((c) => c.id === 'issue_custom_field_values_1241').obligatorio, false);
  assert.equal(f.estado.value, '251');
  const asig = f.selects.issue_assigned_to_id.opciones;
  assert.equal(asig[1].text, '<< mí >>');
  assert.deepEqual(asig[2], { value: '900', text: 'GPI - SWF (SAE) Demandas', selected: false, grupo: 'Grupos' });
  assert.equal(tokenCsrf(LOGIN_HTML), 'tok&123');
  assert.equal(parseFormulario('<html>sin formulario</html>'), null);
});

test('diagnóstico: basta con usuario y contraseña', async () => {
  const s = crearServidor();
  const r = await diagnosticar({ ...base, fetchRest: s.fetchRest, fetchHtml: s.fetchHtml });
  assert.equal(r.conclusion.rest, 'basic');
  assert.ok(r.conclusion.html && r.conclusion.obligatorios && r.conclusion.allowed);
  assert.match(r.conclusion.texto, /Basta con usuario y contraseña/);
  const form = r.pasos.find((p) => p.id === 'formulario').detalle.join('\n');
  assert.match(form, /nuevos: Fecha de aprobación/);
  assert.match(form, /Coincide con allowed_statuses/);
  assert.match(form, /Responsable OT \(cf_1300\): 1 opciones/);
  // Solo lectura: el único POST es el de /login; nada de PUT/POST sobre tiques
  const escrituras = s.peticiones.filter((p) => p.metodo !== 'GET');
  assert.deepEqual(escrituras.map((p) => p.ruta), ['/login']);
});

test('diagnóstico: la API no acepta Basic pero sí la clave → hacen falta ambas', async () => {
  const s = crearServidor({ basicOk: false });
  const r = await diagnosticar({ ...base, apiKey: 'k', fetchRest: s.fetchRest, fetchHtml: s.fetchHtml });
  assert.equal(r.conclusion.rest, 'apikey');
  // Con un 401 en Basic no se intenta el login web (para no bloquear la cuenta)
  assert.equal(r.pasos.find((p) => p.id === 'login').ok, false);
  assert.ok(!s.peticiones.some((p) => p.tipo === 'html'));
});

test('diagnóstico: contraseña web rechazada y Redmine sin allowed_statuses', async () => {
  const s = crearServidor({ conAllowed: false });
  const r = await diagnosticar({ ...base, password: 'otra', fetchRest: async (u, o) => s.fetchRest(u, { ...o, headers: { ...o.headers, Authorization: 'Basic ' + Buffer.from('op.user:secreta').toString('base64') } }), fetchHtml: s.fetchHtml });
  assert.equal(r.conclusion.allowed, false);
  const login = r.pasos.find((p) => p.id === 'login');
  assert.equal(login.ok, false);
  assert.match(login.detalle[0], /Usuario o contraseña inválido/);
  assert.equal(s.peticiones.filter((p) => p.ruta === '/login' && p.metodo === 'POST').length, 1); // un único intento
});

test('sesión web: vuelve a entrar si la sesión caduca', async () => {
  const s = crearServidor();
  const ses = new SesionHtml({ baseUrl: BASE, user: 'op.user', password: 'secreta', fetchHtml: s.fetchHtml });
  await ses.formulario(200, 251);
  ses.activa = true;
  const s2 = crearServidor(); // servidor nuevo = sesión perdida
  ses.fetch = s2.fetchHtml;
  const f = await ses.formulario(200, 251);
  assert.equal(f.estado.value, '251');
  assert.equal(s2.peticiones.filter((p) => p.ruta === '/login' && p.metodo === 'POST').length, 1);
});
