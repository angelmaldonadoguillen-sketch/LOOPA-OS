// Ensambla LOOPA OS en un solo index.html, igual que TOONED OS.
// CSS base = base.css (heredado de TOONED OS), recoloreado a la identidad LOOPA:
// blanco y negro (negro cálido #121211, el tono del logo) y tipografía Manrope (3 tamaños, 3 pesos).
const fs = require('fs');
const path = require('path');
const here = __dirname;
const OUT = path.join(__dirname, '..');
// El corte (tanda 3.7): `LOOPA_FUSION_REAL=1 node _fuente/build.js` arma la
// versión que usa FRAME como fuente de datos por defecto. Sin la variable,
// la de siempre.
const FUSION_REAL = process.env.LOOPA_FUSION_REAL === '1';
let baseCss = fs.readFileSync(path.join(here, "base.css"), "utf8");
baseCss = baseCss
  .replace('--accent: #E63946;', '--accent: #f4f4f1;')
  .replace('--accent-ink: #FF5461;', '--accent-ink: #ffffff;')
  .replace(/rgba\(230,\s*57,\s*70/g, 'rgba(var(--accent-rgb)');

// Grises neutros de TOONED → grises cálidos de LOOPA (mismo orden de luminosidad)
const TINT = {
  '060606': '0c0c0b', '0a0a0a': '121211', '0b0b0b': '0e0e0d', '0c0c0c': '0e0e0d', '0d0d0d': '0e0e0d',
  '0f0f0f': '171716', '111': '181817', '121212': '1a1a19', '141414': '1b1b1a', '151515': '1e1e1d',
  '161616': '1e1e1d', '181818': '20201f', '191919': '20201f', '1a1a1a': '20201f', '1c1c1c': '252524',
  '1e1e1e': '252524', '1f1f1f': '252524', '242424': '2a2a28', '2a2a2a': '2e2e2c', '2e2e2e': '343432',
  '333': '383836', '3a3a3a': '3f3f3c', '555': '5a5a56', '5a5a5a': '63635f', '888': '9a9a95',
  '8a8a8a': '9a9a95', 'e0e0e0': 'e6e6e2', 'f1f1f1': 'f4f4f1',
};
const tint = (s) => s.replace(/#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/gi, (m, h) => TINT[h.toLowerCase()] ? '#' + TINT[h.toLowerCase()] : m);
baseCss = tint(baseCss);

// Módulos de la fusión (Fase 2): se arman ANTES de app.jsx en el mismo
// script de Babel, en este orden fijo. Producción sólo aparece en el menú con
// la bandera ?produccion (ver produccion/calendario.jsx).
const MODULES = ['../functions/production-plan/ficha.js', '../functions/production-plan/puntos.js', '../functions/production-plan/modalidades.js', 'datos/fusion.js', 'datos/fuente.js', 'produccion/nucleo.js', 'produccion/datos-reales.js', 'produccion/calendario.jsx', 'produccion/tablero.jsx', 'produccion/resumen.jsx', 'produccion/cliente.jsx', 'shell/navegacion.jsx', 'catalogo/ficha.jsx', 'datos/resultados.js', 'resultados/resultados.jsx', 'datos/permisos.js', 'usuarios/usuarios.jsx', 'portal/compartir.jsx', 'pedidos/pedidos.jsx'];
const MODULE_CSS = ['produccion/produccion.css', 'shell/navegacion.css', 'catalogo/ficha.css', 'resultados/resultados.css', 'usuarios/usuarios.css', 'pedidos/pedidos.css', 'portal/compartir.css', 'shell/sistema.css'];
const modulesSrc = MODULES.map(f => `// ── módulo: ${f} ──\n${fs.readFileSync(path.join(here, f), 'utf8')}`).join('\n');

// ── Producción (antes FRAME), Fase 4 · un solo sistema ──────────────────
// El código de producción vive en estudio/ y se arma en UN ámbito propio
// (LoopaEstudio): sus nombres no chocan con los de LOOPA. Lo que antes se
// exportaba a window entre archivos ya no hace falta (comparten ámbito); los
// ganchos de React se declaran una vez al principio.
const ESTUDIO = ['capa.js', 'attachment-utils.js', 'loopa-fusion.js', 'muro-modelo.js', 'icons.jsx', 'brand.jsx', 'data.jsx', 'modal.jsx', 'muro.jsx', 'views.jsx', 'ventas-linea.jsx', 'clients.jsx', 'team.jsx', 'analytics.jsx', 'routine.jsx', 'auth.jsx', 'portal.jsx', 'mobile.jsx', 'app.jsx'];
const estudioSrc = ESTUDIO.map(f => `// ── estudio: ${f} ──\n${fs.readFileSync(path.join(here, 'estudio', f), 'utf8')
  .replace(/^\s*const \{[^}]*\} = React;\s*$/gm, '// (ganchos de React: al principio del ámbito)')
  .replace(/Object\.assign\(window, \{/g, 'Object.assign({}, {')
  .replace(/^window\.Icon = Icon;\s*$/m, '')}`).join('\n');
const estudio = `// ═══ Producción de LOOPA: un solo ámbito ═══
const LoopaEstudio = (() => {
const { useReducer, useEffect, useState, useMemo, useRef, useCallback, useContext, useLayoutEffect } = React;
${estudioSrc}
return { EstudioApp: App, ClientPortal, ClienteEntrar, capaEstudio, crearCuentaEquipo, mensajeAuth };
})();
`;

// Los estilos de producción, sólo dentro de .estudio: no tocan el resto de
// LOOPA. Las reglas de html/body/:root pasan a .estudio; el tema claro y el
// portfolio (que no pasó a LOOPA) se descartan.
function scopeCss(css, scope) {
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let out = '', i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (depth && j < css.length) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    i = j;
    if (/^@(media|supports)/.test(prelude)) {
      const inner = scopeCss(body, scope);
      if (inner.trim()) out += `${prelude} {\n${inner}}\n`;
      continue;
    }
    if (prelude.startsWith('@')) { out += `${prelude} {${body}}\n`; continue; }
    const sels = prelude.split(',').map(s => s.trim()).filter(Boolean)
      .filter(s => !/data-theme="light"|\.fp-|theme-switching/.test(s))
      .map(s => {
        if (/^(:root|html|body|#root)$/.test(s)) return scope;
        if (/^html\s+/.test(s)) return s.replace(/^html\s+/, `${scope} `);
        if (/^(::|\*)/.test(s)) return `${scope} ${s}`;
        return `${scope} ${s}`;
      });
    if (sels.length) out += `${[...new Set(sels)].join(', ')} {${body}}\n`;
  }
  return out;
}
// Identidad LOOPA para producción: los tokens de FRAME con los valores de
// LOOPA (negro cálido, blanco, Manrope, radios de LOOPA). Los colores de
// categorías y estados quedan: informan.
const ESTUDIO_TOKENS = `.estudio {
  --bg: #121211; --surface: #171716; --surface-2: #1e1e1d; --surface-3: #252524;
  --text: #f4f4f1; --text-dim: rgba(244,244,241,0.64); --text-muted: rgba(244,244,241,0.40); --text-faint: rgba(244,244,241,0.20);
  --border: #2a2a28; --border-2: #343432; --hairline: rgba(244,244,241,0.06);
  --accent: #f4f4f1; --accent-dim: #d6d6d1; --accent-on: #121211;
  --accent-soft: rgba(244,244,241,0.12); --accent-soft-weak: rgba(244,244,241,0.06); --accent-border: rgba(244,244,241,0.34); --focus-ring: rgba(244,244,241,0.6);
  --r-sm: 8px; --r-md: 12px; --r-lg: 16px; --r-xl: 20px;
  font-family: 'Manrope', 'Helvetica Neue', Helvetica, Arial, sans-serif;
  font-size: 13px; color: var(--text); background: var(--bg);
}
.estudio button, .estudio input, .estudio select, .estudio textarea { font-family: inherit; }
`;
const estudioCss = scopeCss(['frame.css', 'ventas-linea.css', 'muro.css', 'ficha-cliente.css', 'calendario.css', 'tarea.css', 'puntos-portal.css', 'sistema.css'].map(f => fs.readFileSync(path.join(here, 'estudio', f), 'utf8')).join('\n'), '.estudio') + ESTUDIO_TOKENS;

let extraCss = tint([fs.readFileSync(path.join(here, 'extra.css'), 'utf8'), ...MODULE_CSS.map(f => fs.readFileSync(path.join(here, f), 'utf8')), estudioCss].join('\n'));
const app = tint(`${modulesSrc}\n${estudio}\n// ── app.jsx ──\n${fs.readFileSync(path.join(here, 'app.jsx'), 'utf8')}`);

// ── Poda: TOONED trae estilos de inventario, tallas, DTF, envíos, etc. que
// LOOPA no usa. Se descarta toda regla cuyos selectores usen una clase que
// no aparece en app.jsx. TOONED no se toca: la poda ocurre solo al armar.
const DYNAMIC_PREFIXES = ['e-', 't-'];            // badge e-${estado}, toast t-${tono}
const classUsed = (c) => DYNAMIC_PREFIXES.some(p => c.startsWith(p)) ||
  new RegExp('(?<![\\w-])' + c.replace(/-/g, '\\-') + '(?![\\w-])').test(app);
const selectorUsed = (sel) => [...sel.matchAll(/\.([a-zA-Z][\w-]*)/g)].every(m => classUsed(m[1]));
function prune(css, opts = {}) {
  let out = '', i = 0;
  css = css.replace(/\/\*[\s\S]*?\*\//g, '');
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (depth && j < css.length) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    i = j;
    if (prelude.startsWith('@media')) {
      const inner = prune(body, opts);
      if (inner.trim()) out += `${prelude} {\n${inner}}\n`;
    } else if (prelude.startsWith('@keyframes')) {
      out += `${prelude} {${body}}\n`;            // se filtran al final según uso
    } else if (prelude === ':root' && opts.dropVars) {
      const decls = body.split(';').map(d => d.trim()).filter(d => d && !opts.dropVars.some(v => d.startsWith(v + ':')));
      if (decls.length) out += `:root { ${decls.join('; ')}; }\n`;
    } else {
      const sels = prelude.split(',').map(x => x.trim()).filter(selectorUsed);
      if (sels.length) out += `${sels.join(', ')} {${body}}\n`;
    }
  }
  return out;
}
// En el :root de TOONED sobran las variables que LOOPA redefine y las que nadie usa.
// Sólo cuenta lo que LOOPA redefine en su :root (extra.css): Producción usa
// nombres iguales (--accent, --bg…) DENTRO de .estudio, y eso no las reemplaza.
const loopaVars = [...fs.readFileSync(path.join(here, 'extra.css'), 'utf8').matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]);
const cssBefore = baseCss.length + extraCss.length;
baseCss = prune(baseCss, { dropVars: [...loopaVars, '--row-h', '--r-lg', '--r-xl'] });
extraCss = prune(extraCss);
// Animaciones que ya no usa nadie
for (const [css, set] of [[baseCss, (v) => baseCss = v], [extraCss, (v) => extraCss = v]]) {
  let c = css;
  for (const m of [...c.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)]) {
    const name = m[1], rest = (baseCss + extraCss + app).replace(new RegExp('@keyframes\\s+' + name + '\\b', 'g'), '');
    if (!new RegExp('\\b' + name + '\\b').test(rest)) c = c.replace(new RegExp('@keyframes\\s+' + name + '\\s*\\{[^{}]*(\\{[^{}]*\\}[^{}]*)*\\}\\n?'), '');
  }
  set(c);
}
console.log(`CSS: ${(cssBefore / 1024).toFixed(0)} KB → ${((baseCss.length + extraCss.length) / 1024).toFixed(0)} KB`);

// Logo oficial de Axioma Latam (logo-axioma.svg, el lockup de la marca, 2026-12-10;
// antes logo-loopa.svg). Se inyecta sin colores para que tome currentColor.
const logoSvg = fs.readFileSync(path.join(here, 'logo-axioma.svg'), 'utf8');
const viewBox = logoSvg.match(/viewBox="([^"]+)"/)[1];
const shapes = [...logoSvg.matchAll(/<(path|circle|rect|polygon)\b[^>]*\/>/g)].map(m => m[0].replace(/\s*class="[^"]*"/, ''));
if (!shapes.length) throw new Error('No se encontraron trazos en logo-axioma.svg');
// El lockup ya es el logo largo: el mismo en el menú, el acceso y la carga.
const largoSvg = logoSvg;
const largo = { viewBox: largoSvg.match(/viewBox="([^"]+)"/)[1], inner: [...largoSvg.matchAll(/<(path|circle|rect|polygon)\b[^>]*\/>/g)].map(m => m[0].replace(/\s*class="[^"]*"/, '')).join('') };
// LOOPA_SVG = logo del menú · LOOPA_SVG_LARGO = acceso y carga · corto = caja del
// isotipo dentro del lockup (barra plegada).
const isoSvg = fs.readFileSync(path.join(here, 'logo-axioma-isotipo.svg'), 'utf8');
const isotipo = [...isoSvg.matchAll(/<(path|circle|rect|polygon)\b[^>]*\/>/g)].map(m => m[0].replace(/\s*(class|fill)="[^"]*"/g, ''));
if (!isotipo.length) throw new Error('No se encontraron trazos en logo-axioma-isotipo.svg');
const corto = isoSvg.match(/viewBox="([^"]+)"/)[1];
const paths = 'window.LOOPA_SVG = ' + JSON.stringify({ viewBox, corto, inner: shapes.join('') }) + ';\nwindow.LOOPA_SVG_LARGO = ' + JSON.stringify(largo) + ';\n';
// Ícono de app: el isotipo de Axioma (la palabra no se lee a 48 px). La caja se mide sola.
function pathBox(d) {
  const t = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g); let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = '';
  const P = [], n = () => parseFloat(t[i++]), isNum = (v) => v !== undefined && !/^[a-zA-Z]$/.test(v);
  while (i < t.length) {
    if (!isNum(t[i])) cmd = t[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    const pt = (a, b) => rel ? [x + a, y + b] : [a, b];
    if (C === 'Z') { x = sx; y = sy; continue; }
    if (C === 'M' || C === 'L' || C === 'T') { [x, y] = pt(n(), n()); if (C === 'M') { sx = x; sy = y; cmd = rel ? 'l' : 'L'; } P.push([x, y]); }
    else if (C === 'H') { x = rel ? x + n() : n(); P.push([x, y]); }
    else if (C === 'V') { y = rel ? y + n() : n(); P.push([x, y]); }
    else if (C === 'C') { const p = [pt(n(), n()), pt(n(), n()), pt(n(), n())]; P.push(...p); [x, y] = p[2]; }
    else if (C === 'S' || C === 'Q') { const p = [pt(n(), n()), pt(n(), n())]; P.push(...p); [x, y] = p[1]; }
    else if (C === 'A') { n(); n(); n(); n(); n(); [x, y] = pt(n(), n()); P.push([x, y]); }
    else throw new Error('Comando SVG no soportado en el logo: ' + cmd);
  }
  return P;
}
const markBox = (els) => {
  const P = [];
  els.forEach(e => {
    const c = e.match(/cx="([\d.-]+)" cy="([\d.-]+)" r="([\d.-]+)"/);
    if (c) { const [cx, cy, r] = c.slice(1).map(Number); P.push([cx - r, cy - r], [cx + r, cy + r]); }
    else P.push(...pathBox(e.match(/ d="([^"]+)"/)[1]));
  });
  const xs = P.map(p => p[0]), ys = P.map(p => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, pad = Math.max(w, h) * 0.01;
  return [x0 - pad, y0 - pad, w + 2 * pad, h + 2 * pad].map(v => +v.toFixed(2)).join(' ');
};
const mark = isotipo;
fs.writeFileSync(path.join(OUT, 'icon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="104" fill="#121211"/><svg x="72" y="72" width="368" height="368" viewBox="${markBox(mark)}" fill="#EBEBEB">${mark.join('')}</svg></svg>`);
if (/<\/script/i.test(app)) throw new Error('app.jsx contiene </script>');

// ── JSX compilado al armar ──
// Antes el navegador bajaba Babel (3 MB) y traducía ~1 MB de JSX en cada
// apertura: en el teléfono eran segundos de pantalla en blanco. Ahora se
// traduce acá, con el MISMO Babel (@babel/standalone 7.29.0, preset react),
// y el navegador recibe JavaScript listo. No es un empaquetador: el código
// queda en el mismo orden y en el mismo script global.
// Dónde está Babel: LOOPA_BABEL, o el node_modules de TOONED-OS de esta PC.
const BABEL_VERSION = '7.29.0';
function cargarBabel() {
  const candidatos = [process.env.LOOPA_BABEL, path.join(here, '..', '..', '..', '..', 'TOONED-OS', 'node_modules', '@babel', 'standalone')].filter(Boolean);
  for (const dir of candidatos) {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
      if (v !== BABEL_VERSION) { console.warn(`Babel ${v} en ${dir}: se espera ${BABEL_VERSION}`); continue; }
      return require(path.join(dir, 'babel.min.js'));
    } catch (e) { /* probar el siguiente */ }
  }
  return null;
}
const Babel = cargarBabel();
// La versión publicada siempre va compilada.
if (!Babel && FUSION_REAL) throw new Error(`Para armar la versión publicada hace falta @babel/standalone ${BABEL_VERSION} (LOOPA_BABEL=<carpeta>).`);
const appJs = Babel ? Babel.transform(app, { presets: ['react'], sourceType: 'script', compact: true,
  // Sólo quedan las marcas de cada archivo («// ── estudio: x ──»): sirven
  // para ubicarse en el código publicado y para las pruebas de orden.
  shouldPrintComment: (c) => /^ ── /.test(c) }).code : null;
if (appJs && /<\/script/i.test(appJs)) throw new Error('el código compilado contiene </script>');
if (!Babel) console.warn('Sin Babel local: el JSX se traduce en el navegador (más lento).');
const scriptApp = appJs
  ? `<script>\n${appJs}\n</script>`
  : `<script src="https://unpkg.com/@babel/standalone@${BABEL_VERSION}/babel.min.js" crossorigin="anonymous"></script>\n<script type="text/babel" data-presets="react">\n${app}\n</script>`;

const html = `<!doctype html><!-- LOOPA OS v3.1 · base TOONED OS v2.8 -->
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Axioma Latam</title>
<link rel="manifest" href="manifest.json" />
<meta name="theme-color" content="#121211" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<meta name="apple-mobile-web-app-title" content="Axioma Latam" />
<link rel="apple-touch-icon" href="icon.svg" />
<link rel="icon" href="icon.svg" type="image/svg+xml" />
<script>
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(e => console.warn('SW:', e)));
  }
</script>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@300;400;500&display=swap" rel="stylesheet" />
<!-- Firebase SDK -->
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-auth-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-firestore-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-functions-compat.js"></script>
<script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-storage-compat.js"></script>
<!-- Producción usa las utilidades de Tailwind (heredadas de FRAME), sólo
     dentro de .estudio y sin reiniciar los estilos base de LOOPA. -->
<script src="https://cdn.tailwindcss.com"></script>
<script>
  tailwind.config = {
    important: '.estudio',
    corePlugins: { preflight: false },
    theme: { extend: { fontFamily: {
      display: ['Manrope', 'Helvetica Neue', 'Helvetica', 'Arial', 'sans-serif'],
      sans: ['Manrope', 'Helvetica Neue', 'Helvetica', 'Arial', 'sans-serif'],
      mono: ['Manrope', 'Helvetica Neue', 'Helvetica', 'Arial', 'sans-serif'],
    } } },
  };
</script>
<script>
  // ══ CONECTAR LA NUBE ══════════════════════════════════════════
  // Proyecto Firebase de LOOPA (heredado de TOONED: id interno "tooned-os").
  // Los datos de LOOPA viven en la colección "loopa" de Firestore.
  // Si apiKey queda vacío, LOOPA OS funciona en MODO LOCAL (solo este navegador).
  window.LOOPA_FIREBASE = {
    apiKey: "AIzaSyDjuOtF5CUQmZ9nsLDPUeTPFG6sLJZTTkE",
    authDomain: "tooned-os.firebaseapp.com",
    projectId: "tooned-os",
    storageBucket: "tooned-os.firebasestorage.app",
    messagingSenderId: "193761852127",
    appId: "1:193761852127:web:ba8d049866d581920e076a"
  };
  // ═══════════════════════════════════════════════════════════════
  // El corte (tanda 3.7): con LOOPA_FUSION_REAL los datos viven en FRAME
  // (frame-studio-3a18f) y la colección «loopa» de tooned-os queda de archivo.
  window.LOOPA_FUSION_REAL = ${FUSION_REAL};
  // Con ?datos=fusion o después del corte, la app de Firebase de siempre NI
  // se inicia: nada escribe en la colección «loopa».
  window.USE_FB = !window.LOOPA_FUSION_REAL && !!(window.LOOPA_FIREBASE.apiKey && window.firebase) && !/[?&]datos=fusion(&|$)/.test(window.location.search);
  if (window.USE_FB) {
    firebase.initializeApp(window.LOOPA_FIREBASE);
    window.db = firebase.firestore();
  }
</script>
<style>
${baseCss}
${extraCss}
</style>
</head>
<body>
<div id="root"></div>
<script src="https://unpkg.com/react@18.3.1/umd/react.production.min.js" crossorigin="anonymous"></script>
<script src="https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js" crossorigin="anonymous"></script>
<script>
${paths}</script>
${scriptApp}
</body>
</html>
`;

fs.mkdirSync(OUT, { recursive: true });
// Si ya existe un index.html con Firebase conectado, conservar esa config
const outFile = path.join(OUT, 'index.html');
let final = html;
if (fs.existsSync(outFile)) {
  const prev = fs.readFileSync(outFile, 'utf8');
  const m = prev.match(/window\.LOOPA_FIREBASE = \{[\s\S]*?\};/);
  if (m && /apiKey:\s*"[^"]+"/.test(m[0])) final = final.replace(/window\.LOOPA_FIREBASE = \{[\s\S]*?\};/, m[0]);
}
fs.writeFileSync(outFile, final);
console.log('OK', outFile, (final.length / 1024).toFixed(0) + ' KB');
