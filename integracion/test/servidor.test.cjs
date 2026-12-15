'use strict';
// Fase 3, tanda 3.1 — funciones del servidor (functions/loopa-server.js) en
// memoria: quién puede vender, la venta de punta a punta hasta las tarjetas,
// errores saneados, configuración faltante y el barrido.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../../functions/production-plan');
const repo = require('../../functions/repositories/sales');
const server = require('../../functions/loopa-server');
const { MemoryStore } = require('../memory-store.cjs');
const { loadFixtures, buildSale } = require('../harness.cjs');

const fx = loadFixtures();
const { COLLECTIONS } = core;
const T = '2026-11-10T15:00:00.000Z';
const now = () => T;
const U = { uid: 'u-com' };

function seeded({ production = true } = {}) {
  // Sin reloj real: config_missing anota la hora con el now inyectado.
  const store = new MemoryStore();
  store.seed('frame_users', 'u-com', { status: 'active' });
  store.seed('frame_users', 'u-prod', { status: 'active' });
  store.seed('frame_users', 'u-pend', { status: 'pending' });
  store.seed('loopa_config', 'access', { commercialUids: ['u-com', 'u-pend'] });
  if (production) store.seed('loopa_config', 'production', { defaultWorkspaceId: fx.context.defaultWorkspaceId, allowedWorkspaceIds: fx.context.allowedWorkspaceIds });
  Object.entries(fx.context.workspaces).forEach(([id, w]) => store.seed('frame_workspaces', id, { name: w.name, memberIds: w.memberIds }));
  Object.entries(fx.context.clients).forEach(([id, c]) => store.seed('frame_clients', id, { id, ...c }));
  store.seed(repo.COUNTERS, 'sales', { next: 1043 });
  fx.services.forEach(sv => store.seed('loopa_services', sv.id, sv));
  return store;
}
let seq = 0;
function draftOf(name, over = {}) {
  const sale = buildSale(structuredClone(fx.scenarios.find(s => s.name === name).sale), fx.services);
  const { n, revision, schemaVersion, ...rest } = sale;
  seq += 1;
  return {
    ...rest, id: `5a1e0000-0000-4000-8000-${String(seq).padStart(12, '0')}`, status: 'confirmed',
    // Lo que manda el navegador: sin snapshot ni plantilla (el servidor los
    // toma del catálogo).
    lines: rest.lines.map(l => ({ lineId: l.lineId, serviceId: l.serviceId, quantity: l.quantity, precio: l.snapshot.precio })),
    commercial: { subtotal: 9000, descuento: 0, total: 9000, pay: 'bac', abonos: [], canal: 'WhatsApp', nota: '', contacto: { telefono: '', email: '' } },
    ...over,
  };
}
const kindOf = (p) => p.then(() => 'ok', e => (e instanceof server.ServerError ? `${e.kind}:${(e.details && e.details.code) || ''}` : `NO-SERVER-ERROR:${e.message}`));

test('sólo el equipo comercial APROBADO vende', async () => {
  const store = seeded();
  const d = { draft: draftOf('plan-mensual') };
  assert.equal(await kindOf(server.createSale(store, null, d, { now })), 'unauthenticated:');
  assert.equal(await kindOf(server.createSale(store, { uid: '' }, d, { now })), 'unauthenticated:');
  assert.equal(await kindOf(server.createSale(store, { uid: 'u-prod' }, d, { now })), 'permission-denied:', 'aprobado pero no comercial');
  assert.equal(await kindOf(server.createSale(store, { uid: 'u-pend' }, d, { now })), 'permission-denied:', 'en la lista pero pendiente');
  assert.equal(await kindOf(server.createSale(store, { uid: 'nadie' }, d, { now })), 'permission-denied:');
  assert.equal(store.list(COLLECTIONS.sales).length, 0, 'nada se escribió');
  for (const fn of [server.updateSale, server.addPayment]) {
    assert.equal(await kindOf(fn(store, { uid: 'u-prod' }, { saleId: 'x', patch: {}, abono: {} }, { now })), 'permission-denied:');
  }
});

test('de punta a punta: vender → evento → tarjetas, igual que el planificador', async () => {
  const store = seeded();
  const draft = draftOf('plan-mensual');
  const r = await server.createSale(store, U, { draft }, { now });
  assert.deepEqual(Object.keys(r).sort(), ['eventId', 'n', 'saleId', 'status', 'version'], 'la respuesta no trae la venta completa');
  assert.equal(r.status, 'created');
  assert.equal(r.n, 1043);
  const done = await server.onEventCreated(store, r.eventId, { now });
  assert.equal(done.status, 'done');
  const tasks = store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === draft.id);
  const sale = await store.get(COLLECTIONS.sales, draft.id);
  // El contexto que arma el servidor desde el proyecto produce lo mismo que
  // el planificador con el contexto de los fixtures (hoy = 10/11 en Tegucigalpa).
  const plan = core.planSale(repo.productionView(sale), { ...fx.context, today: '2026-11-10' }, { eventId: r.eventId });
  assert.deepEqual(tasks.map(t => t.id).sort(), plan.tasks.map(t => t.id).sort());
  assert.equal((await store.get('frame_clients', draft.client.clientId)).hasSales, true);
  // Repetir el mismo evento no duplica.
  assert.equal((await server.onEventCreated(store, r.eventId, { now })).status, 'already_done');
  assert.equal(store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === draft.id).length, tasks.length);
});

test('venta cerrada con ficha: precio de la ficha, rango desde el inicio y una tarjeta por entrega', async () => {
  const store = seeded();
  const ficha = {
    duracion: { cantidad: 1, unidad: 'meses' },
    entregables: [
      { id: 'posts', nombre: 'Post', detalle: 'Copy incluido', cantidad: 4, costo: 100, patron: { tipo: 'repartido' } },
      { id: 'sesion', nombre: 'Sesión de fotos', cantidad: 1, costo: 1500, patron: { tipo: 'dia', dia: 3 } },
      { id: 'rep', nombre: 'Reporte', cantidad: 1, costo: 0, patron: { tipo: 'final' } },
    ],
    proceso: [{ id: 'p1', texto: 'Brief' }, { id: 'p2', texto: 'Producción' }, { id: 'p3', texto: 'Aprobación' }],
    costosExtra: [],
  };
  await server.saveService(store, U, { service: { id: 'SRV-FICHA-1', nombre: 'Plan con ficha', modelo: 'plan', precio: 8000, ficha } }, { now });
  const draft = draftOf('plan-mensual');
  // El navegador manda un precio y un costo inventados: no cuentan.
  draft.lines = [{ lineId: 'l-ficha-1', serviceId: 'SRV-FICHA-1', quantity: 3, precio: 1, costo: 0, inicio: '2026-11-16' }];
  draft.commercial = { ...draft.commercial, subtotal: 8000, total: 8000 };
  const r = await server.createSale(store, U, { draft }, { now });
  const sale = await store.get(COLLECTIONS.sales, draft.id);
  const line = sale.lines[0];
  assert.deepEqual([line.quantity, line.snapshot.precio, line.snapshot.costo, line.inicio, line.fin], [1, 8000, 4 * 100 + 1500, '2026-11-16', '2026-12-16']);
  assert.equal(line.executionPlan, null);
  await server.onEventCreated(store, r.eventId, { now });
  const tasks = store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === draft.id).sort((a, b) => (a.sessionDate < b.sessionDate ? -1 : 1));
  assert.equal(tasks.length, 4 + 1 + 1, 'una tarjeta por entrega');
  assert.deepEqual(tasks.map(t => t.sessionDate), ['2026-11-18', '2026-11-19', '2026-11-27', '2026-12-04', '2026-12-12', '2026-12-16'], 'posts en los días 3, 11, 18 y 26 del rango; sesión el 3.º; reporte al final');
  const sesion = tasks.find(t => t.title.includes('Sesión de fotos'));
  assert.equal(sesion.sessionDate, '2026-11-18', 'el día 3 del rango');
  assert.equal(sesion.deadline, '2026-11-18');
  assert.equal(sesion.startDate, '2026-11-16');
  assert.deepEqual(sesion.checklist.map(c => [c.text, c.done]), [['Brief', false], ['Producción', false], ['Aprobación', false]]);
  assert.ok(tasks.some(t => /Post 2\/4$/.test(t.title)), 'las repetidas llevan n/total');
  assert.equal(tasks.find(t => t.title.includes('Reporte')).sessionDate, '2026-12-16', 'al final del rango');
  assert.ok(tasks.find(t => /Post 1\/4$/.test(t.title)).description.some(b => b.text === 'Copy incluido'), 'el detalle llega a la tarjeta');
  // Tipo de tarjeta: el sugerido por el nombre («Sesión de fotos» → photo); sin pista, «other».
  assert.equal(sesion.type, 'photo');
  assert.equal(tasks.find(t => t.title.includes('Reporte')).type, 'other');
  // Sin fecha de inicio no se vende; un producto incompleto tampoco.
  const d2 = draftOf('plan-mensual'); d2.lines = [{ lineId: 'l-2', serviceId: 'SRV-FICHA-1', quantity: 1 }];
  assert.equal(await kindOf(server.createSale(store, U, { draft: d2 }, { now })), 'invalid-argument:');
  await server.saveService(store, U, { service: { id: 'SRV-FICHA-2', nombre: 'Sin proceso', modelo: 'plan', precio: 1, ficha: { ...ficha, proceso: [] } } }, { now });
  const d3 = draftOf('plan-mensual'); d3.lines = [{ lineId: 'l-3', serviceId: 'SRV-FICHA-2', quantity: 1, inicio: '2026-11-16' }];
  assert.equal(await kindOf(server.createSale(store, U, { draft: d3 }, { now })), 'failed-precondition:service_not_ready');
  // Mover el inicio de una línea ya vendida recalcula el fin; el precio queda.
  // Antes, alguien ya trabajó una tarjeta (responsable y un paso hecho).
  const trabajada = tasks.find(t => t.title.includes('Sesión de fotos'));
  await store.transaction(async tx => { await tx.get(COLLECTIONS.tasks, trabajada.id); tx.update(COLLECTIONS.tasks, trabajada.id, { assignees: ['u-prod'], checklist: trabajada.checklist.map((c, i) => ({ ...c, done: i === 0 })), status: 'producing' }); });
  const moved = await server.updateSale(store, U, { saleId: draft.id, patch: { lines: [{ lineId: 'l-ficha-1', serviceId: 'SRV-FICHA-1', quantity: 1, precio: 5, inicio: '2026-12-01' }] }, expectedVersion: sale.version }, { now });
  assert.equal(moved.status, 'updated');
  const l2 = (await store.get(COLLECTIONS.sales, draft.id)).lines[0];
  assert.deepEqual([l2.inicio, l2.fin, l2.snapshot.precio], ['2026-12-01', '2027-01-01', 8000]);
  // Las tarjetas se reprograman solas: cambian sólo las fechas.
  const re = await server.onEventCreated(store, moved.eventId, { now });
  assert.equal(re.status, 'done');
  const despues = store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === draft.id);
  assert.equal(despues.length, 6, 'no se crearon tarjetas nuevas');
  const s2 = despues.find(t => t.id === trabajada.id);
  assert.deepEqual([s2.sessionDate, s2.deadline, s2.startDate], ['2026-12-03', '2026-12-03', '2026-12-01'], 'la sesión pasa al día 3 del nuevo rango');
  assert.deepEqual([s2.status, s2.assignees, s2.checklist.map(c => c.done)], ['producing', ['u-prod'], [true, false, false]], 'el trabajo hecho queda');
  assert.equal(despues.find(t => t.title.includes('Reporte')).sessionDate, '2027-01-01');
  assert.equal((await store.get(COLLECTIONS.sales, draft.id)).operations.status, 'ready');
  // Volver a procesar lo mismo no cambia nada.
  assert.equal((await server.onEventCreated(store, moved.eventId, { now })).status, 'already_done');
});

