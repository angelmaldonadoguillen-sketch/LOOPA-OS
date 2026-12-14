'use strict';
// ─────────────────────────────────────────────────────────────────
// Fase 3, tanda 3.1 — lógica de las funciones del servidor de LOOPA.
//
// Sin dependencias de Firebase: recibe un almacén (MemoryStore en pruebas,
// FirestoreStore en el emulador o en producción) y devuelve resultados o
// lanza ServerError con un código. functions/index.js sólo envuelve esto con
// onCall / onDocumentCreated / onSchedule.
//
//   createSale / updateSale / addPayment   → sólo equipo comercial aprobado
//   onEventCreated(eventId)                → procesa el evento y su venta
//   sweep()                                → retoma eventos vencidos
//
// Mismas condiciones que las reglas en borrador (ADR-0003 §11): usuario
// aprobado en frame_users y uid en loopa_config/access.commercialUids.
// ─────────────────────────────────────────────────────────────────

const core = require('./production-plan');
const repo = require('./repositories/sales');
const { sanitizeError } = require('./production-plan/errors');
const { todayInTimeZone } = require('./production-plan/dates');
const Ficha = require('./production-plan/ficha');
const Puntos = require('./production-plan/puntos');
const { ids } = require('./production-plan/ids');
const { equipoDe } = require('./production-plan/planner');

const { COLLECTIONS } = core;
const CONFIG = 'loopa_config';

class ServerError extends Error {
  // kind: el código de HttpsError ('unauthenticated', 'permission-denied',
  // 'invalid-argument', 'failed-precondition', 'not-found', 'aborted',
  // 'unavailable', 'internal'); details: { code, issues } saneado.
  constructor(kind, message, details) {
    super(message);
    this.kind = kind;
    this.details = details;
  }
}

// ── Autorización ─────────────────────────────────────────────────
async function authorizeCommercial(store, auth) {
  if (!auth || typeof auth.uid !== 'string' || !auth.uid) throw new ServerError('unauthenticated', 'Iniciá sesión para vender');
  const user = await store.get('frame_users', auth.uid);
  if (!user || user.status !== 'active') throw new ServerError('permission-denied', 'Tu cuenta no está aprobada');
  const access = await store.get(CONFIG, 'access');
  const uids = access && Array.isArray(access.commercialUids) ? access.commercialUids : [];
  if (!uids.includes(auth.uid)) throw new ServerError('permission-denied', 'Tu cuenta no está en el equipo comercial');
  return auth.uid;
}

async function productionConfig(store) {
  const cfg = await store.get(CONFIG, 'production');
  if (!cfg || typeof cfg.defaultWorkspaceId !== 'string' || !Array.isArray(cfg.allowedWorkspaceIds)) {
    throw Object.assign(new Error('Falta loopa_config/production (tableros de producción)'), { code: 'config_missing' });
  }
  return cfg;
}

// Sólo se vende a fichas de los tableros de producción habilitados. Una
// ficha que no existe y una de otro tablero dan el MISMO error: la respuesta
// no revela si un id existe en otra parte del proyecto.
async function assertSellableClient(store, clientId) {
  const cfg = await productionConfig(store);
  const c = typeof clientId === 'string' && clientId && !clientId.includes('/') ? await store.get('frame_clients', clientId) : null;
  if (!c || !cfg.allowedWorkspaceIds.includes(c.workspaceId)) {
    throw Object.assign(new Error('El cliente no existe en la ficha única'), { code: 'client_unknown' });
  }
}

// ── Líneas desde el catálogo ─────────────────────────────────────
// Del navegador sólo se aceptan { lineId, serviceId, quantity, precio,
// costo }. La descripción y la PLANTILLA DE PRODUCCIÓN (executionPlan) salen
// del catálogo (loopa_services), congeladas por buildSaleLine: nadie puede
// inventar desde la consola qué tarjetas genera una venta.
// Al editar, una línea que ya existía (mismo lineId y servicio) conserva su
// snapshot y su plantilla congelada: editar el catálogo sólo afecta ventas
// futuras; de la línea cambian sólo cantidad, precio y costo.
// descripcion: el alcance acordado con el cliente para esa línea (LOOPA lo
// deja editar). Producción lo ve como alcance; la plantilla no cambia.
const LINE_INPUT = new Set(['lineId', 'serviceId', 'quantity', 'precio', 'costo', 'descripcion', 'inicio']);
// Etapa «experiencia»: un producto con ficha se vende cerrado. La línea
// congela la ficha y su rango (inicio elegido, fin calculado); precio y costo
// salen de la ficha (el navegador no los decide) y cada entrega pasa a ser una
// tarjeta con su fecha (planner.js). La cantidad es siempre 1.
const conFicha = (line, ficha, inicio) => {
  const r = Ficha.rango(inicio, ficha.duracion);
  return { ...line, quantity: 1, ficha, inicio: r.inicio, fin: r.fin, snapshot: { ...line.snapshot, costo: Ficha.costos(ficha, inicio).total } };
};
const inicioValido = (v) => {
  if (!Ficha.esFecha(v)) throw new ServerError('invalid-argument', 'Cada producto necesita su fecha de inicio (YYYY-MM-DD)');
  return v;
};
const UNCATALOGUED = 'SRV-SIN-CATALOGO';
const finiteOr = (v, fallback) => (v === undefined ? fallback : (typeof v === 'number' && Number.isFinite(v) ? v : NaN));
// clientId: el cliente de la venta. Un servicio de acuerdo especial sólo se
// vende a SU cliente (la pantalla ya lo filtra; el servidor lo exige).
async function linesFromCatalog(store, input, currentLines = [], clientId = null) {
  if (!Array.isArray(input) || input.length === 0 || input.length > 50) throw new ServerError('invalid-argument', 'La venta necesita entre 1 y 50 líneas');
  const current = new Map((currentLines || []).map(l => [l.lineId, l]));
  const out = [];
  for (const l of input) {
    if (!isPlain(l) || Object.keys(l).some(k => !LINE_INPUT.has(k))) throw new ServerError('invalid-argument', 'Línea con campos no permitidos');
    requireId(l.lineId, 'el id de la línea');
    requireId(l.serviceId, 'el servicio de la línea');
    if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1000) throw new ServerError('invalid-argument', 'La cantidad debe ser un entero entre 1 y 1000');
    if (l.descripcion !== undefined && typeof l.descripcion !== 'string') throw new ServerError('invalid-argument', 'Descripción inválida');
    const alcance = l.descripcion === undefined ? undefined : l.descripcion.trim().slice(0, 2000);
    const prev = current.get(l.lineId);
    if (prev && prev.serviceId === l.serviceId) {
      // Un paquete de puntos conserva su precio: sólo cambia cuántos se llevan.
      if (prev.snapshot && prev.snapshot.puntos) { out.push({ ...prev, quantity: l.quantity }); continue; }
      // Una línea con ficha conserva su precio y su ficha congelada; sólo puede
      // moverse de fecha (el fin y el costo se recalculan).
      if (prev.ficha) { out.push(conFicha(prev, prev.ficha, l.inicio === undefined ? prev.inicio : inicioValido(l.inicio))); continue; }
      out.push({ ...prev, quantity: l.quantity, snapshot: { ...prev.snapshot, precio: finiteOr(l.precio, prev.snapshot.precio), costo: finiteOr(l.costo, prev.snapshot.costo), ...(alcance !== undefined ? { alcance } : {}) } });
      continue;
    }
    const svc = await store.get('loopa_services', l.serviceId);
    if (!svc || svc.activo === false || l.serviceId === UNCATALOGUED) throw Object.assign(new Error('El servicio no existe o está archivado'), { code: 'service_unknown' });
    if (svc.modelo === 'especial' && svc.specialClientId !== clientId) throw Object.assign(new Error('Ese acuerdo especial es de otro cliente'), { code: 'service_not_for_client' });
    // Sistema de puntos (ADR-0005): con dinero solo se venden los paquetes de
    // puntos. Los ítems y los combos se piden con el saldo del cliente; una
    // línea que ya estaba en la venta sigue como está (arriba). Los servicios
    // de antes, sin clase, siguen su camino de siempre. El paquete se vende a
    // precio de catálogo y la línea congela cuántos puntos da y cuánto duran.
    if (svc.clase === 'item' || svc.clase === 'paquete') throw Object.assign(new Error(`«${svc.nombre}» se pide con puntos: con dinero solo se venden paquetes de puntos`), { code: 'service_not_for_sale' });
    if (svc.clase === 'puntos') {
      const falta = Ficha.faltantes(svc);
      if (falta.length) throw Object.assign(new Error(`«${svc.nombre}» no está listo para vender (falta: ${falta.join(', ')})`), { code: 'service_not_ready' });
      const line = core.buildSaleLine(svc, { lineId: l.lineId, quantity: l.quantity, precio: Number(svc.precio) || 0, costo: 0 });
      out.push({ ...line, snapshot: { ...line.snapshot, puntos: Puntos.normalizarPaquete(svc.puntos) } });
      continue;
    }
    if (svc.ficha) {
      const falta = Ficha.faltantes(svc);
      if (falta.length) throw Object.assign(new Error(`«${svc.nombre}» no está listo para vender (falta: ${falta.join(', ')})`), { code: 'service_not_ready' });
      const ficha = Ficha.normalizarFicha(svc.ficha);
      const line = core.buildSaleLine(svc, { lineId: l.lineId, quantity: 1, precio: Number(svc.precio) || 0 });
      out.push(conFicha(line, ficha, inicioValido(l.inicio)));
      continue;
    }
    const line = core.buildSaleLine(svc, { lineId: l.lineId, quantity: l.quantity, precio: finiteOr(l.precio, undefined), costo: finiteOr(l.costo, undefined) });
    out.push(alcance !== undefined ? { ...line, snapshot: { ...line.snapshot, alcance } } : line);
  }
  return out;
}

