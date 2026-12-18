# OTEMP Helper — fase 2 en curso (acciones con confirmación)

Aplicación de escritorio (Electron) para la Oficina de Proyectos: reúne en «Mi bandeja» lo que toca hacer en GpSAE y en la Matriz de entregas. **Solo escribe en GpSAE desde los botones de acción de los avisos**, siempre con vista previa y tras pulsar «Confirmar». Acciones disponibles: «Comentar» (SSL, Oficina de Proyectos), «Responder» (OT en Valoración), «Pedir a la SWF» (calculadora y/o fecha fin; asigna la OT a la SWF y, si está Ejecutada, la devuelve a En curso), «Aprobar» y «Devolver» (valoraciones en Propuesta), «Validar» (OT en Ejecutada - Pdte de Validar, con sus hijos) «Trasladar estado», «Copiar fechas» y «Trasladar HBS e importe» (OT SWF) «Relacionar» (Tareas de op-25 con un tique de Lote 3/4, con buscador), «Cerrar bimestre», «Pasar a En curso» y «Finalizar» (op-25). Nunca escribe en tiques de tracker Proyecto ni en SaeClic.

**Pestañas**: una pestaña por bloque, incluida la Matriz de entregas (con su contador); buscador y pestañas quedan fijos al hacer scroll; los indicadores de arriba llevan a cada pestaña. Configuración: botón de engranaje de la cabecera.

**Buscador** (encima de las pestañas de bloque, Ctrl/Cmd+F): filtra al escribir los avisos de todos los bloques y las filas de la matriz por nº de tique o texto (asunto, aplicación, estado, personas, comentario). Busca solo en lo cargado; con un número que no aparece ofrece abrirlo en GpSAE. Esc lo vacía.

## Arrancar

```bash
npm install
npm start
```

La primera vez se abre **Configuración**:

1. **GpSAE**: usuario y contraseña (obligatorios); clave de API solo si GpSAE no acepta usuario y contraseña en la API → «Guardar y probar». Después, «Ejecutar diagnóstico» (solo lectura) comprueba la API, los estados permitidos, el inicio de sesión en la web y la lectura del formulario de edición (base de la Fase 2).
2. **Mis personas**: «Cargar personas de GpSAE» (miembros de op-25), marcar las tuyas y las de tu equipo y guardar. Sin elegir nadie, solo se ven tus tiques. Quién es de la Oficina de Proyectos (para saber si un tique es turno de la OP o de la SWF) no se configura: se lee de GpSAE (usuarios y grupos con rol «Oficina de Proyectos» en op-25), una vez al día, y se guarda en `cache/miembrosOp.json` por si GpSAE no responde.
3. **Mis aplicaciones** (opcional): «Cargar aplicaciones de GpSAE», marcar las tuyas y guardar. Solo amplían «Datos por trasladar o pedir».
4. **Organismos**: SAE (Lote 4 + Matriz SAE) y/o CEETA (Lote 3 + Matriz CEETA).
5. **SaeClic** y **script de versiones**: opcionales (SaeClic se usará en la fase 3).

Los datos se guardan en la carpeta de usuario de la aplicación (`config.json`, `cache/`); las contraseñas en `secrets.json`, cifradas con el llavero del sistema (`safeStorage`).

## Bloques