test('ítems y combos: se guardan, no se venden con dinero y un ítem nuevo actualiza sus combos', async () => {
  const store = seeded();
  const item = (id, nombre, it) => server.saveService(store, U, { service: { id, clase: 'item', nombre, modelo: 'unitario', precio: 900, item: it } }, { now });
  await item('SRV-I-REEL', 'Reel', { tipo: 'reel', dias: 3, costo: 400, proceso: [{ id: 'g', texto: 'Guion' }, { id: 'e', texto: 'Edición' }] });
  await item('SRV-I-LOGO', 'Logo', { tipo: 'other', dias: 7, costo: 1000, proceso: [{ id: 'b', texto: 'Bocetos' }, { id: 'a', texto: 'Arte final' }] });
  const reel = await store.get('loopa_services', 'SRV-I-REEL');
  assert.deepEqual([reel.clase, reel.costo, reel.item.dias, reel.ficha.entregables[0].patron.tipo], ['item', 400, 3, 'final']);
  // Combo con los dos ítems.
  const ficha = { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [
    { itemId: 'SRV-I-REEL', cantidad: 2, patron: { tipo: 'repartido' } },
    { itemId: 'SRV-I-LOGO', cantidad: 1, patron: { tipo: 'dia', dia: 10 } },
  ], proceso: [], costosExtra: [{ concepto: 'Pauta', monto: 500 }] };
  await server.saveService(store, U, { service: { id: 'SRV-P-1', clase: 'paquete', nombre: 'Marca y redes', modelo: 'plan', precio: 6000, ficha } }, { now });
  const paq = await store.get('loopa_services', 'SRV-P-1');
  assert.deepEqual([paq.costo, paq.ficha.entregables.map(e => e.nombre).join('+')], [2 * 400 + 1000 + 500, 'Reel+Logo']);
  // Un combo con un ítem que no existe no se guarda; un ítem no pasa a combo.
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'SRV-P-2', clase: 'paquete', nombre: 'X', modelo: 'plan', precio: 1, ficha: { ...ficha, entregables: [{ itemId: 'SRV-NO', cantidad: 1 }] } } }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'SRV-I-REEL', clase: 'paquete', nombre: 'Reel', modelo: 'plan', precio: 1, ficha } }, { now })), 'invalid-argument:');
  // Sistema de puntos (ADR-0005): con dinero solo se venden paquetes de puntos;
  // el combo y el ítem se piden con el saldo del cliente.
  for (const serviceId of ['SRV-P-1', 'SRV-I-LOGO']) {
    const d = draftOf('plan-mensual');
    d.lines = [{ lineId: 'l-1', serviceId, quantity: 1, inicio: '2026-11-16' }];
    assert.equal(await kindOf(server.createSale(store, U, { draft: d }, { now })), 'failed-precondition:service_not_for_sale', serviceId);
  }
  // Cambiar el ítem actualiza el combo.
  const res = await item('SRV-I-REEL', 'Reel vertical', { tipo: 'reel', dias: 3, costo: 450, proceso: [{ id: 'g', texto: 'Guion' }] });
  assert.equal(res.paquetesActualizados, 1);
  const paq2 = await store.get('loopa_services', 'SRV-P-1');
  assert.deepEqual([paq2.costo, paq2.ficha.entregables[0].nombre, paq2.ficha.entregables[0].proceso.length], [2 * 450 + 1000 + 500, 'Reel vertical', 1]);
});

test('ítem «sólo en paquetes» de antes: no se vende con dinero, pero se pide con puntos; los combos ya no se piden', async () => {
  const store = seeded();
  const cliente = draftOf('plan-mensual').client.clientId;
  store.seed('frame_users', 'u-dueno', { status: 'active', platformAdmin: true });
  const D = { uid: 'u-dueno' };
  await server.saveService(store, U, { service: { id: 'SRV-I-VISITA', clase: 'item', nombre: 'Visita de producción', modelo: 'unitario', precio: 0, item: { tipo: 'photo', dias: 1, soloPaquete: true, puntos: 5, proceso: [{ id: 'c', texto: 'Coordinación' }] } } }, { now });
  assert.equal((await store.get('loopa_services', 'SRV-I-VISITA')).item.soloPaquete, true);
  const ficha = { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [{ id: 'v1', itemId: 'SRV-I-VISITA', cantidad: 1, patron: { tipo: 'dia', dia: 1 } }, { id: 'v2', itemId: 'SRV-I-VISITA', cantidad: 1, patron: { tipo: 'dia', dia: 15 } }], proceso: [], costosExtra: [] };
  await server.saveService(store, U, { service: { id: 'SRV-P-V', clase: 'paquete', nombre: 'Con visitas', modelo: 'plan', precio: 1000, ficha } }, { now });
  for (const serviceId of ['SRV-I-VISITA', 'SRV-P-V']) {
    const d = draftOf('plan-mensual');
    d.lines = [{ lineId: 'l-1', serviceId, quantity: 1, inicio: '2026-11-16' }];
    assert.equal(await kindOf(server.createSale(store, U, { draft: d }, { now })), 'failed-precondition:service_not_for_sale', serviceId);
  }
  await server.pointsAdjust(store, D, { clientId: cliente, puntos: 50, nota: 'Saldo inicial', opId: 'op-0', vigenciaDias: 30 }, { now });
  const solo = await server.pointsOrder(store, D, { clientId: cliente, opId: 'op-1', lineas: [{ serviceId: 'SRV-I-VISITA', cantidad: 2 }] }, { now });
  assert.deepEqual([solo.status, solo.puntos, solo.tarjetas, solo.saldo], ['ok', 10, 2, 40]);
  assert.equal(await kindOf(server.pointsOrder(store, D, { clientId: cliente, opId: 'op-2', lineas: [{ serviceId: 'SRV-P-V' }] }, { now })), 'failed-precondition:service_not_for_points', 'desde el 2026-12-10 con puntos se piden ítems');
  const tareas = store.list('frame_projects').filter(p => p.modalidad && p.modalidad.pedidoId === solo.pedidoId);
  // La agenda: la primera al terminar su día de producción; la otra, a mitad del período de 30 días.
  assert.deepEqual(tareas.map(t => t.sessionDate).sort(), ['2026-11-11', '2026-11-25']);
  assert.ok(tareas.every(t => t.type === 'photo' && t.checklist.length === 1));
});

test('el contexto usa la fecha local de Tegucigalpa, no la UTC', async () => {
  const store = seeded();
  // 03:00 UTC del 10 = 21:00 del 9 en Tegucigalpa.
  assert.equal((await server.loadContext(store, 'cli-demo-cafe-aurora', '2026-11-10T03:00:00.000Z')).today, '2026-11-09');
  const ctx = await server.loadContext(store, 'cli-demo-cafe-aurora', T);
  assert.deepEqual(Object.keys(ctx.clients), ['cli-demo-cafe-aurora'], 'sólo la ficha de la venta');
  assert.deepEqual(Object.keys(ctx.workspaces), fx.context.allowedWorkspaceIds, 'sólo tableros habilitados');
});

test('errores del dominio: código estable para la app, sin datos internos', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia');
  await server.createSale(store, U, { draft }, { now });
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: draft.id, patch: { entrega: '2026-11-25' }, expectedVersion: 7 }, { now })), 'aborted:version_conflict');
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: 'no-existe', patch: { entrega: '2026-11-25' }, expectedVersion: 1 }, { now })), 'not-found:not_found');
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: draft.id, patch: { n: 1 }, expectedVersion: 1 }, { now })), 'invalid-argument:field_not_editable');
  assert.equal(await kindOf(server.createSale(store, U, { draft: draftOf('plan-mensual', { client: { clientId: 'no-existe', nombre: 'X', empresa: '' } }) }, { now })), 'failed-precondition:client_unknown');
  const base = draftOf('plan-mensual');
  // Fecha imposible: la valida el contrato y vuelve con sus problemas.
  const malo = { ...base, fecha: '2026-13-45' };
  assert.equal(await kindOf(server.createSale(store, U, { draft: { ...base, lines: base.lines.map(l => ({ ...l, quantity: 0 })) } }, { now })), 'invalid-argument:', 'cantidad 0');
  assert.equal(await kindOf(server.createSale(store, U, { draft: { ...base, lines: base.lines.map(l => ({ ...l, quantity: 1.5 })) } }, { now })), 'invalid-argument:', 'cantidad no entera');
  const e = await server.createSale(store, U, { draft: malo }, { now }).catch(x => x);
  assert.equal(e.kind, 'invalid-argument');
  assert.ok(Array.isArray(e.details.issues) && e.details.issues.length > 0, 'trae los problemas de validación');
  assert.equal(await kindOf(server.createSale(store, U, { draft: 'x' }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: 'a/b', patch: {} }, { now })), 'invalid-argument:');
  const pay = { id: 'AB-1', fecha: '2026-11-10', monto: 4000, metodo: 'bac' };
  assert.equal((await server.addPayment(store, U, { saleId: draft.id, abono: pay })).status, 'added');
  assert.equal(await kindOf(server.addPayment(store, U, { saleId: draft.id, abono: { ...pay, monto: 1 } })), 'failed-precondition:payment_conflict');
  // Un error inesperado no filtra su mensaje.
  const raro = server.toServerError(Object.assign(new Error('fallo con ana@example.com en 10.0.0.5'), { code: 'algo_raro' }));
  assert.deepEqual([raro.kind, raro.message, raro.details], ['internal', 'Error interno del servidor', { code: 'internal' }]);
});

test('sin configuración de producción el evento queda pendiente y el barrido lo retoma después', async () => {
  const store = seeded({ production: false });
  const draft = draftOf('paquete-mismo-dia');
  // Sin configuración ni siquiera se vende (no se sabe qué tableros valen).
  assert.equal(await kindOf(server.createSale(store, U, { draft }, { now })), 'failed-precondition:config_missing');
  // Con configuración se vende; si después se pierde con eventos en cola…
  store.seed('loopa_config', 'production', { defaultWorkspaceId: fx.context.defaultWorkspaceId, allowedWorkspaceIds: fx.context.allowedWorkspaceIds });
  const r = await server.createSale(store, U, { draft }, { now });
  store.seed('loopa_config', 'production', {});
  await assert.rejects(server.onEventCreated(store, r.eventId, { now }), e => e.code === 'config_missing');
  const ev = await store.get(COLLECTIONS.events, r.eventId);
  assert.equal(ev.status, 'pending', 'no se pierde ni se marca hecho');
  assert.equal(ev.lastError.code, 'config_missing', 'el motivo queda a la vista en el evento');
  const sinConfig = await server.sweep(store, { now });
  assert.equal(sinConfig.sales[0].error.code, 'config_missing', 'el barrido lo informa y sigue');
  store.seed('loopa_config', 'production', { defaultWorkspaceId: fx.context.defaultWorkspaceId, allowedWorkspaceIds: fx.context.allowedWorkspaceIds });
  const s = await server.sweep(store, { now });
  assert.equal(s.due, 1);
  assert.equal(s.sales[0].events[0].status, 'done');
  assert.ok(store.list(COLLECTIONS.tasks).some(t => t.sourceSaleId === draft.id));
});

test('el barrido retoma un evento fallido cumplida la espera, y sólo entonces', async () => {
  const store = seeded();
  const draft = draftOf('plan-mensual');
  const r = await server.createSale(store, U, { draft }, { now });
  store.injectFault({ op: 'tx-create', collection: COLLECTIONS.tasks, after: 1 });
  assert.equal((await server.onEventCreated(store, r.eventId, { now })).status, 'failed');
  assert.equal((await server.sweep(store, { now })).due, 0, 'todavía en espera');
  const later = () => '2026-11-10T15:05:00.000Z';
  const s = await server.sweep(store, { now: later });
  assert.equal(s.sales[0].events[0].status, 'done');
  assert.equal(store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === draft.id).length, 4);
});

