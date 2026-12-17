// La operación con puntos (2026-12-10): una venta es una compra de puntos y
// el portal del cliente se comparte desde la venta y la ficha.
//   - LoopaPortalCliente (portal/compartir.jsx): enlace, WhatsApp, correo,
//     mensaje y publicar (los dos documentos, en orden, con las claves que
//     piden las reglas).
//   - Los puntos de cada venta (app.jsx): cuántos da, cuándo vencen y cuáles
//     son del sistema anterior.
//   - Las pantallas: sin estado de trabajo ni entrega en las ventas.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const leer = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const LoopaPuntos = require('../../functions/production-plan/puntos.js');

// El bloque de ayudas es JS sin JSX: se evalúa con una ventana de prueba.
function cargarPortal(win) {
  const src = leer('_fuente/portal/compartir.jsx');
  const ini = src.indexOf('const LoopaPortalCliente = (() => {');
  const fin = src.indexOf('\n})();', ini);
  assert.ok(ini >= 0 && fin > ini, 'el bloque LoopaPortalCliente está en portal/compartir.jsx');
  const bloque = src.slice(ini, fin + '\n})();'.length);
  return new Function('window', 'URL', `${bloque}\nreturn LoopaPortalCliente;`)(win, URL);
}
const ventana = (href, extra = {}) => ({ location: { href, hostname: new URL(href).hostname }, ...extra });
const TOKEN = 'a'.repeat(48);

test('portal: el enlace que se manda desde la versión local con datos reales es el publicado', () => {
  const P = cargarPortal(ventana('http://127.0.0.1:8765/LOOPA-OS/index.html?ruta=ventas#x', { LOOPA_FUSION_REAL: true }));
  assert.equal(P.enlace(TOKEN), `https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/?portal=${TOKEN}`);
  // «Ver como el cliente» abre la versión con la que se está trabajando.
  assert.equal(P.vista(TOKEN), `http://127.0.0.1:8765/LOOPA-OS/index.html?portal=${TOKEN}`);
});

test('portal: en el emulador (sin datos reales) y en la página publicada, el enlace es el de esa misma página', () => {
  const emu = cargarPortal(ventana('http://127.0.0.1:8791/?datos=fusion&servidor=emulador&produccion=demo'));
  assert.equal(emu.enlace(TOKEN), `http://127.0.0.1:8791/?datos=fusion&servidor=emulador&produccion=demo&portal=${TOKEN}`,
    'los datos de prueba no se mandan a la página publicada, y el enlace sigue apuntando al emulador');
  const conRuta = cargarPortal(ventana('http://127.0.0.1:8791/?datos=fusion&servidor=emulador&ruta=ventas#v'));
  assert.equal(conRuta.vista(TOKEN), `http://127.0.0.1:8791/?datos=fusion&servidor=emulador&portal=${TOKEN}`, 'la pantalla no viaja en el enlace');
  const pub = cargarPortal(ventana('https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/?ruta=clientes'));
  assert.equal(pub.enlace(TOKEN), `https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/?portal=${TOKEN}`);
});

test('portal: WhatsApp con o sin 504, y correo', () => {
  const P = cargarPortal(ventana('https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/'));
  assert.equal(P.whatsapp('9999-0000', 'hola'), 'https://wa.me/50499990000?text=hola');
  assert.equal(P.whatsapp('+504 9999 0000', 'hola'), 'https://wa.me/50499990000?text=hola');
  assert.equal(P.whatsapp('', 'a b'), 'https://wa.me/?text=a%20b', 'sin número: WhatsApp pregunta a quién');
  assert.equal(P.whatsapp('123', 'x'), 'https://wa.me/?text=x', 'un número incompleto no se usa');
  assert.equal(P.correo('cliente@ejemplo.com', 'x'), `mailto:cliente@ejemplo.com?subject=${encodeURIComponent('Tu portal de Axioma Latam')}&body=x`);
  assert.ok(P.correo('—', 'x').startsWith('mailto:?subject='), 'un correo que no es correo queda vacío');
});

test('portal: el mensaje saluda por el nombre completo (muchos son negocios), menciona los puntos y explica el código de acceso (ADR-0006)', () => {
  const P = cargarPortal(ventana('https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/'));
  const m = P.mensaje('  Panadería   Sol ', 'https://x/?portal=1', 240);
  assert.match(m, /^Hola Panadería Sol, este es tu portal de Axioma Latam:\nhttps:\/\/x\/\?portal=1\n/);
  assert.match(m, /Ya tenés 240 puntos para usar\./);
  assert.match(m, /Para mirar, entrás directo con el enlace./, 'mirar no pide nada');
  assert.match(m, /código de 6 números/, 'actuar pide el código de 6 dígitos');
  assert.match(m, /queda listo por 90 días/);
  assert.match(m, /No compartas el enlace ni el código./);
  assert.doesNotMatch(m, /contraseña/, 'no hay contraseña que mencionar');
  const sin = P.mensaje('', 'u', 0);
  assert.match(sin, /^Hola, este es tu portal/);
  assert.doesNotMatch(sin, /puntos para usar/);
  assert.match(P.mensajeError({ code: 'permission-denied' }), /Tu rango no puede publicar portales/);
  assert.equal(P.mensajeError(new Error('otra cosa')), 'otra cosa');
});

