'use strict';
// Resultados del cliente en redes (2026-11-17): meses netos, resumen, alertas y CSV de Meta.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../_fuente/datos/resultados.js');

test('meses calendario: anterior, siguiente, último día y en curso', () => {
  assert.equal(R.mesAnterior('2026-01'), '2025-12');
  assert.equal(R.sumarMeses('2026-11', 2), '2027-01');
  assert.equal(R.ultimoDia('2026-02'), 28);
  assert.equal(R.ultimoDia('2028-02'), 29);
  assert.equal(R.nombreMes('2026-11'), 'noviembre 2026');
  assert.equal(R.enCurso('2026-11', '2026-11-17'), true);
  assert.equal(R.enCurso('2026-10', '2026-11-17'), false);
  assert.equal(R.docId('cli1', '2026-11'), 'cli1_2026-11');
});

test('normalizar: sólo redes y métricas conocidas, números válidos', () => {
  const d = R.normalizar({ redes: { meta_ads: { inversion: '1,250.50', moneda: 'USD', basura: 3, mensajes: -2 }, x: { a: 1 }, facebook: {} } });
  assert.deepEqual(d.redes, { meta_ads: { inversion: 1250.5, moneda: 'USD' } });
});

test('resumen: suma redes, inversión por moneda y costo por resultado', () => {
  const s = R.resumen({
    redes: {
      meta_ads: { inversion: 300, moneda: 'USD', mensajes: 50, leads: 10, alcance: 20000 },
      instagram: { alcance: 5000, seguidores_nuevos: 120, interacciones: 900 },
      tiktok: { reproducciones: 8000, seguidores_nuevos: 40 },
    },
    ventas: { cantidad: 6 },
  });
  assert.deepEqual(s.inversion, { USD: 300 });
  assert.equal(s.resultados, 60);
  assert.equal(s.costoPorResultado, 5);
  assert.equal(s.alcance, 25000);
  assert.equal(s.seguidoresNuevos, 160);
  assert.equal(s.ventas, 6);
  // Dos monedas: no se inventa un costo por resultado.
  const dos = R.resumen({ redes: { meta_ads: { inversion: 100, moneda: 'USD', mensajes: 5 }, tiktok_ads: { inversion: 1000, moneda: 'HNL', mensajes: 5 } } });
  assert.equal(dos.costoPorResultado, null);
});

test('alertas: sólo lo urgente', () => {
  const oct = { redes: { meta_ads: { inversion: 300, moneda: 'USD', mensajes: 60 } } };
  const nov = { redes: { meta_ads: { inversion: 300, moneda: 'USD', mensajes: 30 } } };
  const textos = R.alertas(nov, oct).map(a => a.texto);
  assert.ok(textos.some(t => /costo por lead subió 100/.test(t)));
  assert.ok(textos.some(t => /50 % abajo contra el mes anterior/.test(t)));
  assert.deepEqual(R.alertas(nov, oct, { cerrado: false }), [], 'un mes en curso no se compara');
  const sinNada = R.alertas({ redes: { meta_ads: { inversion: 200, moneda: 'USD', mensajes: 0, leads: 0 } } }, null);
  assert.equal(sinNada.length, 1);
  assert.deepEqual(R.alertas(oct, oct), [], 'un mes igual al anterior no alerta');
});

test('CSV de Meta Ads en español: totales, moneda, mensajes y aviso de rango', () => {
  const csv = '﻿Nombre del anuncio,Inicio del informe,Fin del informe,Importe gastado (USD),Alcance,Impresiones,Clics en el enlace,Resultados,Indicador de resultado\n'
    + '"Reel moto, oferta",2026-10-01,2026-10-31,120.50,8000,15000,300,40,actions:onsite_conversion.messaging_conversation_started_7d\n'
    + 'Formulario taller,2026-10-01,2026-10-31,79.50,5000,9000,120,12,actions:lead\n'
    + ',2026-10-01,2026-10-31,200,13000,24000,420,,\n';
  const r = R.leerCsvMetaAds(csv);
  assert.equal(r.mes, '2026-10');
  assert.equal(r.moneda, 'USD');
  assert.deepEqual(r.totales, { inversion: 200, alcance: 13000, impresiones: 24000, clics: 420, mensajes: 40, leads: 12, anuncios: 2 });
  assert.equal(r.anuncios[0].nombre, 'Reel moto, oferta');
  assert.ok(!r.avisos.some(a => /tiene que ir del 1/.test(a)), 'el mes completo no avisa');
});