test('functions/index.js: codebase propio, sólo envoltorios, y firebase.json no toca a FRAME', () => {
  const root = path.join(__dirname, '..', '..');
  const idx = fs.readFileSync(path.join(root, 'functions', 'index.js'), 'utf8');
  const NOMBRES = ['loopaCreateSale', 'loopaUpdateSale', 'loopaAddPayment', 'loopaRemovePayment', 'loopaSaveClient', 'loopaSaveService', 'loopaOnEventCreated', 'loopaSweepEvents',
    'loopaPointsInfo', 'loopaPointsAdjust', 'loopaPointsOrder', 'loopaPointsRefund', 'loopaPointsCatalog',
    'loopaPointsSchedule', 'loopaPointsReturn', 'loopaPortalPoints', 'loopaPortalOrder', 'loopaPortalCancel',
    'loopaPortalCodigo', 'loopaPortalVerificar', 'loopaPortalSalir', 'loopaPortalAccesoEquipo', 'loopaPortalSwap', 'loopaPortalComment',
    'loopaAgenteContent', 'loopaAgenteSimular', 'loopaWebCompra', 'loopaWebCompraEstado', 'loopaClienteVincular', 'loopaClienteEntrar'];
  NOMBRES.forEach(n => assert.match(idx, new RegExp(`exports\\.${n} =`)));
  assert.equal((idx.match(/exports\.\w+ =/g) || []).length, NOMBRES.length, 'ninguna función de más (las de FRAME viven en su repo)');
  assert.match(idx, /document: 'loopa_integration_events\/\{eventId\}'/);
  assert.doesNotMatch(idx, /\.delete\(|recursiveDelete/);
  const fb = JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8'));
  assert.deepEqual(fb.functions.map(f => f.codebase), ['loopa'], 'codebase separado: publicar no borra las funciones de FRAME');
  assert.equal(fb.firestore, undefined, 'las reglas no se publican desde acá por accidente');
  assert.equal(fs.existsSync(path.join(root, '.firebaserc')), false, 'sin proyecto por defecto: publicar exige elegirlo a mano');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'functions', 'package.json'), 'utf8'));
  Object.values(pkg.dependencies).forEach(v => assert.match(v, /^\d+\.\d+\.\d+$/, 'versiones fijas'));
});

// ── Revisión de la tanda 3.1 ──────────────────────────────────────

test('cambiar el cliente antes de procesar: cada evento usa SU cliente y la venta no queda trabada', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia', { client: { clientId: 'cli-demo-cafe-aurora', nombre: 'Café Aurora', empresa: '' } });
  const r = await server.createSale(store, U, { draft }, { now });
  // Antes de que corra el trigger del primer evento, se cambia el cliente.
  const upd = await server.updateSale(store, U, { saleId: draft.id, patch: { client: { clientId: 'cli-demo-ferreteria-norte', nombre: 'Ferretería Norte', empresa: '' } }, expectedVersion: 1 }, { now });
  const first = await server.onEventCreated(store, r.eventId, { now });
  assert.equal(first.status, 'superseded');
  assert.equal(first.drained, 1, 'la cola de la venta se vació');
  assert.equal((await store.get(COLLECTIONS.events, upd.eventId)).status, 'done', 'el evento nuevo se planificó con el cliente nuevo');
  const tasks = store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === draft.id);
  assert.ok(tasks.length > 0 && tasks.every(t => t.clientId === 'cli-demo-ferreteria-norte'));
  assert.equal((await store.get(COLLECTIONS.sales, draft.id)).operations.status, 'ready');
});

test('al soltar el candado, el evento que esperaba se procesa enseguida (no a los 7 minutos)', async () => {
  const store = seeded();
  const draft = draftOf('plan-mensual');
  const r = await server.createSale(store, U, { draft }, { now });
  const upd = await server.updateSale(store, U, { saleId: draft.id, patch: { entrega: '2026-12-01' }, expectedVersion: 1 }, { now });
  // Otro worker tiene el candado de la venta: el evento nuevo queda esperando.
  store.merge(COLLECTIONS.sales, draft.id, { lock: { eventId: r.eventId, token: 'otro:t', until: '2026-11-10T15:02:00.000Z' } });
  assert.equal((await server.onEventCreated(store, upd.eventId, { now })).status, 'sale_busy');
  assert.equal((await store.get(COLLECTIONS.events, upd.eventId)).waitingUntil, '2026-11-10T15:02:00.000Z');
  // El dueño del candado termina; su drenaje toma al que esperaba YA.
  store.merge(COLLECTIONS.sales, draft.id, { lock: null });
  const done = await server.onEventCreated(store, r.eventId, { now });
  assert.equal(done.drained, 1);
  assert.equal((await store.get(COLLECTIONS.events, upd.eventId)).status, 'done');
});

test('el barrido retoma un lease vencido', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia');
  const r = await server.createSale(store, U, { draft }, { now });
  store.merge(COLLECTIONS.events, r.eventId, { status: 'processing', leaseOwner: 'muerto:x', leaseUntil: '2026-11-10T14:00:00.000Z', attempts: 1 });
  const s = await server.sweep(store, { now });
  assert.equal(s.due, 1);
  assert.equal(s.sales[0].events[0].status, 'done');
});

test('"hoy" sale del instante inyectado (no del reloj real) y en Tegucigalpa', async () => {
  const store = seeded();
  assert.equal((await server.loadContext(store, null, '2027-03-05T12:00:00.000Z')).today, '2027-03-05');
  assert.equal((await server.loadContext(store, null, '2027-03-06T03:00:00.000Z')).today, '2027-03-05', '21:00 del 5 en Tegucigalpa');
});

test('el contexto trae columnas y tipos del tablero (config de FRAME)', async () => {
  const store = seeded();
  const ws = fx.context.defaultWorkspaceId;
  store.seed(`frame_workspaces/${ws}/config`, 'kanban_columns', { columns: [{ id: 'producing' }, { id: 'delivered' }] });
  store.seed(`frame_workspaces/${ws}/config`, 'project_types', { types: [{ id: 'reel' }, { id: 'photo' }] });
  const ctx = await server.loadContext(store, null, T);
  assert.deepEqual(ctx.workspaces[ws].statusIds, ['producing', 'delivered', 'archived']);
  assert.deepEqual(ctx.workspaces[ws].typeIds, ['reel', 'photo']);
  // Sin la columna inicial de la plantilla, el planificador lo frena con un motivo claro.
  const draft = draftOf('paquete-mismo-dia');
  const r = await server.createSale(store, U, { draft }, { now });
  const res = await server.onEventCreated(store, r.eventId, { now });
  assert.equal(res.status, 'needs_attention');
  assert.ok(res.issues.some(i => i.code === 'template.status.unknown'));
});

test('sólo se vende a fichas de los tableros habilitados; ajena o inexistente dan el mismo error', async () => {
  const store = seeded();
  const ajena = draftOf('paquete-mismo-dia', { client: { clientId: 'cli-demo-cliente-ajeno', nombre: 'X', empresa: '' } });
  assert.equal(await kindOf(server.createSale(store, U, { draft: ajena }, { now })), 'failed-precondition:client_unknown');
  assert.equal(await kindOf(server.createSale(store, U, { draft: draftOf('paquete-mismo-dia', { client: { clientId: 'no-existe', nombre: 'X', empresa: '' } }) }, { now })), 'failed-precondition:client_unknown');
  assert.equal(store.list(COLLECTIONS.sales).length, 0);
  assert.equal((await store.get('frame_clients', 'cli-demo-cliente-ajeno')).hasSales, undefined, 'la ficha ajena no queda marcada');
  const ok = draftOf('paquete-mismo-dia');
  await server.createSale(store, U, { draft: ok }, { now });
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: ok.id, patch: { client: { clientId: 'cli-demo-cliente-ajeno', nombre: 'X', empresa: '' } }, expectedVersion: 1 }, { now })), 'failed-precondition:client_unknown');
});

test('auditoría: quién vendió, quién cambió el estado y quién cobró (y no se falsifica)', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia', { status: 'draft' });
  await server.createSale(store, U, { draft }, { now });
  let sale = await store.get(COLLECTIONS.sales, draft.id);
  assert.equal(sale.createdBy, 'u-com');
  assert.equal(sale.estadoLog[0].by, 'u-com');
  await server.updateSale(store, U, { saleId: draft.id, patch: { status: 'confirmed' }, expectedVersion: 1 }, { now });
  sale = await store.get(COLLECTIONS.sales, draft.id);
  assert.deepEqual([sale.updatedBy, sale.estadoLog[1].by], ['u-com', 'u-com']);
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: draft.id, patch: { createdBy: 'otro' }, expectedVersion: 2 }, { now })), 'invalid-argument:field_not_editable');
  const pay = { id: 'AB-1', fecha: '2026-11-10', monto: 1000, metodo: 'bac', registradoPor: 'falso' };
  assert.equal((await server.addPayment(store, U, { saleId: draft.id, abono: pay })).status, 'added');
  assert.equal((await store.get(COLLECTIONS.sales, draft.id)).commercial.abonos[0].registradoPor, 'u-com', 'lo pone el servidor');
  const { registradoPor, ...sinQuien } = pay;
  assert.equal((await server.addPayment(store, U, { saleId: draft.id, abono: sinQuien })).status, 'existing', 'reintentar sigue siendo idempotente');
  assert.equal(await kindOf(server.addPayment(store, U, { saleId: draft.id, abono: { id: 'AB-2', fecha: '2026-11-10', monto: 99999, metodo: 'bac' } })), 'failed-precondition:payment_exceeds_total');
});

test('todas las acciones rechazan igual a quien no puede vender', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia');
  await server.createSale(store, U, { draft }, { now });
  const args = { saleId: draft.id, patch: { entrega: '2026-12-01' }, expectedVersion: 1, abono: { id: 'AB-1', fecha: '2026-11-10', monto: 1, metodo: 'bac' } };
  for (const fn of [server.updateSale, server.addPayment]) {
    assert.equal(await kindOf(fn(store, null, args, { now })), 'unauthenticated:');
    assert.equal(await kindOf(fn(store, { uid: 'u-pend' }, args, { now })), 'permission-denied:');
    assert.equal(await kindOf(fn(store, { uid: 'nadie' }, args, { now })), 'permission-denied:');
    assert.equal(await kindOf(fn(store, { uid: 'u-prod' }, args, { now })), 'permission-denied:');
  }
  assert.equal((await store.get(COLLECTIONS.sales, draft.id)).version, 1, 'nada cambió');
});

test('errores transitorios: la app sabe que puede reintentar', () => {
  for (const code of ['unavailable', 'deadline-exceeded', 'resource-exhausted']) {
    assert.equal(server.toServerError(Object.assign(new Error('x'), { code })).kind, 'unavailable', code);
  }
  assert.equal(server.toServerError(Object.assign(new Error('demasiado grande'), { code: 'invalid-argument' })).kind, 'invalid-argument');
});

// ── Tanda 3.2: las líneas salen del catálogo ──────────────────────

test('nadie inventa la plantilla de producción: las líneas se arman del catálogo', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia');
  const falsa = { ...draft, lines: draft.lines.map(l => ({ ...l, executionPlan: { enabled: true, version: 99, templates: [] } })) };
  assert.equal(await kindOf(server.createSale(store, U, { draft: falsa }, { now })), 'invalid-argument:', 'campos no permitidos en la línea');
  const conSnapshot = { ...draft, lines: draft.lines.map(l => ({ ...l, snapshot: { nombre: 'X' } })) };
  assert.equal(await kindOf(server.createSale(store, U, { draft: conSnapshot }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.createSale(store, U, { draft: { ...draft, lines: [{ lineId: 'l1', serviceId: 'SRV-NO-EXISTE', quantity: 1 }] } }, { now })), 'failed-precondition:service_unknown');
  const svc = fx.services[0];
  store.seed('loopa_services', svc.id, { ...svc, activo: false });
  assert.equal(await kindOf(server.createSale(store, U, { draft: { ...draft, lines: [{ lineId: 'l1', serviceId: svc.id, quantity: 1 }] } }, { now })), 'failed-precondition:service_unknown', 'archivado no se vende');
  assert.equal(await kindOf(server.createSale(store, U, { draft: { ...draft, lines: [] } }, { now })), 'invalid-argument:');
  assert.equal(store.list(COLLECTIONS.sales).length, 0);
  // La venta válida guarda la plantilla del CATÁLOGO, con su versión.
  await server.createSale(store, U, { draft }, { now });
  const sale = await store.get(COLLECTIONS.sales, draft.id);
  sale.lines.forEach(l => {
    const cat = fx.services.find(sv => sv.id === l.serviceId);
    assert.deepEqual(l.executionPlan, cat.executionPlan || null);
    assert.equal(l.snapshot.nombre, cat.nombre);
  });
});

