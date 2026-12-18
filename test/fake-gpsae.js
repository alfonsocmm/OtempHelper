'use strict';
// GpSAE simulado en memoria para probar las reglas sin red.

function crearFake(issues, { proyectos = {}, wikis = {} } = {}) {
  const byId = new Map(issues.map((i) => [i.id, i]));
  const abierto = (i) => !i.status.is_closed;
  const llamadas = [];

  function filtrar(p) {
    let r = issues;
    const status = p.status_id || (p['op[status_id]'] === '*' ? '*' : p['op[status_id]'] === 'o' ? 'o' : 'o');
    if (status === 'o') r = r.filter(abierto);
    if (p.project_id) r = r.filter((i) => i._proj === p.project_id);
    const tracker = p.tracker_id || (p['v[tracker_id][]'] && Number(p['v[tracker_id][]'][0]));
    if (tracker) r = r.filter((i) => i.tracker.id === Number(tracker));
    if (p.parent_id) r = r.filter((i) => i.parent && i.parent.id === Number(p.parent_id));
    if (p.assigned_to_id === 'me') r = r.filter((i) => i.assigned_to && i.assigned_to.id === 1);
    for (const [campo, prop] of [['assigned_to_id', 'assigned_to'], ['author_id', 'author']]) {
      const v = p[`v[${campo}][]`];
      if (!v) continue;
      const ids = [].concat(v).map((x) => (x === 'me' ? 1 : Number(x)));
      r = r.filter((i) => i[prop] && ids.includes(i[prop].id));
    }
    if (p.issue_id) {
      const ids = String(p.issue_id).split(',').map(Number);
      r = issues.filter((i) => ids.includes(i.id));
    }
    for (const [k, v] of Object.entries(p)) {
      const m = /^v\[cf_(\d+)\]\[\]$/.exec(k);
      if (m) r = r.filter((i) => (i.custom_fields || []).some((c) => c.id === Number(m[1]) && [].concat(v).includes(c.value)));
    }
    return r;
  }

  return {
    llamadas,
    issueUrl: (id) => `https://gp/issues/${id}`,
    wikiUrl: (p, pg, a) => `https://gp/projects/${p}/wiki/${pg}${a ? '#' + a : ''}`,
    async issues(p) { llamadas.push(['issues', p]); return filtrar(p); },
    async issuesByIds(ids) { return [...new Set(ids.filter(Boolean))].map((id) => byId.get(Number(id))).filter(Boolean); },
    async issue(id) { return byId.get(Number(id)); },
    async get(path) {
      const m = /^\/projects\/([^/]+)\.json$/.exec(path);
      if (m && proyectos[m[1]]) return { project: { id: proyectos[m[1]], identifier: m[1] } };
      throw new Error('no simulado: ' + path);
    },
    async wiki(p, pg) { return { text: wikis[pg], version: 1 }; },
  };
}

const st = (name, closed = false) => ({ id: 0, name, is_closed: closed });
const cfs = (o) => Object.entries(o).map(([id, value]) => ({ id: Number(id), value }));

module.exports = { crearFake, st, cfs };
