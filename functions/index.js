'use strict';
// ─────────────────────────────────────────────────────────────────
// Funciones de LOOPA OS en frame-studio-3a18f (Fase 3, tanda 3.1).
//
// Codebase «loopa» (ver firebase.json): se publican SÓLO con
//   firebase deploy --only functions:loopa
// para no tocar las funciones de FRAME, que viven en otro codebase y se
// publican desde su propio repo. Publicar requiere aprobación (ADR-0004 §4 A).
//
// Toda la lógica está en loopa-server.js (probada en memoria y en el
// emulador); acá sólo se conecta con Firebase y se registra lo que falla.
// ─────────────────────────────────────────────────────────────────
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onDocumentCreated } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { FirestoreStore } = require('./adapters/firestore-store');
const { sanitizeError } = require('./production-plan/errors');
const server = require('./loopa-server');

initializeApp();
const REGION = 'us-central1';

// En las funciones publicadas el almacén habla con el proyecto real: es el
// único lugar con allowRemote. En el emulador de funciones también vale.
let cached = null;
const store = () => (cached || (cached = new FirestoreStore(getFirestore(), { allowRemote: true })));

// Al convertir en HttpsError, firebase-functions ya no registra el error:
// lo inesperado se registra acá, saneado (sin emails, claves ni tokens).
const logError = (where, err) => console.error(JSON.stringify({ loopa: where, error: sanitizeError(err) }));

const callable = (name, fn) => onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  try {
    return await fn(store(), request.auth, request.data);
  } catch (err) {
    const e = err instanceof server.ServerError ? err : server.toServerError(err);
    if (e.kind === 'internal' || e.kind === 'unavailable') logError(name, err);
    throw new HttpsError(e.kind, e.message, e.details);
  }
});

exports.loopaCreateSale = callable('loopaCreateSale', server.createSale);
exports.loopaUpdateSale = callable('loopaUpdateSale', server.updateSale);
exports.loopaAddPayment = callable('loopaAddPayment', server.addPayment);
exports.loopaRemovePayment = callable('loopaRemovePayment', server.removePayment);
exports.loopaSaveClient = callable('loopaSaveClient', server.saveClient);
exports.loopaSaveService = callable('loopaSaveService', server.saveService);
// Sistema de puntos (ADR-0005).
exports.loopaPointsInfo = callable('loopaPointsInfo', server.pointsInfo);
exports.loopaPointsAdjust = callable('loopaPointsAdjust', server.pointsAdjust);
exports.loopaPointsOrder = callable('loopaPointsOrder', server.pointsOrder);
exports.loopaPointsRefund = callable('loopaPointsRefund', server.pointsRefund);
exports.loopaPointsCatalog = callable('loopaPointsCatalog', server.pointsCatalog);
// Pedidos con puntos: el equipo los agenda o los devuelve…
exports.loopaPointsSchedule = callable('loopaPointsSchedule', server.pointsSchedule);
exports.loopaPointsReturn = callable('loopaPointsReturn', server.pointsReturn);
// …y el cliente los arma desde su portal, sin sesión: la llave es el enlace
// del portal (frame_client_portals/{token} publicado).
exports.loopaPortalPoints = callable('loopaPortalPoints', server.portalPoints);
exports.loopaPortalOrder = callable('loopaPortalOrder', server.portalOrder);
exports.loopaPortalCancel = callable('loopaPortalCancel', server.portalCancel);
// ADR-0006: acceso con código, cambio de pieza y comentarios del cliente.
exports.loopaPortalCodigo = callable('loopaPortalCodigo', server.portalCodigo);
exports.loopaPortalVerificar = callable('loopaPortalVerificar', server.portalVerificar);
exports.loopaPortalSalir = callable('loopaPortalSalir', server.portalSalir);
exports.loopaPortalAccesoEquipo = callable('loopaPortalAccesoEquipo', server.portalAccesoEquipo);
exports.loopaPortalSwap = callable('loopaPortalSwap', server.portalSwap);
exports.loopaPortalComment = callable('loopaPortalComment', server.portalComment);