// Errores del dominio → ServerError con un kind estable para la app.
const KIND = {
  contract_invalid: 'invalid-argument', invalid: 'invalid-argument', field_not_editable: 'invalid-argument',
  'sale.id': 'invalid-argument', expected_version: 'invalid-argument', use_add_payment: 'invalid-argument',
  production_invalid: 'invalid-argument',
  // Lo que el almacén rechaza (documento > 1 MB, id inválido…).
  'invalid-argument': 'invalid-argument',
  version_conflict: 'aborted', aborted: 'aborted', 'already-exists': 'aborted',
  not_found: 'not-found', client_unknown: 'failed-precondition', counter_missing: 'failed-precondition',
  config_missing: 'failed-precondition',
  invalid_transition: 'failed-precondition', sale_cancelled: 'failed-precondition',
  payment_conflict: 'failed-precondition', payment_exceeds_total: 'failed-precondition',
  service_unknown: 'failed-precondition', service_not_for_client: 'failed-precondition', service_not_ready: 'failed-precondition',
  service_not_for_sale: 'failed-precondition', points_insufficient: 'failed-precondition', sale_has_points: 'failed-precondition',
  service_not_for_points: 'failed-precondition', points_in_production: 'failed-precondition',
  order_closed: 'failed-precondition', orders_limit: 'failed-precondition', order_conflict: 'failed-precondition',
  // Transitorios: la app puede reintentar (crear es idempotente por UUID).
  unavailable: 'unavailable', 'deadline-exceeded': 'unavailable', 'resource-exhausted': 'unavailable',
};
function toServerError(err) {
  if (err instanceof ServerError) return err;
  const safe = sanitizeError(err);
  const kind = KIND[safe.code];
  if (!kind) return new ServerError('internal', 'Error interno del servidor', { code: 'internal' });
  return new ServerError(kind, safe.message, { code: safe.code, ...(safe.issues ? { issues: safe.issues } : {}) });
}
const asCall = (fn) => async (...args) => {
  try { return await fn(...args); } catch (err) { throw toServerError(err); }
};

// El salto de versión que hizo la operación (también al reconocer un opId
// repetido): la app lo usa para encadenar sus cambios pendientes.
const saltoDe = (r) => {
  const to = r.to !== undefined ? r.to : r.version;
  return Number.isInteger(r.from) && Number.isInteger(to) ? { from: r.from, to } : {};
};
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const requirePlain = (v, what) => { if (!isPlain(v)) throw new ServerError('invalid-argument', `Falta ${what}`); };
const requireId = (v, what) => { if (typeof v !== 'string' || !v || v.length > 128 || v.includes('/')) throw new ServerError('invalid-argument', `Falta ${what}`); };

// ── Ventas (onCall) ──────────────────────────────────────────────
// La respuesta no lleva el documento completo: sólo lo que la pantalla
// necesita para confirmar (número, versión, evento). El uid de quien actúa
// queda en la venta (createdBy, updatedBy, estadoLog[].by) y en el cobro
// (registradoPor): todas las escrituras son del servidor.
const createSale = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  const uid = await authorizeCommercial(store, auth);
  requirePlain(data, 'los datos');
  requirePlain(data.draft, 'la venta');
  if (isPlain(data.draft.client)) await assertSellableClient(store, data.draft.client.clientId);
  const clientId = isPlain(data.draft.client) ? data.draft.client.clientId : null;
  const draft = { ...data.draft, lines: await linesFromCatalog(store, data.draft.lines, [], clientId) };
  const r = await repo.createSale(store, draft, { actor: uid, now });
  await puntosDespuesDeGuardar(store, r.sale.id, now());
  return { status: r.status, saleId: r.sale.id, n: r.sale.n, version: r.sale.version, eventId: r.eventId || null };
});

const updateSale = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  const uid = await authorizeCommercial(store, auth);
  requirePlain(data, 'los datos');
  requireId(data.saleId, 'la venta');
  requirePlain(data.patch, 'el cambio');
  if (isPlain(data.patch.client)) await assertSellableClient(store, data.patch.client.clientId);
  let patch = data.patch;
  // Los puntos ya están en el saldo de su cliente (ADR-0005): no se mudan.
  if (isPlain(patch.client)) {
    const cur = await store.get(COLLECTIONS.sales, data.saleId);
    if (cur && isPlain(cur.client) && cur.client.clientId !== patch.client.clientId && (cur.lines || []).some(l => l && l.snapshot && l.snapshot.puntos)) {
      throw Object.assign(new Error('Esta venta tiene puntos en el saldo de su cliente: para cambiar el cliente, anulala y hacé otra'), { code: 'sale_has_points' });
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'lines')) {
    // Lectura fuera de la transacción: si la venta cambió entre medio,
    // expectedVersion lo detecta y la edición falla con version_conflict.
    const current = await store.get(COLLECTIONS.sales, data.saleId);
    const clientId = isPlain(patch.client) ? patch.client.clientId : (current && current.client ? current.client.clientId : null);
    patch = { ...patch, lines: await linesFromCatalog(store, patch.lines, current ? current.lines : [], clientId) };
  }
  const r = await repo.updateSale(store, data.saleId, patch, { expectedVersion: data.expectedVersion, actor: uid, opId: data.opId, now });
  await puntosDespuesDeGuardar(store, data.saleId, now());
  return { status: r.status, saleId: data.saleId, version: r.version !== undefined ? r.version : r.sale.version, ...saltoDe(r), eventId: r.eventId || null };
});

const addPayment = asCall(async (store, auth, data) => {
  const uid = await authorizeCommercial(store, auth);
  requirePlain(data, 'los datos');
  requireId(data.saleId, 'la venta');
  requirePlain(data.abono, 'el cobro');
  const r = await repo.addPayment(store, data.saleId, data.abono, { actor: uid, opId: data.opId });
  return { status: r.status, saleId: data.saleId, version: r.version !== undefined ? r.version : null, ...saltoDe(r) };
});

const removePayment = asCall(async (store, auth, data, { now } = {}) => {
  const uid = await authorizeCommercial(store, auth);
  requirePlain(data, 'los datos');
  requireId(data.saleId, 'la venta');
  requireId(data.abonoId, 'el cobro');
  const r = await repo.removePayment(store, data.saleId, data.abonoId, { actor: uid, motivo: typeof data.motivo === 'string' ? data.motivo : '', opId: data.opId, ...(now ? { now } : {}) });
  return { status: r.status, saleId: data.saleId, version: r.version, ...saltoDe(r) };
});

