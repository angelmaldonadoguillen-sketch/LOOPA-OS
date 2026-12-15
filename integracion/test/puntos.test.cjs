'use strict';
// Sistema de puntos (ADR-0005): el saldo del cliente (lotes, orden de gasto,
// vencimiento, devolución, ventas) y los puntos del catálogo (ítems y combos).
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../functions/production-plan/puntos.js');
const F = require('../../functions/production-plan/ficha.js');

const HOY = '2026-12-10';
const lote = (id, restante, vence, desde = '2026-11-01') => ({ id, puntos: restante, restante, desde, vence, origen: { tipo: 'ajuste' }, n: 0 });

test('puntos: el paquete del catálogo dice cuántos da y cuánto duran', () => {
  assert.deepEqual(P.normalizarPaquete({ cantidad: 100, vigenciaDias: 90 }), { cantidad: 100, vigenciaDias: 90 });
  for (const v of [null, undefined, '', 0]) assert.equal(P.normalizarPaquete({ cantidad: 5, vigenciaDias: v }).vigenciaDias, null);
  assert.equal(P.normalizarPaquete({ cantidad: 5, vigenciaDias: 99999 }).vigenciaDias, P.LIMITES.vigencia);
  assert.equal(P.normalizarPaquete({ cantidad: -3 }).cantidad, 0);
  // Vence el último día de la vigencia: 90 días desde el 10/12 → 9/3.
  assert.equal(P.vence('2026-12-10', 90), '2027-03-09');
  assert.equal(P.vence('2026-12-10', null), null);
});

test('puntos: se gasta primero lo que vence antes; lo que no vence, al final', () => {
  const lotes = [lote('A', 50, '2026-12-31'), lote('B', 100, null), lote('C', 30, '2026-12-20'), lote('X', 40, '2026-12-01')];
  assert.equal(P.disponible(lotes, HOY), 180, 'X ya venció');
  const g = P.gastar(lotes, 60, HOY);
  assert.equal(g.ok, true);
  assert.deepEqual(g.asignacion, [{ loteId: 'C', puntos: 30 }, { loteId: 'A', puntos: 30 }]);
  assert.equal(P.disponible(g.lotes, HOY), 120);
  assert.equal(lotes[0].restante, 50, 'no toca lo que recibe');
  assert.deepEqual(P.gastar(lotes, 181, HOY), { ok: false, falta: 1 });
  assert.equal(P.gastar(lotes, 0, HOY).ok, false);
  assert.deepEqual(P.porVencer(lotes, HOY), [{ vence: '2026-12-20', puntos: 30 }, { vence: '2026-12-31', puntos: 50 }]);
});

test('puntos: vencer saca lo que quedó en lotes vencidos, una vez', () => {
  const v = P.vencer([lote('X', 40, '2026-12-01'), lote('A', 50, '2026-12-31')], HOY);
  assert.deepEqual(v.movimientos, [{ id: 'X-1', tipo: 'vencimiento', puntos: -40, lotes: [{ loteId: 'X', puntos: -40 }] }]);
  assert.equal(v.lotes[0].restante, 0);
  assert.equal(v.lotes[0].vencidos, 40);
  assert.deepEqual(P.vencer(v.lotes, HOY).movimientos, [], 'no vence dos veces');
});

test('puntos: repartir una asignación entre tarjetas y devolverla', () => {
  const partes = P.repartir([{ loteId: 'A', puntos: 30 }, { loteId: 'B', puntos: 30 }], [20, 25, 15]);
  assert.deepEqual(partes, [[{ loteId: 'A', puntos: 20 }], [{ loteId: 'A', puntos: 10 }, { loteId: 'B', puntos: 15 }], [{ loteId: 'B', puntos: 15 }]]);
  const lotes = [lote('A', 0, '2026-12-31'), lote('B', 0, '2026-12-05'), { ...lote('C', 0, null), anulado: true, anulados: 0 }];
  const d = P.devolver(lotes, [{ loteId: 'A', puntos: 10 }, { loteId: 'B', puntos: 15 }, { loteId: 'C', puntos: 5 }, { loteId: 'Z', puntos: 1 }], HOY);
  assert.equal(d.puntos, 10, 'sólo vuelve lo del lote vigente');
  assert.equal(d.lotes[0].restante, 10);
  assert.deepEqual(d.perdidos.map(p => p.motivo), ['vencido', 'anulado', 'sin lote']);
  assert.equal(d.lotes[2].anulados, 5, 'lo de una venta anulada vuelve si se reconfirma');
});

