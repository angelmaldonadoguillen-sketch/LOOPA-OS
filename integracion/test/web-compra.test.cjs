'use strict';
// Compra de puntos desde la web (beta.axiomalatam.com/puntos/): la página sin
// sesión crea la ficha del cliente y una «compra web» para que el equipo lo
// contacte. El precio sale del catálogo del servidor, no de la página.
const test = require('node:test');
const assert = require('node:assert/strict');
const server = require('../../functions/loopa-server');
const { MemoryStore } = require('../memory-store.cjs');

const T = '2026-12-15T18:00:00.000Z';
const now = () => T;
const uuid = (n) => `0eb00000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function tienda() {
  const store = new MemoryStore();
  store.seed('loopa_config', 'production', { defaultWorkspaceId: 'ws-equipo', allowedWorkspaceIds: ['ws-equipo'] });
  store.seed('loopa_config', 'access', { commercialUids: ['u-com'] });
  store.seed('frame_users', 'u-com', { status: 'active' });
  store.seed('frame_users', 'u-otro', { status: 'active' });
  store.seed('loopa_services', 'SRV-CRECE', { id: 'SRV-CRECE', nombre: 'Crecimiento', clase: 'puntos', activo: true, precio: 11900, puntos: { cantidad: 140, vigenciaDias: 60 } });
  store.seed('loopa_services', 'SRV-VIEJO', { id: 'SRV-VIEJO', nombre: 'Viejo', clase: 'puntos', activo: false, precio: 100, puntos: { cantidad: 1, vigenciaDias: 60 } });
  store.seed('loopa_services', 'SRV-REEL', { id: 'SRV-REEL', nombre: 'Reel', clase: 'item', activo: true, item: { puntos: 10, dias: 5 } });
  store.seed('loopa_services', 'SRV-PLAN', { id: 'SRV-PLAN', nombre: 'Plan mensual', clase: 'paquete', activo: true, precio: 18900 });
  return store;
}
const base = (n, over = {}) => ({ opId: uuid(n), nombre: 'Ana López', empresa: 'Café Ana', telefono: '+504 9999-1234', planId: 'SRV-CRECE', piezas: [{ id: 'SRV-REEL', cantidad: 4 }], ...over });
const kindOf = (p) => p.then(() => 'ok', e => (e instanceof server.ServerError ? `${e.kind}:${(e.details && e.details.code) || ''}` : `NO-SERVER-ERROR:${e.message}`));

test('la compra web crea la ficha del cliente y la compra con el precio del catálogo', async () => {
  const store = tienda();
  const r = await server.webCompra(store, null, base(1, { piezas: [{ id: 'SRV-REEL', cantidad: 4 }, { id: 'SRV-PLAN', cantidad: 1 }, { id: 'nada', cantidad: 2 }] }), { now, ip: '1.2.3.4' });
  assert.equal(r.status, 'ok');
  assert.equal(r.compraId, uuid(1));
  assert.match(r.portal, /^[a-f0-9]{48}$/, 'devuelve el enlace de su portal');
  const compra = store.list('loopa_web_compras')[0];
  assert.equal(compra.estado, 'nueva');
  assert.deepEqual(compra.plan, { id: 'SRV-CRECE', nombre: 'Crecimiento', puntos: 140, precio: 11900, vigenciaDias: 60 });
  assert.deepEqual(compra.piezas, [{ id: 'SRV-REEL', nombre: 'Reel', puntos: 10, cantidad: 4 }], 'sólo ítems con puntos; un paquete o un id inexistente se ignoran');
  assert.equal(compra.puntosPiezas, 40);
  assert.equal(compra.telefonoDigitos, '50499991234');
  const ficha = await store.get('frame_clients', uuid(1));
  assert.equal(ficha.workspaceId, 'ws-equipo');
  assert.equal(ficha.name, 'Café Ana');
  assert.equal(ficha.commercial.canal, 'Web');
  assert.equal(ficha.createdBy, 'web');
  assert.deepEqual(ficha.equipo, { 'u-com': true }, 'clientes por equipo: la ve el equipo comercial');
  assert.match(ficha.notes, /plan Crecimiento \(140 puntos, L 11,900\)/);
  assert.match(ficha.notes, /4 × Reel/);
  assert.equal(ficha.portalToken, r.portal);
  assert.equal(ficha.portalPublished, true);
  const portal = await store.get('frame_client_portals', r.portal);
  assert.deepEqual({ clientId: portal.clientId, workspaceId: portal.workspaceId, published: portal.published, clientName: portal.clientName, tasks: portal.tasks },
    { clientId: uuid(1), workspaceId: 'ws-equipo', published: true, clientName: 'Café Ana', tasks: [] });
  // Repetir el mismo envío (doble clic, reintento) no duplica nada y devuelve el mismo portal.
  assert.deepEqual(await server.webCompra(store, null, base(1), { now, ip: '1.2.3.4' }), { status: 'ok', compraId: uuid(1), portal: r.portal });
  assert.equal(store.list('frame_client_portals').length, 1);
  assert.equal(store.list('loopa_web_compras').length, 1);
  assert.equal(store.list('frame_clients').length, 1);
});

test('el mismo WhatsApp con una compra sin atender la actualiza en vez de crear otra ficha', async () => {
  const store = tienda();
  await server.webCompra(store, null, base(1), { now, ip: '1.1.1.1' });
  const r = await server.webCompra(store, null, base(2, { telefono: '9999 1234'.replace('9999', '+504 9999'), piezas: [] }), { now, ip: '1.1.1.1' });
  assert.equal(r.compraId, uuid(1));
  assert.equal(store.list('loopa_web_compras').length, 1);
  assert.equal(store.list('frame_clients').length, 1);
  const c = await store.get('loopa_web_compras', uuid(1));
  assert.equal(c.veces, 2);
  assert.deepEqual(c.piezas, []);
  // Ya atendida, una compra nueva del mismo número sí abre otra.
  await server.webCompraEstado(store, { uid: 'u-com' }, { compraId: uuid(1), estado: 'contactada' }, { now });
  assert.equal((await server.webCompra(store, null, base(3), { now, ip: '1.1.1.1' })).compraId, uuid(3));
  assert.equal(store.list('frame_clients').length, 2);
});

test('la puerta pública valida lo que recibe y no confía en la página', async () => {
  const store = tienda();
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { opId: 'x' }), { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { nombre: ' ' }), { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { telefono: '123' }), { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { email: 'no-es-correo' }), { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { planId: 'SRV-VIEJO' }), { now })), 'failed-precondition:service_unknown');
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { planId: 'SRV-REEL' }), { now })), 'failed-precondition:service_unknown', 'un ítem no es un plan');
  assert.equal(await kindOf(server.webCompra(store, null, base(1, { planId: 'SRV-NADA' }), { now })), 'failed-precondition:service_unknown');
  assert.equal(store.list('loopa_web_compras').length + store.list('frame_clients').length, 0, 'nada se escribió');
  // El campo trampa: responde ok y no guarda nada.
  assert.deepEqual(await server.webCompra(store, null, base(1, { empresaWeb: 'spam' }), { now }), { status: 'ok' });
  assert.equal(store.list('loopa_web_compras').length, 0);
});

test('topes: por visitante y por día', async () => {
  const store = tienda();
  for (let i = 1; i <= 5; i += 1) await server.webCompra(store, null, base(i, { telefono: `9999${String(i).padStart(4, '0')}` }), { now, ip: '9.9.9.9' });
  assert.equal(await kindOf(server.webCompra(store, null, base(6, { telefono: '99990006' }), { now, ip: '9.9.9.9' })), 'failed-precondition:orders_limit');
  assert.equal(await kindOf(server.webCompra(store, null, base(7, { telefono: '99990007' }), { now, ip: '8.8.8.8' })), 'ok', 'otro visitante sí');
  const lim = await store.get('loopa_web_limites', '2026-12-15');
  assert.equal(lim.total, 6);
  assert.ok(!JSON.stringify(lim).includes('9.9.9.9'), 'se guarda una huella, no la IP');
});

test('sólo el equipo comercial marca una compra web', async () => {
  const store = tienda();
  await server.webCompra(store, null, base(1), { now, ip: '1.1.1.1' });
  assert.equal(await kindOf(server.webCompraEstado(store, null, { compraId: uuid(1), estado: 'contactada' }, { now })), 'unauthenticated:');
  assert.equal(await kindOf(server.webCompraEstado(store, { uid: 'u-otro' }, { compraId: uuid(1), estado: 'contactada' }, { now })), 'permission-denied:');
  assert.equal(await kindOf(server.webCompraEstado(store, { uid: 'u-com' }, { compraId: uuid(1), estado: 'nueva' }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.webCompraEstado(store, { uid: 'u-com' }, { compraId: uuid(9), estado: 'descartada' }, { now })), 'not-found:');
  assert.deepEqual(await server.webCompraEstado(store, { uid: 'u-com' }, { compraId: uuid(1), estado: 'descartada' }, { now }), { status: 'ok', estado: 'descartada' });
  const c = await store.get('loopa_web_compras', uuid(1));
  assert.equal(c.estado, 'descartada');
  assert.equal(c.atendidaPor, 'u-com');
});

test('el portal nace con la compra y la muestra en espera hasta que entra la compra de puntos', async () => {
  const store = tienda();
  store.seed('frame_workspaces', 'ws-equipo', { name: 'Producción', memberIds: ['u-com'] });
  const r = await server.webCompra(store, null, base(1), { now, ip: '1.2.3.4' });
  const info = await server.portalPoints(store, null, { token: r.portal }, { now });
  assert.equal(info.disponible, 0);
  assert.deepEqual(info.espera, { plan: { nombre: 'Crecimiento', puntos: 140, precio: 11900 }, piezas: [{ nombre: 'Reel', cantidad: 4 }], fecha: '2026-12-15' });
  // Otro navegador con el mismo WhatsApp no recibe el enlace.
  const otra = await server.webCompra(store, null, base(2), { now, ip: '5.5.5.5' });
  assert.equal(otra.portal, undefined);
  assert.equal(otra.repetida, true);
  // El equipo registra la venta: entra la compra de puntos y la espera se va.
  store.seed('loopa_point_moves', 'm-1', { id: 'm-1', clientId: uuid(1), tipo: 'compra', puntos: 140, saldo: 140, fecha: '2026-12-16', at: '2026-12-16T15:00:00.000Z' });
  const luego = await server.portalPoints(store, null, { token: r.portal }, { now: () => '2026-12-16T16:00:00.000Z' });
  assert.equal(luego.espera, undefined);
});

test('descartar la compra apaga el portal que nació con ella', async () => {
  const store = tienda();
  store.seed('frame_workspaces', 'ws-equipo', { name: 'Producción', memberIds: ['u-com'] });
  const r = await server.webCompra(store, null, base(1), { now, ip: '1.2.3.4' });
  await server.webCompraEstado(store, { uid: 'u-com' }, { compraId: uuid(1), estado: 'descartada' }, { now });
  assert.equal((await store.get('frame_clients', uuid(1))).portalPublished, false);
  assert.equal((await store.get('frame_client_portals', r.portal)).published, false);
  assert.equal(await kindOf(server.portalPoints(store, null, { token: r.portal }, { now })), 'not-found:');
});

// Cuentas del cliente: «si ya tiene puntos, que se loguee».
const cuenta = (uid, email, proveedor = 'password') => ({ uid, token: { email, firebase: { sign_in_provider: proveedor } } });
test('quien compra guarda su acceso desde el portal y después entra con su correo', async () => {
  const store = tienda();
  store.seed('frame_workspaces', 'ws-equipo', { name: 'Producción', memberIds: ['u-com'] });
  const r = await server.webCompra(store, null, base(1), { now, ip: '1.2.3.4' });
  assert.match(r.sesion, /^[a-f0-9]{64}$/, 'el navegador de la compra queda confirmado');
  const info = await server.portalPoints(store, null, { token: r.portal, sesion: r.sesion }, { now });
  assert.equal(info.dispositivo.verificado, true);
  assert.deepEqual(info.cuentas, []);
  // Sin el dispositivo confirmado no se guarda una cuenta.
  assert.equal(await kindOf(server.clienteVincular(store, cuenta('c-1', 'ana@cafe.test'), { token: r.portal }, { now })), 'permission-denied:device_not_verified');
  assert.equal(await kindOf(server.clienteVincular(store, null, { token: r.portal, sesion: r.sesion }, { now })), 'unauthenticated:');
  assert.deepEqual(await server.clienteVincular(store, cuenta('c-1', 'Ana@Cafe.test'), { token: r.portal, sesion: r.sesion }, { now }), { status: 'ok', email: 'ana@cafe.test' });
  assert.deepEqual((await server.portalPoints(store, null, { token: r.portal, sesion: r.sesion }, { now })).cuentas, ['a••@cafe.test']);
  // Entrar con esa cuenta da el portal y una sesión nueva, confirmada.
  const e = await server.clienteEntrar(store, cuenta('c-1', 'ana@cafe.test'), {}, { now });
  assert.equal(e.token, r.portal);
  assert.equal((await server.portalPoints(store, null, { token: e.token, sesion: e.sesion }, { now })).dispositivo.verificado, true);
  // Otra cuenta sin portal no entra; una del equipo no se guarda.
  assert.equal(await kindOf(server.clienteEntrar(store, cuenta('c-2', 'otro@x.test'), {}, { now })), 'failed-precondition:sin_cuenta');
  assert.equal(await kindOf(server.clienteVincular(store, cuenta('u-com', 'com@axioma.test'), { token: r.portal, sesion: r.sesion }, { now })), 'failed-precondition:');
});

test('una cuenta no pasa a otro portal y «Cerrar sesiones» del equipo la deja sin efecto', async () => {
  const store = tienda();
  store.seed('frame_workspaces', 'ws-equipo', { name: 'Producción', memberIds: ['u-com'] });
  const a = await server.webCompra(store, null, base(1), { now, ip: '1.1.1.1' });
  const b = await server.webCompra(store, null, base(2, { telefono: '8888 1234' }), { now, ip: '2.2.2.2' });
  await server.clienteVincular(store, cuenta('c-1', 'ana@cafe.test', 'google.com'), { token: a.portal, sesion: a.sesion }, { now });
  assert.equal(await kindOf(server.clienteVincular(store, cuenta('c-1', 'ana@cafe.test', 'google.com'), { token: b.portal, sesion: b.sesion }, { now })), 'failed-precondition:');
  // El equipo cierra las sesiones del portal: la cuenta guardada antes ya no entra.
  const despues = () => '2026-12-16T10:00:00.000Z';
  await store.transaction(async tx => { tx.update('frame_clients', uuid(1), { portalSesionesDesde: '2026-12-16T09:00:00.000Z' }); });
  assert.equal(await kindOf(server.clienteEntrar(store, cuenta('c-1', 'ana@cafe.test'), {}, { now: despues })), 'failed-precondition:sin_cuenta');
});