// ── Fichas de cliente desde LOOPA (onCall) ───────────────────────
// Los datos comerciales (teléfono, email, canal, notas) los escribe sólo el
// servidor (reglas: «commercial» es del servidor). Alta: una ficha nueva en
// el tablero de producción por defecto, con id que genera el navegador al
// empezar a vender (UUID): repetir la llamada no duplica. Edición: sólo de
// fichas de los tableros habilitados, y sólo su parte comercial (el nombre
// y la configuración de FRAME de la ficha no se tocan desde LOOPA).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const texto = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const COMMERCIAL_FIELDS = [['nombre', 'nombreLoopa', 200], ['empresa', 'empresa', 200], ['telefono', 'telefono', 40], ['email', 'email', 120], ['canal', 'canal', 60], ['notas', 'notas', 2000]];
const commercialFrom = (c) => Object.fromEntries(COMMERCIAL_FIELDS.map(([from, to, max]) => [to, texto(c[from], max)]));
// Al editar, sólo cambian los campos que vienen (vender sin cargar el email
// no borra el que la ficha ya tenía).
const commercialPatch = (c) => Object.fromEntries(COMMERCIAL_FIELDS.filter(([from]) => Object.prototype.hasOwnProperty.call(c, from)).map(([from, to, max]) => [to, texto(c[from], max)]));
const initialsOf = (name) => (String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?').toUpperCase().slice(0, 4);

const saveClient = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  const uid = await authorizeCommercial(store, auth);
  requirePlain(data, 'los datos');
  requirePlain(data.client, 'el cliente');
  const c = data.client;
  requireId(c.id, 'el id del cliente');
  if (!texto(c.nombre)) throw new ServerError('invalid-argument', 'El cliente necesita nombre');
  const cfg = await productionConfig(store);
  return store.transaction(async tx => {
    const existing = await tx.get('frame_clients', c.id);
    const unknown = () => Object.assign(new Error('El cliente no existe en la ficha única'), { code: 'client_unknown' });
    if (existing) {
      if (!cfg.allowedWorkspaceIds.includes(existing.workspaceId)) throw unknown();
      const commercial = { ...(existing.commercial || {}), ...commercialPatch(c), creadoEnLoopa: (existing.commercial && existing.commercial.creadoEnLoopa) || '' };
      // Un solo sistema (Fase 4): teléfono, email y notas son de la ficha única
      // (contact.*, notes), la misma que edita Producción. Sólo se escriben si
      // vienen con valor (vender sin cargar el email no lo borra). El nombre
      // no: se edita sólo desde la ficha, así una venta no renombra al cliente.
      const patch = { commercial, updatedBy: uid };
      const tel = texto(c.telefono, 40);
      const mail = texto(c.email, 120);
      if (tel || mail) patch.contact = { ...(existing.contact || {}), ...(tel ? { phone: tel } : {}), ...(mail ? { email: mail } : {}) };
      if (Object.prototype.hasOwnProperty.call(c, 'notas')) patch.notes = texto(c.notas, 2000);
      tx.update('frame_clients', c.id, patch);
      return { status: 'updated', clientId: c.id };
    }
    // Sólo el alta exige UUID (los ids viejos ya existen). Un id viejo que no
    // existe da el mismo error que uno ajeno: no revela qué ids hay.
    if (!UUID.test(c.id)) throw unknown();
    const at = now();
    tx.create('frame_clients', c.id, {
      id: c.id, name: texto(c.nombre), workspaceId: cfg.defaultWorkspaceId,
      industry: 'Sin categoría', color: 'var(--resource-neutral)', initials: initialsOf(c.nombre),
      contact: { name: '—', email: texto(c.email, 120) || '—', phone: texto(c.telefono, 40) || '—' },
      tags: [], notes: texto(c.notas, 2000), portalToken: '', portalPublished: false,
      commercial: { ...commercialFrom(c), creadoEnLoopa: at.slice(0, 10) },
      createdBy: uid, createdAt: at,
    });
    return { status: 'created', clientId: c.id };
  });
});

// ── Catálogo desde LOOPA (onCall) ────────────────────────────────
// El equipo comercial edita la parte COMERCIAL del servicio. La plantilla de
// producción (executionPlan) no viaja desde LOOPA: se conserva la que tenga
// el servicio (la administra producción; editarla sólo afecta ventas
// futuras, porque cada venta la congela al venderse).
const SERVICE_MODELS = ['plan', 'unitario', 'proyecto', 'especial'];
const saveService = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  const uid = await authorizeCommercial(store, auth);
  requirePlain(data, 'los datos');
  requirePlain(data.service, 'el servicio');
  const s = data.service;
  requireId(s.id, 'el id del servicio');
  if (!/^SRV-[A-Za-z0-9_-]{1,60}$/.test(s.id) || s.id === UNCATALOGUED) throw new ServerError('invalid-argument', 'Id de servicio inválido');
  if (!texto(s.nombre)) throw new ServerError('invalid-argument', 'El servicio necesita nombre');
  if (!SERVICE_MODELS.includes(s.modelo)) throw new ServerError('invalid-argument', 'Modelo de servicio desconocido');
  const precio = Number(s.precio);
  // Ficha del producto (etapa «experiencia»): qué incluye, patrón de fechas,
  // proceso y costos. Si viene, el costo sale de ella (no se escribe a mano).
  // Ítems y paquetes: un ítem (la pieza) arma su propia ficha de una entrega;
  // un paquete toma de cada ítem del catálogo su nombre, tipo, costo y proceso.
  // Paquete de puntos (ADR-0005): sin ficha ni tarjetas; da puntos al cliente.
  const clase = ['item', 'paquete', 'puntos'].includes(s.clase) ? s.clase : undefined;
  let item, ficha, puntos;
  if (clase === 'puntos') {
    puntos = Puntos.normalizarPaquete(s.puntos);
    if (!(puntos.cantidad > 0)) throw new ServerError('invalid-argument', 'El paquete de puntos necesita cuántos puntos da');
  } else if (clase === 'item') {
    item = Ficha.normalizarItem(s.item);
    ficha = Ficha.fichaDeItem(s.id, texto(s.nombre), item);
  } else if (isPlain(s.ficha)) {
    ficha = Ficha.normalizarFicha(s.ficha);
    const r = Ficha.resolverPaquete(ficha, await itemsDe(store, ficha));
    if (r.faltan.length) throw new ServerError('invalid-argument', `El paquete usa ítems que no existen: ${r.faltan.join(', ')}`);
    ficha = r.ficha;
  }
  const costo = ficha ? Ficha.costos(ficha).total : clase === 'puntos' ? 0 : Number(s.costo);
  if (!Number.isFinite(precio) || precio < 0 || !Number.isFinite(costo) || costo < 0) throw new ServerError('invalid-argument', 'Precio y costo deben ser números ≥ 0');
  let specialClientId = null;
  if (s.modelo === 'especial') {
    await assertSellableClient(store, s.specialClientId);
    specialClientId = s.specialClientId;
  }
  return store.transaction(async tx => {
    const existing = await tx.get('loopa_services', s.id);
    const commercial = {
      nombre: texto(s.nombre), categoria: texto(s.categoria, 80) || 'Otro', unidad: texto(s.unidad, 40) || 'proyecto', modelo: s.modelo,
      descripcion: texto(s.descripcion, 2000), precio, costo, activo: s.activo !== false,
      recomendado: s.modelo === 'plan' && s.recomendado === true, interno: s.interno === true, specialClientId,
      ...(ficha ? { ficha } : {}),
      ...(clase ? { clase } : {}),
      ...(item ? { item } : {}),
      ...(puntos ? { puntos } : {}),
      // Un combo dice cómo se cobra: con puntos o en lempiras (ADR-0005).
      ...(clase === 'paquete' && (s.cobro === 'puntos' || s.cobro === 'lempiras') ? { cobro: s.cobro } : {}),
    };
    if (existing) {
      if (existing.clase && clase && existing.clase !== clase) throw new ServerError('invalid-argument', 'Un ítem no puede pasar a ser paquete (ni al revés)');
      tx.update('loopa_services', s.id, { ...commercial, updatedBy: uid });
      return { status: 'updated', serviceId: s.id };
    }
    tx.create('loopa_services', s.id, { schemaVersion: core.SCHEMA_VERSION || 1, id: s.id, ...commercial, executionPlan: null, createdAt: now(), createdBy: uid });
    return { status: 'created', serviceId: s.id };
  }).then(async r => {
    // Cambió un ítem: los paquetes que lo usan se actualizan (copia del ítem y
    // costo). Las ventas ya hechas no cambian: congelaron su ficha al venderse.
    if (clase === 'item') r.paquetesActualizados = await refrescarPaquetes(store, s.id, uid);
    // Quien vende eligió aplicar los costos nuevos a las ventas en curso.
    if (data.aplicarCostosEnCurso === true && ficha && clase !== 'item') r.ventasActualizadas = await aplicarCostosAVentas(store, s.id, ficha, uid, now());
    return r;
  });
});

// Costos del catálogo → ventas EN CURSO (rango sin terminar, no canceladas).
// Sólo cambian los costos de la línea (ficha.costosExtra, el costo de cada
// entregable y snapshot.costo): precio, fechas y tarjetas quedan igual, así
// que no hay evento de producción ni cambia la revisión. Sube la versión para
// que una pantalla con la venta vieja no la pise. Devuelve los números de venta.
async function aplicarCostosAVentas(store, serviceId, ficha, uid, nowIso) {
  const hoy = todayInTimeZone(new Date(nowIso));
  const ventas = [...await store.queryEquals(COLLECTIONS.sales, 'status', 'confirmed'), ...await store.queryEquals(COLLECTIONS.sales, 'status', 'draft')]
    .filter(v => (v.lines || []).some(l => l.serviceId === serviceId && l.ficha && Ficha.enCurso(l.fin, hoy)));
  const hechas = [];
  for (const v of ventas) {
    const n = await store.transaction(async tx => {
      const cur = await tx.get(COLLECTIONS.sales, v.id);
      if (!cur || cur.status === 'cancelled') return null;
      let cambio = false;
      const lines = cur.lines.map(l => {
        if (l.serviceId !== serviceId || !l.ficha || !Ficha.enCurso(l.fin, hoy)) return l;
        const a = Ficha.aplicarCostos(l.ficha, ficha, l.inicio);
        if (!a.cambio && a.costo === l.snapshot.costo) return l;
        cambio = true;
        return { ...l, ficha: a.ficha, snapshot: { ...l.snapshot, costo: a.costo } };
      });
      if (!cambio) return null;
      tx.update(COLLECTIONS.sales, v.id, { lines, version: cur.version + 1, updatedBy: uid });
      return cur.n;
    });
    if (n !== null) hechas.push(n);
  }
  return hechas;
}

// Los ítems del catálogo que usa una ficha, por id.
async function itemsDe(store, ficha) {
  const ids = [...new Set(ficha.entregables.map(e => e.itemId).filter(Boolean))];
  const items = {};
  for (const id of ids) items[id] = await store.get('loopa_services', id);
  return items;
}