const venta = (over = {}) => ({
  id: 'S1', n: 1007, status: 'confirmed', fecha: '2026-12-10',
  lines: [{ lineId: 'L1', quantity: 2, snapshot: { nombre: 'Paquete 100', puntos: { cantidad: 100, vigenciaDias: 90 } } },
    { lineId: 'L2', quantity: 1, snapshot: { nombre: 'Logo' } }],
  ...over,
});

test('puntos: una venta confirmada acredita su lote una sola vez', () => {
  const a = P.lotesDeVenta([], venta(), HOY);
  assert.equal(a.lotes.length, 1, 'la línea sin puntos no crea lote');
  assert.deepEqual(a.lotes[0], { id: 'v-S1-L1', puntos: 200, restante: 200, desde: '2026-12-10', vence: '2027-03-09', origen: { tipo: 'venta', ventaId: 'S1', ventaN: 1007, lineId: 'L1', nombre: 'Paquete 100' }, n: 1 });
  assert.deepEqual(a.movimientos.map(m => [m.id, m.tipo, m.puntos]), [['v-S1-L1-1', 'compra', 200]]);
  assert.deepEqual(P.lotesDeVenta(a.lotes, venta(), HOY).movimientos, [], 'idempotente');
  assert.deepEqual(P.lotesDeVenta([], venta({ status: 'draft' }), HOY).lotes, [], 'un borrador no acredita');
});

test('puntos: anular la venta saca lo que quede; reconfirmarla lo devuelve', () => {
  let s = P.lotesDeVenta([], venta(), HOY).lotes;
  s = P.gastar(s, 50, HOY).lotes;
  const c = P.lotesDeVenta(s, venta({ status: 'cancelled' }), HOY);
  assert.deepEqual(c.movimientos.map(m => [m.tipo, m.puntos, m.nota]), [['anulacion', -150, 'Se anuló la venta']]);
  assert.equal(P.disponible(c.lotes, HOY), 0);
  assert.deepEqual(P.lotesDeVenta(c.lotes, venta({ status: 'cancelled' }), HOY).movimientos, [], 'anular dos veces no hace nada');
  const r = P.lotesDeVenta(c.lotes, venta(), HOY);
  assert.deepEqual(r.movimientos.map(m => [m.tipo, m.puntos]), [['compra', 150]]);
  assert.equal(P.disponible(r.lotes, HOY), 150);
});

test('puntos: cambiar la cantidad o quitar la línea ajusta el lote', () => {
  const base = P.lotesDeVenta([], venta(), HOY).lotes;
  const mas = P.lotesDeVenta(base, venta({ lines: [{ lineId: 'L1', quantity: 3, snapshot: { nombre: 'Paquete 100', puntos: { cantidad: 100, vigenciaDias: 90 } } }] }), HOY);
  assert.deepEqual(mas.movimientos.map(m => [m.tipo, m.puntos]), [['compra', 100]]);
  assert.equal(P.disponible(mas.lotes, HOY), 300);
  const sin = P.lotesDeVenta(mas.lotes, venta({ lines: [] }), HOY);
  assert.deepEqual(sin.movimientos.map(m => [m.tipo, m.puntos]), [['anulacion', -300]]);
});

test('puntos: el ajuste del Dueño suma un lote o resta en orden', () => {
  const mas = P.ajustar([], 50, HOY, { id: 'op1', vigenciaDias: 30 });
  assert.equal(mas.ok, true);
  assert.deepEqual(mas.lotes[0], { id: 'a-op1', puntos: 50, restante: 50, desde: HOY, vence: '2027-01-08', origen: { tipo: 'ajuste' }, n: 0 });
  const menos = P.ajustar(mas.lotes, -20, HOY, { id: 'op2' });
  assert.deepEqual(menos.asignacion, [{ loteId: 'a-op1', puntos: -20 }]);
  assert.deepEqual(P.ajustar(mas.lotes, -60, HOY, { id: 'op3' }), { ok: false, motivo: 'saldo', falta: 10 });
  assert.equal(P.ajustar([], 0, HOY, { id: 'op4' }).ok, false);
});

