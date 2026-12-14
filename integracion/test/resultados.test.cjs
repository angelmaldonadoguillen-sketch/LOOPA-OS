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
  assert.equal(f.zona, undefined, 'sin tiendas: nada sale del nombre');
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

// ── Datos estándar para cualquier negocio (2026-12-13) ─────────────────────
test('números como se escriben: miles, decimales, «mil», «k» y moneda', () => {
  const casos = [
    ['L 12,345.67', 12345.67], ['15 mil', 15000], ['1.5k', 1500], ['2 millones', 2000000], ['1,5 millones', 1500000],
    ['1,850', 1850], ['13250,40', 13250.4], ['150 000', 150000], ['12.345,67 lempiras', 12345.67], ['1.234.567', 1234567],
    ['12,5', 12.5], ['0,500', 0.5], ['$300', 300], ['15mil', 15000], [1250.5, 1250.5],
  ];
  casos.forEach(([v, n]) => assert.equal(R.numero(v), n, String(v)));
  assert.equal(R.numero('1.850'), 1.85, 'plata: el punto es decimal');
  assert.equal(R.numero('1.850', { entero: true }), 1850, 'lo que se cuenta: el punto con tres cifras es de miles');
  assert.equal(R.numero('12.5 mil', { entero: true }), 12500);
  [null, '', '—', 'abc', '-2', -5].forEach(v => assert.equal(R.numero(v), null, String(v)));
  const d = R.normalizar({ redes: { meta_ads: { inversion: 'L 15 mil', moneda: 'HNL', mensajes: '1.850', alcance: '85 mil' } }, ventas: { cantidad: '12', monto: '450 mil' } });
  assert.deepEqual(d.redes.meta_ads, { inversion: 15000, alcance: 85000, mensajes: 1850, moneda: 'HNL' });
  assert.deepEqual(d.ventas, { cantidad: 12, monto: 450000 });
});

test('CSV con coma decimal: «13250,40» es trece mil y no un millón', () => {
  const csv = 'Nombre de la campaña;Inicio del informe;Fin del informe;Importe gastado (HNL);Impresiones;Frecuencia;Resultados;Indicador de resultado\n'
    + 'Promo;2026-12-01;2026-12-11;13250,40;398.700;2,82;1960;actions:onsite_conversion.messaging_conversation_started_7d\n';
  const r = R.leerCsvMetaAds(csv);
  assert.equal(r.totales.inversion, 13250.4);
  assert.equal(r.totales.impresiones, 398700, 'lo que se cuenta va entero');
  assert.equal(r.anuncios[0].frecuencia, 2.82);
});

test('embudo: personas → clics → leads, con tasa, costo y cuántos de cada mil (sin ventas)', () => {
  const e = R.embudo({ redes: { meta_ads: { inversion: 10000, moneda: 'HNL', alcance: 100000, clics: 4000, mensajes: 900, leads: 100 } }, ventas: { cantidad: 50, monto: 250000 } });
  assert.deepEqual(e.pasos.map(p => [p.id, p.valor, p.tasa, p.costo, p.mil]), [
    ['alcance', 100000, null, 100, null], ['clics', 4000, 4, 2.5, 40], ['leads', 1000, 25, 10, 10],
  ], 'las ventas guardadas de antes no entran: Axioma no las carga');
  assert.equal(e.retorno, undefined);
  const sinAlcance = R.embudo({ redes: { meta_ads: { inversion: 12345.67, moneda: 'HNL', impresiones: 401230, mensajes: 1850 } } });
  assert.deepEqual(sinAlcance.pasos.map(p => p.id), ['impresiones', 'leads'], 'sin alcance, las impresiones; sin clics, directo a leads');
  assert.equal(sinAlcance.pasos[1].mil, 4.6, 'de cada mil veces que se mostró, 4.6 escribieron');
  const pocosClics = R.embudo({ redes: { meta_ads: { inversion: 100, moneda: 'USD', alcance: 5000, clics: 10, mensajes: 40 } } });
  assert.deepEqual(pocosClics.pasos.map(p => p.id), ['alcance', 'leads'], 'menos clics que leads (campañas de mensajes): no es un paso');
  assert.deepEqual(R.embudo({}).pasos, []);
});