async function refrescarPaquetes(store, itemId, uid) {
  const paquetes = (await store.queryEquals('loopa_services', 'clase', 'paquete'))
    .filter(p => p.ficha && Array.isArray(p.ficha.entregables) && p.ficha.entregables.some(e => e.itemId === itemId));
  for (const p of paquetes) {
    const r = Ficha.resolverPaquete(p.ficha, await itemsDe(store, Ficha.normalizarFicha(p.ficha)));
    await store.transaction(async tx => {
      if (!(await tx.get('loopa_services', p.id))) return;
      tx.update('loopa_services', p.id, { ficha: r.ficha, costo: Ficha.costos(r.ficha).total, updatedBy: uid });
    });
  }
  return paquetes.length;
}

// ── Contexto del planificador ────────────────────────────────────
// Lo que una venta necesita para generar trabajo, leído del proyecto: los
// tableros habilitados (loopa_config/production) con sus miembros, columnas
// (config/kanban_columns) y tipos (config/project_types), y la ficha del
// cliente. "Hoy" es la fecha local de Tegucigalpa del instante `nowIso`.
async function loadContext(store, clientId, nowIso) {
  const cfg = await productionConfig(store);
  const workspaces = {};
  for (const id of cfg.allowedWorkspaceIds) {
    const ws = await store.get('frame_workspaces', id);
    if (!ws) continue;
    const w = { name: ws.name || id, memberIds: Array.isArray(ws.memberIds) ? ws.memberIds : [] };
    const cols = await store.get(`frame_workspaces/${id}/config`, 'kanban_columns');
    if (cols && Array.isArray(cols.columns)) w.statusIds = [...cols.columns.map(c => c && c.id).filter(Boolean), 'archived'];
    const types = await store.get(`frame_workspaces/${id}/config`, 'project_types');
    if (types && Array.isArray(types.types)) w.typeIds = types.types.map(t => t && t.id).filter(Boolean);
    workspaces[id] = w;
  }
  const clients = {};
  if (typeof clientId === 'string' && clientId && !clientId.includes('/')) {
    const c = await store.get('frame_clients', clientId);
    if (c) clients[clientId] = { name: c.name, workspaceId: c.workspaceId, equipo: c.equipo };
  }
  return {
    today: todayInTimeZone(new Date(nowIso)),
    defaultWorkspaceId: cfg.defaultWorkspaceId,
    allowedWorkspaceIds: cfg.allowedWorkspaceIds,
    workspaces,
    clients,
  };
}

const clientOfEvent = (ev) => {
  const sale = ev && ev.payload && ev.payload.sale; // contracts.createEvent: { …, sale }
  return sale && sale.client ? sale.client.clientId : null;
};

// Sin configuración no se puede planificar: el evento sigue pendiente (no se
// pierde), con el motivo a la vista en lastError, y el barrido lo retoma.
async function noteConfigMissing(store, eventId, nowIso) {
  await store.transaction(async tx => {
    const ev = await tx.get(COLLECTIONS.events, eventId);
    if (ev && ev.status === 'pending' && !(ev.lastError && ev.lastError.code === 'config_missing')) {
      tx.update(COLLECTIONS.events, eventId, { lastError: { code: 'config_missing', message: 'Falta loopa_config/production', at: nowIso } });
    }
  });
}

// Procesa UN evento con el contexto de SU venta: si se cambió el cliente, el
// evento nuevo trae el cliente nuevo (no se reutiliza el del primero).
async function processWithOwnContext(store, ev, now, workerId) {
  let context;
  try {
    context = await loadContext(store, clientOfEvent(ev), now());
  } catch (err) {
    if (err.code === 'config_missing') await noteConfigMissing(store, ev.eventId, now());
    throw err;
  }
  return core.processEvent(store, ev.eventId, { context, workerId, now });
}

// Los eventos de una venta en orden de revisión. Después de terminar un
// evento (releasedLock) los pendientes que esperaban SU candado se toman ya:
// claim() vuelve a mirar el candado, así que ignorar waitingUntil es seguro.
async function drainSale(store, saleId, now, workerId, { releasedLock = false } = {}) {
  const nowIso = now();
  const events = (await store.queryEquals(COLLECTIONS.events, 'saleId', saleId))
    .filter(e => core.isDue(e, nowIso) || (releasedLock && e.status === 'pending'))
    .sort((a, b) => a.saleRevision - b.saleRevision || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const results = [];
  for (const e of events) results.push({ eventId: e.eventId, ...(await processWithOwnContext(store, e, now, workerId)) });
  return results;
}

// ── Puntos (ADR-0005) ────────────────────────────────────────────
// El saldo de cada cliente (loopa_points/{clientId}: sus lotes) y sus
// movimientos (loopa_point_moves) sólo los escribe el servidor. Toda
// escritura vence antes lo que corresponda (vencimiento perezoso) y deja un
// movimiento por cambio, con el saldo después de cada uno.
const PTS = { saldo: 'loopa_points', movs: 'loopa_point_moves', pedidos: 'loopa_point_orders' };
const sumaRestante = (lotes) => (lotes || []).reduce((a, l) => a + (l.anulado ? 0 : (l.restante || 0)), 0);

// Los lotes cambian a veces sin un movimiento: se anula la venta de un lote
// ya gastado, o vuelve a un lote anulado o vencido lo que un pedido había
// apartado. Igual hay que guardarlos: si no, lo anulado se podría gastar.
const cambiaron = (antes, despues) => JSON.stringify(antes || []) !== JSON.stringify(despues || []);

// `extra`: campos del saldo que no son lotes (el cupo diario del portal).
// El cupo se conserva en toda escritura, para que cancelar no lo reinicie.
function registrarPuntos(tx, clientId, prev, lotes, movs, meta, extra) {
  let saldo = prev ? sumaRestante(prev.lotes) : 0;
  for (const m of movs) {
    saldo += m.puntos;
    tx.create(PTS.movs, m.id, {
      id: m.id, clientId, tipo: m.tipo, puntos: m.puntos, saldo, lotes: m.lotes,
      ...(m.ref ? { ref: m.ref } : {}), ...(m.nota ? { nota: m.nota } : {}),
      fecha: meta.hoy, at: meta.at, by: meta.by,
    });
  }
  const doc = {
    clientId, saldo: sumaRestante(lotes), lotes, version: ((prev && prev.version) || 0) + 1, updatedAt: meta.at,
    ...(prev && isPlain(prev.portal) ? { portal: prev.portal } : {}), ...(extra || {}),
  };
  if (prev) tx.update(PTS.saldo, clientId, doc);
  else tx.create(PTS.saldo, clientId, doc);
}

// La venta → los lotes de su cliente. Idempotente: se llama después de
// guardar la venta, al procesar su evento y en el barrido.
async function sincronizarPuntosDeVenta(store, saleId, nowIso) {
  const pre = await store.get(COLLECTIONS.sales, saleId);
  if (!pre || !isPlain(pre.client) || typeof pre.client.clientId !== 'string') return null;
  const clientId = pre.client.clientId;
  const hoy = todayInTimeZone(new Date(nowIso));
  return store.transaction(async tx => {
    const sale = await tx.get(COLLECTIONS.sales, saleId);
    const prev = await tx.get(PTS.saldo, clientId);
    if (!sale || !isPlain(sale.client) || sale.client.clientId !== clientId) return null;
    const lotes0 = prev && Array.isArray(prev.lotes) ? prev.lotes : [];
    const conPuntos = (sale.lines || []).some(l => l && l.snapshot && l.snapshot.puntos);
    if (!conPuntos && !lotes0.some(l => l.origen && l.origen.ventaId === saleId)) return null;
    const v = Puntos.vencer(lotes0, hoy);
    const r = Puntos.lotesDeVenta(v.lotes, { id: sale.id, n: sale.n, status: sale.status, fecha: sale.fecha, lines: sale.lines }, hoy);
    const movs = [...v.movimientos, ...r.movimientos];
    if (!movs.length && !cambiaron(lotes0, r.lotes)) return { movimientos: 0 };
    registrarPuntos(tx, clientId, prev, r.lotes, movs, { hoy, at: nowIso, by: 'venta' });
    return { movimientos: movs.length };
  });
}
// Después de guardar: si falla, el evento y el barrido lo reintentan.
async function puntosDespuesDeGuardar(store, saleId, nowIso) {
  try { return await sincronizarPuntosDeVenta(store, saleId, nowIso); } catch (err) {
    console.error('Puntos de la venta', saleId, err && err.message);
    return null;
  }
}

async function authorizeOwner(store, auth) {
  if (!auth || typeof auth.uid !== 'string' || !auth.uid) throw new ServerError('unauthenticated', 'Iniciá sesión');
  const user = await store.get('frame_users', auth.uid);
  if (!user || user.status !== 'active') throw new ServerError('permission-denied', 'Tu cuenta no está aprobada');
  if (user.platformAdmin !== true) throw new ServerError('permission-denied', 'Sólo el Dueño ajusta saldos de puntos');
  return auth.uid;
}

// Ajuste a mano (sólo el Dueño): suma un lote nuevo o resta en orden, con
// una nota. opId hace que repetir el pedido no ajuste dos veces.
const pointsAdjust = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  const uid = await authorizeOwner(store, auth);
  requirePlain(data, 'los datos');
  requireId(data.clientId, 'el cliente');
  requireId(data.opId, 'la operación');
  const n = data.puntos;
  if (!Number.isInteger(n) || n === 0 || Math.abs(n) > Puntos.LIMITES.puntos) throw new ServerError('invalid-argument', 'Los puntos del ajuste deben ser un entero distinto de 0');
  const nota = texto(data.nota, Puntos.LIMITES.nota);
  if (!nota) throw new ServerError('invalid-argument', 'El ajuste necesita una nota');
  await assertSellableClient(store, data.clientId);
  const nowIso = now();
  const hoy = todayInTimeZone(new Date(nowIso));
  const movId = `a-${data.opId}`;
  return store.transaction(async tx => {
    const ya = await tx.get(PTS.movs, movId);
    const prev = await tx.get(PTS.saldo, data.clientId);
    if (ya) return { status: 'duplicate', saldo: prev ? sumaRestante(prev.lotes) : 0 };
    const v = Puntos.vencer(prev && Array.isArray(prev.lotes) ? prev.lotes : [], hoy);
    const a = Puntos.ajustar(v.lotes, n, hoy, { id: data.opId, vigenciaDias: data.vigenciaDias });
    if (!a.ok) {
      throw Object.assign(new Error(a.motivo === 'saldo' ? `El cliente no tiene esos puntos: le faltan ${a.falta}` : 'Ajuste inválido'), { code: 'points_insufficient' });
    }
    registrarPuntos(tx, data.clientId, prev, a.lotes, [...v.movimientos, { id: movId, tipo: 'ajuste', puntos: n, lotes: a.asignacion, nota }], { hoy, at: nowIso, by: uid });
    return { status: 'ok', saldo: sumaRestante(a.lotes) };
  });
});