test('CSV en inglés con punto y coma: del 1 a mitad de mes es el mes en curso con corte', () => {
  const csv = 'Ad name;Reporting starts;Reporting ends;Amount spent (HNL);Reach;Impressions;Results;Result indicator\n'
    + 'Promo;2026-11-01;2026-11-17;5000;10000;20000;80;messaging_conversation_started\n';
  const r = R.leerCsvMetaAds(csv);
  assert.equal(r.moneda, 'HNL');
  assert.equal(r.totales.mensajes, 80);
  assert.equal(r.corte, '2026-11-17');
  assert.ok(!r.avisos.some(a => /empezar el 1/.test(a)), 'del 1 al 17 no es un error');
  const mal = R.leerCsvMetaAds(csv.replace('2026-11-01', '2026-11-05'));
  assert.ok(mal.avisos.some(a => /empezar el 1/.test(a)), 'empezar el 5 sí avisa');
});

test('CSV por campaña sin alcance ni impresiones: esas métricas quedan vacías, no en 0', () => {
  const csv = 'Nombre de la campaña,Inicio del informe,Fin del informe,Importe gastado (HNL),Resultados,Indicador de resultado\n'
    + 'Choluteca,2026-11-01,2026-11-16,1576.65,298,actions:onsite_conversion.messaging_conversation_started_7d\n'
    + 'Navidad,2026-11-01,2026-11-16,2212.36,1,actions:lead\n'
    + 'Feria,2026-11-01,2026-11-16,1197.27,983,actions:link_click\n';
  const r = R.leerCsvMetaAds(csv);
  assert.deepEqual(r.totales, { inversion: 4986.28, clics: 983, mensajes: 298, leads: 1, anuncios: 3 });
  assert.equal(r.corte, '2026-11-16');
  assert.equal(r.avisos.length, 0);
});

test('mes en curso: corte, proyección al cierre y ritmo contra los mismos días del mes anterior', () => {
  const oct = { mes: '2026-10', redes: { meta_ads: { inversion: 310, moneda: 'USD', mensajes: 93 } } };
  const nov = { mes: '2026-11', corte: '2026-11-15', redes: { meta_ads: { inversion: 150, moneda: 'USD', mensajes: 30 } } };
  assert.equal(R.diasCubiertos('2026-11', '2026-11-15'), 15);
  assert.equal(R.diasCubiertos('2026-10', null), 31, 'mes cerrado sin corte: completo');
  const pr = R.proyeccion(nov, '2026-11', '2026-11-15');
  assert.equal(pr.resultados, 60);
  assert.deepEqual(pr.inversion, { USD: 300 });
  assert.equal(R.proyeccion(oct, '2026-10', null), null, 'un mes completo no se proyecta');
  const r = R.ritmo(nov, '2026-11', '2026-11-15', oct);
  assert.equal(r.inversion, 0, 'invierte al mismo ritmo (310 × 15/31 = 150)');
  assert.equal(r.resultados, -33.3, '30 contra 45 a esta altura de octubre');
  const al = R.alertas(nov, oct, { cerrado: false }).map(a => a.texto);
  assert.ok(al.some(t => /mismos días del mes anterior/.test(t)));
  assert.deepEqual(R.alertas({ ...nov, corte: '2026-11-04' }, oct, { cerrado: false }), [], 'con menos de una semana no alerta por ritmo');
  assert.deepEqual(R.puntoDeAvance(nov, '2026-11-15'), { fecha: '2026-11-15', inversion: 150, moneda: 'USD', resultados: 30, alcance: null, seguidoresNuevos: null });
});