test('editar una venta: las líneas existentes conservan su plantilla congelada; las nuevas toman la vigente', async () => {
  const store = seeded();
  const draft = draftOf('fechas-distintas');
  await server.createSale(store, U, { draft }, { now });
  const before = await store.get(COLLECTIONS.sales, draft.id);
  // El catálogo cambia después de vender.
  const conPlan = fx.services.filter(sv => sv.executionPlan);
  conPlan.forEach(sv => store.seed('loopa_services', sv.id, { ...sv, nombre: `${sv.nombre} (nuevo)`, executionPlan: { ...sv.executionPlan, version: sv.executionPlan.version + 1 } }));
  const first = before.lines[0];
  const nueva = { lineId: 'l-nueva', serviceId: conPlan[0].id, quantity: 1 };
  const lines = [...before.lines.map(l => ({ lineId: l.lineId, serviceId: l.serviceId, quantity: l.quantity + (l.lineId === first.lineId ? 1 : 0), precio: l.snapshot.precio })), nueva];
  const upd = await server.updateSale(store, U, { saleId: draft.id, patch: { lines }, expectedVersion: before.version }, { now });
  assert.equal(upd.status, 'updated');
  const after = await store.get(COLLECTIONS.sales, draft.id);
  const viejo = after.lines.find(l => l.lineId === first.lineId);
  assert.equal(viejo.quantity, first.quantity + 1);
  assert.deepEqual([viejo.snapshot.nombre, viejo.executionTemplateVersion], [first.snapshot.nombre, first.executionTemplateVersion], 'conserva lo que se vendió');
  const agregada = after.lines.find(l => l.lineId === 'l-nueva');
  assert.equal(agregada.executionTemplateVersion, conPlan[0].executionPlan.version + 1, 'la línea nueva toma la plantilla vigente');
});

// ── Tanda 3.2: clientes, servicios y avance desde LOOPA ───────────

test('cliente nuevo desde LOOPA: lo crea el servidor, en el tablero por defecto, una sola vez', async () => {
  const store = seeded();
  const id = '0c11e000-0000-4000-8000-000000000001';
  const datos = { id, nombre: '  Panadería Sol  ', empresa: 'Sol S.A.', telefono: '9999-1234', email: 'hola@sol.hn', canal: 'WhatsApp' };
  assert.deepEqual(await server.saveClient(store, U, { client: datos }, { now }), { status: 'created', clientId: id });
  const doc = await store.get('frame_clients', id);
  assert.equal(doc.workspaceId, fx.context.defaultWorkspaceId);
  assert.equal(doc.name, 'Panadería Sol');
  assert.deepEqual([doc.commercial.telefono, doc.commercial.email, doc.createdBy], ['9999-1234', 'hola@sol.hn', 'u-com']);
  // Repetir (doble clic) no duplica: actualiza lo comercial.
  assert.equal((await server.saveClient(store, U, { client: { ...datos, telefono: '8888-0000' } }, { now })).status, 'updated');
  assert.equal((await store.get('frame_clients', id)).commercial.telefono, '8888-0000');
  assert.equal((await store.get('frame_clients', id)).name, 'Panadería Sol', 'el nombre de la ficha no cambia desde LOOPA');
  // Y se le puede vender enseguida.
  const draft = draftOf('paquete-mismo-dia', { client: { clientId: id, nombre: 'Panadería Sol', empresa: 'Sol S.A.' } });
  assert.equal((await server.createSale(store, U, { draft }, { now })).status, 'created');
});

test('clientes: ajenos, sin nombre o con id no-UUID se rechazan; sólo comerciales', async () => {
  const store = seeded();
  assert.equal(await kindOf(server.saveClient(store, U, { client: { id: 'cli-demo-cliente-ajeno', nombre: 'X' } }, { now })), 'failed-precondition:client_unknown');
  assert.equal(await kindOf(server.saveClient(store, U, { client: { id: 'CL-123', nombre: 'Nuevo' } }, { now })), 'failed-precondition:client_unknown', 'alta exige UUID; mismo error que una ajena (no revela ids)');
  assert.equal(await kindOf(server.saveClient(store, U, { client: { id: '0c11e000-0000-4000-8000-000000000002', nombre: '  ' } }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.saveClient(store, { uid: 'u-prod' }, { client: { id: '0c11e000-0000-4000-8000-000000000003', nombre: 'X' } }, { now })), 'permission-denied:');
  // Una ficha migrada (id viejo) sí se edita.
  assert.equal((await server.saveClient(store, U, { client: { id: 'cli-demo-cafe-aurora', nombre: 'Café Aurora', telefono: '2222-0000' } }, { now })).status, 'updated');
});

test('servicios desde LOOPA: lo comercial sí, la plantilla de producción no', async () => {
  const store = seeded();
  const conPlan = fx.services.find(sv => sv.executionPlan);
  const r = await server.saveService(store, U, { service: { ...conPlan, nombre: 'Renombrado', precio: 123, executionPlan: { enabled: true, version: 999, templates: [] } } }, { now });
  assert.equal(r.status, 'updated');
  const doc = await store.get('loopa_services', conPlan.id);
  assert.deepEqual([doc.nombre, doc.precio, doc.updatedBy], ['Renombrado', 123, 'u-com']);
  assert.deepEqual(doc.executionPlan, conPlan.executionPlan, 'la plantilla no viaja desde LOOPA');
  const nuevo = await server.saveService(store, U, { service: { id: 'SRV-NUEVO-1', nombre: 'Fotos producto', modelo: 'unitario', precio: 50, costo: 10 } }, { now });
  assert.equal(nuevo.status, 'created');
  assert.equal((await store.get('loopa_services', 'SRV-NUEVO-1')).executionPlan, null, 'nace sin plantilla: vende, no genera producción');
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'otra/cosa', nombre: 'X', modelo: 'unitario', precio: 1, costo: 0 } }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'SRV-X', nombre: 'X', modelo: 'raro', precio: 1, costo: 0 } }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'SRV-X', nombre: 'X', modelo: 'unitario', precio: -1, costo: 0 } }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'SRV-X', nombre: 'X', modelo: 'especial', precio: 1, costo: 0, specialClientId: 'cli-demo-cliente-ajeno' } }, { now })), 'failed-precondition:client_unknown');
  assert.equal(await kindOf(server.saveService(store, { uid: 'u-prod' }, { service: { id: 'SRV-X', nombre: 'X', modelo: 'unitario', precio: 1, costo: 0 } }, { now })), 'permission-denied:');
});

test('ficha del producto: se guarda normalizada y el costo sale de ella', async () => {
  const store = seeded();
  const ficha = {
    duracion: { cantidad: 1, unidad: 'meses' },
    entregables: [{ id: 'posts', nombre: 'Post', cantidad: 12, costo: 100, patron: { tipo: 'repartido' } }, { nombre: 'Sesión', costo: 1500, patron: { tipo: 'dia', dia: 3 }, hack: true }],
    proceso: [{ texto: 'Idea' }, { texto: '' }],
    costosExtra: [{ concepto: 'Pauta', monto: 2000 }],
    executionPlan: { enabled: true },
  };
  await server.saveService(store, U, { service: { id: 'SRV-PLAN-1', nombre: 'Plan redes', modelo: 'plan', precio: 10000, costo: 1, ficha } }, { now });
  const doc = await store.get('loopa_services', 'SRV-PLAN-1');
  assert.equal(doc.costo, 12 * 100 + 1500 + 2000, 'el costo escrito a mano no cuenta');
  assert.equal(doc.ficha.entregables[1].hack, undefined);
  assert.equal(doc.ficha.entregables[1].id, 'e2');
  assert.deepEqual(doc.ficha.proceso, [{ id: 'p1', texto: 'Idea' }]);
  assert.equal(doc.ficha.executionPlan, undefined);
  assert.equal(doc.executionPlan, null, 'la plantilla sigue sin viajar desde LOOPA');
  // Sin ficha, el costo es el de siempre (servicios viejos).
  await server.saveService(store, U, { service: { id: 'SRV-PLAN-1', nombre: 'Plan redes', modelo: 'plan', precio: 10000, costo: 50 } }, { now });
  const d2 = await store.get('loopa_services', 'SRV-PLAN-1');
  assert.equal(d2.costo, 50);
  assert.ok(d2.ficha, 'guardar sin ficha no la borra');
});

test('avance comercial (D17): se guarda, no genera eventos y sólo con valores conocidos', async () => {
  const store = seeded();
  const draft = draftOf('paquete-mismo-dia');
  await server.createSale(store, U, { draft }, { now });
  const eventos = () => store.list(COLLECTIONS.events).length;
  const antes = eventos();
  const r = await server.updateSale(store, U, { saleId: draft.id, patch: { legacyProductionState: 'en-proceso' }, expectedVersion: 1 }, { now });
  assert.deepEqual([r.status, r.eventId], ['updated', null]);
  assert.equal(eventos(), antes, 'no toca producción');
  const sale = await store.get(COLLECTIONS.sales, draft.id);
  assert.deepEqual([sale.legacyProductionState, sale.revision], ['en-proceso', 1]);
  assert.equal(await kindOf(server.updateSale(store, U, { saleId: draft.id, patch: { legacyProductionState: 'cancelado' }, expectedVersion: 2 }, { now })), 'invalid-argument:invalid', 'cancelar es cambiar el estado de la venta, no el avance');
});

test('al crear, el avance sólo acepta valores conocidos', async () => {
  const store = seeded();
  for (const malo of ['cancelado', 'listo', 7]) {
    assert.equal(await kindOf(server.createSale(store, U, { draft: draftOf('paquete-mismo-dia', { legacyProductionState: malo }) }, { now })), 'invalid-argument:invalid', String(malo));
  }
  const ok = draftOf('paquete-mismo-dia', { legacyProductionState: 'revision' });
  await server.createSale(store, U, { draft: ok }, { now });
  assert.equal((await store.get(COLLECTIONS.sales, ok.id)).legacyProductionState, 'revision');
});