// Quién gasta y devuelve puntos: el Dueño o un rango con «Gastar puntos»
// (las mismas cuentas que ven el saldo en las reglas), miembro del tablero
// del cliente.
async function authorizePoints(store, auth, ws) {
  if (!auth || typeof auth.uid !== 'string' || !auth.uid) throw new ServerError('unauthenticated', 'Iniciá sesión');
  const user = await store.get('frame_users', auth.uid);
  if (!user || user.status !== 'active') throw new ServerError('permission-denied', 'Tu cuenta no está aprobada');
  if (user.platformAdmin === true) return auth.uid;
  if (!(isPlain(user.permisos) && user.permisos.puntos === true)) throw new ServerError('permission-denied', 'Tu rango no gasta puntos');
  if (!ws || !Array.isArray(ws.memberIds) || !ws.memberIds.includes(auth.uid)) throw new ServerError('permission-denied', 'No sos miembro del tablero del cliente');
  return auth.uid;
}

// porDia: pedidos que un portal envía en un día (cancelar no devuelve el
// cupo), para que un enlace no llene de pedidos y avisos al equipo.
const PEDIDO = { lineas: 20, cantidad: 50, tarjetas: 100, abiertos: 10, porDia: 20 };
const clipT = (t, max = 160) => (t.length > max ? `${t.slice(0, max - 1)}…` : t);
const lotesDe = (saldo) => (saldo && Array.isArray(saldo.lotes) ? saldo.lotes : []);
const enContra = (asignacion) => asignacion.map(a => ({ loteId: a.loteId, puntos: -a.puntos }));
const tituloPedido = (lineas) => clipT(lineas.map(l => (l.cantidad > 1 ? `${l.nombre} ×${l.cantidad}` : l.nombre)).join(' + '));

// Las líneas de un pedido, desde el catálogo. Desde el 2026-12-10 no hay
// combos: con puntos se piden ítems (ADR-0005). Se congela lo que hace falta
// para agendar —nombre, puntos, días, tipo, detalle y proceso—: se agenda lo
// que se pidió aunque después cambie el catálogo.
async function lineasDePedido(store, entrada, clientId) {
  if (!Array.isArray(entrada) || !entrada.length || entrada.length > PEDIDO.lineas) throw new ServerError('invalid-argument', `El pedido lleva entre 1 y ${PEDIDO.lineas} líneas`);
  const lineas = [];
  for (let i = 0; i < entrada.length; i++) {
    const l = entrada[i];
    requirePlain(l, 'la línea');
    requireId(l.serviceId, 'el ítem');
    const svc = await store.get('loopa_services', l.serviceId);
    // Un acuerdo especial es de un solo cliente: para los demás no existe (ni
    // su nombre sale en un error, que el portal muestra).
    if (!svc || svc.activo === false || (svc.modelo === 'especial' && svc.specialClientId !== clientId)) {
      throw new ServerError('invalid-argument', 'Ese ítem no está en el catálogo');
    }
    if (svc.clase !== 'item') throw Object.assign(new Error(`«${texto(svc.nombre)}» no se pide con puntos: con puntos se piden ítems`), { code: 'service_not_for_points' });
    const falta = Ficha.faltantesPuntos(svc);
    if (falta.length) throw Object.assign(new Error(`«${texto(svc.nombre)}» no se puede pedir con puntos: ${falta.join(', ')}`), { code: 'service_not_for_points' });
    const cantidad = l.cantidad === undefined ? 1 : l.cantidad;
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > PEDIDO.cantidad) throw new ServerError('invalid-argument', `La cantidad va de 1 a ${PEDIDO.cantidad}`);
    const it = Ficha.normalizarItem(svc.item);
    const nombre = texto(svc.nombre) || svc.id;
    lineas.push({
      lineId: `l${i + 1}`, serviceId: svc.id, nombre, cantidad, puntos: it.puntos, total: it.puntos * cantidad, dias: it.dias,
      tipo: it.tipo || Ficha.tipoSugerido(nombre), detalle: it.detalle, proceso: it.proceso,
    });
  }
  const piezas = lineas.reduce((a, l) => a + l.cantidad, 0);
  if (piezas > PEDIDO.tarjetas) throw new ServerError('invalid-argument', `Son ${piezas} piezas: el máximo por pedido es ${PEDIDO.tarjetas}`);
  return lineas;
}

// Una fecha que manda la pantalla: que exista y que esté cerca de hoy (hasta
// una semana atrás, hasta un año adelante).
function fechaValida(f, hoy, que) {
  const d = Puntos.fechaReal(f) ? Puntos.diasEntre(hoy, f) : null;
  if (d === null || d < -7 || d > 366) throw new ServerError('invalid-argument', `${que} no es una fecha válida`);
  return f;
}

// Las piezas de un pedido con su fecha: la de la agenda (LoopaPuntos.agenda,
// la misma que muestra la pantalla), salvo las que el equipo cambió
// ([{ key, fecha }]).
function piezasDe(lineas, inicio, cambios, hoy) {
  const fechas = new Map();
  if (cambios !== undefined && cambios !== null) {
    if (!Array.isArray(cambios) || cambios.length > PEDIDO.tarjetas) throw new ServerError('invalid-argument', 'Las fechas de las piezas no son válidas');
    for (const c of cambios) {
      requirePlain(c, 'la pieza');
      if (typeof c.key !== 'string' || !c.key || c.key.length > 40) throw new ServerError('invalid-argument', 'Falta la pieza');
      fechas.set(c.key, fechaValida(c.fecha, hoy, 'La fecha de una pieza'));
    }
  }
  const porLinea = new Map(lineas.map(l => [l.lineId, l]));
  return Puntos.agenda(lineas, inicio).map(a => {
    const l = porLinea.get(a.lineId);
    return {
      key: a.key, lineId: a.lineId, n: a.n, total: a.total, fecha: fechas.get(a.key) || a.fecha,
      serviceId: l.serviceId, servicio: l.nombre, nombre: a.total > 1 ? `${l.nombre} ${a.n}/${a.total}` : l.nombre,
      puntos: l.puntos, dias: l.dias, tipo: l.tipo, detalle: l.detalle, proceso: Array.isArray(l.proceso) ? l.proceso : [],
    };
  });
}