test('campañas: un mensaje es un lead, semáforo contra el promedio y alerta de la que no rinde', () => {
  const doc = { mes: '2026-11', corte: '2026-11-16', redes: { meta_ads: { inversion: 6000, moneda: 'HNL', mensajes: 499, leads: 1 } }, anuncios: [
    { id: 'a1', nombre: 'Navidad', inversion: 2212.36, leads: 1 },
    { id: 'a2', nombre: 'Terminal', inversion: 1514.32, mensajes: 489 },
    { id: 'a3', nombre: 'Gracias', inversion: 185.1, mensajes: 10 },
    { id: 'a4', nombre: 'Feria clics', inversion: 1197.27, clics: 983 },
    { id: 'a5', nombre: 'Sin nada', inversion: 50 },
  ] };
  const r = R.campanas(doc);
  assert.equal(r.leads, 500);
  assert.equal(r.promedio, 7.92, '(2212.36 + 1514.32 + 185.1 + 50) ÷ 500: la que no trajo leads también los buscaba; la de clics no entra');
  const por = Object.fromEntries(r.filas.map(f => [f.nombre, f]));
  assert.equal(por.Navidad.estado, 'mal');
  assert.equal(por.Terminal.estado, 'bien');
  assert.equal(por.Gracias.estado, 'mal', '18.51 es más de 1,5 veces el promedio');
  assert.equal(por['Feria clics'].estado, 'otro', 'buscaba clics: no se mide por leads');
  assert.equal(por['Sin nada'].estado, 'sin-leads');
  assert.equal(r.filas[0].nombre, 'Navidad', 'ordenadas por inversión');
  const al = R.alertas(doc, null, { cerrado: false }).map(a => a.texto);
  assert.ok(al.some(t => /«Navidad» se llevó 42\.9 % de la pauta y trajo 1 lead \(L 2,212\.36 por lead; el promedio de las campañas es L 7\.92\)/.test(t)));
  assert.ok(!al.some(t => /Gracias|Sin nada/.test(t)), 'las chicas no alertan');
  assert.equal(R.METRICAS.mensajes.label, 'Leads por mensaje');
});

test('serie del mes: arranca en 0 y sigue las cargas guardadas', () => {
  const doc = { mes: '2026-11', avance: [{ fecha: '2026-11-16', resultados: 1922, inversion: 16958.78 }, { fecha: '2026-11-09', resultados: 900, inversion: 8000 }, { fecha: '2026-10-31', resultados: 5 }] };
  assert.deepEqual(R.serieDelMes(doc).map(p => [p.dia, p.resultados]), [[0, 0], [9, 900], [16, 1922]]);
  assert.deepEqual(R.serieDelMes({ mes: '2026-11' }), []);
});

// ── Resultados de Meta Ads, versión profesional (2026-12-12) ───────────────
test('CSV por conjunto de anuncios: nivel, campaña madre, frecuencia y entrega', () => {
  const csv = 'Nombre de la campaña,Nombre del conjunto de anuncios,Entrega del conjunto de anuncios,Inicio del informe,Fin del informe,Importe gastado (HNL),Alcance,Impresiones,Frecuencia,Clics en el enlace,Resultados,Indicador de resultado\n'
    + 'Tiendas,Choluteca,active,2026-12-01,2026-12-10,1000,5000,15000,3,150,200,actions:onsite_conversion.messaging_conversation_started_7d\n'
    + 'Tiendas,Comayagua,inactive,2026-12-01,2026-12-10,500,4000,8000,2,80,50,actions:onsite_conversion.messaging_conversation_started_7d\n';
  const r = R.leerCsvMetaAds(csv);
  assert.equal(r.nivel, 'conjunto');
  assert.equal(r.corte, '2026-12-10');
  assert.deepEqual(r.anuncios[0], { id: 's1', nivel: 'conjunto', nombre: 'Choluteca', campana: 'Tiendas', inversion: 1000, clics: 150, mensajes: 200, leads: 0, alcance: 5000, impresiones: 15000, frecuencia: 3, activa: true, objetivo: 'leads', al: '2026-12-10' });
  assert.equal(r.anuncios[1].activa, false);
  assert.equal(r.totales.inversion, 1500);
  assert.equal(r.totales.mensajes, 250);
  const f = R.campanas({ anuncios: r.anuncios }, 'conjunto').filas[0];
  assert.equal(f.zona, 'Choluteca');
  assert.equal(f.ctr, 1, '150 clics en 15.000 impresiones');
  assert.equal(f.cpm, 66.67);
});

