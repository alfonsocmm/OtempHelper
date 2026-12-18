'use strict';
// Script interno de versiones desplegadas (solo red interna). Solo lectura.
// Formulario: casillas micro=<MS-…>/front=<Frontal>; consulta: ?action=query&micro=…&front=…&keycloak=1&appsae=1&env=Integracion&env=Preproduccion&env=Produccion
// Respuesta: tablas con columnas Integración | Preproducción | Producción; celdas <div class="version">1.3.0</div><div class="commit">2ad4e86</div>.
const { qs } = require('./gpsae');
const { claveComponente } = require('./bandeja/matriz');

const strip = (s) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Nombres disponibles en el formulario (inputs name=micro|front). */
function parseFormulario(html) {
  const out = { micro: [], front: [] };
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const name = (/\bname=["']?([^"'\s>]+)/i.exec(tag) || [])[1];
    const value = (/\bvalue=["']([^"']*)["']/i.exec(tag) || [])[1];
    if ((name === 'micro' || name === 'front') && value) out[name].push(value);
  }
  out.micro = [...new Set(out.micro)];
  out.front = [...new Set(out.front)];
  return out;
}

/** Tablas de resultados -> Map(claveComponente -> { nombre, int, pre, pro }). */
function parseResultado(html) {
  const mapa = new Map();
  for (const t of html.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    let cols = null;
    for (const tr of t[0].matchAll(/<tr\b[\s\S]*?<\/tr>/gi)) {
      const celdas = [...tr[0].matchAll(/<(t[hd])\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) => ({ th: c[1].toLowerCase() === 'th', html: c[2] }));
      if (!celdas.length) continue;
      if (celdas.every((c) => c.th)) {
        const txt = celdas.map((c) => strip(c.html).toLowerCase());
        cols = { int: txt.findIndex((x) => x.startsWith('integra')), pre: txt.findIndex((x) => x.startsWith('preprod')), pro: txt.findIndex((x) => x.startsWith('produc')) };
        continue;
      }
      if (!cols) continue;
      const nombre = strip(celdas[0].html);
      if (!nombre) continue;
      const entorno = (i) => {
        if (i < 0 || !celdas[i]) return null;
        const v = /class=["']version["'][^>]*>([^<]*)</i.exec(celdas[i].html);
        const c = /class=["']commit["'][^>]*>([^<]*)</i.exec(celdas[i].html);
        return v && v[1].trim() ? { version: v[1].trim(), commit: c ? c[1].trim() : null } : null;
      };
      const dato = { nombre, int: entorno(cols.int), pre: entorno(cols.pre), pro: entorno(cols.pro) };
      // Los frontales vienen como «Alta Empresas altaempresas» (nombre + identificador): se registran las dos formas.
      const partes = nombre.split(' ');
      const claves = [nombre, partes.length > 1 ? partes.slice(0, -1).join(' ') : null, partes.length > 1 ? partes[partes.length - 1] : null];
      for (const c of claves) if (c && !mapa.has(claveComponente(c))) mapa.set(claveComponente(c), dato);
    }
  }
  return mapa;
}

// La consulta completa tarda unos 20 s (el script pregunta en vivo a cada entorno).
async function leerVersiones(fetchImpl, baseUrl, timeoutMs = 90000) {
  const get = async (url) => {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { signal: ctl.signal });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } finally {
      clearTimeout(t);
    }
  };
  const form = parseFormulario(await get(baseUrl));
  const params = { action: 'query', micro: form.micro, front: form.front, keycloak: 1, appsae: 1, env: ['Integracion', 'Preproduccion', 'Produccion'] };
  return parseResultado(await get(baseUrl + '?' + qs(params)));
}

module.exports = { leerVersiones, parseFormulario, parseResultado };