test('combo abierto (consultoría): no se vende con dinero ni se pide con puntos; un ítem especial es de un solo cliente', async () => {
  const store = seeded();
  const cliente = draftOf('plan-mensual').client.clientId;
  const otro = Object.keys(fx.context.clients).find(id => id !== cliente);
  store.seed('frame_users', 'u-dueno', { status: 'active', platformAdmin: true });
  const D = { uid: 'u-dueno' };
  const abierta = { duracion: { cantidad: 1, unidad: 'meses' }, abierto: true, entregables: [{ nombre: 'Se ignora', patron: { tipo: 'final' } }], proceso: [], costosExtra: [] };
  await server.saveService(store, U, { service: { id: 'SRV-CONSULTORIA', clase: 'paquete', nombre: 'Consultoría', modelo: 'plan', precio: 24000, ficha: abierta } }, { now });
  const svc = await store.get('loopa_services', 'SRV-CONSULTORIA');
  assert.deepEqual([svc.ficha.abierto, svc.ficha.entregables.length, svc.costo], [true, 0, 0], 'abierto: sin entregables, sin costo de entregas');
  const d = draftOf('plan-mensual');
  d.lines = [{ lineId: 'l-cons', serviceId: 'SRV-CONSULTORIA', quantity: 1, inicio: '2026-11-16' }];
  assert.equal(await kindOf(server.createSale(store, U, { draft: d }, { now })), 'failed-precondition:service_not_for_sale');
  await server.pointsAdjust(store, D, { clientId: cliente, puntos: 50, nota: 'Saldo inicial', opId: 'op-0', vigenciaDias: 30 }, { now });
  assert.equal(await kindOf(server.pointsOrder(store, D, { clientId: cliente, opId: 'op-1', lineas: [{ serviceId: 'SRV-CONSULTORIA' }] }, { now })), 'failed-precondition:service_not_for_points', 'sin ítems no tiene puntos');
  // Ítem especial: sólo lo ve y lo pide su cliente.
  await server.saveService(store, U, { service: { id: 'SRV-I-POST', clase: 'item', nombre: 'Post', modelo: 'unitario', precio: 0, item: { tipo: 'photo', dias: 2, puntos: 5, proceso: [{ id: 'd', texto: 'Diseño' }] } } }, { now });
  store.seed('loopa_services', 'SRV-I-ESPECIAL', { ...(await store.get('loopa_services', 'SRV-I-POST')), id: 'SRV-I-ESPECIAL', nombre: 'Post a medida', modelo: 'especial', specialClientId: cliente });
  const ids = async (clientId) => (await server.pointsCatalog(store, D, { clientId }, { now })).items.map(i => i.id);
  assert.ok((await ids(cliente)).includes('SRV-I-ESPECIAL'));
  if (otro) {
    assert.ok(!(await ids(otro)).includes('SRV-I-ESPECIAL'));
    await server.pointsAdjust(store, D, { clientId: otro, puntos: 50, nota: 'Saldo inicial', opId: 'op-o', vigenciaDias: 30 }, { now });
    // Para otro cliente el ítem especial no existe (el error no dice ni su nombre).
    assert.equal(await kindOf(server.pointsOrder(store, D, { clientId: otro, opId: 'op-2', lineas: [{ serviceId: 'SRV-I-ESPECIAL' }] }, { now })), 'invalid-argument:');
  }
  assert.equal((await server.pointsOrder(store, D, { clientId: cliente, opId: 'op-3', lineas: [{ serviceId: 'SRV-I-ESPECIAL' }] }, { now })).status, 'ok');
});

test('costos nuevos de un paquete: se aplican a las ventas en curso sólo si se pide; precio, fechas y tarjetas no cambian', async () => {
  const store = seeded();
  const ficha = { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [{ id: 'posts', nombre: 'Post', cantidad: 2, costo: 0, patron: { tipo: 'repartido' } }], proceso: [{ texto: 'Hacer' }], costosExtra: [] };
  const svc = { id: 'SRV-COSTOS', nombre: 'Plan', modelo: 'plan', precio: 16000, ficha };
  await server.saveService(store, U, { service: svc }, { now });
  const vender = async (inicio) => {
    const d = draftOf('plan-mensual'); d.lines = [{ lineId: 'l-c', serviceId: 'SRV-COSTOS', quantity: 1, inicio }];
    d.commercial = { ...d.commercial, subtotal: 16000, total: 16000 };
    const r = await server.createSale(store, U, { draft: d }, { now }); await server.onEventCreated(store, r.eventId, { now });
    return d.id;
  };
  const enCurso = await vender('2026-11-01');   // termina el 1/12: en curso el 10/11
  const terminada = await vender('2026-09-01'); // terminó el 1/10
  const antes = await store.get(COLLECTIONS.sales, enCurso);
  const tareasAntes = store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === enCurso).map(t => [t.id, t.sessionDate]);
  const eventosAntes = store.list(COLLECTIONS.events).length;
  const nuevos = { ...svc, ficha: { ...ficha, entregables: [{ ...ficha.entregables[0], costo: 100 }], costosExtra: [{ concepto: 'Asistente', monto: 1800 }] } };
  // Sin pedirlo: las ventas no cambian.
  const r0 = await server.saveService(store, U, { service: nuevos }, { now });
  assert.equal(r0.ventasActualizadas, undefined);
  assert.equal((await store.get(COLLECTIONS.sales, enCurso)).lines[0].snapshot.costo, 0);
  // Pidiéndolo: sólo la venta en curso.
  const r = await server.saveService(store, U, { service: nuevos, aplicarCostosEnCurso: true }, { now });
  assert.deepEqual(r.ventasActualizadas, [antes.n]);
  const despues = await store.get(COLLECTIONS.sales, enCurso);
  const l = despues.lines[0];
  assert.deepEqual([l.snapshot.costo, l.snapshot.precio, l.inicio, l.fin], [2 * 100 + 1800, 16000, antes.lines[0].inicio, antes.lines[0].fin]);
  assert.deepEqual(l.ficha.costosExtra.map(c => c.monto), [1800]);
  assert.deepEqual([despues.version, despues.revision], [antes.version + 1, antes.revision], 'sube la versión, no la revisión de producción');
  assert.equal(store.list(COLLECTIONS.events).length, eventosAntes, 'no hay evento de producción');
  assert.deepEqual(store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === enCurso).map(t => [t.id, t.sessionDate]), tareasAntes);
  assert.equal((await store.get(COLLECTIONS.sales, terminada)).lines[0].snapshot.costo, 0, 'la terminada queda como estaba');
  // Repetir no vuelve a tocar nada.
  assert.deepEqual((await server.saveService(store, U, { service: nuevos, aplicarCostosEnCurso: true }, { now })).ventasActualizadas, []);
});

test('puntos (ADR-0005): con dinero solo se vende el paquete de puntos, que congela lo que da', async () => {
  const store = seeded();
  assert.equal(await kindOf(server.saveService(store, U, { service: { id: 'SRV-PTS-0', clase: 'puntos', nombre: 'Vacío', modelo: 'unitario', precio: 100, puntos: { cantidad: 0 } } }, { now })), 'invalid-argument:');
  // Sin ficha ni costo: lo que vende es saldo.
  await server.saveService(store, U, { service: { id: 'SRV-PTS-100', clase: 'puntos', nombre: 'Paquete 100', modelo: 'unitario', precio: 10000, costo: 999, puntos: { cantidad: 100, vigenciaDias: 90 }, ficha: { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [] } } }, { now });
  const pq = await store.get('loopa_services', 'SRV-PTS-100');
  assert.deepEqual([pq.clase, pq.puntos, pq.costo, pq.ficha], ['puntos', { cantidad: 100, vigenciaDias: 90 }, 0, undefined]);
  // Un ítem con puntos y un plan armado con él: sin decir cómo se cobra, va con puntos.
  await server.saveService(store, U, { service: { id: 'SRV-I-POST', clase: 'item', nombre: 'Post', modelo: 'unitario', precio: 500, item: { tipo: 'photo', dias: 2, costo: 100, puntos: 5, proceso: [{ id: 'd', texto: 'Diseño' }] } } }, { now });
  assert.equal((await store.get('loopa_services', 'SRV-I-POST')).item.puntos, 5);
  const ficha = { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [{ itemId: 'SRV-I-POST', cantidad: 4, patron: { tipo: 'repartido' } }], proceso: [], costosExtra: [] };
  await server.saveService(store, U, { service: { id: 'SRV-P-ESENCIAL', clase: 'paquete', nombre: 'Esencial', modelo: 'plan', precio: 4000, ficha } }, { now });
  const esencial = await store.get('loopa_services', 'SRV-P-ESENCIAL');
  assert.deepEqual(esencial.ficha.entregables.map(e => e.puntos), [5], 'el combo copia los puntos del ítem');
  const combo = draftOf('plan-mensual');
  combo.lines = [{ lineId: 'l-c', serviceId: 'SRV-P-ESENCIAL', quantity: 1, inicio: '2026-11-16' }];
  assert.equal(await kindOf(server.createSale(store, U, { draft: combo }, { now })), 'failed-precondition:service_not_for_sale');
  // Aunque diga «en lempiras» (de antes), tampoco; ni el ítem suelto.
  await server.saveService(store, U, { service: { id: 'SRV-P-ESENCIAL', clase: 'paquete', cobro: 'lempiras', nombre: 'Esencial', modelo: 'plan', precio: 4000, ficha } }, { now });
  assert.equal(await kindOf(server.createSale(store, U, { draft: { ...combo, id: '5a1e0000-0000-4000-8000-0000000000c1' } }, { now })), 'failed-precondition:service_not_for_sale');
  const suelto = draftOf('plan-mensual');
  suelto.lines = [{ lineId: 'l-s', serviceId: 'SRV-I-POST', quantity: 1, inicio: '2026-11-16' }];
  assert.equal(await kindOf(server.createSale(store, U, { draft: suelto }, { now })), 'failed-precondition:service_not_for_sale');
  // Dos paquetes de puntos: precio y puntos salen del catálogo, no del navegador.
  const d = draftOf('plan-mensual');
  d.lines = [{ lineId: 'l-pts', serviceId: 'SRV-PTS-100', quantity: 2, precio: 1, costo: 50 }];
  d.commercial = { ...d.commercial, subtotal: 20000, total: 20000 };
  const r = await server.createSale(store, U, { draft: d }, { now });
  const line = (await store.get(COLLECTIONS.sales, d.id)).lines[0];
  assert.deepEqual([line.quantity, line.snapshot.precio, line.snapshot.costo, line.snapshot.puntos], [2, 10000, 0, { cantidad: 100, vigenciaDias: 90 }]);
  await server.onEventCreated(store, r.eventId, { now });
  assert.equal(store.list(COLLECTIONS.tasks).filter(t => t.sourceSaleId === d.id).length, 0, 'los puntos no crean tarjetas');
  // El catálogo cambia y la venta no; al editarla sólo cambia cuántos se llevan.
  await server.saveService(store, U, { service: { id: 'SRV-PTS-100', clase: 'puntos', nombre: 'Paquete 100', modelo: 'unitario', precio: 12000, puntos: { cantidad: 120, vigenciaDias: null } } }, { now });
  const antes = await store.get(COLLECTIONS.sales, d.id);
  await server.updateSale(store, U, { saleId: d.id, patch: { lines: [{ lineId: 'l-pts', serviceId: 'SRV-PTS-100', quantity: 3, precio: 1 }] }, expectedVersion: antes.version }, { now });
  const l2 = (await store.get(COLLECTIONS.sales, d.id)).lines[0];
  assert.deepEqual([l2.quantity, l2.snapshot.precio, l2.snapshot.puntos], [3, 10000, { cantidad: 100, vigenciaDias: 90 }]);
});