// Compra de puntos desde la web (sin sesión). Sólo la llaman las páginas de
// axiomalatam.com; el servidor recibe la IP para el tope por visitante (guarda
// una huella, no la IP).
const ORIGENES_WEB = ['https://axiomalatam.com', 'https://www.axiomalatam.com', 'https://beta.axiomalatam.com', /^http:\/\/localhost:\d+$/];
exports.loopaWebCompra = onCall({ region: REGION, timeoutSeconds: 30, cors: ORIGENES_WEB }, async (request) => {
  try {
    const raw = request.rawRequest || {};
    const fwd = raw.headers && typeof raw.headers['x-forwarded-for'] === 'string' ? raw.headers['x-forwarded-for'].split(',')[0].trim() : '';
    return await server.webCompra(store(), null, request.data, { ip: fwd || raw.ip || '' });
  } catch (err) {
    const e = err instanceof server.ServerError ? err : server.toServerError(err);
    if (e.kind === 'internal' || e.kind === 'unavailable') logError('loopaWebCompra', err);
    throw new HttpsError(e.kind, e.message, e.details);
  }
});
exports.loopaWebCompraEstado = callable('loopaWebCompraEstado', server.webCompraEstado);
// Cuentas del cliente: guarda su acceso desde el portal y entra con correo o Google.
exports.loopaClienteVincular = callable('loopaClienteVincular', server.clienteVincular);
exports.loopaClienteEntrar = callable('loopaClienteEntrar', server.clienteEntrar);

// El outbox: cada evento nuevo se procesa enseguida (y la cola de su venta).
// Sin retry automático: si falla, el evento queda pendiente o con backoff y
// lo retoma el barrido. Una venta grande son cientos de transacciones: 5 min.
exports.loopaOnEventCreated = onDocumentCreated({ region: REGION, document: 'loopa_integration_events/{eventId}', timeoutSeconds: 300 }, async (event) => {
  try {
    await server.onEventCreated(store(), event.params.eventId);
  } catch (err) {
    logError('loopaOnEventCreated', err);
  }
});

// Barrido: pendientes que esperaban candado, reintentos y leases vencidos.
exports.loopaSweepEvents = onSchedule({ region: REGION, schedule: 'every 5 minutes', timeZone: 'America/Tegucigalpa', timeoutSeconds: 540 }, async () => {
  const r = await server.sweep(store());
  if (r.due) console.log(JSON.stringify({ loopa: 'sweep', due: r.due, sales: r.sales.length }));
  r.sales.filter(s => s.error).forEach(s => console.error(JSON.stringify({ loopa: 'sweep', saleId: s.saleId, error: s.error })));
});

// ── Agente content manager ────────────────────────────────────────
// Revisa el trabajo del equipo y lo dice dentro del sistema (comentario en la
// tarjeta, campanita y resumen del dueño). Lunes a viernes 8:30 a. m. y
// 3:30 p. m. de Tegucigalpa. Mientras loopa_config/agente_content no tenga
// activo: true, cada pasada termina sin escribir nada.
const { revisar: revisarAgente } = require('./agente-content/agente');
const { fuenteFirestore } = require('./agente-content/fuente-firestore');
const pasadaAgente = async (opciones) => {
  const r = await revisarAgente(fuenteFirestore(getFirestore()), opciones);
  console.log(JSON.stringify({ agente: r.status, hoy: r.hoy, comentarios: r.comentarios, avisos: r.avisos, errores: r.errores && r.errores.length }));
  return r;
};

exports.loopaAgenteContent = onSchedule({ region: REGION, schedule: '30 8,15 * * 1-5', timeZone: 'America/Tegucigalpa', timeoutSeconds: 540 }, async () => { await pasadaAgente({}); });

// Para el dueño: una revisión en simulacro (no escribe nada). Sólo platformAdmin.
exports.loopaAgenteSimular = onCall({ region: REGION, timeoutSeconds: 120 }, async (req) => {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Inicia sesión');
  const u = await getFirestore().collection('frame_users').doc(req.auth.uid).get();
  if (!u.exists || u.data().status !== 'active' || u.data().platformAdmin !== true) throw new HttpsError('permission-denied', 'Sólo el dueño');
  const r = await pasadaAgente({ simular: true, forzar: true });
  return { hoy: r.hoy, resumen: r.resumen, tarjetas: r.tarjetas, avisos: r.avisosPlaneados, inactivas: r.inactivas };
});