test('CSV por anuncio con desglose por día: junta cada anuncio y arma el avance exacto', () => {
  const csv = 'Día,Nombre del anuncio,Nombre del conjunto de anuncios,Importe gastado (USD),Alcance,Impresiones,Resultados,Indicador de resultado\n'
    + '2026-11-01,Reel A,Tegucigalpa,10,100,200,5,messaging_conversation_started\n'
    + '2026-11-01,Reel B,Tegucigalpa,5,50,100,1,messaging_conversation_started\n'
    + '2026-11-03,Reel A,Tegucigalpa,20,150,300,4,messaging_conversation_started\n';
  const r = R.leerCsvMetaAds(csv);
  assert.equal(r.nivel, 'anuncio');
  assert.equal(r.mes, '2026-11');
  assert.equal(r.corte, '2026-11-03');
  assert.equal(r.anuncios.length, 2, 'un renglón por anuncio, no por día');
  assert.equal(r.anuncios[0].inversion, 30);
  assert.equal(r.anuncios[0].mensajes, 9);
  assert.equal(r.anuncios[0].conjunto, 'Tegucigalpa');
  assert.equal(r.anuncios[0].alcance, undefined, 'el alcance de varios días no se suma');
  assert.equal(r.totales.alcance, undefined);
  assert.deepEqual(r.avance.map(a => [a.fecha, a.inversion, a.resultados]), [['2026-11-01', 15, 6], ['2026-11-02', 15, 6], ['2026-11-03', 35, 10]]);
  assert.ok(r.avisos.some(a => /desglose por día/.test(a)));
});

test('niveles: cada carga reemplaza las filas de su nivel y el tope es 300', () => {
  const viejas = [{ nombre: 'C1', inversion: 10 }, { nivel: 'conjunto', nombre: 'S1', inversion: 5 }];
  const juntas = R.juntarFilas(viejas, [{ nivel: 'conjunto', nombre: 'S2', inversion: 7 }], 'conjunto');
  assert.deepEqual(juntas.map(a => a.nombre), ['C1', 'S2']);
  assert.deepEqual(R.niveles({ anuncios: juntas }), ['campana', 'conjunto']);
  assert.equal(R.campanas({ anuncios: juntas }).filas.length, 1, 'sin nivel: el más general');
  const muchas = Array.from({ length: 400 }, (_, i) => ({ nivel: 'anuncio', nombre: `A${i}`, inversion: i }));
  const tope = R.juntarFilas(viejas, muchas, 'anuncio');
  assert.equal(tope.length, 300);
  assert.equal(tope[0].nombre, 'C1', 'primero las campañas');
  assert.equal(tope[2].nombre, 'A399', 'después los anuncios que más gastaron');
  assert.deepEqual(R.juntarAvance([{ fecha: '2026-11-02', resultados: 1 }, { fecha: '2026-11-01', resultados: 0 }], [{ fecha: '2026-11-02', resultados: 5 }]).map(a => a.resultados), [0, 5]);
});

test('tiendas: el lugar sale del nombre y se usa el nivel que más pauta cubre', () => {
  assert.equal(R.zonaDe('LA LIBERTAD COMAYAGUA - TIENDA'), 'La Libertad', 'el primero que aparece');
  assert.equal(R.zonaDe('Feria Gracias a Dios'), 'Gracias a Dios', 'el nombre más largo');
  assert.equal(R.zonaDe('Feria de crédito Gracias Lempira'), 'Gracias');
  assert.equal(R.zonaDe('Promo 1000 lempiras'), null);
  assert.equal(R.zonaDe('TELAS de temporada'), null, 'sólo palabras enteras');
  const doc = { anuncios: [
    { nombre: 'Promo general', inversion: 600, mensajes: 100 },
    { nombre: 'La Libertad Comayagua', inversion: 200, mensajes: 50 },
    { nombre: 'Tienda Comayagua centro', inversion: 200, mensajes: 20 },
    { nivel: 'conjunto', nombre: 'Choluteca', campana: 'Promo general', inversion: 300, mensajes: 60 },
    { nivel: 'conjunto', nombre: 'Danlí', campana: 'Promo general', inversion: 300, mensajes: 40 },
    { nivel: 'conjunto', nombre: 'Conjunto 1', campana: 'La Libertad Comayagua', inversion: 200, mensajes: 50 },
    { nivel: 'conjunto', nombre: 'Comayagua', campana: 'Tienda Comayagua centro', inversion: 200, mensajes: 20 },
  ] };
  const z = R.zonas(doc);
  assert.equal(z.nivel, 'conjunto', 'las campañas cubren 40 %; los conjuntos, todo');
  assert.equal(z.cubre, 100);
  assert.deepEqual(z.filas.map(f => [f.zona, f.costoPorLead, f.estado]), [['La Libertad', 4, 'bien'], ['Choluteca', 5, 'bien'], ['Danlí', 7.5, 'ojo'], ['Comayagua', 10, 'mal']]);
  assert.equal(z.general, null);
  const soloCampanas = R.zonas({ anuncios: doc.anuncios.filter(a => !a.nivel) });
  assert.equal(soloCampanas.general.participacion, 60);
});