test('puntos (ADR-0005): la venta acredita el saldo una vez, anularla lo saca y reconfirmarla lo devuelve', async () => {
  const store = seeded();
  await server.saveService(store, U, { service: { id: 'SRV-PTS-100', clase: 'puntos', nombre: 'Paquete 100', modelo: 'unitario', precio: 10000, puntos: { cantidad: 100, vigenciaDias: 90 } } }, { now });
  const d = draftOf('plan-mensual');
  const cliente = d.client.clientId;
  d.fecha = '2026-11-10';
  d.lines = [{ lineId: 'l-pts', serviceId: 'SRV-PTS-100', quantity: 2 }];
  d.commercial = { ...d.commercial, subtotal: 20000, total: 20000 };
  const r = await server.createSale(store, U, { draft: d }, { now });
  const saldo = () => store.get('loopa_points', cliente);
  const movs = () => store.list('loopa_point_moves').filter(m => m.clientId === cliente).sort((a, b) => (a.id < b.id ? -1 : 1));
  const s1 = await saldo();
  assert.deepEqual([s1.saldo, s1.lotes.length, s1.lotes[0].vence, s1.lotes[0].origen.ventaId], [200, 1, '2027-02-07', d.id]);
  assert.deepEqual(movs().map(m => [m.tipo, m.puntos, m.saldo, m.by]), [['compra', 200, 200, 'venta']]);
  // El evento y el barrido no acreditan de nuevo.
  await server.onEventCreated(store, r.eventId, { now });
  await server.sweep(store, { now });
  assert.equal(movs().length, 1, 'idempotente');
  // Más cantidad: suma la diferencia.
  let v = await store.get(COLLECTIONS.sales, d.id);
  await server.updateSale(store, U, { saleId: d.id, patch: { lines: [{ lineId: 'l-pts', serviceId: 'SRV-PTS-100', quantity: 3 }] }, expectedVersion: v.version }, { now });
  assert.equal((await saldo()).saldo, 300);
  // Los puntos no se mudan a otro cliente.
  v = await store.get(COLLECTIONS.sales, d.id);
  const otro = Object.keys(fx.context.clients).find(id => id !== cliente);
  if (otro) assert.equal(await kindOf(server.updateSale(store, U, { saleId: d.id, patch: { client: { ...v.client, clientId: otro } }, expectedVersion: v.version }, { now })), 'failed-precondition:sale_has_points');
  // Anular la venta saca lo que quede; reconfirmarla lo devuelve.
  await server.updateSale(store, U, { saleId: d.id, patch: { status: 'cancelled' }, expectedVersion: v.version }, { now });
  assert.equal((await saldo()).saldo, 0);
  v = await store.get(COLLECTIONS.sales, d.id);
  await server.updateSale(store, U, { saleId: d.id, patch: { status: 'confirmed' }, expectedVersion: v.version }, { now });
  assert.equal((await saldo()).saldo, 300);
  assert.deepEqual(movs().map(m => [m.tipo, m.puntos, m.saldo]), [['compra', 200, 200], ['compra', 100, 300], ['anulacion', -300, 0], ['compra', 300, 300]]);
});

test('puntos (ADR-0005): sólo el Dueño ajusta, con nota; no se resta más de lo que hay y repetir no duplica; lo vencido sale', async () => {
  const store = seeded();
  store.seed('frame_users', 'u-dueno', { status: 'active', platformAdmin: true });
  const cliente = draftOf('plan-mensual').client.clientId;
  const D = { uid: 'u-dueno' };
  const pedir = (auth, data, t = now) => kindOf(server.pointsAdjust(store, auth, { clientId: cliente, ...data }, { now: t }));
  assert.equal(await pedir(U, { puntos: 50, nota: 'Regalo', opId: 'op-1' }), 'permission-denied:', 'el equipo comercial no ajusta');
  assert.equal(await pedir(D, { puntos: 50, nota: '', opId: 'op-1' }), 'invalid-argument:', 'sin nota no');
  assert.equal(await pedir(D, { puntos: 1.5, nota: 'x', opId: 'op-1' }), 'invalid-argument:');
  assert.equal(await pedir(D, { puntos: 50, nota: 'Cortesía', opId: 'op-1', vigenciaDias: 30 }), 'ok');
  assert.equal(await pedir(D, { puntos: 50, nota: 'Cortesía', opId: 'op-1', vigenciaDias: 30 }), 'ok', 'el mismo opId no ajusta dos veces');
  assert.equal((await store.get('loopa_points', cliente)).saldo, 50);
  assert.equal(await pedir(D, { puntos: -60, nota: 'Error', opId: 'op-2' }), 'failed-precondition:points_insufficient');
  assert.equal(await pedir(D, { puntos: -20, nota: 'Corrección', opId: 'op-3' }), 'ok');
  const s = await store.get('loopa_points', cliente);
  assert.deepEqual([s.saldo, s.lotes[0].id, s.lotes[0].vence], [30, 'a-op-1', '2026-12-09']);
  // Pasada la vigencia, el próximo cambio registra el vencimiento antes que lo suyo.
  assert.equal(await pedir(D, { puntos: 10, nota: 'Otro regalo', opId: 'op-4' }, () => '2026-12-20T15:00:00.000Z'), 'ok');
  const movs = store.list('loopa_point_moves').filter(m => m.clientId === cliente).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.tipo === 'vencimiento' ? -1 : 1));
  assert.deepEqual(movs.map(m => [m.tipo, m.puntos, m.saldo]), [['ajuste', 50, 50], ['ajuste', -20, 30], ['vencimiento', -30, 0], ['ajuste', 10, 10]]);
  assert.ok(movs.every(m => m.tipo === 'vencimiento' || m.by === 'u-dueno'));
});

test('puntos (ADR-0005): pedir con puntos crea las tarjetas en la primera columna y gasta el saldo; devolver, sólo antes de producción', async () => {
  const store = seeded();
  const cliente = draftOf('plan-mensual').client.clientId;
  const wsId = fx.context.clients[cliente].workspaceId;
  store.seed('frame_users', 'u-dueno', { status: 'active', platformAdmin: true });
  store.seed('frame_users', 'u-coord', { status: 'active', permisos: { puntos: true } });
  store.seed('frame_users', 'u-colab', { status: 'active', permisos: { crearTareas: true } });
  store.seed('frame_users', 'u-ajeno', { status: 'active', permisos: { puntos: true } });
  store.seed('frame_workspaces', wsId, { name: 'Producción', memberIds: [...fx.context.workspaces[wsId].memberIds, 'u-coord', 'u-colab'] });
  store.seed(`frame_workspaces/${wsId}/config`, 'kanban_columns', { columns: [{ id: 'pedido', label: 'Pedido' }, { id: 'producing', label: 'En producción' }] });
  const item = (id, nombre, it) => server.saveService(store, U, { service: { id, clase: 'item', nombre, modelo: 'unitario', precio: 900, item: it } }, { now });
  await item('SRV-I-REEL', 'Reel', { tipo: 'video', dias: 3, puntos: 12, proceso: [{ id: 'g', texto: 'Grabar' }, { id: 'e', texto: 'Editar' }] });
  await item('SRV-I-POST', 'Post', { tipo: 'photo', dias: 2, puntos: 5, proceso: [{ id: 'd', texto: 'Diseño' }] });
  await item('SRV-I-SIN', 'Sin puntos', { tipo: 'photo', dias: 1, proceso: [{ id: 'd', texto: 'Diseño' }] });
  const ficha = { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [{ itemId: 'SRV-I-POST', cantidad: 4, patron: { tipo: 'repartido' } }], proceso: [], costosExtra: [] };
  await server.saveService(store, U, { service: { id: 'SRV-P-ESENCIAL', clase: 'paquete', nombre: 'Esencial', modelo: 'plan', precio: 0, ficha } }, { now });
  await server.saveService(store, U, { service: { id: 'SRV-P-ABIERTO', clase: 'paquete', nombre: 'Consultoría', modelo: 'plan', precio: 9000, ficha: { duracion: { cantidad: 1, unidad: 'meses' }, abierto: true, entregables: [], proceso: [], costosExtra: [] } } }, { now });
  await server.pointsAdjust(store, { uid: 'u-dueno' }, { clientId: cliente, puntos: 50, nota: 'Saldo inicial', opId: 'op-0', vigenciaDias: 30 }, { now });
  const pedir = (uid, lineas, opId = 'op-1') => server.pointsOrder(store, { uid }, { clientId: cliente, opId, lineas }, { now });
  const REEL2_POST4 = [{ serviceId: 'SRV-I-REEL', cantidad: 2 }, { serviceId: 'SRV-I-POST', cantidad: 4 }];
  // Quién: el rango con «Gastar puntos» y del tablero del cliente.
  assert.equal(await kindOf(pedir('u-colab', REEL2_POST4)), 'permission-denied:');
  assert.equal(await kindOf(pedir('u-ajeno', REEL2_POST4)), 'permission-denied:', 'no es del tablero del cliente');
  // Qué: ítems con puntos; ni un ítem sin puntos, ni combos (ya no se piden), ni más de 50 de algo.
  assert.equal(await kindOf(pedir('u-coord', [{ serviceId: 'SRV-I-SIN' }])), 'failed-precondition:service_not_for_points');
  assert.equal(await kindOf(pedir('u-coord', [{ serviceId: 'SRV-P-ABIERTO' }])), 'failed-precondition:service_not_for_points');
  assert.equal(await kindOf(pedir('u-coord', [{ serviceId: 'SRV-P-ESENCIAL' }])), 'failed-precondition:service_not_for_points');
  assert.equal(await kindOf(pedir('u-coord', [{ serviceId: 'SRV-I-POST', cantidad: 51 }])), 'invalid-argument:');
  // Si no alcanza (3 reels + 4 posts = 56 > 50), no se gasta ni se crea nada.
  assert.equal(await kindOf(pedir('u-coord', [{ serviceId: 'SRV-I-REEL', cantidad: 3 }, { serviceId: 'SRV-I-POST', cantidad: 4 }])), 'failed-precondition:points_insufficient');
  assert.equal((await store.get('loopa_points', cliente)).saldo, 50);
  assert.equal(store.list('frame_projects').filter(p => p.modalidad).length, 0);
  // 2 reels (24) + 4 posts (20) = 44 puntos y 6 tarjetas.
  const r = await pedir('u-coord', REEL2_POST4);
  assert.deepEqual([r.status, r.puntos, r.tarjetas, r.saldo], ['ok', 44, 6, 6]);
  assert.equal((await pedir('u-coord', REEL2_POST4)).status, 'duplicate', 'el mismo opId no gasta dos veces');
  const pedido = await store.get('loopa_point_orders', r.pedidoId);
  assert.deepEqual([pedido.estado, pedido.origen, pedido.cardIds.length, pedido.piezas.length], ['agendado', 'equipo', 6, 6], 'el pedido del equipo queda agendado');
  const tarjetas = store.list('frame_projects').filter(p => p.modalidad && p.modalidad.pedidoId === r.pedidoId);
  assert.equal(tarjetas.length, 6);
  assert.ok(tarjetas.every(t => t.status === 'pedido' && t.clientId === cliente && t.workspaceId === wsId && !t.sourceSystem && t.id.startsWith('loopa_') && t.modalidad.tipo === 'puntos' && t.clientVisible === true));
  assert.deepEqual(tarjetas.map(t => t.modalidad.puntos).sort((a, b) => a - b), [5, 5, 5, 5, 12, 12]);
  assert.equal(tarjetas.reduce((a, t) => a + t.modalidad.lotes.reduce((b, l) => b + l.puntos, 0), 0), 44, 'cada tarjeta sabe de qué lote salieron sus puntos');
  const reel = tarjetas.find(t => t.modalidad.serviceId === 'SRV-I-REEL' && /1\/2$/.test(t.title));
  assert.deepEqual(reel.checklist.map(c => c.text), ['Grabar', 'Editar']);
  // Devolver: quien gasta puntos, una vez; ya en producción, no.
  assert.equal(await kindOf(server.pointsRefund(store, { uid: 'u-colab' }, { cardId: reel.id }, { now })), 'permission-denied:');
  const dv = await server.pointsRefund(store, { uid: 'u-coord' }, { cardId: reel.id }, { now });
  assert.deepEqual([dv.status, dv.puntos, dv.saldo], ['ok', 12, 18]);
  assert.equal((await store.get('frame_projects', reel.id)).status, 'archived');
  assert.equal((await server.pointsRefund(store, { uid: 'u-coord' }, { cardId: reel.id }, { now })).status, 'duplicate');
  const post = tarjetas.find(t => t.modalidad.serviceId === 'SRV-I-POST');
  store.merge('frame_projects', post.id, { status: 'producing' });
  assert.equal(await kindOf(server.pointsRefund(store, { uid: 'u-coord' }, { cardId: post.id }, { now })), 'failed-precondition:points_in_production');
  const movs = store.list('loopa_point_moves').filter(m => m.clientId === cliente);
  assert.deepEqual(Object.fromEntries(movs.map(m => [m.tipo, [m.puntos, m.saldo]])), { ajuste: [50, 50], gasto: [-44, 6], devolucion: [12, 18] });
  assert.deepEqual(movs.find(m => m.tipo === 'gasto').ref, { pedidoId: r.pedidoId, titulo: 'Reel ×2 + Post ×4' });
});

