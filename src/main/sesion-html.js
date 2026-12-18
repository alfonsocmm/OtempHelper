'use strict';
// Sesión HTML de GpSAE (Redmine) para LEER el formulario de edición de un tique:
// campos obligatorios del estado destino y valores de los combos, que la API REST no expone.
// Solo hace GET de páginas y el POST de /login (iniciar sesión); nunca envía formularios de tiques.
//
// fetchHtml debe conservar las cookies entre llamadas (en Electron: session.fetch con credentials 'include').

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodificar(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+|#39);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTIDADES[e.toLowerCase()] ?? m;
  });
}

const texto = (html) => decodificar(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function atributo(attrs, nombre) {
  const m = new RegExp(`\\b${nombre}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(attrs || '');
  return m ? decodificar(m[2] ?? m[3]) : null;
}

/** Token CSRF de una página de Redmine (meta csrf-token o campo authenticity_token). */
function tokenCsrf(html) {
  const meta = /<meta\b[^>]*name="csrf-token"[^>]*>/i.exec(html || '');
  if (meta) return atributo(meta[0], 'content');
  const inp = /<input\b[^>]*name="authenticity_token"[^>]*>/i.exec(html || '');
  return inp ? atributo(inp[0], 'value') : null;
}

const conSesion = (html) => /id="loggedas"/i.test(html || '');
const esPaginaLogin = (html) => /id="login-form"/i.test(html || '');
function errorFlash(html) {
  const m = /<div\b[^>]*id="flash_error"[^>]*>([\s\S]*?)<\/div>/i.exec(html || '');
  return m ? texto(m[1]) : null;
}

/** Recorta el bloque de atributos del formulario de edición (#all_attributes hasta el final del formulario). */
function bloqueAtributos(html) {
  const i = (html || '').search(/id="all_attributes"/i);
  if (i < 0) return null;
  const resto = html.slice(i);
  const fin = resto.search(/<\/form>/i);
  return fin < 0 ? resto : resto.slice(0, fin);
}

/** Opciones de un <select> (incluidas las de <optgroup>). */
function opciones(inner) {
  const out = [];
  const re = /<optgroup\b([^>]*)>([\s\S]*?)<\/optgroup>|<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
  let m;
  while ((m = re.exec(inner))) {
    if (m[1] !== undefined) {
      const grupo = atributo(m[1], 'label');
      for (const o of opciones(m[2])) out.push({ ...o, grupo });
    } else {
      out.push({ value: atributo(m[3], 'value') ?? texto(m[4]), text: texto(m[4]), selected: /\bselected\b/i.test(m[3]) });
    }
  }
  return out;
}

/** Quita las opciones duplicadas por valor (p. ej. «<< yo mismo >>» y el propio nombre): se queda la que tiene nombre. */
function sinDuplicados(ops) {
  const porValor = new Map();
  for (const o of ops) {
    const prev = porValor.get(o.value);
    if (!prev || (/^<</.test(prev.text) && !/^<</.test(o.text))) porValor.set(o.value, { ...o, selected: o.selected || (prev && prev.selected) || false });
  }
  return [...porValor.values()];
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Control (input/select/textarea) con ese id y su valor actual. */
function control(bloque, id) {
  const reSel = new RegExp(`<select\\b([^>]*\\bid="${escRe(id)}"[^>]*)>([\\s\\S]*?)<\\/select>`, 'i');
  let m = reSel.exec(bloque);
  if (m) {
    const ops = sinDuplicados(opciones(m[2]));
    const multiple = /\bmultiple\b/i.test(m[1]);
    const sel = ops.filter((o) => o.selected && o.value !== '').map((o) => o.value);
    return { tipo: 'select', name: atributo(m[1], 'name'), multiple, opciones: ops, valor: multiple ? sel : sel[0] || '' };
  }
  m = new RegExp(`<textarea\\b([^>]*\\bid="${escRe(id)}"[^>]*)>([\\s\\S]*?)<\\/textarea>`, 'i').exec(bloque);
  if (m) return { tipo: 'textarea', name: atributo(m[1], 'name'), valor: decodificar(m[2]).replace(/^\n/, '') };
  m = new RegExp(`<input\\b([^>]*\\bid="${escRe(id)}"[^>]*)>`, 'i').exec(bloque);
  if (m) {
    const type = (atributo(m[1], 'type') || 'text').toLowerCase();
    if (type === 'checkbox') return { tipo: 'checkbox', name: atributo(m[1], 'name'), valor: /\bchecked\b/i.test(m[1]) ? atributo(m[1], 'value') || '1' : '' };
    // Redmine marca los campos personalizados numéricos con la clase float_cf / int_cf
    const numero = /\b(float|int)_cf\b/.test(atributo(m[1], 'class') || '');
    return { tipo: type === 'date' ? 'fecha' : numero ? 'numero' : 'texto', name: atributo(m[1], 'name'), valor: atributo(m[1], 'value') || '' };
  }
  return null;
}

/**
 * Analiza el formulario de edición de un tique.
 * Devuelve { campos: [{ id, label, obligatorio, tipo, valor, opciones?, multiple? }], selects: { id: { name, opciones } }, estado }.
 * id = atributo «for» de la etiqueta (issue_status_id, issue_assigned_to_id, issue_custom_field_values_1057…).
 * Los campos no editables en el estado del formulario no tienen etiqueta con «for» y no aparecen.
 */
function parseFormulario(html) {
  const bloque = bloqueAtributos(html);
  if (!bloque) return null;
  const campos = [];
  const reL = /<label\b([^>]*)>([\s\S]*?)<\/label>/gi;
  let m;
  while ((m = reL.exec(bloque))) {
    const id = atributo(m[1], 'for');
    if (!id) continue;
    const obligatorio = /class="required"/i.test(m[2]);
    const label = texto(m[2].replace(/<span\b[^>]*class="required"[^>]*>[\s\S]*?<\/span>/gi, '')).replace(/\s*\*$/, '');
    const c = control(bloque, id);
    campos.push({ id, label, obligatorio, ...(c ? { tipo: c.tipo, valor: c.valor, ...(c.opciones ? { opciones: c.opciones, multiple: c.multiple } : {}) } : { tipo: null, valor: null }) });
  }
  const selects = {};
  const reS = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
  while ((m = reS.exec(bloque))) {
    const id = atributo(m[1], 'id');
    if (id) selects[id] = { name: atributo(m[1], 'name'), opciones: sinDuplicados(opciones(m[2])) };
  }
  const st = selects.issue_status_id;
  const estado = st ? st.opciones.find((o) => o.selected) || null : null;
  return { campos, selects, estado };
}

const vacio = (v) => v == null || v === '' || (Array.isArray(v) && !v.length);

/** id del formulario → parámetro de la API REST: { clave: 'status_id' } o { cf: 1057 }. */
function campoApi(id) {
  const m = /^issue_custom_field_values_(\d+)$/.exec(id || '');
  if (m) return { cf: Number(m[1]) };
  const k = /^issue_(\w+)$/.exec(id || '');
  return k ? { clave: k[1] } : null;
}

class SesionHtmlError extends Error {}

class SesionHtml {
  constructor({ baseUrl, user, password, fetchHtml }) {
    this.base = String(baseUrl || '').replace(/\/+$/, '');
    this.user = user;
    this.password = password;
    this.fetch = fetchHtml;
    this.activa = false;
  }

  async pagina(path, init) {
    let res;
    try {
      res = await this.fetch(this.base + path, { headers: { Accept: 'text/html' }, ...init });
    } catch (e) {
      throw new SesionHtmlError(`No se puede conectar con GpSAE (${e.message})`);
    }
    return { status: res.status, html: await res.text() };
  }

  /** Inicia sesión con el formulario de Redmine. Un único intento (para no bloquear la cuenta por reintentos). */
  async iniciar() {
    if (!this.user || !this.password) throw new SesionHtmlError('Faltan el usuario o la contraseña de GpSAE');
    const login = await this.pagina('/login');
    if (conSesion(login.html)) return (this.activa = true);
    if (!esPaginaLogin(login.html)) throw new SesionHtmlError(`La página /login de GpSAE no tiene el formulario de acceso de Redmine (HTTP ${login.status}); ¿acceso por SSO o URL incorrecta?`);
    const token = tokenCsrf(login.html);
    if (!token) throw new SesionHtmlError('No se encuentra el token de seguridad (CSRF) en la página de acceso');
    const body = new URLSearchParams({ utf8: '✓', authenticity_token: token, username: this.user, password: this.password, login: 'Iniciar sesión' });
    const r = await this.pagina('/login', { method: 'POST', headers: { Accept: 'text/html', 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString() });
    if (conSesion(r.html)) return (this.activa = true);
    // Algunas versiones redirigen a una página sin la cabecera completa: comprobar con «Mi cuenta»
    const cuenta = await this.pagina('/my/account');
    if (conSesion(cuenta.html)) return (this.activa = true);
    this.activa = false;
    throw new SesionHtmlError(`GpSAE no ha aceptado el inicio de sesión${errorFlash(r.html) ? `: «${errorFlash(r.html)}»` : ''}`);
  }

  /** Formulario de edición del tique, recalculado para el estado destino si se indica. Solo lectura. */
  async formulario(id, estadoDestino) {
    if (!this.activa) await this.iniciar();
    const q = estadoDestino ? `?issue%5Bstatus_id%5D=${Number(estadoDestino)}` : '';
    let p = await this.pagina(`/issues/${Number(id)}/edit${q}`);
    if (esPaginaLogin(p.html) || !conSesion(p.html)) {
      // La sesión ha caducado: se vuelve a entrar una vez
      this.activa = false;
      await this.iniciar();
      p = await this.pagina(`/issues/${Number(id)}/edit${q}`);
    }
    if (p.status === 403) throw new SesionHtmlError(`Sin permiso para editar el tique #${id} (403)`);
    if (p.status === 404) throw new SesionHtmlError(`No existe el tique #${id} (404)`);
    const f = parseFormulario(p.html);
    if (!f) throw new SesionHtmlError(`La página de edición del tique #${id} no tiene el formulario esperado (HTTP ${p.status})`);
    return f;
  }
}

module.exports = { SesionHtml, SesionHtmlError, parseFormulario, campoApi, vacio, tokenCsrf, conSesion, esPaginaLogin, errorFlash, decodificar };
