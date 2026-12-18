'use strict';
// Redmine simulado a nivel HTTP (API REST con Basic + web con sesión y formulario de edición) para probar
// el motor de acciones de la Fase 2 con el cliente y el lector reales. Simula: workflow por tracker,
// obligatorios por estado, campos no editables por estado (que Redmine ignora en silencio), hijos abiertos
// que impiden cerrar, updated_on y 422 con «X no puede estar en blanco». Registra todas las escrituras.

const USUARIO = { id: 7, login: 'op.user', firstname: 'Ana', lastname: 'Pruebas' };
const BASIC = 'Basic ' + Buffer.from('op.user:secreta').toString('base64');
const ASIGNABLES = [['7', 'Ana Pruebas'], ['8', 'Luis Prueba'], ['900', 'GPI - SWF (SAE) Demandas']];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function crearRedmine({ estados, issues, workflow, campos = {}, requeridos = {}, noEditables = {}, ignorados = {}, proyectos = {}, relaciones = [], versiones = [] }) {
  const st = new Map(estados.map((s) => [s.id, s]));
  const byId = new Map(issues.map((i) => [i.id, { cf: {}, assigned_to_id: null, parent_id: null, fixed_version_id: null, ...i }]));
  const nombreVersion = (id) => (versiones.find(([v]) => String(v) === String(id)) || [null, `Versión ${id}`])[1];
  const escrituras = [];
  const peticiones = [];
  let reloj = Date.parse('2026-12-09T08:00:00Z');
  for (const i of byId.values()) i.updated_on = new Date((reloj += 1000)).toISOString();
  let sesion = false;

  const hijosAbiertos = (id) => [...byId.values()].filter((x) => x.parent_id === id && !st.get(x.status_id).is_closed);
  function permitidos(i) {
    const desde = ((workflow[i.tracker.id] || {})[i.status_id] || []).map((x) => st.get(x));
    const lista = [st.get(i.status_id), ...desde.filter((s) => s.id !== i.status_id)];
    return hijosAbiertos(i.id).length ? lista.filter((s) => !s.is_closed || s.id === i.status_id) : lista;
  }
  const req = (i, sId) => ((requeridos[i.tracker.id] || {})[sId] || []);
  const noEd = (i, sId) => ((noEditables[i.tracker.id] || {})[sId] || []);
  const nombreUsuario = (id) => (ASIGNABLES.find(([v]) => v === String(id)) || [null, `Usuario ${id}`])[1];

  function json(i, allowed) {
    const o = {
      id: i.id, subject: i.subject, tracker: i.tracker, project: { id: i.project_id || 1, name: 'P' }, description: i.description || '',
      status: { id: i.status_id, name: st.get(i.status_id).name, is_closed: Boolean(st.get(i.status_id).is_closed) },
      assigned_to: i.assigned_to_id ? { id: Number(i.assigned_to_id), name: nombreUsuario(i.assigned_to_id) } : undefined,
      parent: i.parent_id ? { id: i.parent_id } : undefined,
      fixed_version: i.fixed_version_id ? { id: Number(i.fixed_version_id), name: nombreVersion(i.fixed_version_id) } : undefined,
      custom_fields: Object.entries(campos).map(([id, c]) => ({ id: Number(id), name: c.label, value: i.cf[id] ?? '' })),
      updated_on: i.updated_on,
    };
    o.relations = relaciones.filter((r) => r.issue_id === i.id || r.issue_to_id === i.id);
    if (allowed) o.allowed_statuses = permitidos(i).map((s) => ({ id: s.id, name: s.name, is_closed: Boolean(s.is_closed) }));
    return o;
  }

  function formulario(i, destino) {
    const ok = destino && permitidos(i).some((s) => s.id === destino);
    const sId = ok ? destino : i.status_id;
    const r = new Set(req(i, sId));
    const ne = new Set(noEd(i, sId));
    const lbl = (forId, txt, oblig) => `<label for="${forId}">${esc(txt)}${oblig ? '<span class="required"> *</span>' : ''}</label>`;
    let h = '<form id="issue-form"><div id="all_attributes">';
    h += `<p>${lbl('issue_status_id', 'Estado', true)}<select id="issue_status_id" name="issue[status_id]">${permitidos(i).map((s) => `<option value="${s.id}"${s.id === sId ? ' selected="selected"' : ''}>${esc(s.name)}</option>`).join('')}</select></p>`;
    if (!ne.has('assigned_to_id')) {
      const ops = [['', ''], ['7', '<< yo mismo >>'], ...ASIGNABLES].map(([v, t]) => `<option value="${v}"${v !== '' && String(i.assigned_to_id) === v ? ' selected="selected"' : ''}>${esc(t)}</option>`).join('');
      h += `<p>${lbl('issue_assigned_to_id', 'Asignado a', r.has('assigned_to_id'))}<select id="issue_assigned_to_id" name="issue[assigned_to_id]">${ops}</select></p>`;
    }
    if (versiones.length && !ne.has('fixed_version_id')) {
      const ops = [['', ''], ...versiones].map(([v, t]) => `<option value="${v}"${v !== '' && String(i.fixed_version_id) === String(v) ? ' selected="selected"' : ''}>${esc(t)}</option>`).join('');
      h += `<p>${lbl('issue_fixed_version_id', 'Versión prevista', r.has('fixed_version_id'))}<select id="issue_fixed_version_id" name="issue[fixed_version_id]">${ops}</select></p>`;
    }
    for (const [id, c] of Object.entries(campos)) {
      const key = `cf_${id}`;
      const fid = `issue_custom_field_values_${id}`;
      if (ne.has(key)) { h += `<p><span>${esc(c.label)}: ${esc(i.cf[id] ?? '')}</span></p>`; continue; }
      const v = i.cf[id] ?? '';
      let ctl;
      if (c.tipo === 'select') ctl = `<select id="${fid}" name="issue[custom_field_values][${id}]"><option value=""></option>${c.opciones.map(([ov, ot]) => `<option value="${esc(ov)}"${String(v) === ov ? ' selected="selected"' : ''}>${esc(ot)}</option>`).join('')}</select>`;
      else ctl = `<input type="${c.tipo === 'fecha' ? 'date' : 'text'}"${c.tipo === 'numero' ? ' class="float_cf"' : ''} id="${fid}" name="issue[custom_field_values][${id}]" value="${esc(v)}">`;
      h += `<p>${lbl(fid, c.label, r.has(key))}${ctl}</p>`;
    }
    return `<html><body><div id="loggedas">Conectado como op.user</div>${h}</div></form></body></html>`;
  }

  const resp = (status, body, ct = 'application/json') => ({
    status, ok: status < 400, headers: { get: () => ct },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  });

  async function fetchRest(url, opts = {}) {
    const u = new URL(url);
    const metodo = opts.method || 'GET';
    peticiones.push({ metodo, ruta: u.pathname + u.search });
    if ((opts.headers || {}).Authorization !== BASIC) return resp(401, {});
    if (u.pathname === '/users/current.json') return resp(200, { user: USUARIO });
    if (u.pathname === '/issue_statuses.json') return resp(200, { issue_statuses: estados.map((s) => ({ id: s.id, name: s.name, is_closed: Boolean(s.is_closed) })) });
    const proy = /^\/projects\/([^/]+)\.json$/.exec(u.pathname);
    if (proy) return (proyectos || {})[proy[1]] ? resp(200, { project: { id: proyectos[proy[1]], identifier: proy[1] } }) : resp(404, {});
    if (u.pathname === '/issues.json') {
      let l = [...byId.values()];
      const pid = u.searchParams.get('project_id');
      if (pid) l = l.filter((x) => (x.project_id || 1) === (proyectos[pid] ?? Number(pid)));
      const sub = u.searchParams.get('subject');
      if (sub && sub.startsWith('~')) l = l.filter((x) => x.subject.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(sub.slice(1).toLowerCase()));
      if (u.searchParams.get('parent_id')) l = l.filter((x) => x.parent_id === Number(u.searchParams.get('parent_id')));
      const sp = u.searchParams.get('status_id');
      if (sp === 'o') l = l.filter((x) => !st.get(x.status_id).is_closed);
      else if (sp && sp !== '*') l = l.filter((x) => x.status_id === Number(sp));
      if (u.searchParams.get('tracker_id')) l = l.filter((x) => x.tracker.id === Number(u.searchParams.get('tracker_id')));
      l = l.slice(0, Number(u.searchParams.get('limit')) || 100);
      return resp(200, { issues: l.map((x) => json(x)), total_count: l.length });
    }
    const m = /^\/issues\/(\d+)\.json$/.exec(u.pathname);
    if (m) {
      const i = byId.get(Number(m[1]));
      if (!i) return resp(404, {});
      if (metodo === 'GET') return resp(200, { issue: json(i, (u.searchParams.get('include') || '').includes('allowed_statuses')) });
      if (metodo === 'PUT') {
        const b = JSON.parse(opts.body).issue;
        escrituras.push({ id: i.id, ...b });
        const nuevoEstado = b.status_id != null ? Number(b.status_id) : i.status_id;
        if (!permitidos(i).some((s) => s.id === nuevoEstado)) return resp(422, { errors: ['Estado no es válido'] });
        // Lo no editable para el rol se ignora en silencio (como Redmine); «ignorados» simula lo mismo aunque el formulario lo muestre
        const ne = new Set([...noEd(i, nuevoEstado), ...((ignorados[i.tracker.id] || {})[nuevoEstado] || [])]);
        const cf = { ...i.cf };
        for (const c of b.custom_fields || []) if (!ne.has(`cf_${c.id}`)) cf[c.id] = c.value;
        const asig = 'assigned_to_id' in b && !ne.has('assigned_to_id') ? b.assigned_to_id : i.assigned_to_id;
        const ver = 'fixed_version_id' in b && !ne.has('fixed_version_id') ? b.fixed_version_id : i.fixed_version_id;
        const errores = [];
        for (const k of req(i, nuevoEstado)) {
          const v = k === 'assigned_to_id' ? asig : k === 'fixed_version_id' ? ver : cf[k.slice(3)];
          if (v == null || v === '') errores.push(`${k === 'assigned_to_id' ? 'Asignado a' : k === 'fixed_version_id' ? 'Versión prevista' : campos[k.slice(3)].label} no puede estar en blanco`);
        }
        if (errores.length) return resp(422, { errors: errores });
        Object.assign(i, { status_id: nuevoEstado, cf, assigned_to_id: asig, fixed_version_id: ver, updated_on: new Date((reloj += 60000)).toISOString() });
        if (b.notes) (i.notas = i.notas || []).push(b.notes);
        // Como Redmine: al cambiar el estado de un hijo se recalcula el padre (% realizado…) y cambia su updated_on
        if (b.status_id != null && i.parent_id && byId.has(i.parent_id)) byId.get(i.parent_id).updated_on = new Date((reloj += 60000)).toISOString();
        return resp(204, '');
      }
      return resp(405, {});
    }
    const rel = /^\/issues\/(\d+)\/relations\.json$/.exec(u.pathname);
    if (rel && metodo === 'POST') {
      const b = JSON.parse(opts.body).relation;
      escrituras.push({ id: Number(rel[1]), relacion: b });
      relaciones.push({ id: relaciones.length + 1, issue_id: Number(rel[1]), issue_to_id: Number(b.issue_to_id), relation_type: b.relation_type });
      for (const x of [Number(rel[1]), Number(b.issue_to_id)]) if (byId.has(x)) byId.get(x).updated_on = new Date((reloj += 60000)).toISOString();
      return resp(201, { relation: { id: 1, issue_id: Number(rel[1]), ...b } });
    }
    return resp(404, {});
  }

  async function fetchHtml(url, opts = {}) {
    const u = new URL(url);
    const metodo = opts.method || 'GET';
    peticiones.push({ metodo, ruta: u.pathname + u.search, web: true });
    const html = (t, s = 200) => resp(s, t, 'text/html');
    if (u.pathname === '/login' && metodo === 'GET') return html('<html><head><meta name="csrf-token" content="tok"></head><body><div id="login-form"></div></body></html>');
    if (u.pathname === '/login' && metodo === 'POST') {
      const b = new URLSearchParams(opts.body);
      sesion = b.get('authenticity_token') === 'tok' && b.get('username') === 'op.user' && b.get('password') === 'secreta';
      return html(sesion ? '<div id="loggedas"></div>' : '<div id="login-form"></div><div id="flash_error">Usuario o contraseña inválido.</div>');
    }
    if (!sesion) return html('<div id="login-form"></div>');
    const m = /^\/issues\/(\d+)\/edit$/.exec(u.pathname);
    if (m && byId.has(Number(m[1]))) return html(formulario(byId.get(Number(m[1])), Number(u.searchParams.get('issue[status_id]')) || null));
    return html('', 404);
  }

  /** Simula que otra persona modifica el tique. */
  function tocar(id, cambios = {}) {
    Object.assign(byId.get(id), cambios, { updated_on: new Date((reloj += 60000)).toISOString() });
  }

  return { fetchRest, fetchHtml, escrituras, peticiones, issue: (id) => byId.get(id), tocar, workflow };
}

module.exports = { crearRedmine, USUARIO };