| Bloque | Qué avisa |
|---|---|
| Te toca actuar · Lotes 3/4 | OT asignadas a tus personas en *Propuesta* (aprobar), *Ejecutada - Pdte de Validar* (validar; hijos que valida la OP y hijos aún de la SWF; aviso si la OT SWF no está en Resuelta) y en *Valoración* (quién la pasó y su último comentario); además, **cualquier otro tique abierto de Lote 3/4 asignado a tus personas** (OT en otro estado, Tarea, Defecto, Entrega SW…), con quién lo asignó y su último comentario. «Responder» añade un comentario y propone devolverlo a quien lo asignó (combo para elegir a otra persona o dejarlo) |
| Datos por trasladar o pedir | OT u OT SWF asignadas a tus personas o creadas por ellas, o OT de tus aplicaciones (basta con uno). Estado OT ↔ OT SWF incoherente (con ninguna OT viva), OT sin OT SWF (subiendo por OT anidadas), «Pedir a la SWF» calculadora y/o fecha fin, HBS e importe sin IVA distintos en la OT SWF (en cuanto la SWF los informa en la OT) y, una vez aprobada, fechas fin distintas. Exclusiones opcionales de Coordinación y Backlog en Configuración |
| SSL - Soporte MGI | Tiques asignados a tus personas sin nota de la OP (el asignado o cualquiera de tus personas) en 7 días; primero los que esperan respuesta; los de más de 6 meses sin actividad, agrupados |
| Oficina de Proyectos | Tiques asignados a tus personas: de bimestres pasados abiertos (agrupados), Tareas sin relación con Lote 3/4 («No aplica» para descartar) y, un aviso por tique, fecha fin vencida o sin comentarios tuyos en 14 días |
| Matriz de entregas | Despliegues de la semana y componentes de semanas anteriores pendientes o con «(Plan)» vencido; marca si el script de versiones ya muestra la versión o cuál muestra (instantánea en `cache/versiones.json`) |

Cada bloque tiene su botón de recarga; «Actualizar» recarga todos.

Los avisos de cada bloque van **agrupados** (p. ej. en «Te toca actuar»: Valoración pendiente de aprobar → Pendiente de validar → OT en Valoración → Asignado a ti), con contador y plegables. «Asignado a ti» empieza plegado y se recuerda lo que abre o cierra cada usuario. Cada aviso es una ficha: aplicación; tique principal (tipo e id con enlace) + asunto + estado a la derecha; tiques relacionados debajo (↳) con su estado; «Asignada a · por · cuándo»; datos del aviso; y el último comentario (2 líneas, «ver más»).

## Actualizaciones

Al arrancar, la app consulta la última release de GitHub del repositorio indicado en `package.json` → `actualizaciones.github` (`propietario/repositorio`, público). Si su etiqueta (`v0.2.0`) es mayor que la `version` instalada, pregunta «Actualizar» (abre la descarga del paquete de la plataforma y cierra la app) o «Continuar con la versión actual». Sin repositorio configurado, sin red o si GitHub no responde en 8 s, no avisa. `OTEMP_SIN_ACTUALIZACIONES=1` desactiva la comprobación.

Para publicar una versión:

1. Subir `version` en `package.json` según el versionado semántico (ver [CHANGELOG.md](CHANGELOG.md)), anotar los cambios en `CHANGELOG.md` y ejecutar `npm run dist:win`: genera `dist/OTEMP-Helper-X.Y.Z-win-x64-setup.exe`, un instalador de Windows por usuario (no pide permisos de administrador; crea accesos directos en el escritorio y en el menú Inicio, y al reinstalar conserva la configuración).
2. Firmar el instalador.
3. Crear la release `vX.Y.Z` en GitHub (no borrador ni pre-release) y adjuntar el instalador. El nombre del adjunto indica la plataforma y la arquitectura (`…-win-x64…`, `…-mac-arm64…`, `…-linux-x64…`); un único adjunto sin plataforma vale para todas, y sin adjuntos se abre la página de la release.

Al pulsar «Actualizar», el usuario descarga el nuevo instalador y lo ejecuta: sustituye la versión instalada.

## Desarrollo

- Siguiente fase: ver el documento de la Fase 2 de la Oficina de Proyectos (fuera de este repositorio).
- `npm test`: pruebas de las reglas con un GpSAE simulado (`test/fake-gpsae.js`) y del motor de acciones de la Fase 2 con un Redmine simulado a nivel HTTP (`test/fake-redmine.js`). Ninguna prueba toca GpSAE real.
- Fase 2: `src/main/acciones/` (motor de cambios y registro de acciones), `src/main/sesion-html.js` (lectura del formulario de edición), `src/main/diagnostico.js`.
- `node test/ui/generar-datos.js`: genera `test/ui/vista.html`, la interfaz real con datos simulados para revisarla en un navegador.
- Código: `src/main` (proceso principal: red, reglas, almacenamiento), `src/renderer` (interfaz; el contenido de GpSAE se inserta siempre como texto).