test('semana contra semana: exacta con cargas, estimada entre cargas, cruza el 1 del mes', () => {
  const docs = {
    '2026-10': { mes: '2026-10', redes: { meta_ads: { inversion: 310, moneda: 'USD', mensajes: 310 } }, avance: [{ fecha: '2026-10-15', inversion: 150, resultados: 150 }, { fecha: '2026-10-31', inversion: 310, resultados: 310 }] },
    '2026-11': { mes: '2026-11', corte: '2026-11-10', redes: { meta_ads: { inversion: 200, moneda: 'USD', mensajes: 100 } },
      avance: [{ fecha: '2026-11-03', inversion: 60, resultados: 30 }, { fecha: '2026-11-07', inversion: 140, resultados: 70 }, { fecha: '2026-11-10', inversion: 200, resultados: 100 }] },
  };
  const hoy = '2026-11-11';
  const s = R.semanas(docs, '2026-11', hoy);
  assert.deepEqual([s.ultima.desde, s.ultima.inversion, s.ultima.resultados, s.ultima.costo, s.ultima.estimado], ['2026-11-04', 140, 70, 2, false]);
  assert.deepEqual([s.anterior.desde, s.anterior.inversion, s.anterior.resultados, s.anterior.estimado], ['2026-10-28', 100, 70, true], 'del 28 de octubre al 3 de noviembre');
  assert.deepEqual(s.cambio, { resultados: 0, inversion: 40, costo: 39.9 });
  assert.deepEqual(R.serieDiaria(docs, '2026-11', '2026-11-01', '2026-11-04', hoy).map(d => [d.fecha, d.resultados, d.estimado]),
    [['2026-11-01', 10, true], ['2026-11-02', 10, true], ['2026-11-03', 10, true], ['2026-11-04', 10, true]]);
  const c = R.cierreEstimado(docs, '2026-11', hoy);
  assert.deepEqual([c.ritmo, c.resultados, c.inversion], ['semana', 300, 600], '10 leads y 20 de pauta por día, 20 días más');
  assert.equal(R.cierreEstimado(docs, '2026-10', hoy), null, 'un mes cerrado no se proyecta');
  const cortado = { ...docs, '2026-10': { ...docs['2026-10'], corte: '2026-10-20' } };
  assert.equal(R.semanas(cortado, '2026-11', hoy).anterior, null, 'octubre quedó sin terminar: no se pega');
});

test('campañas contra el mes anterior y mejores y peores', () => {
  const oct = { anuncios: [{ nombre: 'Promo  Tienda', inversion: 100, mensajes: 50 }] };
  const nov = { anuncios: [{ nombre: 'PROMO TIENDA', inversion: 300, mensajes: 100 }, { nombre: 'Nueva', inversion: 100, mensajes: 10 }] };
  const filas = R.contraMesAnterior(R.campanas(nov).filas, oct, 'campana');
  assert.equal(filas[0].antes.cambioCosto, 50, 'de 2 a 3 por lead, mismo nombre sin importar mayúsculas');
  assert.equal(filas[1].antes, undefined);
  const r = R.ranking(R.campanas({ anuncios: [
    { nombre: 'A', inversion: 100, mensajes: 50 }, { nombre: 'B', inversion: 300, mensajes: 50 },
    { nombre: 'C', inversion: 200, mensajes: 40 }, { nombre: 'D', inversion: 5, mensajes: 1 }, { nombre: 'E', inversion: 80 },
  ] }));
  assert.deepEqual(r.mejores.map(f => f.nombre), ['A'], 'bajo el promedio (4.86, con lo que gastó E); C (5.00) queda arriba; D gasta muy poco para contar');
  assert.deepEqual(r.peores.map(f => [f.nombre, f.deMas]), [['B', 57], ['C', 5.6]], 'B pagó 300 − 50 × 4.86 de más');
  assert.deepEqual(r.sinLeads.map(f => f.nombre), ['E']);
});

