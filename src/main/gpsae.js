'use strict';
// Cliente de SOLO LECTURA de la API REST de GpSAE (Redmine).
// Autenticación: usuario/contraseña (HTTP Basic, la API lo anuncia con «Basic realm="Redmine API"») o clave de API.
// Lecturas con GET. Desde la Fase 2, escrituras acotadas (actualizarTique, relacionar) con salvaguardas propias;
// solo se llaman desde el motor de acciones tras la confirmación del usuario.

class GpSaeError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function qs(params) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((x) => u.append(k, String(x)));
    else u.append(k, String(v));
  }
  return u.toString();
}

/** Filtros avanzados de Redmine: [[campo, operador, valores?], ...] -> parámetros f[]/op[]/v[]. */
function filters(list, extra = {}) {
  const p = { set_filter: 1, 'f[]': [], ...extra };
  for (const [field, op, values] of list) {
    p['f[]'].push(field);
    p[`op[${field}]`] = op;
    if (values !== undefined) p[`v[${field}][]`] = [].concat(values);
  }
  return p;
}

class GpSae {
  constructor({ baseUrl, user, password, apiKey, fetchImpl }) {
    if (!baseUrl) throw new GpSaeError('Falta la URL de GpSAE', 0);
    this.base = baseUrl.replace(/\/+$/, '');
    this.user = user;
    this.password = password;
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
  }

  headers() {
    const h = { Accept: 'application/json', 'Cache-Control': 'no-cache' };
    if (this.apiKey) h['X-Redmine-API-Key'] = this.apiKey;
    else if (this.user) h.Authorization = 'Basic ' + Buffer.from(`${this.user}:${this.password || ''}`, 'utf8').toString('base64');
    return h;
  }

  async get(path, params) {
    const url = this.base + path + (params ? '?' + qs(params) : '');
    let res;
    try {
      res = await this.fetch(url, { headers: this.headers() });
    } catch (e) {
      throw new GpSaeError(`No se puede conectar con GpSAE (${e.message})`, 0);
    }
    if (res.status === 401) throw new GpSaeError('GpSAE rechaza las credenciales (401). Revisa usuario y contraseña en Configuración.', 401);
    if (res.status === 403) throw new GpSaeError(`Sin permiso en GpSAE para ${path} (403)`, 403);
    if (res.status === 404) throw new GpSaeError(`No existe en GpSAE: ${path} (404)`, 404);
    if (!res.ok) throw new GpSaeError(`Error ${res.status} de GpSAE en ${path}`, res.status);
    const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || 'application/json';
    if (!/json/i.test(ct)) throw new GpSaeError('GpSAE no ha devuelto datos JSON (¿URL incorrecta o redirección a una página de acceso?)', res.status);
    return res.json();
  }

  /** Recorre todas las páginas de un listado. */
  async all(path, params, key, max = 3000) {
    const out = [];
    let offset = 0;
    for (;;) {
      const d = await this.get(path, { ...params, limit: 100, offset });
      const items = d[key] || [];
      out.push(...items);
      offset += items.length;
      if (!items.length || offset >= (d.total_count ?? 0) || out.length >= max) break;
    }
    return out;
  }

  currentUser() {
    return this.get('/users/current.json').then((d) => d.user);
  }

  issues(params) {
    return this.all('/issues.json', params, 'issues');
  }

  /** Tiques por id (cualquier estado), en lotes de 50. */
  async issuesByIds(ids, extra = {}) {
    const uniq = [...new Set(ids.filter(Boolean).map(Number))];
    const out = [];
    for (let i = 0; i < uniq.length; i += 50) {
      out.push(...(await this.all('/issues.json', { issue_id: uniq.slice(i, i + 50).join(','), status_id: '*', ...extra }, 'issues')));
    }
    return out;
  }

  issue(id, include) {
    return this.get(`/issues/${Number(id)}.json`, include ? { include } : undefined).then((d) => d.issue);
  }

  wiki(project, page) {
    return this.get(`/projects/${encodeURIComponent(project)}/wiki/${encodeURIComponent(page)}.json`).then((d) => d.wiki_page);
  }