test('puntos (ADR-0005): el catálogo para pedir con puntos trae sólo ítems, con nombre, puntos y días', async () => {
  const store = seeded();
  const cliente = draftOf('plan-mensual').client.clientId;
  const wsId = fx.context.clients[cliente].workspaceId;
  store.seed('frame_users', 'u-coord', { status: 'active', permisos: { puntos: true } });
  store.seed('frame_users', 'u-colab', { status: 'active', permisos: { crearTareas: true } });
  store.seed('frame_workspaces', wsId, { name: 'Producción', memberIds: [...fx.context.workspaces[wsId].memberIds, 'u-coord', 'u-colab'] });
  const item = (id, nombre, it) => server.saveService(store, U, { service: { id, clase: 'item', nombre, modelo: 'unitario', precio: 900, item: it } }, { now });
  await item('SRV-I-POST', 'Post', { tipo: 'photo', dias: 2, costo: 300, puntos: 5, proceso: [{ id: 'd', texto: 'Diseño' }] });
  await item('SRV-I-SIN', 'Sin puntos', { tipo: 'photo', dias: 1, proceso: [{ id: 'd', texto: 'Diseño' }] });
  // Un ítem «sólo en paquetes» de antes también se pide solo.
  await item('SRV-I-VISITA', 'Visita', { tipo: 'photo', dias: 1, soloPaquete: true, puntos: 3, proceso: [{ id: 'c', texto: 'Coordinación' }] });
  const ficha = { duracion: { cantidad: 1, unidad: 'meses' }, entregables: [{ itemId: 'SRV-I-POST', cantidad: 4, patron: { tipo: 'repartido' } }], proceso: [], costosExtra: [] };
  await server.saveService(store, U, { service: { id: 'SRV-P-ESENCIAL', clase: 'paquete', nombre: 'Esencial', modelo: 'plan', precio: 0, ficha } }, { now });
  await server.saveService(store, U, { service: { id: 'SRV-P-ABIERTO', clase: 'paquete', nombre: 'Consultoría', modelo: 'plan', precio: 9000, ficha: { duracion: { cantidad: 1, unidad: 'meses' }, abierto: true, entregables: [], proceso: [], costosExtra: [] } } }, { now });
  assert.equal(await kindOf(server.pointsCatalog(store, { uid: 'u-colab' }, { clientId: cliente }, { now })), 'permission-denied:');
  const { items } = await server.pointsCatalog(store, { uid: 'u-coord' }, { clientId: cliente }, { now });
  assert.deepEqual(items, [
    { id: 'SRV-I-POST', nombre: 'Post', clase: 'item', puntos: 5, dias: 2, detalle: '', que: '', incluye: [] },
    { id: 'SRV-I-VISITA', nombre: 'Visita', clase: 'item', puntos: 3, dias: 1, detalle: '', que: '', incluye: [] },
  ], 'sin combos ni costos; «Qué es» y «Qué incluye» vacíos si el ítem no los tiene (ADR-0006)');
});

// ── Pedidos del portal (ADR-0005, 2026-12-10) ─────────────────────
const TOKEN = 'a'.repeat(48);
async function conPortal() {
  const store = seeded();
  const cliente = draftOf('plan-mensual').client.clientId;
  const wsId = fx.context.clients[cliente].workspaceId;
  store.seed('frame_users', 'u-dueno', { status: 'active', platformAdmin: true });
  store.seed('frame_users', 'u-coord', { status: 'active', permisos: { puntos: true } });
  store.seed('frame_users', 'u-colab', { status: 'active', permisos: { crearTareas: true } });
  store.seed('frame_workspaces', wsId, { name: 'Producción', memberIds: [...fx.context.workspaces[wsId].memberIds, 'u-dueno', 'u-coord', 'u-colab'] });
  store.seed(`frame_workspaces/${wsId}/config`, 'kanban_columns', { columns: [{ id: 'pedido', label: 'Pedido' }, { id: 'producing', label: 'En producción' }] });
  store.seed('frame_client_portals', TOKEN, { clientId: cliente, workspaceId: wsId, clientName: 'Cliente', published: true, tasks: [] });
  // Como la app al publicar el portal: el token también queda en la ficha.
  store.seed('frame_clients', cliente, { ...(await store.get('frame_clients', cliente)), portalToken: TOKEN, portalPublished: true });
  const item = (id, nombre, it) => server.saveService(store, U, { service: { id, clase: 'item', nombre, modelo: 'unitario', precio: 900, item: it } }, { now });
  await item('SRV-I-REEL', 'Reel', { tipo: 'video', dias: 3, puntos: 12, costo: 400, detalle: 'Vertical, 30 s', proceso: [{ id: 'g', texto: 'Grabar' }, { id: 'e', texto: 'Editar' }] });
  await item('SRV-I-POST', 'Post', { tipo: 'photo', dias: 2, puntos: 5, proceso: [{ id: 'd', texto: 'Diseño' }] });
  // ADR-0006: mirar no pide nada; actuar pide el dispositivo confirmado con el código de 6 dígitos.
  const sesion = await sesionPara(store, cliente, TOKEN);
  const portal = (fn, data) => fn(store, null, { token: TOKEN, sesion, ...data }, { now });
  return { store, cliente, wsId, portal, sesion };
}
// El equipo da el código (como por WhatsApp) y el dispositivo lo escribe: queda una sesión de 90 días.
async function sesionPara(store, clientId, token) {
  const eq = await server.portalAccesoEquipo(store, { uid: 'u-dueno' }, { clientId, accion: 'codigo' }, { now });
  assert.match(eq.codigo, /^\d{6}$/);
  const v = await server.portalVerificar(store, null, { token, codigo: eq.codigo }, { now });
  assert.equal(v.status, 'ok');
  return v.sesion;
}

test('pedidos del portal: el cliente aparta puntos, el equipo agenda con la agenda propuesta o la cambia', async () => {
  const { store, cliente, portal } = await conPortal();
  await server.pointsAdjust(store, { uid: 'u-dueno' }, { clientId: cliente, puntos: 60, nota: 'Regalo por la demora', opId: 'op-0', vigenciaDias: 30 }, { now });
  // Lo que ve el cliente: su saldo y los ítems, sin precios ni costos ni la nota interna de un ajuste.
  const info = await portal(server.portalPoints, {});
  assert.equal(info.disponible, 60);
  assert.deepEqual(info.items, [{ id: 'SRV-I-POST', nombre: 'Post', detalle: '', que: '', incluye: [], puntos: 5, dias: 2 }, { id: 'SRV-I-REEL', nombre: 'Reel', detalle: 'Vertical, 30 s', que: '', incluye: [], puntos: 12, dias: 3 }]);
  assert.equal(info.dispositivo.verificado, true);
  // Sin el dispositivo confirmado (ADR-0006): el enlace alcanza para mirar, no para pedir.
  const sinSesion = await server.portalPoints(store, null, { token: TOKEN }, { now });
  assert.deepEqual([sinSesion.disponible, sinSesion.dispositivo.verificado], [60, false]);
  assert.equal(await kindOf(server.portalOrder(store, null, { token: TOKEN, opId: 'op-s', lineas: [{ serviceId: 'SRV-I-POST' }] }, { now })), 'permission-denied:device_not_verified');
  assert.equal(await kindOf(portal(server.portalOrder, { sesion: 'f'.repeat(64), opId: 'op-s', lineas: [{ serviceId: 'SRV-I-POST' }] })), 'permission-denied:device_not_verified', 'una sesión inventada no sirve');
  assert.deepEqual(info.movimientos.map(m => [m.tipo, m.puntos, m.detalle]), [['ajuste', 60, 'Ajuste del equipo']]);
  // Un enlace que no existe, no está publicado o no es un token no sirve.
  store.seed('frame_client_portals', 'b'.repeat(48), { clientId: cliente, published: false });
  // Un portal armado a mano desde otro tablero, con el clientId de este cliente:
  // las reglas lo dejan crear, pero la ficha del cliente no tiene ese token.
  store.seed('frame_client_portals', 'e'.repeat(48), { clientId: cliente, workspaceId: 'ws-ajeno', clientName: 'X', published: true, tasks: [] });
  for (const token of ['b'.repeat(48), 'c'.repeat(48), 'e'.repeat(48), '../loopa_points/x', 42]) {
    assert.equal(await kindOf(server.portalPoints(store, null, { token }, { now })), 'not-found:', String(token));
  }
  // Si el equipo despublica el portal, el enlace deja de servir aunque quede su documento.
  const ficha = await store.get('frame_clients', cliente);
  store.seed('frame_clients', cliente, { ...ficha, portalPublished: false });
  assert.equal(await kindOf(portal(server.portalPoints, {})), 'not-found:');
  store.seed('frame_clients', cliente, ficha);
  // Enviar: aparta 2 reels y 4 posts (44 puntos), sin tarjetas todavía.
  const L = [{ serviceId: 'SRV-I-REEL', cantidad: 2 }, { serviceId: 'SRV-I-POST', cantidad: 4 }];
  assert.equal(await kindOf(portal(server.portalOrder, { opId: 'op-x', lineas: [{ serviceId: 'SRV-I-REEL', cantidad: 6 }] })), 'failed-precondition:points_insufficient');
  const env = await portal(server.portalOrder, { opId: 'op-1', lineas: L, nota: 'Los reels, de la moto roja' });
  assert.deepEqual([env.status, env.puntos, env.saldo], ['ok', 44, 16]);
  assert.equal((await portal(server.portalOrder, { opId: 'op-1', lineas: L, nota: 'Los reels, de la moto roja' })).status, 'duplicate', 'reintentar no gasta dos veces');
  assert.equal(store.list('frame_projects').filter(p => p.modalidad).length, 0, 'nada entra al tablero sin agendar');
  const ped = await store.get('loopa_point_orders', env.pedidoId);
  assert.deepEqual([ped.estado, ped.origen, ped.nota, ped.puntos, ped.titulo, ped.by], ['enviado', 'portal', 'Los reels, de la moto roja', 44, 'Reel ×2 + Post ×4', 'portal']);
  // El aviso le llega a quien agenda: el Dueño y el rango con puntos, no al colaborador.
  const avisados = ['u-dueno', 'u-coord', 'u-colab'].filter(u => store.list(`frame_notifications/${u}/items`).some(n => n.type === 'pedido' && n.pedidoId === env.pedidoId && !n.read));
  assert.deepEqual(avisados, ['u-dueno', 'u-coord']);

  // Agendar: quien gasta puntos, con fechas que existan.
  assert.equal(await kindOf(server.pointsSchedule(store, { uid: 'u-colab' }, { pedidoId: env.pedidoId }, { now })), 'permission-denied:');
  assert.equal(await kindOf(server.pointsSchedule(store, { uid: 'u-coord' }, { pedidoId: env.pedidoId, piezas: [{ key: 'l1-1', fecha: '2026-02-31' }] }, { now })), 'invalid-argument:');
  assert.equal(await kindOf(server.pointsSchedule(store, { uid: 'u-coord' }, { pedidoId: env.pedidoId, inicio: '2028-01-01' }, { now })), 'invalid-argument:', 'más de un año adelante');
  const ag = await server.pointsSchedule(store, { uid: 'u-coord' }, { pedidoId: env.pedidoId, inicio: '2026-11-12', piezas: [{ key: 'l2-4', fecha: '2026-12-15' }] }, { now });
  assert.deepEqual([ag.status, ag.tarjetas], ['ok', 6]);
  assert.equal((await server.pointsSchedule(store, { uid: 'u-coord' }, { pedidoId: env.pedidoId }, { now })).status, 'duplicate');
  const tarjetas = store.list('frame_projects').filter(p => p.modalidad && p.modalidad.pedidoId === env.pedidoId);
  // Desde el 12/11 hasta el 11/12: Reel (3 días) el 15/11 y +13; Post (2 días) el 14/11, +6, +13 y la que se cambió.
  assert.deepEqual(Object.fromEntries(tarjetas.map(t => [t.title.split(' · ')[1], t.deadline])), {
    'Reel 1/2': '2026-11-15', 'Reel 2/2': '2026-11-28', 'Post 1/4': '2026-11-14', 'Post 2/4': '2026-11-20', 'Post 3/4': '2026-11-27', 'Post 4/4': '2026-12-15',
  });
  assert.ok(tarjetas.every(t => t.status === 'pedido' && t.clientVisible === true && t.modalidad.origen === 'portal' && t.sessionDate === t.deadline));
  const reel1 = tarjetas.find(t => t.title.endsWith('Reel 1/2'));
  assert.deepEqual([reel1.startDate, tarjetas.find(t => t.title.endsWith('Reel 2/2')).startDate], ['2026-11-12', '2026-11-25'], 'arranca cuando hay que producirla, no antes del inicio');
  assert.ok(reel1.description.some(b => b.text === 'Los reels, de la moto roja'), 'la nota del cliente llega a la tarjeta');
  assert.equal(tarjetas.reduce((a, t) => a + t.modalidad.lotes.reduce((b, l) => b + l.puntos, 0), 0), 44, 'los lotes apartados se reparten entre las tarjetas');
  const ped2 = await store.get('loopa_point_orders', env.pedidoId);
  assert.deepEqual([ped2.estado, ped2.inicio, ped2.cardIds.length, ped2.piezas.map(x => x.fecha).sort()[5]], ['agendado', '2026-11-12', 6, '2026-12-15']);
  // Una pieza se devuelve sola mientras siga en la primera columna; el pedido entero ya no.
  const dv = await server.pointsRefund(store, { uid: 'u-coord' }, { cardId: reel1.id }, { now });
  assert.deepEqual([dv.status, dv.puntos, dv.saldo], ['ok', 12, 28]);
  assert.equal(await kindOf(portal(server.portalCancel, { pedidoId: env.pedidoId })), 'failed-precondition:order_closed');
  assert.equal(await kindOf(server.pointsReturn(store, { uid: 'u-coord' }, { pedidoId: env.pedidoId, nota: 'Ya no' }, { now })), 'failed-precondition:order_closed');
  const fin = await portal(server.portalPoints, {});
  assert.deepEqual([fin.disponible, fin.pedidos[0].estado, fin.pedidos[0].piezas.length], [28, 'agendado', 6]);
});