test('puntos: los ítems y los combos cuestan puntos por entrega', () => {
  const post = { id: 'SRV-POST', clase: 'item', nombre: 'Post', precio: 500, item: { tipo: 'photo', dias: 2, costo: 100, puntos: 5, proceso: [{ texto: 'Diseñar' }] } };
  const reel = { id: 'SRV-REEL', clase: 'item', nombre: 'Reel', precio: 900, item: { tipo: 'reel', dias: 3, costo: 300, puntos: 10, proceso: [{ texto: 'Grabar' }] } };
  assert.equal(F.normalizarItem(post.item).puntos, 5);
  const fi = F.fichaDeItem(post.id, post.nombre, post.item);
  assert.equal(fi.entregables[0].puntos, 5);
  assert.equal(F.puntos(fi), 5);
  assert.deepEqual(F.calendario(fi, HOY).entregas.map(e => e.puntos), [5]);
  const combo = F.resolverPaquete({
    duracion: { cantidad: 1, unidad: 'meses' },
    entregables: [{ id: 'p', itemId: 'SRV-POST', cantidad: 4, patron: { tipo: 'repartido' } }, { id: 'r', itemId: 'SRV-REEL', cantidad: 1, patron: { tipo: 'final' } }],
  }, { 'SRV-POST': post, 'SRV-REEL': reel }).ficha;
  assert.deepEqual(combo.entregables.map(e => e.puntos), [5, 10], 'el combo copia los puntos de cada ítem');
  assert.equal(F.puntos(combo), 30);
  assert.equal(F.puntos(combo, HOY), 30);
  // Pedir con puntos: no importa el precio en lempiras.
  const servCombo = { id: 'SRV-COMBO', clase: 'paquete', nombre: 'Esencial', precio: 0, ficha: combo };
  assert.deepEqual(F.faltantesPuntos(servCombo), []);
  assert.deepEqual(F.faltantesPuntos({ ...post, item: { ...post.item, puntos: 0 } }), ['puntos']);
  // Un ítem «sólo en paquetes» de antes se pide solo, si está completo.
  assert.deepEqual(F.faltantesPuntos({ ...post, item: { ...post.item, soloPaquete: true } }), []);
  assert.deepEqual(F.faltantesPuntos({ ...post, item: { ...post.item, soloPaquete: true, proceso: [] } }), ['proceso']);
  assert.deepEqual(F.faltantesPuntos({ id: 'SRV-P', clase: 'puntos', nombre: 'Paquete 100' }), ['es un ítem o un combo del catálogo']);
});

test('puntos: un paquete de puntos está listo con nombre, precio y cantidad', () => {
  assert.deepEqual(F.faltantes({ clase: 'puntos', nombre: 'Paquete 100', precio: 10000, puntos: { cantidad: 100, vigenciaDias: 90 } }), []);
  assert.deepEqual(F.faltantes({ clase: 'puntos', nombre: '', precio: 0, puntos: { cantidad: 0 } }), ['nombre', 'precio', 'cuántos puntos da']);
  assert.deepEqual(F.faltantes({ clase: 'puntos', nombre: 'Cortesía', precio: 0, interno: true, puntos: { cantidad: 10 } }), []);
});

test('puntos: todo combo se pide con puntos; con dinero solo se venden paquetes de puntos', () => {
  const conItems = { entregables: [{ itemId: 'SRV-REEL', nombre: 'Reel', cantidad: 4, patron: { tipo: 'total' } }] };
  assert.equal(F.cobroCombo({ clase: 'paquete', modelo: 'plan', ficha: conItems }), 'puntos');
  // Sin ítems, especial o marcado «en lempiras» (de antes): también con puntos.
  assert.equal(F.cobroCombo({ clase: 'paquete', modelo: 'plan', ficha: { entregables: [] } }), 'puntos');
  assert.equal(F.cobroCombo({ clase: 'paquete', modelo: 'especial', ficha: conItems }), 'puntos');
  assert.equal(F.cobroCombo({ clase: 'paquete', cobro: 'lempiras', ficha: conItems }), 'puntos');
  assert.equal(F.cobroCombo({ clase: 'item' }), null);
  assert.equal(F.cobroCombo({ clase: 'puntos' }), null);
  // Un combo sin ítems no tiene puntos: no se puede pedir.
  assert.deepEqual(F.faltantesPuntos({ id: 'SRV-C', clase: 'paquete', nombre: 'Consultoría', modelo: 'plan', ficha: { duracion: { cantidad: 1, unidad: 'meses' }, abierto: true, entregables: [] } }), ['puntos']);
});