// Una tarjeta por pieza en la primera columna del tablero del cliente, con
// el proceso del ítem como checklist y `modalidad: { tipo: 'puntos', … }`.
// Empieza cuando hay que arrancar a producirla (su fecha menos sus días, no
// antes del inicio). Son trabajos del cliente: se ven en su portal.
function crearTarjetas(tx, { pedidoId, origen, nota, clientId, cliente, ws, inicio, piezas, partes }) {
  const status = (ws.statusIds && ws.statusIds[0]) || 'briefing';
  const otro = ws.typeIds ? (ws.typeIds.includes('other') ? 'other' : ws.typeIds[0] || 'other') : 'other';
  const tipoDe = (t) => (t && (!ws.typeIds || ws.typeIds.includes(t)) ? t : otro);
  return piezas.map((p, i) => {
    const id = ids.taskDocId(`pts:${pedidoId}:${p.lineId}:item:${p.n}`);
    const arranque = Puntos.sumarDias(p.fecha, -p.dias);
    const desde = arranque < inicio ? inicio : arranque;
    tx.create('frame_projects', id, {
      id,
      title: clipT(`${cliente.name} · ${p.nombre}`),
      client: cliente.name,
      clientId,
      // Clientes por equipo: la copia del equipo de la ficha (ver planner).
      equipoCliente: equipoDe(cliente),
      type: tipoDe(p.tipo),
      status,
      priority: 'medium',
      assignees: [],
      startDate: desde > p.fecha ? p.fecha : desde,
      sessionDate: p.fecha,
      deadline: p.fecha,
      tags: ['puntos', clipT(p.servicio, 40)],
      cover: { type: 'color', value: 'var(--surface-2)' },
      description: [
        { type: 'p', text: origen === 'portal' ? `Lo pidió el cliente desde su portal, con ${p.puntos} puntos.` : `Pedido con puntos del cliente: ${p.puntos} puntos.` },
        ...(nota ? [{ type: 'b', text: 'Nota del cliente' }, { type: 'p', text: nota }] : []),
        ...(p.detalle ? [{ type: 'b', text: 'Detalle' }, { type: 'p', text: p.detalle }] : []),
      ],
      checklist: p.proceso.map((s, k) => ({ id: `${id}-${k + 1}`, text: clipT(String(s.texto || '')), done: false })),
      deliverables: [],
      timeline: [],
      comments: [],
      clientVisible: true,
      workspaceId: cliente.workspaceId,
      workspaceIds: [cliente.workspaceId],
      viewerIds: [...new Set(ws.memberIds)],
      modalidad: { tipo: 'puntos', origen, pedidoId, lineId: p.lineId, serviceId: p.serviceId, nombre: p.servicio, puntos: p.puntos, lotes: partes[i] },
    });
    return id;
  });
}
const resumenPiezas = (piezas, cardIds) => piezas.map((p, i) => ({ key: p.key, nombre: p.nombre, fecha: p.fecha, cardId: cardIds[i] }));

// El cliente y su tablero, para pedir o agendar: tiene que estar en un
// tablero de producción con miembros.
async function contextoDePedido(store, clientId, nowIso) {
  const ctx = await loadContext(store, clientId, nowIso);
  const cliente = ctx.clients[clientId];
  const ws = cliente && ctx.workspaces[cliente.workspaceId];
  return { hoy: ctx.today, cliente, ws };
}

// Pedido del equipo (ADR-0005): pide ítems por el cliente desde su ficha. En
// una sola transacción se vencen los lotes que corresponda, se gastan los
// puntos (lo que vence antes, primero), se crean las tarjetas con las fechas
// de la agenda y queda el pedido, ya agendado. Si no alcanza el saldo, no
// pasa nada. opId: repetir no duplica.
const pointsOrder = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  requireId(data.clientId, 'el cliente');
  requireId(data.opId, 'la operación');
  const nowIso = now();
  await assertSellableClient(store, data.clientId);
  const { hoy, cliente, ws } = await contextoDePedido(store, data.clientId, nowIso);
  const uid = await authorizePoints(store, auth, ws);
  if (!ws || !ws.memberIds.length) throw new ServerError('failed-precondition', 'El tablero del cliente no tiene miembros');
  const lineas = await lineasDePedido(store, data.lineas, data.clientId);
  const inicio = data.inicio === undefined || data.inicio === null ? hoy : fechaValida(data.inicio, hoy, 'El inicio');
  const piezas = piezasDe(lineas, inicio, data.piezas, hoy);
  const total = lineas.reduce((a, l) => a + l.total, 0);
  const titulo = tituloPedido(lineas);
  const pedidoId = `p-${data.opId}`;

  return store.transaction(async tx => {
    const ya = await tx.get(PTS.pedidos, pedidoId);
    const prev = await tx.get(PTS.saldo, data.clientId);
    if (ya) return { status: 'duplicate', pedidoId, puntos: ya.puntos, tarjetas: (ya.cardIds || []).length };
    const v = Puntos.vencer(lotesDe(prev), hoy);
    const g = Puntos.gastar(v.lotes, total, hoy);
    if (!g.ok) {
      throw Object.assign(new Error(`Al cliente le faltan ${g.falta} puntos: el pedido cuesta ${total} y tiene ${total - g.falta}`), { code: 'points_insufficient' });
    }
    const partes = Puntos.repartir(g.asignacion, piezas.map(p => p.puntos));
    const cardIds = crearTarjetas(tx, { pedidoId, origen: 'equipo', nota: '', clientId: data.clientId, cliente, ws, inicio, piezas, partes });
    tx.create(PTS.pedidos, pedidoId, {
      id: pedidoId, clientId: data.clientId, clientName: cliente.name, workspaceId: cliente.workspaceId,
      origen: 'equipo', estado: 'agendado', titulo, lineas, puntos: total, asignacion: g.asignacion, nota: '',
      inicio, cardIds, piezas: resumenPiezas(piezas, cardIds),
      fecha: hoy, at: nowIso, by: uid, agendado: { at: nowIso, by: uid },
    });
    const gasto = { id: `g-${pedidoId}`, tipo: 'gasto', puntos: -total, lotes: enContra(g.asignacion), ref: { pedidoId, titulo } };
    registrarPuntos(tx, data.clientId, prev, g.lotes, [...v.movimientos, gasto], { hoy, at: nowIso, by: uid });
    return { status: 'ok', pedidoId, puntos: total, tarjetas: cardIds.length, saldo: sumaRestante(g.lotes) };
  });
});

// El catálogo para pedir con puntos (ADR-0005): sólo nombre, puntos y días de
// los ítems que se pueden pedir. Los precios y costos son del equipo
// comercial, así que quien gasta puntos sin vender no lee loopa_services.
const pointsCatalog = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  requireId(data.clientId, 'el cliente');
  await assertSellableClient(store, data.clientId);
  const { ws } = await contextoDePedido(store, data.clientId, now());
  await authorizePoints(store, auth, ws);
  return { items: await itemsConPuntos(store, data.clientId) };
});
async function itemsConPuntos(store, clientId) {
  const out = [];
  for (const s of await store.queryEquals('loopa_services', 'clase', 'item')) {
    if (!s || s.activo === false || Ficha.faltantesPuntos(s).length) continue;
    if (s.modelo === 'especial' && s.specialClientId !== clientId) continue;
    const it = Ficha.normalizarItem(s.item);
    if (it.puntos > 0) out.push({ id: s.id, nombre: texto(s.nombre) || s.id, clase: 'item', puntos: it.puntos, dias: it.dias, detalle: it.detalle });
  }
  return out;
}

// Devolver los puntos de una tarjeta por puntos que sigue en la primera
// columna (todavía no entró a producción): vuelven a sus lotes —si un lote
// ya venció, esos puntos vencen— y la tarjeta se archiva. Una sola vez.
const pointsRefund = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  requireId(data.cardId, 'la tarjeta');
  const nowIso = now();
  const card0 = await store.get('frame_projects', data.cardId);
  if (!card0 || !isPlain(card0.modalidad) || card0.modalidad.tipo !== 'puntos' || typeof card0.clientId !== 'string') {
    throw new ServerError('not-found', 'Esa tarjeta no es por puntos');
  }
  const ctx = await loadContext(store, card0.clientId, nowIso);
  const ws = ctx.workspaces[card0.workspaceId];
  const uid = await authorizePoints(store, auth, ws);
  const primera = (ws && ws.statusIds && ws.statusIds[0]) || 'briefing';
  const hoy = ctx.today;
  return store.transaction(async tx => {
    const card = await tx.get('frame_projects', data.cardId);
    const prev = await tx.get(PTS.saldo, card0.clientId);
    if (!card || !isPlain(card.modalidad) || card.modalidad.tipo !== 'puntos') throw new ServerError('not-found', 'Esa tarjeta no es por puntos');
    if (card.modalidad.devuelto) return { status: 'duplicate', puntos: card.modalidad.devuelto.puntos };
    if (card.status !== primera) {
      throw Object.assign(new Error('Ya entró a producción: sus puntos no se devuelven (se puede archivar)'), { code: 'points_in_production' });
    }
    const v = Puntos.vencer(lotesDe(prev), hoy);
    const d = Puntos.devolver(v.lotes, card.modalidad.lotes, hoy);
    const perdidos = d.perdidos.reduce((a, p) => a + p.puntos, 0);
    tx.update('frame_projects', card.id, { status: 'archived', modalidad: { ...card.modalidad, devuelto: { puntos: d.puntos, perdidos, at: nowIso, by: uid } } });
    const movs = [...v.movimientos];
    if (d.puntos > 0) movs.push({ id: `d-${card.id}`, tipo: 'devolucion', puntos: d.puntos, lotes: d.vuelven, ref: { cardId: card.id, pedidoId: card.modalidad.pedidoId, titulo: texto(card.title) } });
    if (movs.length || !prev || cambiaron(lotesDe(prev), d.lotes)) registrarPuntos(tx, card0.clientId, prev, d.lotes, movs, { hoy, at: nowIso, by: uid });
    return { status: 'ok', puntos: d.puntos, perdidos, saldo: sumaRestante(d.lotes) };
  });
});