test('diagnóstico: de lo más grave a lo bueno, con qué hacer', () => {
  const dic = { mes: '2026-12', corte: '2026-12-09', redes: { meta_ads: { inversion: 1000, moneda: 'USD', mensajes: 132 } }, anuncios: [
    { nivel: 'conjunto', nombre: 'Choluteca', inversion: 500, mensajes: 100, alcance: 2000, impresiones: 9000 },
    { nivel: 'conjunto', nombre: 'Danlí', inversion: 400, mensajes: 32 },
    { nivel: 'conjunto', nombre: 'Feria', inversion: 100 },
  ], avance: [{ fecha: '2026-12-09', inversion: 1000, moneda: 'USD', resultados: 132 }] };
  const d = R.diagnostico({ '2026-12': dic }, '2026-12', '2026-12-12');
  assert.deepEqual(d.map(x => [x.nivel, x.clave]), [
    ['alta', 'datos-viejos'], ['alta', 'sin-Feria'], ['media', 'caro-Danlí'], ['media', 'frec-Choluteca'], ['bien', 'mejor'], ['info', 'faltan-cargas'],
  ]);
  assert.match(d[2].accion, /«Choluteca» \(\$ 5\.00 por lead\) traería hasta 48 leads más/);
  assert.match(d[4].accion, /frecuencia ya es alta/);
  assert.deepEqual(R.diagnostico({ '2026-12': { ...dic, corte: '2026-12-11' } }, '2026-12', '2026-12-12').filter(x => x.clave === 'datos-viejos'), [], 'con los datos de ayer no avisa');
  assert.deepEqual(R.diagnostico({}, '2026-12', '2026-12-12'), []);
});

test('contra el mes anterior: cuánto falta, a cuántos por día y qué día se supera', () => {
  const oct = (leads, extra = {}) => ({ mes: '2026-10', redes: { meta_ads: { inversion: leads, moneda: 'USD', mensajes: leads } }, ...extra });
  const nov = { mes: '2026-11', corte: '2026-11-10', redes: { meta_ads: { inversion: 200, moneda: 'USD', mensajes: 100 } },
    avance: [{ fecha: '2026-11-03', inversion: 60, resultados: 30 }, { fecha: '2026-11-07', inversion: 140, resultados: 70 }, { fecha: '2026-11-10', inversion: 200, resultados: 100 }] };
  const hoy = '2026-11-11';
  const lejos = R.contraAnterior({ '2026-10': oct(310), '2026-11': nov }, '2026-11', hoy);
  assert.deepEqual([lejos.faltan, lejos.restan, lejos.porDia, lejos.ritmo, lejos.supera, lejos.cierre, lejos.cambioCierre],
    [210, 20, 11, 10, null, 300, -3.2], 'a 10 por día no llega: cierra 3,2 % abajo');
  const cerca = R.contraAnterior({ '2026-10': oct(200), '2026-11': nov }, '2026-11', hoy);
  assert.deepEqual([cerca.faltan, cerca.supera, cerca.yaSuperado], [100, '2026-11-20', false], '100 leads a 10 por día: el 20');
  const ya = R.contraAnterior({ '2026-10': oct(80), '2026-11': nov }, '2026-11', hoy);
  assert.deepEqual([ya.faltan, ya.supera, ya.yaSuperado, ya.diferencia, ya.porDia], [0, '2026-11-10', true, 20, null], 'lo pasó con la carga del 10');
  const cerrado = R.contraAnterior({ '2026-10': oct(310), '2026-11': { ...nov, corte: undefined } }, '2026-11', '2026-12-05');
  assert.deepEqual([cerrado.cerrado, cerrado.diferencia, cerrado.cambio, cerrado.cambioCosto], [true, -210, -67.7, 100]);
  assert.equal(R.contraAnterior({ '2026-10': oct(310, { corte: '2026-10-20' }), '2026-11': nov }, '2026-11', hoy), null, 'octubre sin terminar');
  assert.equal(R.contraAnterior({ '2026-11': nov }, '2026-11', hoy), null, 'sin mes anterior');
});