test('carga en palabras: cada número con su palabra y la red que se nombra; las ventas no se cargan', () => {
  const t = R.leerTexto('Invertimos L 12 mil y llegaron 950 mensajes; 40 formularios, alcance 85 mil. Instagram: 300 seguidores nuevos, 12 mil visualizaciones. Facebook 1.2k interacciones. Del 1 al 12 de diciembre.');
  assert.deepEqual(t.redes, {
    meta_ads: { inversion: 12000, moneda: 'HNL', mensajes: 950, leads: 40, alcance: 85000 },
    instagram: { seguidores_nuevos: 300, reproducciones: 12000 },
    facebook: { interacciones: 1200 },
  });
  assert.equal(t.ventas, undefined);
  assert.deepEqual(t.dudas, [], 'las fechas no son datos');
  const venta = 'Gastamos L 9 mil. Vendimos 12 por L 450 mil';
  const v = R.leerTexto(venta);
  assert.deepEqual(v.redes, { meta_ads: { inversion: 9000, moneda: 'HNL' } }, 'la plata de las ventas no pasa por inversión');
  assert.equal(v.dudas.length, 2);
  v.dudas.forEach(x => assert.match(x, /las ventas del cliente no se cargan/));
  assert.match(v.dudas[1], /^«L 450 mil»/, 'cita lo escrito tal cual');
  assert.deepEqual(v.marcas.filter(m => m.tipo === 'duda').map(m => venta.slice(m.i, m.j)), ['12', 'L 450 mil']);
  assert.deepEqual(R.leerTexto('alcance 85 mil impresiones 400 mil').redes.meta_ads, { alcance: 85000, impresiones: 400000 }, 'la palabra antes del número');
  assert.deepEqual(R.leerTexto('1.850 leads por mensaje').redes.meta_ads, { mensajes: 1850 }, 'como dice la pantalla');
  assert.deepEqual(R.leerTexto('gastamos $300').redes.meta_ads, { inversion: 300, moneda: 'USD' });
  assert.deepEqual(R.leerTexto('ganamos 120 seguidores', { red: 'facebook' }).redes, { facebook: { seguidores_nuevos: 120 } });
  assert.deepEqual(R.leerTexto('invertimos 5 mil', { red: 'instagram' }).redes, { meta_ads: { inversion: 5000 } }, 'la inversión va a la pauta');
  const duda = R.leerTexto('300 seguidores nuevos');
  assert.deepEqual(duda.redes, {});
  assert.match(duda.dudas[0], /¿de qué red\?/);
  assert.match(R.leerTexto('15 mil').dudas[0], /no sé qué dato es/);
});

test('carga en palabras: marca en lo escrito qué entendió, qué no y qué quedó pisado', () => {
  const t = 'Inversión L 8 mil y llegaron 300 mensajes. 15 mil';
  const l = R.leerTexto(t);
  const de = (x, texto, tipo) => x.marcas.filter(m => m.tipo === tipo).map(m => texto.slice(m.i, m.j));
  assert.deepEqual(de(l, t, 'dato'), ['L 8 mil', '300']);
  assert.deepEqual(de(l, t, 'palabra'), ['Inversión', 'mensajes'], 'la palabra que dijo qué dato es');
  assert.deepEqual(de(l, t, 'duda'), ['15 mil']);
  assert.deepEqual(l.marcas.filter(m => m.tipo === 'dato').map(m => `${m.red}.${m.campo}`), ['meta_ads.inversion', 'meta_ads.mensajes']);
  // Una tilde escrita aparte (e + ´) no corre las marcas.
  const d = 'Inversio\u0301n L 8 mil';
  assert.deepEqual(de(R.leerTexto(d), d, 'dato'), ['L 8 mil']);
  assert.deepEqual(de(R.leerTexto(d), d, 'palabra'), ['Inversio\u0301n']);
  // El mismo dato dos veces: vale el último y el primero queda pisado.
  const p2 = 'alcance 85 mil, alcance 90 mil';
  const l2 = R.leerTexto(p2);
  assert.deepEqual(de(l2, p2, 'pisado'), ['85 mil']);
  assert.deepEqual(de(l2, p2, 'dato'), ['90 mil']);
  assert.equal(l2.redes.meta_ads.alcance, 90000);
  assert.deepEqual(R.leerTexto('').marcas, []);
});

test('diagnóstico sin tiendas: una campaña con casi toda la pauta pide el detalle por conjunto', () => {
  const dic = { mes: '2026-12', corte: '2026-12-11', redes: { meta_ads: { inversion: 1000, moneda: 'USD', mensajes: 100 } },
    anuncios: [{ nombre: 'Promo zona norte', inversion: 900, mensajes: 95 }, { nombre: 'Otra', inversion: 100, mensajes: 5 }],
    avance: [{ fecha: '2026-12-11', inversion: 1000, moneda: 'USD', resultados: 100 }] };
  const c = R.diagnostico({ '2026-12': dic }, '2026-12', '2026-12-12').find(x => x.clave === 'concentracion');
  assert.ok(c, 'avisa aunque el nombre diga un lugar');
  assert.doesNotMatch(`${c.detalle} ${c.accion}`, /tienda/i);
  assert.equal(R.zonas, undefined);
  assert.equal(R.zonaDe, undefined);
});

test('orgánico: el alcance de la pauta no se suma al de las redes', () => {
  const s = R.resumen({ redes: { meta_ads: { inversion: 100, alcance: 85000 }, instagram: { alcance: 3000 }, facebook: { alcance: 2000 } } });
  assert.equal(s.alcance, 90000, 'el total sigue sumando todo');
  assert.equal(s.alcanceOrganico, 5000);
  assert.equal(R.resumen({ redes: { meta_ads: { alcance: 85000 } } }).alcanceOrganico, null, 'sólo pauta: no hay alcance orgánico');
  assert.equal(R.comparar({ redes: { instagram: { alcance: 6000 } } }, { redes: { instagram: { alcance: 5000 } } }).alcanceOrganico, 20);
});

test('moneda escrita junto al monto', () => {
  assert.equal(R.monedaEn('L 8 mil'), 'HNL');
  assert.equal(R.monedaEn('15 mil lempiras'), 'HNL');
  assert.equal(R.monedaEn('Lps. 500'), 'HNL');
  assert.equal(R.monedaEn('$300'), 'USD');
  assert.equal(R.monedaEn('USD 1,200'), 'USD');
  assert.equal(R.monedaEn('1,500 dólares'), 'USD');
  assert.equal(R.monedaEn('8 mil'), null, 'la «l» de «mil» no es lempira');
  assert.equal(R.monedaEn(8000), null);
});