  issueStatuses() {
    return this.get('/issue_statuses.json').then((d) => d.issue_statuses || []);
  }

  // ------------------------------------------------------------------ escritura (Fase 2)
  // Salvaguardas en el propio cliente: solo se escribe en tiques (PUT) y relaciones (POST) de esta instancia;
  // nunca en tiques de tracker Proyecto (215); y nunca si el tique ha cambiado desde que se preparó el cambio.

  async send(method, path, body) {
    if (!/^\/issues\/\d+(\.json|\/relations\.json)$/.test(path)) throw new GpSaeError(`Escritura no permitida en ${path}`, 0);
    let res;
    try {
      res = await this.fetch(this.base + path, { method, headers: { ...this.headers(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (e) {
      throw new GpSaeError(`No se puede conectar con GpSAE (${e.message})`, 0);
    }
    if (res.status === 422) {
      let errores = [];
      try {
        errores = (await res.json()).errors || [];
      } catch {}
      const err = new GpSaeError(`GpSAE no acepta el cambio: ${errores.join('; ') || 'datos no válidos'}`, 422);
      err.errores = errores;
      throw err;
    }
    if (res.status === 401) throw new GpSaeError('GpSAE rechaza las credenciales (401)', 401);
    if (res.status === 403) throw new GpSaeError(`Sin permiso en GpSAE para modificar ${path} (403)`, 403);
    if (res.status === 404) throw new GpSaeError(`No existe en GpSAE: ${path} (404)`, 404);
    if (res.status === 409) throw new GpSaeError('Otra persona ha modificado el tique a la vez (409)', 409);
    if (!res.ok) throw new GpSaeError(`Error ${res.status} de GpSAE al modificar ${path}`, res.status);
    if (res.status === 204) return null;
    const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
    return /json/i.test(ct) ? res.json() : null;
  }

  /** Comprueba que se puede escribir en el tique y que no ha cambiado desde `esperado` (updated_on). Devuelve el tique leído. */
  async comprobarEscritura(id, esperado) {
    const actual = await this.issue(id);
    if (!actual) throw new GpSaeError(`No existe el tique #${id}`, 404);
    if (actual.tracker && actual.tracker.id === 215) throw new GpSaeError(`El tique #${id} es de tracker Proyecto: la aplicación no lo modifica`, 0);
    if (esperado && actual.updated_on !== esperado) {
      const err = new GpSaeError(`El tique #${id} ha cambiado en GpSAE desde que se preparó el cambio (por ${actual.status ? `estado ${actual.status.name}` : 'otra edición'}). Vuelve a prepararlo.`, 409);
      err.conflicto = true;
      throw err;
    }
    return actual;
  }

  /**
   * Modifica un tique: { status_id, assigned_to_id, fixed_version_id, due_date, custom_fields: [{id, value}], notes, … }.
   * `esperado` = updated_on leído al preparar el cambio (obligatorio salvo para continuar un camino ya iniciado).
   */
  async actualizarTique(id, cambios, { esperado } = {}) {
    await this.comprobarEscritura(id, esperado);
    await this.send('PUT', `/issues/${Number(id)}.json`, { issue: cambios });
    return this.issue(id);
  }

  /** Relación entre tiques (por defecto «relacionada con»). */
  async relacionar(id, conId, tipo = 'relates') {
    // Redmine deja constancia de la relación en los dos tiques: se comprueban ambos
    await this.comprobarEscritura(id);
    await this.comprobarEscritura(conId);
    const d = await this.send('POST', `/issues/${Number(id)}/relations.json`, { relation: { issue_to_id: Number(conId), relation_type: tipo } });
    return d && d.relation;
  }

  issueUrl(id) {
    return `${this.base}/issues/${Number(id)}`;
  }

  wikiUrl(project, page, anchor) {
    return `${this.base}/projects/${encodeURIComponent(project)}/wiki/${encodeURIComponent(page)}${anchor ? '#' + anchor : ''}`;
  }
}

module.exports = { GpSae, GpSaeError, filters, qs };