test('puntos: el punto vale L 100 en paquete y L 115 suelto, y los paquetes grandes regalan puntos', () => {
  assert.equal(P.VALOR, 100);
  assert.equal(P.SUELTO, 115, 'decisión de Ángel, 2026-12-12');
  assert.equal(P.enLempiras(134), 13400);
  assert.equal(P.enLempiras('x'), 0);
  // Los 3 paquetes: el punto sale más barato cuanto más grande el paquete.
  const inicio = P.relacion({ cantidad: 70, vigenciaDias: 60 }, 6900);
  const crecimiento = P.relacion({ cantidad: 140, vigenciaDias: 60 }, 11900);
  const pro = P.relacion({ cantidad: 240, vigenciaDias: 90 }, 18900);
  // Frente a los mismos puntos sueltos (L 115 c/u): cuánto menos sale cada punto.
  assert.deepEqual(inicio, { porPunto: 98.57, regalo: 1, regaloPct: 1, sueltos: 8050, menosPorPunto: 16.43, menosPct: 14 });
  assert.deepEqual(crecimiento, { porPunto: 85, regalo: 21, regaloPct: 18, sueltos: 16100, menosPorPunto: 30, menosPct: 26 });
  assert.deepEqual(pro, { porPunto: 78.75, regalo: 51, regaloPct: 27, sueltos: 27600, menosPorPunto: 36.25, menosPct: 32 });
  assert.ok(inicio.menosPorPunto < crecimiento.menosPorPunto && crecimiento.menosPorPunto < pro.menosPorPunto);
  // Más caro que el punto suelto: no sale «menos».
  assert.equal(P.relacion({ cantidad: 10 }, 1200).menosPorPunto, 0);
  assert.ok(inicio.porPunto > crecimiento.porPunto && crecimiento.porPunto > pro.porPunto);
  // Un paquete a precio de lista (o más caro) no regala nada.
  assert.equal(P.relacion({ cantidad: 50 }, 5000).regalo, 0);
  assert.equal(P.relacion({ cantidad: 50 }, 6000).regalo, 0);
  assert.equal(P.relacion({ cantidad: 0 }, 5000), null);
  assert.equal(P.relacion({ cantidad: 50 }, 0), null);
});

test('agenda de un pedido: la primera pieza al terminar sus días de producción, las demás repartidas en 30 días', () => {
  const a = P.agenda([{ lineId: 'l1', cantidad: 4, dias: 2 }, { lineId: 'l2', cantidad: 1, dias: 40 }], HOY);
  // l1: del 12/12 al fin del período (8/1), cada 27/4 días. l2 termina después del período: va el día que termina.
  assert.deepEqual(a.map(x => [x.key, x.n, x.total, x.fecha]), [
    ['l1-1', 1, 4, '2026-12-12'], ['l1-2', 2, 4, '2026-12-18'], ['l1-3', 3, 4, '2026-12-25'], ['l1-4', 4, 4, '2027-01-01'],
    ['l2-1', 1, 1, '2027-01-19'],
  ]);
  assert.deepEqual(P.agenda([{ lineId: 'l1', cantidad: 1, dias: 1 }], '2026-02-31'), [], 'una fecha que no existe');
  assert.deepEqual(P.agenda([{ lineId: 'l1', cantidad: 2, dias: 1 }], HOY, 7).map(x => x.fecha), ['2026-12-11', '2026-12-13'], 'otro período');
  assert.equal(P.diasEntre('2026-12-30', '2027-01-02'), 3);
  assert.equal(P.diasEntre('2026-12-30', 'mañana'), null);
  assert.deepEqual([P.fechaReal('2026-02-29'), P.fechaReal('2028-02-29'), P.fechaReal('2026-13-01')], [false, true, false]);
});