test('pedidos del portal: el cliente cancela, el equipo devuelve con una nota; los puntos vuelven', async () => {
  const { store, cliente, portal, sesion } = await conPortal();
  await server.pointsAdjust(store, { uid: 'u-dueno' }, { clientId: cliente, puntos: 30, nota: 'Saldo inicial', opId: 'op-0', vigenciaDias: 30 }, { now });
  const p2 = await portal(server.portalOrder, { opId: 'op-2', lineas: [{ serviceId: 'SRV-I-POST', cantidad: 2 }] });
  const p3 = await portal(server.portalOrder, { opId: 'op-3', lineas: [{ serviceId: 'SRV-I-REEL' }] });
  assert.deepEqual([p2.saldo, p3.saldo], [20, 8]);
  // Con el enlace de otro cliente no se toca este pedido.
  const otro = Object.keys(fx.context.clients).find(id => id !== cliente);
  if (otro) {
    store.seed('frame_client_portals', 'd'.repeat(48), { clientId: otro, published: true });
    store.seed('frame_clients', otro, { ...(await store.get('frame_clients', otro)), portalToken: 'd'.repeat(48), portalPublished: true });
    assert.equal((await server.portalPoints(store, null, { token: 'd'.repeat(48) }, { now })).pedidos.length, 0, 'el enlace del otro cliente sirve, pero no ve estos pedidos');
    const sesionOtro = await sesionPara(store, otro, 'd'.repeat(48));
    assert.equal(await kindOf(server.portalCancel(store, null, { token: 'd'.repeat(48), sesion: sesionOtro, pedidoId: p2.pedidoId }, { now })), 'not-found:');
    assert.equal(await kindOf(server.portalCancel(store, null, { token: 'd'.repeat(48), sesion, pedidoId: p2.pedidoId }, { now })), 'permission-denied:device_not_verified', 'la sesión va atada a su enlace');
  }
  const c = await portal(server.portalCancel, { pedidoId: p2.pedidoId });
  assert.deepEqual([c.status, c.puntos, c.saldo], ['ok', 10, 18]);
  assert.equal((await portal(server.portalCancel, { pedidoId: p2.pedidoId })).status, 'duplicate');
  assert.equal(await kindOf(server.pointsReturn(store, { uid: 'u-colab' }, { pedidoId: p3.pedidoId, nota: 'x' }, { now })), 'permission-denied:');
  for (const nota of [undefined, '', '   ']) {
    assert.equal(await kindOf(server.pointsReturn(store, { uid: 'u-coord' }, { pedidoId: p3.pedidoId, nota }, { now })), 'invalid-argument:', 'devolver pide una nota para el cliente');
  }
  const d = await server.pointsReturn(store, { uid: 'u-coord' }, { pedidoId: p3.pedidoId, nota: 'Ese reel lo hacemos en enero' }, { now });
  assert.deepEqual([d.status, d.puntos, d.saldo], ['ok', 12, 30]);
  assert.equal(await kindOf(server.pointsSchedule(store, { uid: 'u-coord' }, { pedidoId: p3.pedidoId }, { now })), 'failed-precondition:order_closed');
  assert.equal(await kindOf(portal(server.portalCancel, { pedidoId: p3.pedidoId })), 'failed-precondition:order_closed', 'ya lo devolvió el equipo');
  const info = await portal(server.portalPoints, {});
  assert.equal(info.disponible, 30);
  assert.deepEqual(info.pedidos.map(p => [p.estado, p.puntos, p.devueltos]), [['devuelto', 12, 12], ['cancelado', 10, 10]]);
  assert.equal(info.pedidos[0].notaEquipo, 'Ese reel lo hacemos en enero');
  assert.deepEqual(info.movimientos.filter(m => m.tipo === 'devolucion').map(m => [m.tipo, m.puntos, m.detalle]), [['devolucion', 12, 'Reel · lo devolvió el equipo'], ['devolucion', 10, 'Post ×2 · lo canceló el cliente']]);
});

test('pedidos del portal: hasta 10 esperando por cliente; reintentar uno no cuenta', async () => {
  const { store, cliente, portal } = await conPortal();
  await server.pointsAdjust(store, { uid: 'u-dueno' }, { clientId: cliente, puntos: 200, nota: 'Saldo inicial', opId: 'op-0', vigenciaDias: 30 }, { now });
  for (let i = 0; i < 10; i++) assert.equal((await portal(server.portalOrder, { opId: `op-${i}`, lineas: [{ serviceId: 'SRV-I-POST' }] })).status, 'ok');
  assert.equal(await kindOf(portal(server.portalOrder, { opId: 'op-10', lineas: [{ serviceId: 'SRV-I-POST' }] })), 'failed-precondition:orders_limit');
  assert.equal((await portal(server.portalOrder, { opId: 'op-3', lineas: [{ serviceId: 'SRV-I-POST' }] })).status, 'duplicate');
  assert.equal((await store.get('loopa_points', cliente)).saldo, 150);
});

test('pedidos del portal: el mismo opId con otro pedido no pasa; la nota no lleva HTML; hasta 20 pedidos por día', async () => {
  const { store, cliente, portal, sesion } = await conPortal();
  await server.pointsAdjust(store, { uid: 'u-dueno' }, { clientId: cliente, puntos: 500, nota: 'Saldo inicial', opId: 'op-0', vigenciaDias: 30 }, { now });
  const POST = [{ serviceId: 'SRV-I-POST' }];
  const nota = 'Mirá <img src="https://x.test/p.gif"> esto';
  const a = await portal(server.portalOrder, { opId: 'op-1', lineas: POST, nota });
  assert.equal((await store.get('loopa_point_orders', a.pedidoId)).nota, 'Mirá img src="https://x.test/p.gif" esto', 'sin < ni >: el muro de la tarjeta no la lee como imagen');
  assert.equal((await portal(server.portalOrder, { opId: 'op-1', lineas: POST, nota })).status, 'duplicate', 'reintentar lo mismo');
  assert.equal(await kindOf(portal(server.portalOrder, { opId: 'op-1', lineas: [{ serviceId: 'SRV-I-REEL' }] })), 'failed-precondition:order_conflict', 'el mismo opId con otro pedido');
  // Un acuerdo especial de otro cliente: para este portal no existe, y el error no dice su nombre.
  store.seed('loopa_services', 'SRV-P-SECRETO', { id: 'SRV-P-SECRETO', clase: 'paquete', nombre: 'Plan secreto', modelo: 'especial', specialClientId: 'otro-cliente', activo: true });
  const e = await portal(server.portalOrder, { opId: 'op-s', lineas: [{ serviceId: 'SRV-P-SECRETO' }] }).then(() => null, err => err);
  assert.equal(e && e.kind, 'invalid-argument');
  assert.ok(!e.message.includes('secreto'), e.message);
  // Hasta 20 por día, y cancelar no devuelve el cupo.
  for (let i = 2; i <= 20; i++) {
    const r = await portal(server.portalOrder, { opId: `op-${i}`, lineas: POST });
    assert.equal((await portal(server.portalCancel, { pedidoId: r.pedidoId })).status, 'ok');
  }
  assert.equal(await kindOf(portal(server.portalOrder, { opId: 'op-21', lineas: POST })), 'failed-precondition:orders_limit');
  assert.deepEqual((await store.get('loopa_points', cliente)).portal, { dia: '2026-11-10', pedidos: 20 });
  // Al otro día, sí.
  const manana = () => '2026-11-11T15:00:00.000Z';
  assert.equal((await server.portalOrder(store, null, { token: TOKEN, sesion, opId: 'op-21', lineas: POST }, { now: manana })).status, 'ok');
});

test('puntos: anular la venta de un lote ya apartado se guarda aunque no haya movimiento; lo que vuelve espera a que se reconfirme', async () => {
  const { store, cliente, portal } = await conPortal();
  await server.saveService(store, U, { service: { id: 'SRV-PTS-10', clase: 'puntos', nombre: 'Paquete 10', modelo: 'unitario', precio: 1000, puntos: { cantidad: 10, vigenciaDias: 90 } } }, { now });
  const d = draftOf('plan-mensual');
  d.fecha = '2026-11-10';
  d.lines = [{ lineId: 'l-pts', serviceId: 'SRV-PTS-10', quantity: 1 }];
  d.commercial = { ...d.commercial, subtotal: 1000, total: 1000 };
  await server.createSale(store, U, { draft: d }, { now });
  const saldo = () => store.get('loopa_points', cliente);
  // El cliente aparta los 10 puntos de esa venta y después la venta se anula.
  const p = await portal(server.portalOrder, { opId: 'op-1', lineas: [{ serviceId: 'SRV-I-POST', cantidad: 2 }] });
  assert.equal(p.saldo, 0);
  let v = await store.get(COLLECTIONS.sales, d.id);
  await server.updateSale(store, U, { saleId: d.id, patch: { status: 'cancelled' }, expectedVersion: v.version }, { now });
  assert.equal((await saldo()).lotes[0].anulado, true, 'queda anulado aunque ya no le quedaban puntos');
  // Cancelar el pedido no los deja para gastar: la venta está anulada.
  const c = await portal(server.portalCancel, { pedidoId: p.pedidoId });
  assert.deepEqual([c.status, c.puntos, c.perdidos, c.saldo], ['ok', 0, 10, 0]);
  assert.equal(await kindOf(portal(server.portalOrder, { opId: 'op-2', lineas: [{ serviceId: 'SRV-I-POST' }] })), 'failed-precondition:points_insufficient');
  // Si la venta se reconfirma, vuelven los 10.
  v = await store.get(COLLECTIONS.sales, d.id);
  await server.updateSale(store, U, { saleId: d.id, patch: { status: 'confirmed' }, expectedVersion: v.version }, { now });
  assert.equal((await saldo()).saldo, 10);
});
