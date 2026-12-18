'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { compararVersiones, elegirDescarga, buscarActualizacion } = require('../src/main/actualizaciones');

test('comparar versiones', () => {
  assert.equal(compararVersiones('0.10.0', '0.9.9'), 1);
  assert.equal(compararVersiones('v0.2.0', '0.2'), 0);
  assert.equal(compararVersiones('1.2.0-rc.1', '1.2.0'), -1);
  assert.equal(compararVersiones('0.1.0', '0.1.1'), -1);
});

const REL = {
  tag_name: 'v0.2.0', name: 'OTEMP Helper 0.2.0', body: 'Novedades', html_url: 'https://github.com/o/r/releases/tag/v0.2.0',
  assets: [
    { name: 'OTEMP-Helper-0.2.0-win-x64.zip', browser_download_url: 'https://github.com/o/r/w.zip' },
    { name: 'OTEMP-Helper-0.2.0-mac-arm64.zip', browser_download_url: 'https://github.com/o/r/ma.zip' },
    { name: 'OTEMP-Helper-0.2.0-mac-x64.zip', browser_download_url: 'https://github.com/o/r/mx.zip' },
    { name: 'latest.yml', browser_download_url: 'https://github.com/o/r/latest.yml' },
  ],
};

test('elegir el paquete de la plataforma', () => {
  assert.equal(elegirDescarga(REL, 'darwin', 'x64'), 'https://github.com/o/r/mx.zip');
  assert.equal(elegirDescarga(REL, 'win32', 'x64'), 'https://github.com/o/r/w.zip');
  assert.equal(elegirDescarga(REL, 'linux', 'x64'), REL.html_url);
  const unico = { ...REL, assets: [{ name: 'otemp-helper-0.2.0.zip', browser_download_url: 'https://github.com/o/r/z.zip' }] };
  assert.equal(elegirDescarga(unico, 'linux', 'x64'), 'https://github.com/o/r/z.zip');
});

const fetchDe = (cuerpo, ok = true) => async (url) => {
  assert.equal(url, 'https://api.github.com/repos/o/r/releases/latest');
  return { ok, json: async () => cuerpo };
};

test('buscar actualización', async () => {
  const n = await buscarActualizacion({ fetchImpl: fetchDe(REL), repo: 'o/r', versionActual: '0.1.0', plataforma: 'darwin', arch: 'arm64' });
  assert.equal(n.version, '0.2.0');
  assert.equal(n.descarga, 'https://github.com/o/r/ma.zip');
  assert.equal(await buscarActualizacion({ fetchImpl: fetchDe(REL), repo: 'o/r', versionActual: '0.2.0' }), null);
  assert.equal(await buscarActualizacion({ fetchImpl: fetchDe(REL, false), repo: 'o/r', versionActual: '0.1.0' }), null);
  assert.equal(await buscarActualizacion({ fetchImpl: async () => { throw new Error('sin red'); }, repo: 'o/r', versionActual: '0.1.0' }), null);
  assert.equal(await buscarActualizacion({ fetchImpl: fetchDe(REL), repo: '', versionActual: '0.1.0' }), null);
});
