// ─────────────────────────────────────────────────────────────────
// Modalidad de una tarjeta del tablero (ADR-0005) — PURO.
//
// Cada tarjeta dice de dónde viene y cómo se comporta. El campo es
// `modalidad: { tipo, … }` y lo escribe sólo el servidor (las reglas lo
// tratan como procedencia). Lo usan el servidor (functions/) y la pantalla
// (build.js lo incluye): el registro es el mismo para los dos.
//
//   normal   la creó alguien en el tablero. Se borra (papelera) con el
//            permiso «Borrar tarjetas». No cobra nada.
//   venta    la creó el servidor desde una venta (sourceSystem 'loopa'): no
//            se borra, se archiva; cliente, paquete y fecha vienen de la venta.
//   puntos   la creó el servidor desde un pedido con puntos del cliente:
//            { tipo, pedidoId, lineId, serviceId, nombre, puntos, lotes }.
//            Mientras siga en la primera columna, «Devolver puntos» la
//            archiva y devuelve sus puntos; después, sólo se archiva.
//
// Las tarjetas de antes no tienen el campo: con sourceSystem 'loopa' son de
// venta; si no, normales. Tipos que pueden venir con su propia dinámica:
// cortesía, interna, retrabajo, extra (se cobra aparte), suscripción.
// ─────────────────────────────────────────────────────────────────
var LoopaModalidades = (function () {
  'use strict';

  var TIPOS = {
    normal: { id: 'normal', label: 'Normal', corto: 'Normal', desc: 'Creada en el tablero.', borrar: 'papelera', cobro: null },
    venta: { id: 'venta', label: 'De una venta', corto: 'Venta', desc: 'La creó una venta: el cliente, el paquete y la fecha vienen de ahí. No se borra: se archiva.', borrar: 'archivar', cobro: 'venta' },
    puntos: { id: 'puntos', label: 'Por puntos', corto: 'Puntos', desc: 'Se pidió con puntos del cliente. Mientras siga en la primera columna se pueden devolver; después, sólo se archiva.', borrar: 'devolver', cobro: 'puntos' },
  };
  var LISTA = [TIPOS.normal, TIPOS.venta, TIPOS.puntos];

  function de(card) {
    if (!card) return TIPOS.normal;
    var m = card.modalidad;
    if (m && typeof m === 'object' && TIPOS[m.tipo]) return TIPOS[m.tipo];
    if (card.sourceSystem === 'loopa') return TIPOS.venta;
    return TIPOS.normal;
  }

  // Puntos que costó una tarjeta por puntos (0 en las demás).
  function puntos(card) {
    var m = card && card.modalidad;
    return de(card).id === 'puntos' && m && Number.isInteger(m.puntos) ? m.puntos : 0;
  }

  // ¿Se pueden devolver sus puntos? Tarjeta por puntos que sigue en la
  // primera columna de su tablero (todavía no entró a producción).
  function devolvible(card, primeraColumna) {
    return de(card).id === 'puntos' && !!primeraColumna && !!card && card.status === primeraColumna;
  }

  return { TIPOS: TIPOS, LISTA: LISTA, de: de, puntos: puntos, devolvible: devolvible };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = LoopaModalidades;