// Una base de prueba: guarda las escrituras en orden.
function baseFalsa(clientes) {
  const escrituras = [];
  const db = {
    collection: (col) => ({
      doc: (id) => ({
        get: async () => ({ exists: col === 'frame_clients' && !!clientes[id], data: () => clientes[id] }),
        set: async (data) => { escrituras.push({ op: 'set', col, id, data }); },
        update: async (data) => { escrituras.push({ op: 'update', col, id, data }); },
      }),
    }),
  };
  return { db, escrituras };
}
const CLAVES_PORTAL = ['clientColor', 'clientId', 'clientInitials', 'clientName', 'published', 'studioAvatar', 'studioName', 'taskIds', 'tasks', 'updatedAt', 'workspaceId'];

test('portal: publicar escribe primero la página y después la ficha, con las claves que piden las reglas', async () => {
  const { db, escrituras } = baseFalsa({ c1: { name: 'Café Aurora', workspaceId: 'ws1', portalToken: '', portalPublished: false } });
  const crypto = { getRandomValues: (b) => { b.fill(171); return b; } };
  const P = cargarPortal({ ...ventana('https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/'), db, crypto });
  const token = await P.publicar('c1');
  assert.match(token, P.TOKEN);
  assert.deepEqual(escrituras.map(e => `${e.op}:${e.col}`), ['set:frame_client_portals', 'update:frame_clients']);
  const pagina = escrituras[0];
  assert.equal(pagina.id, token);
  assert.deepEqual(Object.keys(pagina.data).sort(), CLAVES_PORTAL);
  assert.equal(pagina.data.studioName, 'Axioma Latam');
  assert.equal(pagina.data.clientInitials, 'CA');
  assert.equal(pagina.data.published, true);
  assert.deepEqual([pagina.data.taskIds, pagina.data.tasks], [[], []]);
  assert.deepEqual(escrituras[1].data, { portalToken: token, portalPublished: true });
});

test('portal: si ya estaba publicado no toca nada; si estaba apagado reusa su enlace', async () => {
  const publicado = baseFalsa({ c1: { name: 'X', portalToken: TOKEN, portalPublished: true } });
  const P1 = cargarPortal({ ...ventana('https://h/'), db: publicado.db });
  assert.equal(await P1.publicar('c1'), TOKEN);
  assert.equal(publicado.escrituras.length, 0);

  const apagado = baseFalsa({ c1: { name: 'X', portalToken: TOKEN, portalPublished: false } });
  const P2 = cargarPortal({ ...ventana('https://h/'), db: apagado.db });
  assert.equal(await P2.publicar('c1'), TOKEN, 'el cliente que ya tenía el enlace lo sigue usando');
  assert.equal(apagado.escrituras[0].id, TOKEN);

  const sinFicha = baseFalsa({});
  const P3 = cargarPortal({ ...ventana('https://h/'), db: sinFicha.db });
  await assert.rejects(P3.publicar('c9'), /ficha del cliente/);
  assert.equal(sinFicha.escrituras.length, 0);
});

// Las ayudas de app.jsx, sacadas del archivo tal cual.
function ayudasVenta() {
  const app = leer('_fuente/app.jsx');
  const linea = (nombre) => {
    const l = app.split(/\r?\n/).find(x => x.startsWith(`const ${nombre} = `));
    assert.ok(l, `app.jsx define ${nombre}`);
    return l;
  };
  const src = ['num', 'esActiva', 'puntosDeVenta', 'venceDeVenta', 'esVentaVieja'].map(linea).join('\n');
  return new Function('LoopaPuntos', `${src}\nreturn { puntosDeVenta, venceDeVenta, esVentaVieja, esActiva };`)(LoopaPuntos);
}

