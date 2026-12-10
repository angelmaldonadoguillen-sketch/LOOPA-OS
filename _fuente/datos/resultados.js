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
  // El promedio es el de las campañas que buscan leads (las de clics u otro
  // objetivo no entran). bien: hasta el promedio; ojo: hasta 1,5 veces;
  // mal: más; sin-leads: gastó y no trajo ninguno; otro: buscaba clics.
  function campanas(doc) {
    const anuncios = (doc && Array.isArray(doc.anuncios)) ? doc.anuncios : [];
    const filas = anuncios.map(a => {
      const inv = numero(a.inversion) || 0;
      const leads = (numero(a.mensajes) || 0) + (numero(a.leads) || 0);
      const clics = numero(a.clics) || 0;
      return { id: a.id, nombre: String(a.nombre || ''), inversion: inv, leads, mensajes: numero(a.mensajes) || 0, formularios: numero(a.leads) || 0, clics, costoPorLead: leads > 0 ? Math.round((inv / leads) * 100) / 100 : null };
    }).filter(f => f.inversion > 0 || f.leads > 0);
    const total = filas.reduce((s, f) => s + f.inversion, 0);
    const conLeads = filas.filter(f => f.leads > 0);
    const invLeads = conLeads.reduce((s, f) => s + f.inversion, 0);
    const leadsTot = conLeads.reduce((s, f) => s + f.leads, 0);
    const promedio = leadsTot > 0 ? Math.round((invLeads / leadsTot) * 100) / 100 : null;
    filas.forEach(f => {
      f.participacion = total > 0 ? Math.round((f.inversion / total) * 1000) / 10 : 0;
      if (f.leads === 0) { f.estado = f.clics > 0 ? 'otro' : (f.inversion > 0 ? 'sin-leads' : 'otro'); f.veces = null; return; }
      f.veces = promedio ? Math.round((f.costoPorLead / promedio) * 10) / 10 : null;
      f.estado = f.veces === null || f.veces <= 1 ? 'bien' : f.veces <= 1.5 ? 'ojo' : 'mal';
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
    nombre: ['nombre del anuncio', 'ad name', 'nombre de la campana', 'campaign name'],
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

  // → { mes, corte (fecha si el informe llega a mitad de mes), moneda, totales: {inversion, alcance, impresiones, clics, mensajes, leads, anuncios} (sólo las columnas que trae), anuncios[], avisos[] }
  function leerCsvMetaAds(texto) {
    const filas = partirCsv(texto);
    const avisos = [];
    if (filas.length < 2) return { mes: null, moneda: null, totales: {}, anuncios: [], avisos: ['El archivo no tiene filas.'] };
    const crudos = filas[0].map(h => h.trim());
    const enc = crudos.map(sinTildes);
    const col = {};
    Object.keys(COLUMNAS).forEach(k => { col[k] = indiceDe(enc, k); });
    if (col.inversion < 0) avisos.push('No encontré la columna «Importe gastado».');
    const monedaEnc = col.inversion >= 0 ? (crudos[col.inversion].match(/\(([A-Z]{3})\)/) || [])[1] : null;
    const moneda = MONEDAS.includes(monedaEnc) ? monedaEnc : (monedaEnc ? null : 'USD');
    if (monedaEnc && !MONEDAS.includes(monedaEnc)) avisos.push(`La moneda ${monedaEnc} no está en Axioma (USD o HNL).`);
    const leer = (fila, k) => (col[k] >= 0 ? fila[col[k]] : undefined);
    const anuncios = [];
    let inicio = null, fin = null;
    filas.slice(1).forEach((f, i) => {
      const nombre = String(leer(f, 'nombre') || '').trim();
      // La fila de totales que agrega Meta a veces no tiene nombre: se ignora.
      if (!nombre) return;
      const ind = sinTildes(leer(f, 'indicador'));
      const res = numero(leer(f, 'resultados')) || 0;
      const msjCol = numero(leer(f, 'mensajes'));
      const leadCol = numero(leer(f, 'leads'));
      const clicCol = numero(leer(f, 'clics'));
      const ad = {
        id: `a${i + 1}`,
        nombre: nombre.slice(0, 200),
        inversion: numero(leer(f, 'inversion')) || 0,
        alcance: numero(leer(f, 'alcance')) || 0,
        impresiones: numero(leer(f, 'impresiones')) || 0,
        clics: clicCol !== null ? clicCol : (esClic(ind) ? res : 0),
        mensajes: msjCol !== null ? msjCol : (esMensaje(ind) ? res : 0),
        leads: leadCol !== null ? leadCol : (esLead(ind) ? res : 0),
      };
      anuncios.push(ad);
      const ini = String(leer(f, 'inicio') || '').trim(), fi = String(leer(f, 'fin') || '').trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(ini) && (!inicio || ini < inicio)) inicio = ini;
      if (/^\d{4}-\d{2}-\d{2}$/.test(fi) && (!fin || fi > fin)) fin = fi;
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
    if (hay('alcance')) totales.alcance = sum('alcance');
    if (hay('impresiones')) totales.impresiones = sum('impresiones');
    if (hay('clics') || anuncios.some(a => a.clics > 0)) totales.clics = sum('clics');
    if (hay('mensajes') || hay('resultados')) totales.mensajes = sum('mensajes');
    if (hay('leads') || hay('resultados')) totales.leads = sum('leads');
    totales.anuncios = anuncios.filter(a => a.inversion > 0 || a.impresiones > 0).length;
    if (!mes) avisos.push('No encontré las fechas del informe («Inicio del informe»).');
    // El alcance de cada anuncio no se puede sumar (una persona ve varios): se
    // guarda la suma como tope y se avisa.
    if (anuncios.length > 1 && hay('alcance')) avisos.push('El alcance total es la suma de los anuncios (puede contar dos veces a la misma persona). Si querés el exacto, exportá también a nivel de cuenta.');
    return { mes, corte, moneda, totales, anuncios, avisos };
  }

  return { campanas, serieDelMes, esFecha, diasCubiertos, proyeccion, ritmo, puntoDeAvance, REDES, METRICAS, MONEDAS, esMes, mesDe, mesActual, sumarMeses, mesAnterior, ultimoDia, nombreMes, docId, enCurso, numero, normalizar, resumen, cambio, comparar, alertas, partirCsv, leerCsvMetaAds };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LoopaResultados;
