// ═══════════════════════════════════════════════════════════════
// LOOPA OS · Resultados del cliente en redes (2026-11-17)
//
// Un documento por CLIENTE y MES CALENDARIO (del 1 al último día), aparte del
// plan vendido: lo que se quiere ver son datos netos de un mes, comparables
// con cualquier otro. Un anuncio que corre de octubre a diciembre aporta a
// cada mes sólo lo de sus días (así lo entrega Meta al exportar por mes).
//
//   loopa_results/{clienteId}_{AAAA-MM}
//     redes.{meta_ads|facebook|instagram|tiktok|tiktok_ads}.{métrica}: número
//     ventas.{cantidad, monto}   lo que el cliente reporta (opcional)
//     anuncios[]                 detalle del mes (del CSV de Meta), opcional
//     fuentes[]                  de dónde salió cada dato y cuándo
//
// Los datos los carga el equipo (o Claude) a mano o con el CSV que exporta
// el Administrador de anuncios. Cuando haya API, escribe lo mismo.
//
// Puro: sin DOM ni Firebase. Se prueba con Node (integracion/test/resultados.test.cjs).
// ═══════════════════════════════════════════════════════════════

const LoopaResultados = (function () {
  // ── Redes y métricas ─────────────────────────────────────────────
  // `pauta`: la red tiene inversión (anuncios); si no, es orgánico.
  const REDES = [
    { id: 'meta_ads', label: 'Meta Ads', grupo: 'Pauta', pauta: true, campos: ['inversion', 'alcance', 'impresiones', 'clics', 'mensajes', 'leads', 'anuncios'] },
    { id: 'facebook', label: 'Facebook', grupo: 'Orgánico', pauta: false, campos: ['alcance', 'interacciones', 'reproducciones', 'seguidores_nuevos', 'seguidores', 'publicaciones'] },
    { id: 'instagram', label: 'Instagram', grupo: 'Orgánico', pauta: false, campos: ['alcance', 'interacciones', 'reproducciones', 'seguidores_nuevos', 'seguidores', 'publicaciones'] },
    { id: 'tiktok', label: 'TikTok', grupo: 'Orgánico', pauta: false, campos: ['reproducciones', 'alcance', 'interacciones', 'seguidores_nuevos', 'seguidores', 'publicaciones'] },
    { id: 'tiktok_ads', label: 'TikTok Ads', grupo: 'Pauta', pauta: true, campos: ['inversion', 'impresiones', 'clics', 'mensajes', 'leads', 'anuncios'] },
  ];
  const METRICAS = {
    inversion: { label: 'Inversión', ayuda: 'Lo que se gastó en pauta en el mes.' },
    alcance: { label: 'Alcance', ayuda: 'Personas distintas que lo vieron en el mes.' },
    impresiones: { label: 'Impresiones', ayuda: 'Veces que se mostró.' },
    clics: { label: 'Clics', ayuda: 'Clics en el enlace.' },
    // Un mensaje ES un lead (criterio de Ángel, 2026-11-17): el trabajo es
    // conseguir conversaciones. Se guardan aparte sólo para saber de dónde vino.
    mensajes: { label: 'Leads por mensaje', ayuda: 'Conversaciones iniciadas (WhatsApp, Messenger, Instagram Direct). Cada una es un lead.' },
    leads: { label: 'Leads por formulario', ayuda: 'Formularios de contacto completados.' },
    anuncios: { label: 'Anuncios activos', ayuda: 'Anuncios que corrieron en el mes, aunque hayan empezado antes.' },
    interacciones: { label: 'Interacciones', ayuda: 'Me gusta, comentarios, compartidos y guardados.' },
    // Meta las llama «Visualizaciones» (panel profesional); TikTok, reproducciones.
    reproducciones: { label: 'Visualizaciones', ayuda: 'Veces que se vio el contenido: «Visualizaciones» en el panel de Meta, reproducciones en TikTok.' },
    seguidores_nuevos: { label: 'Seguidores nuevos', ayuda: 'Seguidores ganados en el mes (netos).' },
    seguidores: { label: 'Seguidores al cierre', ayuda: 'Total de seguidores el último día del mes.' },
    publicaciones: { label: 'Publicaciones', ayuda: 'Publicaciones del mes.' },
  };
  const MONEDAS = ['USD', 'HNL'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  const pad = (n) => String(n).padStart(2, '0');
  const esMes = (m) => typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
  const mesDe = (ymd) => (typeof ymd === 'string' && /^\d{4}-\d{2}/.test(ymd) ? ymd.slice(0, 7) : null);
  const mesActual = (hoy) => mesDe(hoy);
  const sumarMeses = (mes, n) => {
    const y = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7)) - 1 + n;
    const yy = y + Math.floor(m / 12), mm = ((m % 12) + 12) % 12;
    return `${yy}-${pad(mm + 1)}`;
  };
  const mesAnterior = (mes) => sumarMeses(mes, -1);
  const ultimoDia = (mes) => {
    const y = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7));
    return [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  };
  const nombreMes = (mes) => (esMes(mes) ? `${MESES[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}` : '');
  const docId = (clienteId, mes) => `${clienteId}_${mes}`;
  // El mes en curso no está cerrado: no se compara como si lo estuviera.
  const enCurso = (mes, hoy) => mes === mesActual(hoy);

  const numero = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d.\-]/g, ''));
    return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
  };
  const r2 = (n) => Math.round(n * 100) / 100;

  // ── Documento ────────────────────────────────────────────────────
  // Deja sólo redes y métricas conocidas, con números válidos (o se quitan).
  function normalizar(doc) {
    const d = doc || {};
    const redes = {};
    REDES.forEach(r => {
      const src = (d.redes && d.redes[r.id]) || {};
      const out = {};
      r.campos.forEach(c => { const n = numero(src[c]); if (n !== null) out[c] = n; });
      if (r.pauta && MONEDAS.includes(src.moneda)) out.moneda = src.moneda;
      if (Object.keys(out).some(k => k !== 'moneda')) redes[r.id] = out;
    });
    const ventas = {};
    if (d.ventas) { ['cantidad', 'monto'].forEach(k => { const n = numero(d.ventas[k]); if (n !== null) ventas[k] = n; }); }
    return {
      id: d.id, clientId: d.clientId, mes: d.mes,
      redes,
      ventas,
      notas: typeof d.notas === 'string' ? d.notas.slice(0, 2000) : '',
      anuncios: Array.isArray(d.anuncios) ? d.anuncios.slice(0, 300) : [],
      fuentes: Array.isArray(d.fuentes) ? d.fuentes.slice(-50) : [],
      corte: esFecha(d.corte) ? d.corte : null,
      avance: Array.isArray(d.avance) ? d.avance.filter(a => a && esFecha(a.fecha)).slice(-62) : [],
    };
  }

  // ── Mes en curso: corte, ritmo y proyección (2026-11-17) ─────────
  // No hay que esperar a fin de mes. Cada carga dice hasta qué día llegan
  // los datos (`corte`). Con eso se ve el RITMO: lo que lleva el mes contra
  // los mismos días del mes anterior, y una PROYECCIÓN al cierre si sigue así.
  function esFecha(f) { return typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f); }

  // Días que cubren los datos: hasta el corte (si es de ese mes) o el mes entero.
  function diasCubiertos(mes, corte) {
    if (!esMes(mes)) return 0;
    if (esFecha(corte) && mesDe(corte) === mes) return Math.min(Number(corte.slice(8, 10)), ultimoDia(mes));
    return ultimoDia(mes);
  }

  // Lo que se suma día a día y se puede proyectar (el alcance no: una
  // persona cuenta una vez en el mes).
  const PROYECTABLES = ['resultados', 'mensajes', 'leads', 'impresiones', 'interacciones', 'reproducciones', 'seguidoresNuevos', 'publicaciones', 'ventas', 'ventasMonto'];

  function proyeccion(doc, mes, corte) {
    const s = resumen(doc);
    const dias = diasCubiertos(mes, corte), total = ultimoDia(mes);
    if (dias >= total) return null; // mes completo: no hay nada que proyectar
    const f = total / Math.max(dias, 1);
    const out = { dias, total };
    PROYECTABLES.forEach(k => { out[k] = typeof s[k] === 'number' ? Math.round(s[k] * f) : null; });
    out.inversion = {};
    Object.keys(s.inversion).forEach(m => { out.inversion[m] = Math.round(s.inversion[m] * f * 100) / 100; });
    return out;
  }

  // Ritmo: el mes en curso contra el anterior LLEVADO A LOS MISMOS DÍAS
  // (anterior × días cubiertos ÷ días del anterior). El costo por resultado
  // es un cociente: se compara directo.
  function ritmo(actual, mes, corte, anterior) {
    if (!anterior) return {};
    const a = resumen(actual), b = resumen(anterior);
    const prev = mesAnterior(mes);
    const factor = diasCubiertos(mes, corte) / diasCubiertos(prev, anterior.corte);
    const out = {};
    PROYECTABLES.concat(['alcance']).forEach(k => {
      out[k] = typeof b[k] === 'number' ? cambio(a[k], k === 'alcance' ? b[k] : b[k] * factor) : null;
    });
    out.costoPorResultado = cambio(a.costoPorResultado, b.costoPorResultado);
    out.inversion = a.moneda && a.moneda === b.moneda ? cambio(a.inversion[a.moneda], b.inversion[b.moneda] * factor) : null;
    return out;
  }

  // Lo que se guarda en `avance` en cada carga: el acumulado a esa fecha.
  function puntoDeAvance(doc, fecha) {
    const s = resumen(doc);
    return {
      fecha,
      inversion: s.moneda ? s.inversion[s.moneda] : null,
      moneda: s.moneda,
      resultados: s.resultados,
      alcance: s.alcance,
      seguidoresNuevos: s.seguidoresNuevos,
    };
  }

  // ── Resumen del mes ──────────────────────────────────────────────
  // Lo que se lee de un vistazo. El alcance de cada red se suma (es un
  // aproximado: una persona puede estar en dos redes). La inversión se suma
  // por moneda; el costo por resultado sólo sale si hay una sola moneda.
  function resumen(doc) {
    const d = normalizar(doc);
    const r = d.redes;
    const suma = (campo, ids) => {
      let total = null;
      (ids || REDES.map(x => x.id)).forEach(id => { const v = r[id] && r[id][campo]; if (typeof v === 'number') total = (total || 0) + v; });
      return total;
    };
    const inversion = {};
    REDES.filter(x => x.pauta).forEach(x => {
      const red = r[x.id];
      if (red && typeof red.inversion === 'number') {
        const m = red.moneda || 'USD';
        inversion[m] = (inversion[m] || 0) + red.inversion;
      }
    });
    const mensajes = suma('mensajes');
    const leads = suma('leads');
    const resultados = mensajes === null && leads === null ? null : (mensajes || 0) + (leads || 0);
    const monedas = Object.keys(inversion);
    const costoPorResultado = monedas.length === 1 && resultados ? Math.round((inversion[monedas[0]] / resultados) * 100) / 100 : null;
    return {
      inversion,
      moneda: monedas.length === 1 ? monedas[0] : null,
      resultados,
      mensajes,
      leads,
      costoPorResultado,
      alcance: suma('alcance'),
      impresiones: suma('impresiones'),
      interacciones: suma('interacciones'),
      reproducciones: suma('reproducciones'),
      seguidoresNuevos: suma('seguidores_nuevos'),
      publicaciones: suma('publicaciones'),
      anuncios: suma('anuncios'),
      ventas: d.ventas.cantidad ?? null,
      ventasMonto: d.ventas.monto ?? null,
      vacio: Object.keys(r).length === 0 && d.ventas.cantidad === undefined,
    };
  }

  // Cambio contra el mes anterior, en %. Null si no hay con qué comparar.
  function cambio(actual, anterior) {
    if (typeof actual !== 'number' || typeof anterior !== 'number' || anterior === 0) return null;
    return Math.round(((actual - anterior) / anterior) * 1000) / 10;
  }

  function comparar(actual, anterior) {
    const a = resumen(actual), b = anterior ? resumen(anterior) : null;
    const claves = ['resultados', 'costoPorResultado', 'alcance', 'interacciones', 'reproducciones', 'seguidoresNuevos', 'publicaciones', 'ventas'];
    const out = {};
    claves.forEach(k => { out[k] = b ? cambio(a[k], b[k]) : null; });
    const inv = (s) => (s.moneda ? s.inversion[s.moneda] : null);
    out.inversion = b && a.moneda && a.moneda === b.moneda ? cambio(inv(a), inv(b)) : null;
    return out;
  }

  // Sólo lo urgente (criterio de Ángel): plata que no rinde o un mes que se cae.
  function alertas(actual, anterior, { cerrado = true } = {}) {
    const a = resumen(actual);
    const out = [];
    const inv = a.moneda ? a.inversion[a.moneda] : null;
    if (inv && inv > 0 && a.resultados === 0) {
      out.push({ tono: 'danger', texto: `Se invirtieron ${a.moneda} ${inv.toLocaleString('es-HN')} y no hubo ningún lead.` });
    }
    // Una campaña que se lleva plata de verdad (10 % o más) y no rinde.
    const cp = campanas(actual);
    const plata = (n) => `${a.moneda === 'HNL' ? 'L' : '$'} ${n.toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    cp.filas.forEach(f => {
      if (f.participacion < 10) return;
      if (f.estado === 'sin-leads') out.push({ tono: 'danger', texto: `«${f.nombre}» se llevó ${f.participacion} % de la pauta y no trajo ningún lead.` });
      else if (f.estado === 'mal' && f.veces >= 3) out.push({ tono: 'danger', texto: `«${f.nombre}» se llevó ${f.participacion} % de la pauta y trajo ${f.leads === 1 ? '1 lead' : `${f.leads} leads`} (${plata(f.costoPorLead)} por lead; el promedio de las campañas es ${plata(cp.promedio)}).` });
    });
    if (!anterior) return out;
    // En curso: contra los mismos días del mes anterior, y sólo con al menos
    // una semana de datos (los primeros días no dicen nada).
    if (!cerrado) {
      const d = normalizar(actual);
      if (diasCubiertos(d.mes, d.corte) < 7) return out;
    }
    const c = cerrado ? comparar(actual, anterior) : ritmo(actual, normalizar(actual).mes, normalizar(actual).corte, anterior);
    const contra = cerrado ? 'contra el mes anterior' : 'contra los mismos días del mes anterior';
    if (c.costoPorResultado !== null && c.costoPorResultado >= 30) {
      out.push({ tono: 'danger', texto: `El costo por lead subió ${c.costoPorResultado} % ${contra}.` });
    }
    if (c.resultados !== null && c.resultados <= -40) {
      out.push({ tono: 'danger', texto: `Los leads van ${Math.abs(c.resultados)} % abajo ${contra}.` });
    }
    return out;
  }

  // ── Campañas del mes: semáforo del costo por lead ─────────────────
  // El promedio es el costo por lead de la plata que buscaba leads: la que
  // gastó sin traer ninguno entra (subió el costo); la de clics u otro objetivo,
  // no. Así da lo mismo en campañas, conjuntos y anuncios (2026-12-12; antes
  // dejaba afuera a las que no trajeron leads). bien: hasta el promedio; ojo: hasta 1,5 veces;
  // mal: más; sin-leads: gastó y no trajo ninguno; otro: buscaba clics.
  // `nivel` (2026-12-12): campana, conjunto o anuncio; sin nivel, el más
  // general que haya (las filas viejas, sin nivel, son campañas).
  const estadoCosto = (costo, promedio) => (promedio === null || promedio === undefined || costo <= promedio ? 'bien' : costo <= r2(promedio * 1.5) ? 'ojo' : 'mal');
  // Cuántas veces el promedio, con un decimal; con dos cuando el redondeo cae justo en
  // un corte (1 o 1.5) y escondería que ya lo pasó: 10.33 contra 6.83 es 1.51, no 1.5.
  const vecesDe = (costo, promedio) => {
    if (!promedio || costo === null || costo === undefined) return null;
    const v = costo / promedio, uno = Math.round(v * 10) / 10;
    return (uno === 1 || uno === 1.5) && v > uno ? Math.round(v * 100) / 100 : uno;
  };
  function campanas(doc, nivel) {
    const todos = (doc && Array.isArray(doc.anuncios)) ? doc.anuncios : [];
    const nv = nivel || niveles(doc)[0] || 'campana';
    const anuncios = todos.filter(a => a && nivelDe(a) === nv);
    const filas = anuncios.map(a => {
      const inv = numero(a.inversion) || 0;
      const leads = (numero(a.mensajes) || 0) + (numero(a.leads) || 0);
      const clics = numero(a.clics) || 0;
      // Entrega: sólo si el informe la trae (alcance o impresiones en 0 = no vino).
      const alcance = numero(a.alcance) || null, impresiones = numero(a.impresiones) || null;
      const frecuencia = numero(a.frecuencia) || (alcance && impresiones ? Math.round((impresiones / alcance) * 100) / 100 : null);
      const campana = a.campana ? String(a.campana) : '', conjunto = a.conjunto ? String(a.conjunto) : '';
      return {
        id: a.id, nivel: nv, nombre: String(a.nombre || ''), campana, conjunto,
        zona: a.zona ? String(a.zona) : (zonaDe(a.nombre) || zonaDe(conjunto) || zonaDe(campana)),
        inversion: inv, leads, mensajes: numero(a.mensajes) || 0, formularios: numero(a.leads) || 0, clics,
        costoPorLead: leads > 0 ? Math.round((inv / leads) * 100) / 100 : null,
        alcance, impresiones, frecuencia,
        ctr: impresiones && clics ? Math.round((clics / impresiones) * 10000) / 100 : null,
        cpm: impresiones ? Math.round((inv / impresiones) * 100000) / 100 : null,
        activa: typeof a.activa === 'boolean' ? a.activa : null,
        objetivo: a.objetivo === 'leads' || a.objetivo === 'otro' ? a.objetivo : null,
        al: esFecha(a.al) ? a.al : null,
      };
    }).filter(f => f.inversion > 0 || f.leads > 0);
    const total = filas.reduce((s, f) => s + f.inversion, 0);
    const buscaLeads = (f) => f.leads > 0 || (f.inversion > 0 && (f.objetivo === 'leads' || (!f.objetivo && !f.clics)));
    const invLeads = filas.filter(buscaLeads).reduce((s, f) => s + f.inversion, 0);
    const leadsTot = filas.reduce((s, f) => s + f.leads, 0);
    const promedio = leadsTot > 0 ? Math.round((invLeads / leadsTot) * 100) / 100 : null;
    filas.forEach(f => {
      f.participacion = total > 0 ? Math.round((f.inversion / total) * 1000) / 10 : 0;
      if (f.leads === 0) { f.estado = buscaLeads(f) ? 'sin-leads' : 'otro'; f.veces = null; return; }
      f.veces = vecesDe(f.costoPorLead, promedio);
      // El semáforo compara los montos, no las veces redondeadas (7.00 contra 6.78 no está bajo el promedio).
      f.estado = estadoCosto(f.costoPorLead, promedio);
    });
    filas.sort((a, b) => b.inversion - a.inversion);
    return { filas, promedio, total: Math.round(total * 100) / 100, leads: leadsTot };
  }

  // Curva del mes para el gráfico: (día, leads e inversión acumulados) de cada
  // carga guardada, empezando en el día 0 con 0.
  function serieDelMes(doc) {
    const d = normalizar(doc || {});
    const puntos = (d.avance || []).filter(a => esFecha(a.fecha) && mesDe(a.fecha) === d.mes)
      .map(a => ({ dia: Number(a.fecha.slice(8, 10)), resultados: typeof a.resultados === 'number' ? a.resultados : null, inversion: typeof a.inversion === 'number' ? a.inversion : null }))
      .filter(p => p.resultados !== null)
      .sort((a, b) => a.dia - b.dia);
    return puntos.length ? [{ dia: 0, resultados: 0, inversion: 0 }, ...puntos] : [];
  }

  // ── CSV del Administrador de anuncios de Meta ────────────────────
  // Se exporta con «Desglose: ninguno» y el rango del mes. Acepta encabezados
  // en español o inglés, separados por coma o punto y coma.
  function partirCsv(texto) {
    const limpio = String(texto || '').replace(/^﻿/, '');
    const primera = limpio.split(/\r?\n/)[0] || '';
    const sep = (primera.match(/;/g) || []).length > (primera.match(/,/g) || []).length ? ';' : ',';
    const filas = [];
    let fila = [], celda = '', comillas = false;
    for (let i = 0; i < limpio.length; i++) {
      const ch = limpio[i];
      if (comillas) {
        if (ch === '"' && limpio[i + 1] === '"') { celda += '"'; i++; }
        else if (ch === '"') comillas = false;
        else celda += ch;
      } else if (ch === '"') comillas = true;
      else if (ch === sep) { fila.push(celda); celda = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && limpio[i + 1] === '\n') i++;
        fila.push(celda); filas.push(fila); fila = []; celda = '';
      } else celda += ch;
    }
    if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
    return filas.filter(f => f.some(c => c.trim() !== ''));
  }

  const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  // Columna por nombres posibles (el primero que aparezca).
  const COLUMNAS = {
    // El nombre más fino que traiga dice el nivel del informe (2026-12-12).
    anuncio: ['nombre del anuncio', 'ad name'],
    conjunto: ['nombre del conjunto de anuncios', 'ad set name'],
    campana: ['nombre de la campana', 'campaign name'],
    dia: ['dia', 'day'],
    frecuencia: ['frecuencia', 'frequency'],
    inicio: ['inicio del informe', 'reporting starts'],
    fin: ['fin del informe', 'reporting ends'],
    inversion: ['importe gastado', 'amount spent'],
    alcance: ['alcance', 'reach'],
    impresiones: ['impresiones', 'impressions'],
    clics: ['clics en el enlace', 'link clicks'],
    resultados: ['resultados', 'results'],
    indicador: ['indicador de resultado', 'result indicator', 'tipo de resultado', 'result type'],
    mensajes: ['conversaciones con mensajes iniciadas', 'messaging conversations started'],
    leads: ['clientes potenciales', 'leads'],
  };
  function indiceDe(encabezados, clave) {
    const opciones = COLUMNAS[clave];
    for (const o of opciones) {
      const i = encabezados.findIndex(h => h === o || h.startsWith(o + ' (') || h.startsWith(o + ' ['));
      if (i >= 0) return i;
    }
    return -1;
  }
  const esMensaje = (ind) => /messag|mensaj|conversation|conversaci/.test(ind);
  const esLead = (ind) => /lead|cliente potencial|clientes potenciales/.test(ind);
  const esClic = (ind) => /link_click|clic|click/.test(ind);

  // → { mes, corte (fecha si el informe llega a mitad de mes), moneda, nivel, totales: {inversion, alcance, impresiones, clics, mensajes, leads, anuncios} (sólo las columnas que trae), anuncios[], avance[], avisos[] }
  // 2026-12-12: lee informes por campaña, por conjunto o por anuncio (el nombre
  // más fino que traiga), con frecuencia y entrega si vienen. Con desglose por
  // día junta cada fila del mes y arma el avance exacto, día por día.
  function leerCsvMetaAds(texto) {
    const filas = partirCsv(texto);
    const avisos = [];
    if (filas.length < 2) return { mes: null, moneda: null, nivel: null, totales: {}, anuncios: [], avance: [], avisos: ['El archivo no tiene filas.'] };
    const crudos = filas[0].map(h => h.trim());
    const enc = crudos.map(sinTildes);
    const col = {};
    Object.keys(COLUMNAS).forEach(k => { col[k] = indiceDe(enc, k); });
    col.entrega = enc.findIndex(h => /^entrega\b/.test(h) || /\bdelivery\b/.test(h));
    const nivel = col.anuncio >= 0 ? 'anuncio' : col.conjunto >= 0 ? 'conjunto' : 'campana';
    col.nombre = col[nivel];
    if (col.inversion < 0) avisos.push('No encontré la columna «Importe gastado».');
    const monedaEnc = col.inversion >= 0 ? (crudos[col.inversion].match(/\(([A-Z]{3})\)/) || [])[1] : null;
    const moneda = MONEDAS.includes(monedaEnc) ? monedaEnc : (monedaEnc ? null : 'USD');
    if (monedaEnc && !MONEDAS.includes(monedaEnc)) avisos.push(`La moneda ${monedaEnc} no está en Axioma (USD o HNL).`);
    const leer = (fila, k) => (col[k] >= 0 ? fila[col[k]] : undefined);
    const porDia = col.dia >= 0;
    const grupos = new Map();
    const dias = new Map();
    let inicio = null, fin = null;
    const fecha = (v) => { const t = String(v || '').trim(); return esFecha(t) ? t : null; };
    filas.slice(1).forEach((f) => {
      const nombre = String(leer(f, 'nombre') || '').trim();
      // La fila de totales que agrega Meta a veces no tiene nombre: se ignora.
      if (!nombre) return;
      const ind = sinTildes(leer(f, 'indicador'));
      const res = numero(leer(f, 'resultados')) || 0;
      const msjCol = numero(leer(f, 'mensajes'));
      const leadCol = numero(leer(f, 'leads'));
      const clicCol = numero(leer(f, 'clics'));
      const campana = nivel !== 'campana' ? String(leer(f, 'campana') || '').trim().slice(0, 200) : '';
      const conjunto = nivel === 'anuncio' ? String(leer(f, 'conjunto') || '').trim().slice(0, 200) : '';
      const clave = `${campana}|${conjunto}|${nombre}`;
      let g = grupos.get(clave);
      if (!g) {
        g = { nombre: nombre.slice(0, 200), campana, conjunto, inversion: 0, clics: 0, mensajes: 0, leads: 0, alcance: null, impresiones: null, frecuencia: null, activa: null, objetivo: null };
        grupos.set(clave, g);
      }
      const inv = numero(leer(f, 'inversion')) || 0;
      // El objetivo sale del indicador: mensajes o formularios son leads; clics,
      // alcance o interacción, otro. Así una fila de mensajes sin ninguno no se
      // confunde con una de clics aunque el informe traiga «Clics en el enlace».
      if (ind) { const o = esMensaje(ind) || esLead(ind) ? 'leads' : 'otro'; if (g.objetivo !== 'leads') g.objetivo = o; }
      const msj = msjCol !== null ? msjCol : (esMensaje(ind) ? res : 0);
      const lds = leadCol !== null ? leadCol : (esLead(ind) ? res : 0);
      g.inversion += inv; g.mensajes += msj; g.leads += lds;
      g.clics += clicCol !== null ? clicCol : (esClic(ind) ? res : 0);
      const imp = numero(leer(f, 'impresiones'));
      if (imp !== null) g.impresiones = (g.impresiones || 0) + imp;
      // El alcance y la frecuencia de varios días no se suman (una persona vuelve).
      if (!porDia) {
        const alc = numero(leer(f, 'alcance')), frec = numero(leer(f, 'frecuencia'));
        if (alc !== null) g.alcance = alc;
        if (frec !== null) g.frecuencia = frec;
      }
      const ent = sinTildes(col.entrega >= 0 ? f[col.entrega] : '');
      if (ent) g.activa = g.activa === true || /^activ/.test(ent);
      const ini = fecha(leer(f, 'inicio')), fi = fecha(leer(f, 'fin')), dia = porDia ? fecha(leer(f, 'dia')) : null;
      [ini, dia].forEach(x => { if (x && (!inicio || x < inicio)) inicio = x; });
      [fi, dia].forEach(x => { if (x && (!fin || x > fin)) fin = x; });
      if (dia) {
        const x = dias.get(dia) || { inversion: 0, resultados: 0 };
        x.inversion += inv; x.resultados += msj + lds;
        dias.set(dia, x);
      }
    });
    // Sin indicador (Meta lo deja vacío si no hubo resultados): el de sus
    // hermanas del mismo conjunto o campaña, o el del informe si es uno solo.
    const padre = (g) => (nivel === 'anuncio' ? `${g.campana}|${g.conjunto}` : nivel === 'conjunto' ? g.campana : '');
    const objetivos = new Map();
    grupos.forEach(g => { if (g.objetivo) objetivos.set(padre(g), new Set([...(objetivos.get(padre(g)) || []), g.objetivo])); });
    const delInforme = new Set([...grupos.values()].map(g => g.objetivo).filter(Boolean));
    grupos.forEach(g => {
      if (g.objetivo) return;
      const s = objetivos.get(padre(g)) || delInforme;
      if (s.size === 1) g.objetivo = [...s][0];
    });
    const letra = { campana: 'c', conjunto: 's', anuncio: 'a' }[nivel];
    const anuncios = [...grupos.values()].map((g, i) => {
      const a = { id: `${letra}${i + 1}`, nivel, nombre: g.nombre, inversion: r2(g.inversion), clics: r2(g.clics), mensajes: r2(g.mensajes), leads: r2(g.leads) };
      if (g.campana) a.campana = g.campana;
      if (g.conjunto) a.conjunto = g.conjunto;
      if (g.alcance !== null) a.alcance = g.alcance;
      if (g.impresiones !== null) a.impresiones = r2(g.impresiones);
      if (g.frecuencia !== null) a.frecuencia = g.frecuencia;
      if (g.activa !== null) a.activa = g.activa;
      if (g.objetivo) a.objetivo = g.objetivo;
      if (fin) a.al = fin;
      return a;
    });
    const sum = (k) => Math.round(anuncios.reduce((s, a) => s + (a[k] || 0), 0) * 100) / 100;
    const mes = mesDe(inicio);
    // Del 1 a una fecha del mismo mes vale: es el mes en curso cargado a esa
    // fecha (corte). Lo que no vale es empezar otro día o pasarse de mes.
    if (mes && (inicio !== `${mes}-01` || mesDe(fin) !== mes)) {
      avisos.push(`El informe va del ${inicio} al ${fin}: para un mes neto tiene que empezar el 1 y no pasarse de ${nombreMes(mes)}.`);
    }
    const corte = mes && mesDe(fin) === mes && fin < `${mes}-${pad(ultimoDia(mes))}` ? fin : null;
    // Sólo las columnas que trae el informe: una que falta queda vacía, no en 0.
    const hay = (k) => col[k] >= 0;
    const totales = {};
    if (hay('inversion')) totales.inversion = sum('inversion');
    if (hay('alcance') && !porDia) totales.alcance = sum('alcance');
    if (hay('impresiones')) totales.impresiones = sum('impresiones');
    if (hay('clics') || anuncios.some(a => a.clics > 0)) totales.clics = sum('clics');
    if (hay('mensajes') || hay('resultados')) totales.mensajes = sum('mensajes');
    if (hay('leads') || hay('resultados')) totales.leads = sum('leads');
    totales.anuncios = anuncios.filter(a => a.inversion > 0 || a.impresiones > 0).length;
    if (!mes) avisos.push('No encontré las fechas del informe («Inicio del informe»).');
    // El alcance de cada anuncio no se puede sumar (una persona ve varios): se
    // guarda la suma como tope y se avisa.
    if (anuncios.length > 1 && hay('alcance') && !porDia) avisos.push('El alcance total es la suma de los anuncios (puede contar dos veces a la misma persona). Si querés el exacto, exportá también a nivel de cuenta.');
    if (porDia && hay('alcance')) avisos.push('Con desglose por día el alcance y la frecuencia no se pueden sumar: para verlos, exportá también sin desglose.');
    // Desglose por día: el acumulado de cada día del mes, del 1 al último del informe.
    let avance = [];
    if (porDia && mes && dias.size) {
      let inv = 0, res = 0;
      const ultimo = fin && mesDe(fin) === mes ? Number(fin.slice(8, 10)) : ultimoDia(mes);
      for (let n = 1; n <= ultimo; n++) {
        const f = `${mes}-${pad(n)}`;
        const x = dias.get(f);
        if (x) { inv += x.inversion; res += x.resultados; }
        avance.push({ fecha: f, inversion: r2(inv), moneda, resultados: Math.round(res), alcance: null, seguidoresNuevos: null });
      }
    }
    return { mes, corte, moneda, nivel, totales, anuncios, avance, avisos };
  }

  // ── Detalle por nivel (2026-12-12) ───────────────────────────────
  // Las filas del mes pueden ser campañas, conjuntos de anuncios o anuncios
  // (cada carga reemplaza las de su nivel). Los totales salen de un solo nivel.
  const NIVELES = [
    { id: 'campana', label: 'Campañas', uno: 'campaña', varios: 'campañas' },
    { id: 'conjunto', label: 'Conjuntos', uno: 'conjunto', varios: 'conjuntos' },
    { id: 'anuncio', label: 'Anuncios', uno: 'anuncio', varios: 'anuncios' },
  ];
  function nivelDe(a) { return a && NIVELES.some(n => n.id === a.nivel) ? a.nivel : 'campana'; }
  function niveles(doc) {
    const hay = new Set(((doc && Array.isArray(doc.anuncios)) ? doc.anuncios : []).filter(Boolean).map(nivelDe));
    return NIVELES.filter(n => hay.has(n.id)).map(n => n.id);
  }
  // Las filas de un CSV nuevo reemplazan las de su nivel; las otras quedan.
  // Tope de 300 (regla de la base): primero campañas, después conjuntos y anuncios por gasto.
  function juntarFilas(actuales, nuevas, nivel) {
    const quedan = (actuales || []).filter(a => a && nivelDe(a) !== nivel);
    const orden = (a) => NIVELES.findIndex(n => n.id === nivelDe(a));
    return [...quedan, ...(nuevas || [])]
      .sort((a, b) => orden(a) - orden(b) || (numero(b.inversion) || 0) - (numero(a.inversion) || 0))
      .slice(0, 300);
  }
  function juntarAvance(actual, nuevo) {
    const m = new Map((actual || []).filter(a => a && esFecha(a.fecha)).map(a => [a.fecha, a]));
    (nuevo || []).forEach(a => m.set(a.fecha, a));
    return [...m.values()].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-62);
  }

  // ── Tiendas o zonas (2026-12-12) ─────────────────────────────────
  // Salen del nombre de la campaña, el conjunto o el anuncio: un lugar de
  // Honduras escrito en el nombre («OFERTA TIENDA LA ESPERANZA»). Si hay
  // dos, el primero («La Libertad Comayagua» es La Libertad). Sin lugar: general.
  const LUGARES = ['Tegucigalpa', 'Comayagüela', 'San Pedro Sula', 'Choloma', 'La Ceiba', 'El Progreso', 'Villanueva', 'Choluteca',
    'Comayagua', 'Puerto Cortés', 'La Lima', 'Danlí', 'Siguatepeque', 'Juticalpa', 'Catacamas', 'Tocoa', 'Tela', 'Olanchito',
    'Santa Rosa de Copán', 'Copán Ruinas', 'Santa Bárbara', 'La Esperanza', 'Intibucá', 'Gracias a Dios', 'Gracias', 'Marcala',
    'Nacaome', 'San Lorenzo', 'Roatán', 'Utila', 'Trujillo', 'Yoro', 'Talanga', 'Potrerillos', 'Santa Cruz de Yojoa', 'Quimistán',
    'San Marcos de Colón', 'Ocotepeque', 'La Paz', 'Guaimaca', 'Yuscarán', 'Amapala', 'San Juan', 'La Libertad', 'Taulabé',
    'Jesús de Otoro', 'Sabá', 'Omoa', 'San Manuel', 'Santa Rita', 'El Paraíso', 'Lempira', 'Olancho', 'Atlántida', 'Colón',
    'Copán', 'Cortés', 'Francisco Morazán', 'Islas de la Bahía', 'Valle de Ángeles', 'San Jerónimo', 'Villa de San Antonio',
    'Zambrano', 'San Francisco', 'El Negrito', 'Morazán', 'Pespire', 'Ajuterique', 'Lamaní', 'Minas de Oro', 'Esquías'];
  const palabras = (s) => ` ${sinTildes(s).replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const LUGARES_N = LUGARES.map(l => ({ l, n: palabras(l) }));
  function zonaDe(nombre) {
    if (!nombre) return null;
    const t = palabras(nombre);
    let mejor = null;
    LUGARES_N.forEach(x => {
      const i = t.indexOf(x.n);
      if (i >= 0 && (!mejor || i < mejor.i || (i === mejor.i && x.n.length > mejor.n.length))) mejor = { i, n: x.n, l: x.l };
    });
    return mejor ? mejor.l : null;
  }

  // Costo por lead de cada tienda: del nivel que más pauta tenga con lugar en
  // el nombre (los conjuntos suelen ser uno por tienda). `general` es lo que no
  // dice tienda; `cubre` el % de la pauta que sí.
  function zonas(doc) {
    const vacio = { nivel: null, filas: [], general: null, total: 0, promedio: null, cubre: 0 };
    let elegido = null;
    niveles(doc).forEach(nv => {
      const c = campanas(doc, nv);
      const conZona = c.filas.filter(f => f.zona).reduce((s, f) => s + f.inversion, 0);
      const cubre = c.total > 0 ? conZona / c.total : 0;
      if (!elegido || cubre > elegido.cubre + 0.001) elegido = { nv, c, cubre };
    });
    if (!elegido) return vacio;
    const { c } = elegido;
    const grupos = new Map();
    c.filas.forEach(f => {
      const k = f.zona || '';
      const g = grupos.get(k) || { zona: f.zona || null, inversion: 0, leads: 0, clics: 0, filas: [] };
      g.inversion += f.inversion; g.leads += f.leads; g.clics += f.clics; g.filas.push(f);
      grupos.set(k, g);
    });
    const todas = [...grupos.values()].map(g => {
      const costoPorLead = g.leads > 0 ? r2(g.inversion / g.leads) : null;
      const veces = vecesDe(costoPorLead, c.promedio);
      return {
        ...g, inversion: r2(g.inversion), costoPorLead, veces,
        participacion: c.total > 0 ? Math.round((g.inversion / c.total) * 1000) / 10 : 0,
        // Sin leads: si alguna de sus filas los buscaba, gastó sin traerlos.
        estado: g.leads === 0 ? (g.filas.some(f => f.estado === 'sin-leads') ? 'sin-leads' : 'otro') : estadoCosto(costoPorLead, c.promedio),
      };
    });
    const filas = todas.filter(g => g.zona).sort((a, b) => (a.costoPorLead ?? Infinity) - (b.costoPorLead ?? Infinity) || b.inversion - a.inversion);
    return { nivel: elegido.nv, filas, general: todas.find(g => !g.zona) || null, total: c.total, promedio: c.promedio, cubre: Math.round(elegido.cubre * 1000) / 10 };
  }

  // ── Día a día y semana contra semana (2026-12-12) ────────────────
  // Cada carga guarda el ACUMULADO del mes a su fecha (`avance`). Lo de un
  // tramo es la resta entre dos acumulados; si entre dos cargas hay días sin
  // carga, se reparte parejo y queda marcado como estimado. Con el mes
  // anterior completo, la cuenta cruza el 1 (la semana del 28 al 4).
  const DIA_MS = 86400000;
  const aDia = (f) => Math.round(Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10))) / DIA_MS);
  const deDia = (n) => { const t = new Date(n * DIA_MS); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
  const sumarDias = (f, n) => deDia(aDia(f) + n);
  // Hasta qué día llegan los datos de un mes: su corte; el mes en curso sin
  // corte, hoy; un mes cerrado, su último día.
  function corteDeMes(doc, mes, hoy) {
    if (doc && esFecha(doc.corte) && mesDe(doc.corte) === mes) return doc.corte;
    if (hoy && enCurso(mes, hoy)) return hoy;
    return `${mes}-${pad(ultimoDia(mes))}`;
  }

  // Acumulados {dia, inversion, resultados} desde el primer mes seguido con
  // datos (hasta 3 atrás) hasta el corte de `mes`. Un mes que quedó sin
  // terminar corta la cadena: lo que sigue no se puede pegar.
  function lineaAcumulada(docs, mes, hoy) {
    const meses = [];
    for (let m = mes; docs && docs[m] && meses.length < 3; m = mesAnterior(m)) meses.unshift(m);
    let puntos = [], base = { inversion: 0, resultados: 0 }, moneda = null;
    const reiniciar = () => { puntos = []; base = { inversion: 0, resultados: 0 }; };
    meses.forEach((m) => {
      const d = normalizar({ ...docs[m], mes: m });
      const s = resumen(d);
      if (typeof s.resultados !== 'number' || (moneda && s.moneda && s.moneda !== moneda)) { reiniciar(); moneda = s.moneda; if (typeof s.resultados !== 'number') return; }
      moneda = s.moneda || moneda;
      const corte = corteDeMes(d, m, hoy);
      if (!puntos.length) puntos.push({ dia: aDia(`${m}-01`) - 1, inversion: 0, resultados: 0 });
      d.avance.filter(a => mesDe(a.fecha) === m && a.fecha < corte && typeof a.resultados === 'number' && typeof a.inversion === 'number')
        .forEach(a => puntos.push({ dia: aDia(a.fecha), inversion: base.inversion + a.inversion, resultados: base.resultados + a.resultados }));
      const inv = s.moneda ? s.inversion[s.moneda] : 0;
      puntos.push({ dia: aDia(corte), inversion: base.inversion + inv, resultados: base.resultados + s.resultados });
      base = { inversion: base.inversion + inv, resultados: base.resultados + s.resultados };
      if (m !== mes && corte !== `${m}-${pad(ultimoDia(m))}`) reiniciar();
    });
    const porDia = new Map();
    puntos.forEach(p => porDia.set(p.dia, p));
    return [...porDia.values()].sort((a, b) => a.dia - b.dia);
  }

  // Acumulado en un día: exacto si hay carga ese día; entre dos cargas,
  // repartido parejo; fuera de los datos, null.
  function valorEn(puntos, dia) {
    if (!puntos.length || dia < puntos[0].dia || dia > puntos[puntos.length - 1].dia) return null;
    const i = puntos.findIndex(p => p.dia >= dia);
    const b = puntos[i];
    if (b.dia === dia) return { inversion: b.inversion, resultados: b.resultados, exacto: true };
    const a = puntos[i - 1], f = (dia - a.dia) / (b.dia - a.dia);
    return { inversion: a.inversion + (b.inversion - a.inversion) * f, resultados: a.resultados + (b.resultados - a.resultados) * f, exacto: false };
  }

  // Lo de los días [desde, hasta], fechas incluidas.
  function tramo(puntos, desde, hasta) {
    const a = valorEn(puntos, aDia(desde) - 1), b = valorEn(puntos, aDia(hasta));
    if (!a || !b) return null;
    const inversion = r2(Math.max(0, b.inversion - a.inversion));
    const resultados = Math.max(0, Math.round(b.resultados - a.resultados));
    return { desde, hasta, dias: aDia(hasta) - aDia(desde) + 1, inversion, resultados, costo: resultados > 0 ? r2(inversion / resultados) : null, estimado: !(a.exacto && b.exacto) };
  }

  // Día por día entre dos fechas (puede cruzar al mes anterior).
  function serieDiaria(docs, mes, desde, hasta, hoy) {
    const puntos = lineaAcumulada(docs, mes, hoy);
    const out = [];
    for (let n = aDia(desde); n <= aDia(hasta); n++) {
      const t = tramo(puntos, deDia(n), deDia(n));
      if (t) out.push({ fecha: deDia(n), inversion: t.inversion, resultados: t.resultados, costo: t.costo, estimado: t.estimado });
    }
    return out;
  }

  // Últimos 7 días contra los 7 anteriores, al corte del mes.
  function semanas(docs, mes, hoy) {
    if (!docs || !docs[mes]) return null;
    const corte = corteDeMes(docs[mes], mes, hoy);
    const puntos = lineaAcumulada(docs, mes, hoy);
    const ultima = tramo(puntos, sumarDias(corte, -6), corte);
    if (!ultima) return null;
    const anterior = tramo(puntos, sumarDias(corte, -13), sumarDias(corte, -7));
    return {
      corte, ultima, anterior,
      cambio: anterior ? { resultados: cambio(ultima.resultados, anterior.resultados), inversion: cambio(ultima.inversion, anterior.inversion), costo: cambio(ultima.costo, anterior.costo) } : null,
    };
  }

  // Cierre del mes en curso si sigue como los últimos 7 días (si no hay
  // semana, al ritmo del mes). Null en un mes completo.
  function cierreEstimado(docs, mes, hoy) {
    const doc = docs && docs[mes];
    if (!doc) return null;
    const corte = corteDeMes(doc, mes, hoy);
    const dia = Number(corte.slice(8, 10)), total = ultimoDia(mes);
    const s = resumen(doc);
    if (dia >= total || typeof s.resultados !== 'number') return null;
    const inv = s.moneda ? s.inversion[s.moneda] : 0;
    const sem = semanas(docs, mes, hoy);
    const porDia = sem ? { resultados: sem.ultima.resultados / 7, inversion: sem.ultima.inversion / 7 } : { resultados: s.resultados / dia, inversion: inv / dia };
    const restan = total - dia;
    return {
      ritmo: sem ? 'semana' : 'mes', moneda: s.moneda, dias: restan,
      resultados: Math.round(s.resultados + porDia.resultados * restan),
      inversion: r2(inv + porDia.inversion * restan),
      porDia: { resultados: Math.round(porDia.resultados * 10) / 10, inversion: r2(porDia.inversion) },
    };
  }

  // Contra el mes anterior completo. En curso: cuántos leads faltan para
  // superarlo, a cuántos por día, y qué día se supera al ritmo del cierre
  // estimado (o qué día ya se superó). Cerrado: la diferencia final. Null si
  // el anterior no tiene leads o quedó sin terminar.
  function contraAnterior(docs, mes, hoy) {
    const mAnt = mesAnterior(mes);
    const ant = docs && docs[mAnt], doc = docs && docs[mes];
    if (!ant || !doc) return null;
    const sa = resumen(ant), s = resumen(doc);
    if (typeof sa.resultados !== 'number' || sa.resultados <= 0 || typeof s.resultados !== 'number') return null;
    if (corteDeMes(ant, mAnt, hoy) !== `${mAnt}-${pad(ultimoDia(mAnt))}`) return null;
    const anterior = { mes: mAnt, resultados: sa.resultados, costo: sa.costoPorResultado, moneda: sa.moneda };
    const base = { anterior, diferencia: s.resultados - sa.resultados, cambio: cambio(s.resultados, sa.resultados), cambioCosto: cambio(s.costoPorResultado, sa.costoPorResultado) };
    if (!enCurso(mes, hoy)) return { ...base, cerrado: true };
    const corte = corteDeMes(doc, mes, hoy);
    const restan = ultimoDia(mes) - Number(corte.slice(8, 10));
    const faltan = Math.max(0, sa.resultados - s.resultados);
    const c = cierreEstimado(docs, mes, hoy);
    const ritmo = c ? c.porDia.resultados : null;
    let supera = null;
    if (!faltan) {
      const a = (normalizar(doc).avance || []).find(x => mesDe(x.fecha) === mes && typeof x.resultados === 'number' && x.resultados >= sa.resultados);
      supera = a ? a.fecha : corte;
    } else if (ritmo > 0 && Math.ceil(faltan / ritmo) <= restan) supera = sumarDias(corte, Math.ceil(faltan / ritmo));
    return {
      ...base, cerrado: false, faltan, restan, ritmo, supera, yaSuperado: !faltan,
      porDia: faltan && restan > 0 ? Math.ceil(faltan / restan) : null,
      cierre: c ? c.resultados : null, cambioCierre: c ? cambio(c.resultados, sa.resultados) : null,
    };
  }

  // Días del mes (hasta el corte) sin carga guardada: su parte se estima.
  function diasSinCarga(doc, mes, corte) {
    const con = new Set((normalizar(doc).avance || []).filter(a => mesDe(a.fecha) === mes).map(a => Number(a.fecha.slice(8, 10))));
    const hasta = diasCubiertos(mes, corte);
    const out = [];
    for (let n = 1; n <= hasta; n++) if (!con.has(n)) out.push(n);
    return out;
  }

  // Cada fila contra la del mes anterior con el mismo nombre y nivel. El costo
  // por lead es un cociente: se compara aunque el mes esté en curso.
  function contraMesAnterior(filas, docAnterior, nivel) {
    if (!docAnterior) return filas;
    const clave = (f) => [f.nombre, nivel === 'anuncio' ? f.conjunto : nivel === 'conjunto' ? f.campana : ''].map(palabras).join('|');
    const antes = new Map(campanas(docAnterior, nivel).filas.map(f => [clave(f), f]));
    return filas.map(f => {
      const p = antes.get(clave(f));
      return p ? { ...f, antes: { inversion: p.inversion, leads: p.leads, costoPorLead: p.costoPorLead, cambioCosto: cambio(f.costoPorLead, p.costoPorLead) } } : f;
    });
  }

  // Mejores y peores: sólo filas con plata de verdad (2 % de la pauta o más)
  // y con leads. Las que gastaron sin traer ninguno van aparte.
  function ranking(c, n = 3) {
    const elegibles = c.filas.filter(f => f.leads > 0 && f.participacion >= 2).sort((a, b) => a.costoPorLead - b.costoPorLead);
    const mejores = elegibles.filter(f => f.estado === 'bien').slice(0, n);
    const peores = [...elegibles].reverse().filter(f => f.estado === 'ojo' || f.estado === 'mal').slice(0, n);
    const sinLeads = c.filas.filter(f => f.leads === 0 && f.inversion > 0).sort((a, b) => b.inversion - a.inversion);
    // Lo que se pagó de más contra el promedio: (costo − promedio) × leads.
    peores.forEach(f => { f.deMas = c.promedio ? r2(f.inversion - f.leads * c.promedio) : null; });
    return { mejores, peores, sinLeads };
  }

  // ── Diagnóstico: qué mirar y qué hacer (2026-12-12) ──────────────
  // De más grave a menos: alta (plata que se pierde o datos viejos), media
  // (algo cuesta de más o empeora), bien (lo que conviene repetir) e info
  // (un dato que falta). Cada punto dice qué pasa y qué hacer.
  const ORDEN_DIAG = { alta: 0, media: 1, bien: 2, info: 3 };
  const fmtNum = (n, dec = 0) => Number(n).toLocaleString('es-HN', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const diaMes = (f) => `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]}`;
  const enLista = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}` : String(xs[0] || ''));
  const mayus = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const conSigno = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtNum(Math.abs(n), 1)}`;

  function diagnostico(docs, mes, hoy) {
    const doc = docs && docs[mes];
    if (!doc) return [];
    const d = normalizar({ ...doc, mes });
    const s = resumen(d);
    if (s.vacio) return [];
    const anterior = docs[mesAnterior(mes)] || null;
    const cerrado = !enCurso(mes, hoy);
    const plata = (n) => `${s.moneda === 'HNL' ? 'L' : '$'} ${fmtNum(n, 2)}`;
    const out = [];
    const add = (nivel, clave, titulo, detalle, accion) => out.push({ nivel, clave, titulo, detalle, accion: accion || '' });
    // Un anuncio se nombra con su conjunto: el mismo creativo suele estar en varios.
    const nom = (f) => (f.nivel === 'anuncio' && f.conjunto ? `«${f.nombre}» de «${f.conjunto}»` : `«${f.nombre}»`);
    const id = (f) => (f.conjunto ? `${f.conjunto}/${f.nombre}` : f.nombre);
    const inv = s.moneda ? s.inversion[s.moneda] : null;
    const corte = corteDeMes(d, mes, hoy);
    const mesAnt = MESES[Number(mesAnterior(mes).slice(5, 7)) - 1];

    // La carga diaria trae hasta ayer: si el corte es más viejo, no corrió.
    if (!cerrado && esFecha(d.corte)) {
      const faltan = aDia(hoy) - aDia(d.corte) - 1;
      // A las 6:00 todavía no corrió la de hoy: avisa desde 2 días sin datos.
      if (faltan >= 2) add('alta', 'datos-viejos', `Los datos llegan al ${diaMes(d.corte)}`, `${faltan === 1 ? 'Falta 1 día' : `Faltan ${faltan} días`} de datos: lo que se ve no es lo de ayer.`, 'Revisá la carga diaria de las 7:00 o importá el CSV a mano.');
    }
    if (inv > 0 && s.resultados === 0) add('alta', 'cero', 'La pauta no trajo ningún lead', `Se invirtieron ${plata(inv)} y no hubo mensajes ni formularios.`, 'Revisá el objetivo de las campañas y que WhatsApp esté conectado.');

    // Filas: lo más fino que haya (el anuncio o conjunto que hay que tocar).
    const nvs = niveles(d);
    const fino = nvs[nvs.length - 1];
    if (fino) {
      const c = campanas(d, fino);
      const nv = NIVELES.find(x => x.id === fino);
      const mejor = c.filas.filter(f => f.leads > 0 && f.participacion >= 2).sort((a, b) => a.costoPorLead - b.costoPorLead)[0] || null;
      const sinLeads = c.filas.filter(f => f.estado === 'sin-leads' && (f.participacion >= 1 || (c.promedio && f.inversion >= 2 * c.promedio)));
      sinLeads.slice(0, 3).forEach(f => add('alta', `sin-${id(f)}`, `${nom(f)} gastó sin traer leads`,
        `${mayus(nv.uno)} con ${plata(f.inversion)} (${f.participacion} % de la pauta)${f.clics > 0 ? `, ${fmtNum(f.clics)} clics` : ''} y ningún mensaje ni formulario.`,
        f.activa === false ? 'Ya no está activa: que no se repita igual.' : 'Revisá el anuncio y el público, o pausalo y pasá esa plata a lo que sí rinde.'));
      if (sinLeads.length > 3) {
        const resto = sinLeads.slice(3);
        add('alta', 'sin-resto', `${resto.length} ${resto.length === 1 ? nv.uno : nv.varios} más gastaron sin traer leads`, `Suman ${plata(resto.reduce((x, f) => x + f.inversion, 0))}.`, resto.length === 1 ? 'Se ve en rojo en la tabla.' : 'Se ven en rojo en la tabla.');
      }
      c.filas.filter(f => f.estado === 'otro' && f.inversion > 0 && f.clics > 0 && f.participacion >= 2).slice(0, 2).forEach(f => add('media', `otro-${id(f)}`, `${nom(f)} trae clics, no mensajes`,
        `${plata(f.inversion)} en ${fmtNum(f.clics)} clics (${plata(f.inversion / f.clics)} cada uno) y ningún lead.`,
        'Si se buscaban conversaciones, el objetivo tiene que ser mensajes.'));
      // Las caras, por lo que costaron de más contra el promedio.
      const caras = c.filas.filter(f => f.estado === 'mal' && f.participacion >= 2)
        .map(f => ({ f, deMas: c.promedio ? f.inversion - f.leads * c.promedio : 0 })).sort((a, b) => b.deMas - a.deMas);
      caras.slice(0, 2).forEach(({ f, deMas }) => {
        const extra = mejor && mejor !== f ? Math.round(f.inversion / mejor.costoPorLead) - f.leads : 0;
        add('media', `caro-${id(f)}`, `${nom(f)} cuesta ${fmtNum(f.veces, 1)} veces el promedio`,
          `${plata(f.costoPorLead)} por lead contra ${plata(c.promedio)}: pagó ${plata(deMas)} de más por sus ${fmtNum(f.leads)} leads.`,
          extra > 0 ? `Con esa plata, ${nom(mejor)} (${plata(mejor.costoPorLead)} por lead) traería hasta ${fmtNum(extra)} leads más.` : 'Probá otro creativo o público.');
      });
      if (caras.length > 2) {
        const resto = caras.slice(2);
        add('media', 'caro-resto', resto.length === 1 ? `1 ${nv.uno} más pasa de 1.5 veces el promedio` : `${resto.length} ${nv.varios} más pasan de 1.5 veces el promedio`, `${enLista(resto.map(x => nom(x.f)))}.`, resto.length === 1 ? 'Se ve en rojo en la tabla.' : 'Se ven en rojo en la tabla.');
      }
      // La frecuencia, del nivel más fino que la traiga: con desglose por día
      // los anuncios no la tienen, pero los conjuntos sí.
      const conFrec = [...nvs].reverse().map(n => (n === fino ? { n, c } : { n, c: campanas(d, n) })).find(x => x.c.filas.some(f => f.frecuencia > 0));
      if (conFrec) {
        conFrec.c.filas.filter(f => f.frecuencia >= 4 && f.inversion > 0).sort((a, b) => b.frecuencia - a.frecuencia).slice(0, 2).forEach(f => add(f.frecuencia >= 6 ? 'alta' : 'media', `frec-${id(f)}`,
          `${nom(f)}: cada persona ${conFrec.n === 'anuncio' ? 'lo vio' : 'vio sus anuncios'} ${fmtNum(f.frecuencia, 1)} veces`, 'Con la frecuencia alta la gente se cansa del anuncio y el costo por lead sube.', 'Renová el creativo o ampliá el público.'));
      }
      if (mejor && c.promedio && mejor.costoPorLead <= c.promedio * 0.8) {
        add('bien', 'mejor', `${nom(mejor)} trae el lead más barato`, `${plata(mejor.costoPorLead)} por lead, ${fmtNum(c.promedio / mejor.costoPorLead, 1)} veces mejor que el promedio (${plata(c.promedio)}).`,
          mejor.frecuencia >= 3 ? 'La frecuencia ya es alta: antes de subirle el presupuesto, ampliá el público.' : 'Es la candidata para subirle el presupuesto.');
      }
    }

    // Semana contra semana.
    const sem = semanas(docs, mes, hoy);
    if (sem && sem.anterior && sem.cambio) {
      const est = sem.ultima.estimado || sem.anterior.estimado ? ' Es estimado: faltan cargas de algunos días.' : '';
      const k = sem.cambio;
      const ultimaSem = cerrado ? 'la última semana del mes' : 'la última semana';
      if (k.costo !== null && k.costo >= 15) add('media', 'sem-costo', `El costo por lead subió ${fmtNum(k.costo, 1)} % en ${ultimaSem}`, `${plata(sem.anterior.costo)} → ${plata(sem.ultima.costo)} por lead.${est}`, 'Buscá en la tabla qué se encareció: suele ser un anuncio cansado o un público chico.');
      else if (k.costo !== null && k.costo <= -15) add('bien', 'sem-costo', `El costo por lead bajó ${fmtNum(-k.costo, 1)} % en ${ultimaSem}`, `${plata(sem.anterior.costo)} → ${plata(sem.ultima.costo)} por lead.${est}`, 'Lo que cambió esta semana funciona: sostenelo.');
      if (k.resultados !== null && k.resultados <= -20) add('media', 'sem-leads', `Los leads bajaron ${fmtNum(-k.resultados, 1)} % en ${ultimaSem}`, `${fmtNum(sem.anterior.resultados)} → ${fmtNum(sem.ultima.resultados)} en 7 días.${est}`, k.inversion !== null && k.inversion <= -15 ? 'También bajó la inversión: revisá presupuestos y campañas que se apagaron.' : 'La inversión no bajó igual: revisá los anuncios.');
      else if (k.resultados !== null && k.resultados >= 20) add('bien', 'sem-leads', `Los leads subieron ${fmtNum(k.resultados, 1)} % en ${ultimaSem}`, `${fmtNum(sem.anterior.resultados)} → ${fmtNum(sem.ultima.resultados)} en 7 días.${est}`, '');
    }

    // El mes contra el anterior (en curso, a los mismos días y con una semana de datos).
    if (anterior && (cerrado || diasCubiertos(mes, corte) >= 7)) {
      const c = cerrado ? comparar(d, anterior) : ritmo(d, mes, corte, anterior);
      const contra = cerrado ? `que ${mesAnt}` : `que los mismos días de ${mesAnt}`;
      if (c.costoPorResultado !== null && c.costoPorResultado >= 15) add(c.costoPorResultado >= 30 ? 'alta' : 'media', 'mes-costo', `El costo por lead está ${fmtNum(c.costoPorResultado, 1)} % más caro ${contra}`, `Va en ${plata(s.costoPorResultado)} por lead.`, 'Mirá qué cambió: campañas nuevas, creativos o públicos.');
      if (c.resultados !== null && c.resultados <= -20) add(c.resultados <= -40 ? 'alta' : 'media', 'mes-leads', `${cerrado ? 'Hubo' : 'Van'} ${fmtNum(-c.resultados, 1)} % menos leads ${contra}`, c.inversion !== null ? `Con ${fmtNum(Math.abs(c.inversion), 1)} % ${c.inversion >= 0 ? 'más' : 'menos'} inversión.` : '', '');
      if (c.resultados !== null && c.resultados >= 10 && (c.costoPorResultado === null || c.costoPorResultado < 15)) {
        add('bien', 'mes-bien', `${cerrado ? 'Hubo' : 'Van'} ${fmtNum(c.resultados, 1)} % más leads ${contra}`,
          [c.inversion !== null ? `${fmtNum(Math.abs(c.inversion), 1)} % ${c.inversion >= 0 ? 'más' : 'menos'} inversión` : '',
            c.costoPorResultado !== null ? `el costo por lead ${Math.abs(c.costoPorResultado) < 5 ? 'parejo' : c.costoPorResultado < 0 ? 'más barato' : 'un poco más caro'} (${conSigno(c.costoPorResultado)} %)` : '']
            .filter(Boolean).join(' y ').replace(/^./, (x) => `Con ${x}`).concat('.'), '');
      }
    }

    // Una campaña con casi toda la pauta y sin detalle: no se ve cada tienda.
    if (nvs.length === 1 && nvs[0] === 'campana') {
      const top = campanas(d, 'campana').filas[0];
      if (top && top.participacion >= 70 && !top.zona) add('info', 'concentracion', `Una campaña lleva el ${fmtNum(top.participacion, 1)} % de la pauta`, `«${top.nombre}» junta casi todo: sin el detalle por conjunto de anuncios no se ve el costo por lead de cada tienda.`, 'Cargá el informe por conjunto de anuncios.');
    }
    if (!cerrado) {
      const faltan = diasSinCarga(d, mes, corte);
      if (faltan.length && faltan.length < diasCubiertos(mes, corte)) add('info', 'faltan-cargas', faltan.length === 1 ? `Falta la carga del día ${faltan[0]}` : `Faltan las cargas de ${faltan.length} días`, `${faltan.length === 1 ? 'Ese día se reparte' : `Los días ${enLista(faltan)} se reparten`} parejo con las cargas de al lado: el día a día y la semana son estimados.`, '');
    }
    return out.sort((a, b) => ORDEN_DIAG[a.nivel] - ORDEN_DIAG[b.nivel]);
  }

  return { NIVELES, niveles, nivelDe, juntarFilas, juntarAvance, zonaDe, zonas, sumarDias, corteDeMes, lineaAcumulada, tramo, serieDiaria, semanas, cierreEstimado, contraAnterior, diasSinCarga, contraMesAnterior, ranking, diagnostico,
    campanas, serieDelMes, esFecha, diasCubiertos, proyeccion, ritmo, puntoDeAvance, REDES, METRICAS, MONEDAS, esMes, mesDe, mesActual, sumarMeses, mesAnterior, ultimoDia, nombreMes, docId, enCurso, numero, normalizar, resumen, cambio, comparar, alertas, partirCsv, leerCsvMetaAds };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LoopaResultados;