test('diagnóstico: la frecuencia sale de los conjuntos aunque lo más fino sean anuncios por día', () => {
  const dic = { mes: '2026-12', corte: '2026-12-11', redes: { meta_ads: { inversion: 300, moneda: 'USD', mensajes: 60 } }, anuncios: [
    { nivel: 'conjunto', nombre: 'Danlí · mensajes', inversion: 300, mensajes: 60, alcance: 1000, impresiones: 5200 },
    { nivel: 'anuncio', nombre: 'Reel 0 km', conjunto: 'Danlí · mensajes', inversion: 200, mensajes: 50 },
    { nivel: 'anuncio', nombre: 'Carrusel', conjunto: 'Danlí · mensajes', inversion: 100, mensajes: 10 },
  ], avance: [{ fecha: '2026-12-11', inversion: 300, moneda: 'USD', resultados: 60 }] };
  const frec = R.diagnostico({ '2026-12': dic }, '2026-12', '2026-12-12').find(i => i.clave.startsWith('frec-'));
  assert.ok(frec, 'avisa aunque los anuncios no traigan frecuencia');
  assert.equal(frec.nivel, 'media');
  assert.equal(frec.titulo, '«Danlí · mensajes»: cada persona vio sus anuncios 5.2 veces');
});

test('sin resultados: el objetivo sale del indicador aunque el informe traiga clics en el enlace', () => {
  const csv = 'Nombre de la campaña,Nombre del conjunto de anuncios,Inicio del informe,Fin del informe,Importe gastado (HNL),Impresiones,Clics en el enlace,Resultados,Indicador de resultado\n'
    + 'Tiendas,Choluteca,2026-12-01,2026-12-10,1000,15000,150,200,actions:onsite_conversion.messaging_conversation_started_7d\n'
    + 'Tiendas,Feria Danlí,2026-12-01,2026-12-10,600,9000,120,,\n'
    + 'Tráfico,Catálogo web,2026-12-01,2026-12-10,300,7000,500,500,actions:link_click\n'
    + 'Tráfico,Catálogo viejo,2026-12-01,2026-12-10,50,800,30,,\n';
  const r = R.leerCsvMetaAds(csv);
  assert.deepEqual(r.anuncios.map(a => [a.nombre, a.objetivo]), [['Choluteca', 'leads'], ['Feria Danlí', 'leads'], ['Catálogo web', 'otro'], ['Catálogo viejo', 'otro']],
    'sin indicador hereda el de su campaña');
  const c = R.campanas({ anuncios: r.anuncios }, 'conjunto');
  const estado = (n) => c.filas.find(f => f.nombre === n).estado;
  assert.equal(estado('Feria Danlí'), 'sin-leads', 'gastó en mensajes y no trajo ninguno, aunque tuvo 120 clics');
  assert.equal(estado('Catálogo web'), 'otro');
  assert.equal(c.promedio, 8, '(1000 + 600) ÷ 200: la que no trajo leads entra; las de clics, no');
  const d = R.diagnostico({ '2026-12': { mes: '2026-12', corte: '2026-12-10', redes: { meta_ads: { inversion: 1950, moneda: 'HNL', mensajes: 200 } }, anuncios: r.anuncios } }, '2026-12', '2026-12-11');
  const sin = d.find(i => i.clave === 'sin-Feria Danlí');
  assert.equal(sin.nivel, 'alta');
  assert.equal(sin.detalle, 'Conjunto con L 600.00 (30.8 % de la pauta), 120 clics y ningún mensaje ni formulario.');
  assert.ok(R.campanas({ anuncios: [{ nombre: 'Vieja', inversion: 10, clics: 5 }] }).filas[0].estado === 'otro', 'filas viejas sin objetivo: con clics, otro objetivo');
});
