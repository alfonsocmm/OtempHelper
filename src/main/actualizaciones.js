'use strict';
// Comprobación de versiones nuevas en GitHub Releases (repositorio público, sin token).
// Solo lectura: consulta la última release publicada (GitHub ya excluye borradores y pre-releases)
// y, si es más nueva que la instalada, devuelve el enlace de descarga del paquete de esta plataforma.

// '0.10.1' > '0.9.3'; admite prefijo 'v' y sufijos ('1.2.0-rc.1' < '1.2.0').
function compararVersiones(a, b) {
  const partes = (v) => {
    const [num, pre] = String(v || '').trim().replace(/^v/i, '').split('-', 2);
    return { n: num.split('.').map((x) => parseInt(x, 10) || 0), pre: pre || '' };
  };
  const x = partes(a);
  const y = partes(b);
  for (let i = 0; i < Math.max(x.n.length, y.n.length, 3); i++) {
    const d = (x.n[i] || 0) - (y.n[i] || 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

const PLATAFORMA = {
  win32: /win|\.exe$|\.msi$/i,
  darwin: /mac|darwin|osx|\.dmg$|\.pkg$/i,
  linux: /linux|\.appimage$|\.deb$|\.rpm$/i,
};
const OTRAS = Object.values(PLATAFORMA);

// Elige el paquete de la release para esta plataforma y arquitectura; si hay uno solo sin plataforma
// (p. ej. un zip con el código), ese; si no, la página de la release.
function elegirDescarga(release, plataforma, arch) {
  const assets = (release.assets || []).filter((a) => a && a.browser_download_url && !/\.(blockmap|yml|ya?ml|sha\d*|sig|asc)$/i.test(a.name));
  const re = PLATAFORMA[plataforma];
  const propios = re ? assets.filter((a) => re.test(a.name)) : [];
  if (propios.length) {
    const conArch = propios.find((a) => new RegExp(arch, 'i').test(a.name));
    return (conArch || propios[0]).browser_download_url;
  }
  const genericos = assets.filter((a) => !OTRAS.some((r) => r.test(a.name)));
  if (genericos.length === 1) return genericos[0].browser_download_url;
  return release.html_url;
}

// Devuelve null si no hay versión nueva (o no se ha podido consultar: nunca bloquea el arranque).
async function buscarActualizacion({ fetchImpl, repo, versionActual, plataforma = process.platform, arch = process.arch, timeoutMs = 8000 }) {
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'OTEMP-Helper' },
      signal: ctrl.signal,
    });
    if (!r.ok) return null;
    const rel = await r.json();
    const version = String(rel.tag_name || rel.name || '').replace(/^v/i, '');
    if (!version || rel.draft || rel.prerelease || compararVersiones(version, versionActual) <= 0) return null;
    return {
      version,
      nombre: rel.name || `v${version}`,
      notas: String(rel.body || '').trim(),
      fecha: rel.published_at || null,
      pagina: rel.html_url,
      descarga: elegirDescarga(rel, plataforma, arch),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

module.exports = { compararVersiones, elegirDescarga, buscarActualizacion };
