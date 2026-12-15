// ─────────────────────────────────────────────────────────────────
// Saldo de puntos del cliente (ADR-0005) — PURO.
//
// El cliente compra planes de puntos (cada compra es un LOTE) y los reparte
// entre los ítems del catálogo desde su portal; `agenda` propone las fechas. Lo usan el servidor (functions/), único que
// escribe el saldo, y la pantalla (build.js lo incluye), que muestra lo
// disponible con la fecha de hoy.
//
//   lote   { id, puntos, restante, desde, vence|null, origen, n,
//            anulado?, anulados?, vencidos? }
//          vence: último día en que se puede usar (YYYY-MM-DD); null = no vence.
//          n: cuántos movimientos tuvo (arma el id del próximo).
//   orden  se gasta primero el que vence antes; los que no vencen, al final;
//          a igual vencimiento, el más viejo.
//
// Las funciones no tocan lo que reciben: devuelven lotes nuevos y los
// movimientos que hay que registrar ({ id?, tipo, puntos, lotes, ref?, nota? }).
// ─────────────────────────────────────────────────────────────────
var LoopaPuntos = (function () {
  'use strict';

  var LIMITES = { puntos: 100000, vigencia: 3650, lotes: 500, nota: 300 };
  // El punto es la moneda del sistema: vale L 100 dentro de un paquete. Los
  // ítems cuestan en puntos lo que vale su trabajo dentro de un plan, y los
  // paquetes grandes dan más puntos por el mismo dinero (ahí el punto sale
  // más barato). Comprado suelto, sin plan, el punto cuesta SUELTO
  // (decisión de Ángel, 2026-12-12: L 115 suelto, L 100 en paquete).
  var VALOR = 100;
  var SUELTO = 115;
  var TIPOS = ['compra', 'gasto', 'devolucion', 'vencimiento', 'anulacion', 'ajuste'];
  var esObj = function (v) { return v !== null && typeof v === 'object' && !Array.isArray(v); };
  var ent = function (v, min, max, def) { var n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? n : def; };
  var esFecha = function (s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); };
  var suma = function (lista) { return lista.reduce(function (a, x) { return a + x.puntos; }, 0); };

  function sumarDias(ymd, n) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
    if (!m) return null;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
    var p2 = function (x) { return (x < 10 ? '0' : '') + x; };
    return d.getUTCFullYear() + '-' + p2(d.getUTCMonth() + 1) + '-' + p2(d.getUTCDate());
  }

  // ── Paquete de puntos del catálogo ────────────────────────────────
  // cantidad: cuántos puntos da. vigenciaDias: cuántos días duran (null = no vencen).
  function normalizarPaquete(p) {
    p = esObj(p) ? p : {};
    var v = p.vigenciaDias, sinVencer = v === null || v === undefined || v === '' || Number(v) === 0;
    var dias = Number(v);
    return {
      cantidad: ent(p.cantidad, 0, LIMITES.puntos, 0),
      vigenciaDias: sinVencer || !Number.isFinite(dias) || dias < 0 ? null : Math.min(LIMITES.vigencia, Math.max(1, Math.round(dias))),
    };
  }
  function vence(desde, vigenciaDias) { return vigenciaDias ? sumarDias(desde, vigenciaDias - 1) : null; }

  // ── Lo disponible ─────────────────────────────────────────────────
  function vigente(l, hoy) { return !!l && l.restante > 0 && !l.anulado && (!l.vence || l.vence >= hoy); }
  function disponible(lotes, hoy) { return (lotes || []).reduce(function (a, l) { return a + (vigente(l, hoy) ? l.restante : 0); }, 0); }
  function orden(a, b) {
    if ((a.vence || '') !== (b.vence || '')) {
      if (!a.vence) return 1;
      if (!b.vence) return -1;
      return a.vence < b.vence ? -1 : 1;
    }
    if (a.desde !== b.desde) return a.desde < b.desde ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  }
  // Lo que vence, por fecha: [{ vence, puntos }] (sólo lo vigente que vence).
  function porVencer(lotes, hoy) {
    var m = {};
    (lotes || []).forEach(function (l) { if (vigente(l, hoy) && l.vence) m[l.vence] = (m[l.vence] || 0) + l.restante; });
    return Object.keys(m).sort().map(function (f) { return { vence: f, puntos: m[f] }; });
  }

  var copia = function (lotes) { return (lotes || []).map(function (l) { return Object.assign({}, l); }); };
  var buscar = function (lotes, id) { for (var i = 0; i < lotes.length; i++) if (lotes[i].id === id) return lotes[i]; return null; };
  // Id del próximo movimiento de un lote: `<lote>-<n>`.
  var movDe = function (l) { l.n = (l.n || 0) + 1; return l.id + '-' + l.n; };

  // ── Vencer ────────────────────────────────────────────────────────
  // Lo que quedó en lotes vencidos sale del saldo: un movimiento por lote.
  function vencer(lotes, hoy) {
    var out = copia(lotes), movs = [];
    out.forEach(function (l) {
      if (l.restante > 0 && !l.anulado && l.vence && l.vence < hoy) {
        movs.push({ id: movDe(l), tipo: 'vencimiento', puntos: -l.restante, lotes: [{ loteId: l.id, puntos: -l.restante }] });
        l.vencidos = (l.vencidos || 0) + l.restante;
        l.restante = 0;
      }
    });
    return { lotes: out, movimientos: movs };
  }

  // ── Gastar ────────────────────────────────────────────────────────
  // n puntos de lo vigente, en orden. { ok:false, falta } si no alcanza.
  function gastar(lotes, n, hoy) {
    if (!Number.isInteger(n) || n <= 0) return { ok: false, falta: 0 };
    var disp = disponible(lotes, hoy);
    if (disp < n) return { ok: false, falta: n - disp };
    var out = copia(lotes), resta = n, asignacion = [];
    out.filter(function (l) { return vigente(l, hoy); }).sort(orden).forEach(function (l) {
      if (!resta) return;
      var t = Math.min(l.restante, resta);
      l.restante -= t;
      resta -= t;
      asignacion.push({ loteId: l.id, puntos: t });
    });
    return { ok: true, lotes: out, asignacion: asignacion };
  }

  // Partir una asignación entre varias tarjetas, en orden: cantidades [p1, p2…].
  function repartir(asignacion, cantidades) {
    var cola = (asignacion || []).map(function (a) { return { loteId: a.loteId, puntos: a.puntos }; });
    return cantidades.map(function (c) {
      var resta = c, parte = [];
      while (resta > 0 && cola.length) {
        var a = cola[0], t = Math.min(a.puntos, resta);
        parte.push({ loteId: a.loteId, puntos: t });
        a.puntos -= t;
        resta -= t;
        if (!a.puntos) cola.shift();
      }
      return parte;
    });
  }

  // ── Devolver ──────────────────────────────────────────────────────
  // Cada parte vuelve a su lote. Si el lote venció, esos puntos vencen; si la
  // venta se anuló, quedan con lo anulado (vuelven si se reconfirma).
  function devolver(lotes, asignacion, hoy) {
    var out = copia(lotes), vuelven = [], perdidos = [];
    (asignacion || []).forEach(function (a) {
      var l = buscar(out, a.loteId);
      if (!l) { perdidos.push({ loteId: a.loteId, puntos: a.puntos, motivo: 'sin lote' }); return; }
      if (l.anulado) { l.anulados = (l.anulados || 0) + a.puntos; perdidos.push({ loteId: l.id, puntos: a.puntos, motivo: 'anulado' }); return; }
      if (l.vence && l.vence < hoy) { l.vencidos = (l.vencidos || 0) + a.puntos; perdidos.push({ loteId: l.id, puntos: a.puntos, motivo: 'vencido' }); return; }
      l.restante += a.puntos;
      vuelven.push({ loteId: l.id, puntos: a.puntos });
    });
    return { lotes: out, vuelven: vuelven, perdidos: perdidos, puntos: suma(vuelven) };
  }

  // ── Ventas → lotes (idempotente) ──────────────────────────────────
  // Cada línea con puntos tiene su lote `v-<venta>-<línea>`. Venta
  // confirmada: lo crea, lo reactiva o lo ajusta si cambió la cantidad.
  // Cancelada, o línea quitada: anula lo que le quede.
  function lotesDeVenta(lotes, venta, hoy) {
    var out = copia(lotes), movs = [], vistos = {};
    var activa = venta && venta.status === 'confirmed';
    function anular(l) {
      if (l.anulado) return;
      var quita = l.restante;
      l.anulado = true;
      l.anulados = quita;
      l.restante = 0;
      if (quita) movs.push({ id: movDe(l), tipo: 'anulacion', puntos: -quita, lotes: [{ loteId: l.id, puntos: -quita }], ref: refDe(l.origen), nota: 'Se anuló la venta' });
    }
    function refDe(o) { return { ventaId: o.ventaId, ventaN: o.ventaN || null, lineId: o.lineId, nombre: o.nombre || '' }; }
    ((venta && venta.lines) || []).forEach(function (ln) {
      if (!ln || !ln.snapshot || !esObj(ln.snapshot.puntos)) return;
      var id = 'v-' + venta.id + '-' + ln.lineId;
      vistos[id] = true;
      var p = normalizarPaquete(ln.snapshot.puntos);
      var deseado = p.cantidad * (Number.isInteger(ln.quantity) && ln.quantity > 0 ? ln.quantity : 1);
      var ref = { ventaId: venta.id, ventaN: venta.n || null, lineId: ln.lineId, nombre: ln.snapshot.nombre || '' };
      var l = buscar(out, id);
      if (!activa) { if (l) anular(l); return; }
      if (!l) {
        var desde = esFecha(venta.fecha) ? venta.fecha : hoy;
        l = { id: id, puntos: deseado, restante: deseado, desde: desde, vence: vence(desde, p.vigenciaDias), origen: Object.assign({ tipo: 'venta' }, ref), n: 0 };
        out.push(l);
        if (deseado) movs.push({ id: movDe(l), tipo: 'compra', puntos: deseado, lotes: [{ loteId: id, puntos: deseado }], ref: ref });
        return;
      }
      if (l.anulado) {
        var vuelve = l.anulados || 0;
        l.anulado = false;
        l.anulados = 0;
        l.restante += vuelve;
        if (vuelve) movs.push({ id: movDe(l), tipo: 'compra', puntos: vuelve, lotes: [{ loteId: id, puntos: vuelve }], ref: ref, nota: 'La venta volvió a confirmarse' });
      }
      if (l.puntos !== deseado) {
        var delta = deseado - l.puntos;
        if (delta > 0) {
          l.restante += delta;
          movs.push({ id: movDe(l), tipo: 'compra', puntos: delta, lotes: [{ loteId: id, puntos: delta }], ref: ref, nota: 'Cambió la cantidad en la venta' });
        } else {
          var quita = Math.min(-delta, l.restante);
          l.restante -= quita;
          if (quita) movs.push({ id: movDe(l), tipo: 'anulacion', puntos: -quita, lotes: [{ loteId: id, puntos: -quita }], ref: ref, nota: 'Cambió la cantidad en la venta' });
        }
        l.puntos = deseado;
      }
    });
    out.forEach(function (l) {
      if (l.origen && l.origen.tipo === 'venta' && venta && l.origen.ventaId === venta.id && !vistos[l.id]) anular(l);
    });
    return { lotes: out, movimientos: movs };
  }

  // ── Ajuste a mano (Dueño) ─────────────────────────────────────────
  // Suma: un lote nuevo `a-<id>`. Resta: se gasta en orden, como un pedido.
  function ajustar(lotes, n, hoy, opciones) {
    var o = esObj(opciones) ? opciones : {};
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > LIMITES.puntos) return { ok: false, motivo: 'cantidad' };
    if (n > 0) {
      var out = copia(lotes);
      var dias = normalizarPaquete({ cantidad: n, vigenciaDias: o.vigenciaDias }).vigenciaDias;
      var l = { id: 'a-' + o.id, puntos: n, restante: n, desde: hoy, vence: vence(hoy, dias), origen: { tipo: 'ajuste' }, n: 0 };
      out.push(l);
      return { ok: true, lotes: out, asignacion: [{ loteId: l.id, puntos: n }] };
    }
    var g = gastar(lotes, -n, hoy);
    if (!g.ok) return { ok: false, motivo: 'saldo', falta: g.falta };
    return { ok: true, lotes: g.lotes, asignacion: g.asignacion.map(function (a) { return { loteId: a.loteId, puntos: -a.puntos }; }) };
  }

  // Resumen para la pantalla: disponible hoy y lo próximo que vence.
  function resumen(saldo, hoy) {
    var lotes = saldo && Array.isArray(saldo.lotes) ? saldo.lotes : [];
    var pv = porVencer(lotes, hoy);
    return { disponible: disponible(lotes, hoy), proximo: pv[0] || null, porVencer: pv };
  }

  // Días de a hasta b (b − a). null si alguna no es una fecha AAAA-MM-DD.
  function diasEntre(a, b) {
    var pa = /^(\d{4})-(\d{2})-(\d{2})$/.exec(a || ''), pb = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || '');
    if (!pa || !pb) return null;
    return Math.round((Date.UTC(+pb[1], +pb[2] - 1, +pb[3]) - Date.UTC(+pa[1], +pa[2] - 1, +pa[3])) / 864e5);
  }
  // Una fecha que existe (2026-02-31 no).
  function fechaReal(s) { return esFecha(s) && sumarDias(s, 0) === s; }

  // ── Agenda de un pedido ───────────────────────────────────────────
  // Las fechas que se proponen al agendar: cada línea empieza cuando terminan
  // los días de producción de su ítem y sus piezas se reparten parejo hasta
  // el fin del período (30 días desde el inicio), la primera lo antes
  // posible. La usan el servidor, que crea las tarjetas, y la pantalla, que
  // muestra las mismas fechas antes de agendar.
  //   lineas [{ lineId, cantidad, dias }] → [{ key, lineId, n, total, fecha }]
  var PERIODO = 30;
  function agenda(lineas, inicio, periodo) {
    if (!fechaReal(inicio)) return [];
    var fin = sumarDias(inicio, ent(periodo, 1, 366, PERIODO) - 1);
    var out = [];
    (lineas || []).forEach(function (l) {
      if (!esObj(l)) return;
      var n = ent(l.cantidad, 1, 1000, 1);
      var primera = sumarDias(inicio, ent(l.dias, 0, 365, 1));
      var tramo = Math.max(0, diasEntre(primera, fin));
      for (var k = 0; k < n; k++) {
        out.push({ key: l.lineId + '-' + (k + 1), lineId: l.lineId, n: k + 1, total: n, fecha: sumarDias(primera, Math.floor((k * tramo) / n)) });
      }
    });
    return out;
  }

  // Cuántos lempiras valen unos puntos a precio de lista.
  function enLempiras(puntos) {
    var n = Number(puntos);
    return Number.isFinite(n) ? Math.round(n * VALOR) : 0;
  }

  // Qué tan conveniente es un paquete: cuánto sale cada punto y cuántos
  // puntos regala frente a comprarlos a precio de lista.
  function relacion(paquete, precio) {
    var p = normalizarPaquete(paquete);
    var pr = Number(precio);
    if (!(p.cantidad > 0) || !Number.isFinite(pr) || pr <= 0) return null;
    var pagados = pr / VALOR;
    var extra = Math.max(0, p.cantidad - pagados);
    var porPunto = pr / p.cantidad;
    // Frente a comprar los mismos puntos sueltos: cuánto menos sale cada punto.
    var menos = Math.max(0, SUELTO - porPunto);
    return {
      porPunto: Math.round(porPunto * 100) / 100, regalo: Math.round(extra), regaloPct: Math.round((extra / pagados) * 100),
      sueltos: Math.round(p.cantidad * SUELTO), menosPorPunto: Math.round(menos * 100) / 100, menosPct: Math.round((menos / SUELTO) * 100),
    };
  }

  return {
    VALOR: VALOR, SUELTO: SUELTO, enLempiras: enLempiras, relacion: relacion,
    LIMITES: LIMITES, TIPOS: TIPOS, sumarDias: sumarDias, normalizarPaquete: normalizarPaquete, vence: vence,
    vigente: vigente, disponible: disponible, orden: orden, porVencer: porVencer, vencer: vencer,
    gastar: gastar, repartir: repartir, devolver: devolver, lotesDeVenta: lotesDeVenta, ajustar: ajustar, resumen: resumen,
    PERIODO: PERIODO, agenda: agenda, diasEntre: diasEntre, fechaReal: fechaReal,
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LoopaPuntos;
