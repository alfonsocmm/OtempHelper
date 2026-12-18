'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('otemp', {
  config: () => ipcRenderer.invoke('config:obtener'),
  guardarConfig: (patch) => ipcRenderer.invoke('config:guardar', patch),
  guardarSecreto: (clave, valor) => ipcRenderer.invoke('secreto:guardar', { clave, valor }),
  probarGpsae: () => ipcRenderer.invoke('gpsae:probar'),
  diagnostico: () => ipcRenderer.invoke('gpsae:diagnostico'),
  prepararAccion: (tipo, datos) => ipcRenderer.invoke('accion:preparar', { tipo, datos }),
  buscarLote: (criterios) => ipcRenderer.invoke('lote:buscar', criterios),
  sugerenciasLote: (bloque, key) => ipcRenderer.invoke('lote:sugerencias', { bloque, key }),
  aplicarAccion: (planId, valores, notas, omitir) => ipcRenderer.invoke('accion:aplicar', { planId, valores, notas, omitir }),
  descartarAccion: (planId) => ipcRenderer.invoke('accion:descartar', planId),
  cargarApps: () => ipcRenderer.invoke('apps:cargar'),
  cargarPersonas: () => ipcRenderer.invoke('personas:cargar'),
  exclusionesCoinciden: () => ipcRenderer.invoke('exclusiones:coinciden'),
  cache: (bloque) => ipcRenderer.invoke('bandeja:cache', bloque),
  cargar: (bloque) => ipcRenderer.invoke('bandeja:cargar', bloque),
  noAplica: (id) => ipcRenderer.invoke('noaplica:marcar', id),
  abrir: (url) => ipcRenderer.invoke('abrir', url),
});
