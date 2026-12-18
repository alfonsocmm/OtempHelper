'use strict';
// Almacenamiento local: configuración en claro (sin secretos) y secretos cifrados con el llavero del SO (safeStorage).
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  gpsae: { url: 'https://ws148.juntadeandalucia.es/gp-sae', user: '', auth: 'password' },
  saeclic: { url: 'https://ws148.juntadeandalucia.es/dwp', cuentas: [] }, // [{ alias, user }] (contraseña en secretos)
  versiones: { url: 'https://webint.sae.junta-andalucia.es/ags/documentacion/versiones-micros.cgi' },
  aplicaciones: [], // valores del campo «Aplicación» (cf_623) elegidos por el usuario
  personas: [], // [{ id, name }] usuarios de GpSAE cuyos tiques se ven (asignados o creados); vacío = solo yo
  organismos: ['SAE', 'CEETA'],
  bloques: { actuar: true, datos: true, ssl: true, op: true, matriz: true },
  exclusiones: { coordinacion: false, backlog: false }, // OT SWF/OT de Coordinación y de Backlog fuera de los avisos de Lotes
  noAplica: [], // ids de Tareas de op-25 marcadas «No aplica» (sin relación con Lote 3/4)
};

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function merge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v;
  }
  return out;
}

/**
 * Lo que la interfaz puede guardar en la configuración (config:guardar): solo estas claves; el resto se ignora.
 * personas: [{ id, name }] con id numérico de usuario de GpSAE (sin duplicados).
 */
const CONFIG_EDITABLE = ['gpsae', 'saeclic', 'versiones', 'aplicaciones', 'organismos', 'bloques', 'exclusiones', 'personas'];
function limpiarConfig(patch) {
  const limpio = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => CONFIG_EDITABLE.includes(k)));
  if ('personas' in limpio) {
    const vistos = new Set();
    limpio.personas = (Array.isArray(limpio.personas) ? limpio.personas : [])
      .map((p) => ({ id: Number(p && p.id), name: String((p && p.name) || '').slice(0, 200) }))
      .filter((p) => Number.isInteger(p.id) && p.id > 0 && !vistos.has(p.id) && vistos.add(p.id));
  }
  return limpio;
}

function createStore({ dir, safeStorage }) {
  const cfgFile = path.join(dir, 'config.json');
  const secFile = path.join(dir, 'secrets.json');
  const cacheDir = path.join(dir, 'cache');

  function getConfig() {
    return merge(DEFAULTS, readJson(cfgFile, {}));
  }
  function saveConfig(patch) {
    const cfg = merge(getConfig(), patch);
    writeJson(cfgFile, cfg);
    return cfg;
  }

  function encryptionStatus() {
    const available = safeStorage.isEncryptionAvailable();
    let backend = null;
    try {
      backend = safeStorage.getSelectedStorageBackend ? safeStorage.getSelectedStorageBackend() : null;
    } catch {
      backend = null;
    }
    return { available, weak: backend === 'basic_text', backend };
  }

  function setSecret(key, value) {
    const st = encryptionStatus();
    if (!st.available) throw new Error('El sistema no ofrece cifrado seguro (llavero del SO): no se guarda la contraseña.');
    const all = readJson(secFile, {});
    if (value == null || value === '') delete all[key];
    else all[key] = safeStorage.encryptString(String(value)).toString('base64');
    writeJson(secFile, all);
  }
  function getSecret(key) {
    const v = readJson(secFile, {})[key];
    if (!v) return null;
    try {
      return safeStorage.decryptString(Buffer.from(v, 'base64'));
    } catch {
      return null;
    }
  }
  function hasSecret(key) {
    return Boolean(readJson(secFile, {})[key]);
  }

  // Caché de los últimos resultados de cada bloque, para mostrarlos al arrancar.
  function cacheGet(name) {
    return readJson(path.join(cacheDir, name + '.json'), null);
  }
  function cacheSet(name, data) {
    writeJson(path.join(cacheDir, name + '.json'), data);
  }

  return { getConfig, saveConfig, setSecret, getSecret, hasSecret, encryptionStatus, cacheGet, cacheSet };
}

module.exports = { createStore, DEFAULTS, limpiarConfig, CONFIG_EDITABLE };