// ── Pedidos del portal (ADR-0005, 2026-12-10) ────────────────────
// El cliente reparte sus puntos desde su portal: el pedido aparta los puntos
// (estado «enviado») y le llega al equipo, que lo agenda (crea las tarjetas)
// o se lo devuelve con una nota. Mientras no esté agendado, el cliente lo
// cancela. Devolver y cancelar reintegran los puntos a sus lotes.
//
//   enviado ──agendar──▶ agendado
//      ├──devolver (equipo)──▶ devuelto
//      └──cancelar (cliente)──▶ cancelado
//
// El enlace del portal es la llave, como para ver el seguimiento: quien lo
// tiene reparte los puntos de ese cliente. Por eso un pedido del portal sólo
// aparta puntos: nada entra al tablero sin que el equipo lo revise.
const TOKEN_PORTAL = /^[a-f0-9]{48}$/;
async function portalDe(store, token) {
  const noEsta = () => new ServerError('not-found', 'Este enlace no está disponible');
  if (typeof token !== 'string' || !TOKEN_PORTAL.test(token)) throw noEsta();
  const p = await store.get('frame_client_portals', token);
  if (!p || p.published !== true || typeof p.clientId !== 'string' || !p.clientId || p.clientId.includes('/')) throw noEsta();
  // El documento del portal lo puede crear cualquier miembro de SU tablero,
  // con el clientId que quiera: no alcanza. La llave es la ficha del
  // cliente, donde el token lo pone sólo el equipo con «Portal del cliente».
  const ficha = await store.get('frame_clients', p.clientId);
  if (!ficha || ficha.portalToken !== token || ficha.portalPublished !== true) throw noEsta();
  return p;
}
const ESTADOS_PEDIDO = ['enviado', 'agendado', 'devuelto', 'cancelado'];
// Lo que el portal muestra de un movimiento: nunca la nota interna de un ajuste.
const detallePortal = (m) => {
  const r = isPlain(m.ref) ? m.ref : {};
  if (m.tipo === 'compra') return texto(r.nombre) || 'Compra de puntos';
  if (m.tipo === 'gasto' || m.tipo === 'devolucion') return texto(r.titulo);
  if (m.tipo === 'vencimiento') return 'Vencieron';
  if (m.tipo === 'anulacion') return 'Se anuló la compra';
  return 'Ajuste del equipo';
};
const masNuevo = (a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

// Lo que ve el cliente en «Tus puntos»: su saldo, qué vence, los ítems que
// puede pedir (nombre, detalle, puntos y días; sin precios ni costos), sus
// pedidos y sus movimientos.
const portalPoints = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  const portal = await portalDe(store, data.token);
  const clientId = portal.clientId;
  const hoy = todayInTimeZone(new Date(now()));
  const r = Puntos.resumen(await store.get(PTS.saldo, clientId), hoy);
  const items = (await itemsConPuntos(store, clientId))
    .map(({ id, nombre, detalle, puntos, dias }) => ({ id, nombre, detalle, puntos, dias }))
    .sort((a, b) => a.puntos - b.puntos || a.nombre.localeCompare(b.nombre, 'es'));
  const pedidos = (await store.queryEquals(PTS.pedidos, 'clientId', clientId)).sort(masNuevo).slice(0, 20).map(p => ({
    id: p.id,
    estado: ESTADOS_PEDIDO.includes(p.estado) ? p.estado : 'agendado',
    origen: p.origen === 'portal' ? 'portal' : 'equipo',
    puntos: p.puntos || 0,
    fecha: p.fecha || '',
    lineas: (p.lineas || []).map(l => ({ nombre: texto(l.nombre), cantidad: l.cantidad || 1, puntos: l.total !== undefined ? l.total : (l.puntos || 0) })),
    nota: texto(p.nota, Puntos.LIMITES.nota),
    notaEquipo: texto(p.notaEquipo, Puntos.LIMITES.nota),
    piezas: (p.piezas || []).map(x => ({ nombre: texto(x.nombre), fecha: x.fecha })),
    devueltos: isPlain(p.cerrado) ? p.cerrado.puntos || 0 : 0,
  }));
  const movimientos = (await store.queryEquals(PTS.movs, 'clientId', clientId)).sort(masNuevo).slice(0, 30)
    .map(m => ({ id: m.id, tipo: m.tipo, puntos: m.puntos, saldo: m.saldo, fecha: m.fecha, detalle: detallePortal(m) }));
  return { disponible: r.disponible, porVencer: r.porVencer, items, pedidos, movimientos };
});

// Aviso en la campanita de quien agenda: el Dueño y los rangos con «Gastar
// puntos», miembros del tablero del cliente. Si falla, el pedido igual quedó
// y la bandeja Pedidos lo muestra.
async function avisarPedido(store, ws, cliente, r, nowIso) {
  try {
    const id = `pedido-${r.pedidoId}`.slice(0, 120);
    for (const uid of [...new Set(ws.memberIds)]) {
      if (typeof uid !== 'string' || !uid || uid.includes('/')) continue;
      const u = await store.get('frame_users', uid);
      if (!u || u.status !== 'active') continue;
      if (!(u.platformAdmin === true || (isPlain(u.permisos) && u.permisos.puntos === true))) continue;
      const col = `frame_notifications/${uid}/items`;
      if (await store.get(col, id)) continue;
      await store.create(col, id, {
        id, type: 'pedido', body: clipT(`${cliente.name} envió un pedido de ${r.puntos} puntos`), projectTitle: r.titulo,
        pedidoId: r.pedidoId, workspaceId: cliente.workspaceId, senderId: 'portal', read: false, createdAt: nowIso,
      });
    }
  } catch (err) {
    console.error('Aviso del pedido', r.pedidoId, err && err.message);
  }
}

// El cliente envía un pedido: aparta los puntos y le avisa al equipo.
const portalOrder = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  const portal = await portalDe(store, data.token);
  requireId(data.opId, 'la operación');
  const clientId = portal.clientId;
  // Sin < ni >: la nota llega a la tarjeta, cuyo muro lee HTML (una <img>
  // del cliente sería una imagen de afuera en la pantalla del equipo).
  const nota = texto(data.nota, Puntos.LIMITES.nota).replace(/[<>]/g, '').trim();
  const nowIso = now();
  const { hoy, cliente, ws } = await contextoDePedido(store, clientId, nowIso);
  if (!cliente || !ws) throw new ServerError('failed-precondition', 'Este portal todavía no maneja puntos');
  const lineas = await lineasDePedido(store, data.lineas, clientId);
  const total = lineas.reduce((a, l) => a + l.total, 0);
  const titulo = tituloPedido(lineas);
  const pedidoId = `p-${data.opId}`;
  // Qué se pidió: reintentar el mismo opId con OTRO pedido no lo da por enviado.
  const huella = JSON.stringify([lineas.map(l => [l.serviceId, l.cantidad]), nota]);
  const abiertos = (await store.queryEquals(PTS.pedidos, 'clientId', clientId)).filter(p => p.estado === 'enviado' && p.id !== pedidoId);
  if (abiertos.length >= PEDIDO.abiertos) {
    throw Object.assign(new Error(`Ya tenés ${abiertos.length} pedidos esperando: cuando los agenden podés enviar más`), { code: 'orders_limit' });
  }
  const r = await store.transaction(async tx => {
    const ya = await tx.get(PTS.pedidos, pedidoId);
    const prev = await tx.get(PTS.saldo, clientId);
    if (ya) {
      if (ya.clientId !== clientId) throw new ServerError('invalid-argument', 'Falta la operación');
      if (ya.huella && ya.huella !== huella) {
        throw Object.assign(new Error('Ese pedido ya se había enviado con otro contenido: recargá la página para verlo'), { code: 'order_conflict' });
      }
      return { status: 'duplicate', pedidoId, puntos: ya.puntos };
    }
    const enviadosHoy = prev && isPlain(prev.portal) && prev.portal.dia === hoy ? Number(prev.portal.pedidos) || 0 : 0;
    if (enviadosHoy >= PEDIDO.porDia) {
      throw Object.assign(new Error(`Hoy ya enviaste ${enviadosHoy} pedidos: mañana podés enviar más`), { code: 'orders_limit' });
    }
    const v = Puntos.vencer(lotesDe(prev), hoy);
    const g = Puntos.gastar(v.lotes, total, hoy);
    if (!g.ok) {
      throw Object.assign(new Error(`Te faltan ${g.falta} puntos: el pedido cuesta ${total} y tenés ${total - g.falta}`), { code: 'points_insufficient' });
    }
    tx.create(PTS.pedidos, pedidoId, {
      id: pedidoId, clientId, clientName: cliente.name, workspaceId: cliente.workspaceId,
      origen: 'portal', estado: 'enviado', titulo, lineas, puntos: total, asignacion: g.asignacion, nota, huella,
      fecha: hoy, at: nowIso, by: 'portal',
    });
    const gasto = { id: `g-${pedidoId}`, tipo: 'gasto', puntos: -total, lotes: enContra(g.asignacion), ref: { pedidoId, titulo } };
    registrarPuntos(tx, clientId, prev, g.lotes, [...v.movimientos, gasto], { hoy, at: nowIso, by: 'portal' }, { portal: { dia: hoy, pedidos: enviadosHoy + 1 } });
    return { status: 'ok', pedidoId, puntos: total, titulo, saldo: sumaRestante(g.lotes) };
  });
  if (r.status === 'ok') await avisarPedido(store, ws, cliente, r, nowIso);
  return { status: r.status, pedidoId: r.pedidoId, puntos: r.puntos, ...(r.saldo !== undefined ? { saldo: r.saldo } : {}) };
});