test('ventas: cuántos puntos da cada venta y cuándo vencen (desde la fecha de la venta)', () => {
  const H = ayudasVenta();
  const pro = { nombre: 'Pro', q: 1, precio: 18900, puntos: { cantidad: 240, vigenciaDias: 90 } };
  const inicio = { nombre: 'Inicio', q: 2, precio: 6900, puntos: { cantidad: 70, vigenciaDias: 60 } };
  const v = { fecha: '2026-12-10', estado: 'pendiente', items: [pro] };
  assert.equal(H.puntosDeVenta(v), 240);
  assert.equal(H.venceDeVenta(v), LoopaPuntos.vence('2026-12-10', 90));
  const dos = { fecha: '2026-12-10', items: [pro, inicio] };
  assert.equal(H.puntosDeVenta(dos), 240 + 140, 'la cantidad multiplica los puntos');
  assert.equal(H.venceDeVenta(dos), LoopaPuntos.vence('2026-12-10', 60), 'con dos vigencias, la primera que vence');
  assert.equal(H.venceDeVenta({ fecha: '2026-12-10', items: [{ puntos: { cantidad: 10, vigenciaDias: null } }] }), '', 'sin vencimiento');
  const vieja = { fecha: '2026-11-01', estado: 'en-proceso', items: [{ nombre: 'Plan mensual', q: 1, precio: 16000 }] };
  assert.equal(H.esVentaVieja(vieja), true);
  assert.equal(H.esVentaVieja(v), false);
  assert.equal(H.puntosDeVenta(vieja), 0);
  assert.equal(H.esActiva({ estado: 'cancelado' }), false);
});

test('ventas: sin estado de trabajo ni entrega; el portal se comparte al vender y desde la venta', () => {
  const app = leer('_fuente/app.jsx');
  const tramo = (desde, hasta) => {
    const a = app.indexOf(desde), b = app.indexOf(hasta, a + 1);
    assert.ok(a >= 0 && b > a, `${desde} … ${hasta}`);
    return app.slice(a, b);
  };
  const lista = tramo('function Ventas(', 'function VentaModal(');
  const detalle = tramo('function VentaModal(', '// ═══════════════════════ SERVICIOS (TIPOS)');
  const creada = tramo('function VentaCreada(', '\nfunction ');
  for (const [nombre, src] of [['la lista', lista], ['el detalle', detalle]]) {
    assert.doesNotMatch(src, /EstadoBadge|ESTADOS\.map|entregaVencida|ventaGanancia|Estado del trabajo|produccionTexto/, `${nombre} no habla del trabajo`);
  }
  assert.doesNotMatch(lista, /label: 'Entrega'|label: 'Ganancia'|label: 'Estado'/);
  assert.match(lista, /label: 'Puntos'/);
  assert.match(lista, /'activas'/);
  assert.match(detalle, /<CompartirPortal [^>]*compacto/);
  assert.match(detalle, /Reactivar venta/);
  assert.match(detalle, /Vender otro plan/);
  assert.match(creada, /<CompartirPortal [^>]*auto/);
  const nueva = tramo('function NuevaVenta(', 'function PasoCobro(');
  assert.doesNotMatch(nueva, /setEntrega|setEstado\(/, 'la venta no pide fecha de entrega ni estado');
  assert.doesNotMatch(app, /En curso <span/, 'la barra ya no cuenta ventas «en curso»');
  assert.match(app, /Pedidos por agendar/);
  assert.match(app, /useState\(seccion \|\| 'projects'\)/, 'Producción queda montada para armar los portales');
  assert.doesNotMatch(app, /const entregaVencida|const produccionTexto/);
});

test('ficha del cliente: puntos primero, después el portal para compartir; el portal dice Axioma Latam', () => {
  const cli = leer('_fuente/estudio/clients.jsx');
  const iPuntos = cli.indexOf('<PuntosFicha client={client}');
  const iPortal = cli.indexOf('<CompartirPortal clienteId={client.id}');
  const iComercial = cli.indexOf('<ComercialFicha client={client}');
  assert.ok(iPuntos > 0 && iPortal > iPuntos && iComercial > iPortal, 'orden: puntos, portal, ventas');
  assert.doesNotMatch(cli, /fc-portal-enlace/, 'el portal ya no está escondido en Datos');
  assert.match(cli, /Pedir por el cliente/);
  const portal = leer('_fuente/estudio/portal.jsx');
  assert.match(portal, /studioName: 'Axioma Latam'/);
  assert.match(portal, /LoopaPortalCliente\.enlace\(token\)/);
});

test('portal público: INICIO_URL y COMPRAR_URL apuntan a axiomalatam.com sin desvío a beta', () => {
  const portal = leer('_fuente/estudio/portal.jsx');
  assert.match(portal, /const INICIO_URL = 'https:\/\/axiomalatam\.com\/';/);
  assert.match(portal, /const COMPRAR_URL = 'https:\/\/axiomalatam\.com\/puntos\/';/);
  assert.doesNotMatch(portal, /beta\.axiomalatam\.com/);

  const html = leer('index.html');
  assert.match(html, /INICIO_URL='https:\/\/axiomalatam\.com\/'/);
  assert.match(html, /COMPRAR_URL='https:\/\/axiomalatam\.com\/puntos\/'/);
  assert.doesNotMatch(html, /beta\.axiomalatam\.com/);
});