// Cerrar un pedido que sigue «enviado» (cancelar o devolver): sus puntos
// vuelven a sus lotes; si un lote venció en el medio, esos puntos vencen.
async function cerrarPedido(store, pedidoId, { clientId, estado, by, nota, nowIso }) {
  const hoy = todayInTimeZone(new Date(nowIso));
  return store.transaction(async tx => {
    const p = await tx.get(PTS.pedidos, pedidoId);
    const prev = await tx.get(PTS.saldo, clientId);
    if (!p || p.clientId !== clientId) throw new ServerError('not-found', 'Ese pedido no existe');
    if (p.estado === estado) return { status: 'duplicate', puntos: isPlain(p.cerrado) ? p.cerrado.puntos || 0 : 0 };
    if (p.estado !== 'enviado') {
      throw Object.assign(new Error(p.estado === 'agendado' || !p.estado ? 'Ese pedido ya está agendado' : 'Ese pedido ya se cerró'), { code: 'order_closed' });
    }
    const v = Puntos.vencer(lotesDe(prev), hoy);
    const d = Puntos.devolver(v.lotes, p.asignacion, hoy);
    const perdidos = d.perdidos.reduce((a, x) => a + x.puntos, 0);
    tx.update(PTS.pedidos, pedidoId, { estado, cerrado: { puntos: d.puntos, perdidos, at: nowIso, by }, ...(nota ? { notaEquipo: nota } : {}) });
    const movs = [...v.movimientos];
    const motivo = estado === 'cancelado' ? 'lo canceló el cliente' : 'lo devolvió el equipo';
    if (d.puntos > 0) movs.push({ id: `d-${pedidoId}`, tipo: 'devolucion', puntos: d.puntos, lotes: d.vuelven, ref: { pedidoId, titulo: clipT(`${texto(p.titulo) || 'Pedido'} · ${motivo}`) } });
    if (movs.length || cambiaron(lotesDe(prev), d.lotes)) registrarPuntos(tx, clientId, prev, d.lotes, movs, { hoy, at: nowIso, by });
    return { status: 'ok', puntos: d.puntos, perdidos, saldo: sumaRestante(d.lotes) };
  });
}

// El cliente cancela un pedido que todavía no agendaron.
const portalCancel = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  const portal = await portalDe(store, data.token);
  requireId(data.pedidoId, 'el pedido');
  return cerrarPedido(store, data.pedidoId, { clientId: portal.clientId, estado: 'cancelado', by: 'portal', nowIso: now() });
});

// El pedido y quién lo trabaja: el Dueño o un rango con «Gastar puntos»,
// miembro del tablero del cliente.
async function pedidoDelEquipo(store, auth, pedidoId, nowIso) {
  const p = await store.get(PTS.pedidos, pedidoId);
  if (!p || typeof p.clientId !== 'string') throw new ServerError('not-found', 'Ese pedido no existe');
  const c = await contextoDePedido(store, p.clientId, nowIso);
  const uid = await authorizePoints(store, auth, c.ws);
  return { ...c, p, uid };
}

// El equipo devuelve un pedido al cliente, con una nota que el cliente lee
// en su portal.
const pointsReturn = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  requireId(data.pedidoId, 'el pedido');
  const nowIso = now();
  const { p, uid } = await pedidoDelEquipo(store, auth, data.pedidoId, nowIso);
  const nota = texto(data.nota, Puntos.LIMITES.nota);
  if (!nota) throw new ServerError('invalid-argument', 'Escribí una nota para el cliente: la lee en su portal');
  return cerrarPedido(store, data.pedidoId, { clientId: p.clientId, estado: 'devuelto', by: uid, nota, nowIso });
});

// El equipo agenda un pedido enviado: desde `inicio` (hoy, si no viene), con
// las fechas de la agenda salvo las que cambió. Crea las tarjetas y reparte
// entre ellas los lotes que el pedido apartó, para poder devolver una sola.
const pointsSchedule = asCall(async (store, auth, data, { now = () => new Date().toISOString() } = {}) => {
  requirePlain(data, 'los datos');
  requireId(data.pedidoId, 'el pedido');
  const nowIso = now();
  const { hoy, cliente, ws, uid } = await pedidoDelEquipo(store, auth, data.pedidoId, nowIso);
  if (!ws || !ws.memberIds.length) throw new ServerError('failed-precondition', 'El tablero del cliente no tiene miembros');
  const inicio = data.inicio === undefined || data.inicio === null ? hoy : fechaValida(data.inicio, hoy, 'El inicio');
  return store.transaction(async tx => {
    const p = await tx.get(PTS.pedidos, data.pedidoId);
    if (!p) throw new ServerError('not-found', 'Ese pedido no existe');
    if (p.estado === 'agendado') return { status: 'duplicate', tarjetas: (p.cardIds || []).length };
    if (p.estado !== 'enviado') throw Object.assign(new Error('Ese pedido ya se cerró'), { code: 'order_closed' });
    const piezas = piezasDe(p.lineas || [], inicio, data.piezas, hoy);
    if (!piezas.length) throw new ServerError('failed-precondition', 'El pedido no tiene piezas');
    const partes = Puntos.repartir(p.asignacion || [], piezas.map(x => x.puntos));
    const cardIds = crearTarjetas(tx, { pedidoId: p.id, origen: p.origen === 'portal' ? 'portal' : 'equipo', nota: texto(p.nota, Puntos.LIMITES.nota), clientId: p.clientId, cliente, ws, inicio, piezas, partes });
    tx.update(PTS.pedidos, p.id, { estado: 'agendado', inicio, cardIds, piezas: resumenPiezas(piezas, cardIds), agendado: { at: nowIso, by: uid } });
    return { status: 'ok', tarjetas: cardIds.length };
  });
});

// La pantalla pregunta si este servidor ya maneja puntos (antes de publicar
// las funciones nuevas, no escribe nada de puntos) y pedidos del portal.
const pointsInfo = asCall(async (store, auth) => {
  if (!auth || typeof auth.uid !== 'string' || !auth.uid) throw new ServerError('unauthenticated', 'Iniciá sesión');
  return { puntos: 1, pedidos: 1 };
});

// ── Worker del outbox ────────────────────────────────────────────
async function onEventCreated(store, eventId, { now = () => new Date().toISOString(), workerId = 'fn-event' } = {}) {
  const ev = await store.get(COLLECTIONS.events, eventId);
  if (!ev) return { status: 'missing' };
  const first = await processWithOwnContext(store, ev, now, workerId);
  const rest = await drainSale(store, ev.saleId, now, workerId, { releasedLock: true });
  await puntosDespuesDeGuardar(store, ev.saleId, now());
  return { eventId, ...first, drained: rest.length };
}

// Barrido programado: pendientes que esperaban, fallidos cumplida la espera
// y leases vencidos. Primero las ventas con el evento más viejo, hasta
// `limit` ventas por pasada; cada evento con su propio contexto.
async function sweep(store, { now = () => new Date().toISOString(), workerId = 'fn-sweep', limit = 50 } = {}) {
  const nowIso = now();
  const due = [];
  for (const status of ['pending', 'failed', 'processing']) {
    const evs = await store.queryEquals(COLLECTIONS.events, 'status', status);
    evs.filter(e => core.isDue(e, nowIso)).forEach(e => due.push(e));
  }
  const oldest = new Map();
  due.forEach(e => { const t = e.createdAt || ''; if (!oldest.has(e.saleId) || t < oldest.get(e.saleId)) oldest.set(e.saleId, t); });
  const sales = [...oldest.entries()].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : (a[0] < b[0] ? -1 : 1))).slice(0, limit).map(([id]) => id);
  const results = [];
  for (const saleId of sales) {
    try {
      results.push({ saleId, events: await drainSale(store, saleId, now, workerId) });
      await puntosDespuesDeGuardar(store, saleId, now());
    } catch (err) {
      const e = toServerError(err);
      results.push({ saleId, error: { code: (e.details && e.details.code) || e.kind, message: e.message } });
    }
  }
  return { due: due.length, sales: results };
}

module.exports = {
  ServerError, toServerError, authorizeCommercial, createSale, updateSale, addPayment, removePayment, saveClient, saveService, loadContext, onEventCreated, sweep,
  sincronizarPuntosDeVenta, pointsAdjust, pointsInfo, pointsOrder, pointsRefund, pointsCatalog,
  pointsSchedule, pointsReturn, portalPoints, portalOrder, portalCancel,
};
