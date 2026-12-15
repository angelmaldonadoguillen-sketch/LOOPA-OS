'use strict';
// ─────────────────────────────────────────────────────────────────
// Tanda 2.7 — el BORRADOR de reglas (integracion/reglas/firestore.rules.borrador)
// contra el emulador local, con usuarios de ejemplo. Nada de esto toca las
// reglas activas de frame-studio-3a18f.
//
//   node integracion/emulador/correr.cjs
//
// Cada prueba arranca de un emulador limpio (clearFirestore sólo borra los
// datos del EMULADOR, proyecto demo-*) y siembra lo suyo sin reglas.
// ─────────────────────────────────────────────────────────────────
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const EMU = process.env.FIRESTORE_EMULATOR_HOST;
if (!EMU && process.env.REQUIRE_EMULATOR === '1') throw new Error('REQUIRE_EMULATOR=1 sin FIRESTORE_EMULATOR_HOST');
const skip = EMU ? false : 'sin emulador de Firestore (node integracion/emulador/correr.cjs)';

const RULES = path.join(__dirname, '..', 'reglas', 'firestore.rules.borrador');
const PROJECT = 'demo-loopa-reglas';

let env;
let fsMod;
async function setup() {
  if (env) return;
  const { initializeTestEnvironment } = require('@firebase/rules-unit-testing');
  fsMod = require('firebase/firestore');
  // Cada rechazo esperado se loguea como error del SDK: ruido, no fallas.
  fsMod.setLogLevel('silent');
  const [host, port] = EMU.split(':');
  env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: fs.readFileSync(RULES, 'utf8'), host, port: Number(port) } });
}

const SALE_TASK = {
  id: 'tSale', title: 'Café Aurora · Reels', client: 'Café Aurora', clientId: 'c1', status: 'briefing',
  sessionDate: '2026-11-18', deadline: '2026-11-20', checklist: [{ id: 'k1', text: 'Grabar', done: false }],
  workspaceId: 'ws1', workspaceIds: ['ws1'], viewerIds: ['u1', 'u2'],
  sourceSystem: 'loopa', sourceSaleId: 's1', sourceSaleNumber: 1042, sourceSaleStatus: 'confirmed',
  sourceLineIds: ['l1'], sourceEventId: 'e1', idempotencyKey: 'k-1', clientVisible: false,
  sourceTemplateVersions: { 'SRV-1': 1 }, sourceWorkItems: ['w1'], integration: { generatedFingerprint: 'f1' },
};
// Los 11 campos de procedencia (provenanceKeys en el borrador).
const PROVENANCE = ['sourceSystem', 'sourceSaleId', 'sourceSaleNumber', 'sourceSaleStatus', 'sourceLineIds',
  'sourceEventId', 'sourceTemplateVersions', 'sourceWorkItems', 'idempotencyKey', 'integration', 'modalidad'];
const MANUAL_TASK = {
  id: 'tManual', title: 'Ordenar archivo', client: 'LOOPA (interno)', status: 'briefing', sessionDate: '2026-11-19', deadline: '2026-11-21',
  checklist: [], workspaceId: 'ws1', workspaceIds: ['ws1'], viewerIds: ['u1', 'u2'],
};
const LEGACY_TASK = {
  id: 'tLegacy', title: 'Sesión vieja', client: 'Café Aurora', status: 'producing', sessionDate: '2026-10-01', deadline: '2026-10-05',
  checklist: [], workspaceId: 'ws1',
};

// Rangos (2026-12-10): los permisos de cada uno van copiados en su perfil.
// Los usuarios de ejemplo de siempre tienen todos, así sus pruebas siguen
// midiendo lo mismo que antes; las cuentas de las pruebas de rangos, lo suyo.
const PERMISOS_IDS = ['todosClientes', 'crearTareas', 'borrarTareas', 'configTablero', 'clientes', 'portal', 'puntos', 'tableros', 'ventas', 'productos', 'resultados', 'metricas', 'gastos', 'configComercial'];
const PERM = (ids) => Object.fromEntries(PERMISOS_IDS.map(id => [id, ids.includes(id)]));
const CON_TODO = { rango: 'coordinador', permisos: PERM(PERMISOS_IDS) };
const COLAB = PERM(['crearTareas']);
const COORD = PERM(['todosClientes', 'crearTareas', 'borrarTareas', 'configTablero', 'clientes', 'portal', 'puntos', 'tableros']);

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (c, id, d) => fsMod.setDoc(fsMod.doc(db, c, id), d);
    await put('frame_users', 'u1', { status: 'active', name: 'Comercial', ...CON_TODO });
    await put('frame_users', 'u2', { status: 'active', name: 'Producción', ...CON_TODO });
    await put('frame_users', 'u3', { status: 'active', name: 'Otro tablero', ...CON_TODO });
    await put('frame_users', 'adm', { status: 'active', platformAdmin: true });
    await put('frame_users', 'pend', { status: 'pending' });
    await put('frame_users', 'rej', { status: 'rejected' });
    await put('frame_users', 'u5', { status: 'active', name: 'En los dos tableros', ...CON_TODO });
    await put('frame_workspaces', 'ws1', { name: 'LOOPA · Producción', ownerId: 'u1', memberIds: ['u1', 'u2', 'pend', 'u5'] });
    await put('frame_workspaces', 'ws2', { name: 'Otro', ownerId: 'u3', memberIds: ['u3', 'u5'] });
    await put('frame_clients', 'c1', { id: 'c1', name: 'Café Aurora', workspaceId: 'ws1' });
    await put('frame_clients', 'c2', { id: 'c2', name: 'Café Aurora', workspaceId: 'ws2' });
    await put('frame_clients', 'cm', { id: 'cm', name: 'Ferretería Norte', workspaceId: 'ws1', commercial: { nombreLoopa: 'Ferretería Norte', telefono: '9999-0000' }, legacyLoopaIds: ['CL-1'] });
    // Ficha creada después de la migración, con ventas nuevas (createSale la marcó).
    await put('frame_clients', 'cs', { id: 'cs', name: 'Estudio Lienzo', workspaceId: 'ws1', hasSales: true });
    // Ficha vieja de FRAME sin campo id.
    await put('frame_clients', 'cold', { name: 'Cliente viejo', workspaceId: 'ws1' });
    await put('frame_projects', 'tSale', SALE_TASK);
    await put('frame_projects', 'tManual', MANUAL_TASK);
    await put('frame_projects', 'tLegacy', LEGACY_TASK);
    await put('loopa_sales', 's1', { id: 's1', n: 1042, status: 'confirmed', commercial: { total: 9000 } });
    // pend y rej están en la lista a propósito: sin aprobación no alcanza.
    await put('loopa_config', 'access', { commercialUids: ['u1', 'pend', 'rej'] });
    await put('loopa_config', 'otro', { secreto: true });
    await put('loopa_config', 'production', { defaultWorkspaceId: 'ws1', allowedWorkspaceIds: ['ws1'] });
    // Tanda 3.8: configuración comercial y un gasto migrados.
    await put('loopa_config', 'main', { payConfig: [], categorias: ['Redes'], canales: [], gastoTipos: ['Software'], moneda: 'L', migration: { hash: 'h-main' } });
    await put('loopa_expenses', 'GV-1', { id: 'GV-1', kind: 'variable', fecha: '2026-11-01', concepto: 'Hosting', categoria: 'Software', monto: 500, nota: '', legacyId: 'GV-1', migration: { hash: 'h-gv1' } });
    await put('loopa_integration_events', 'e1', { eventId: 'e1', status: 'done' });
    await put('loopa_counters', 'sales', { next: 1043 });
    await put('loopa_migrations', 'run-a', { status: 'done' });
    await put('loopa_services', 'SRV-1', { id: 'SRV-1', nombre: 'Reel', precio: 1500, executionPlan: null });
    await put('frame_clients', 'cl-audit', { id: 'cl-audit', name: 'Con auditoría', workspaceId: 'ws1', createdBy: 'u1' });
  });
}

const as = (uid) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();
const ref = (db, c, id) => fsMod.doc(db, c, id);
const ok = async (p, msg) => { const { assertSucceeds } = require('@firebase/rules-unit-testing'); await assertSucceeds(p).catch(e => { throw new Error(`${msg}: ${e.message}`); }); };
const no = async (p, msg) => { const { assertFails } = require('@firebase/rules-unit-testing'); await assertFails(p).catch(e => { throw new Error(`${msg}: debía rechazarse (${e.message})`); }); };

test.before(async () => { if (!skip) await setup(); });
test.after(async () => { if (env) await env.cleanup(); });
test.beforeEach(async () => { if (!skip) await seed(); });

test('tareas compartidas: la consulta por viewerIds se permite (y sólo la propia)', { skip }, async () => {
  // Una tarea de ws1 que también se ve en ws2: u3 (sólo ws2) la tiene que
  // poder listar con la consulta de la app (viewerIds array-contains uid).
  await env.withSecurityRulesDisabled(async (ctx) => {
    await fsMod.setDoc(fsMod.doc(ctx.firestore(), 'frame_projects', 'tShared'), {
      ...MANUAL_TASK, id: 'tShared', workspaceIds: ['ws1', 'ws2'], viewerIds: ['u1', 'u2', 'u3', 'u5'],
    });
  });
  const compartidas = (uid, de = uid) => fsMod.getDocs(fsMod.query(fsMod.collection(as(uid), 'frame_projects'), fsMod.where('viewerIds', 'array-contains', de)));
  await ok(compartidas('u3'), 'u3 lista sus tareas compartidas');
  const snap = await compartidas('u3');
  assert.deepEqual(snap.docs.map(d => d.id), ['tShared']);
  await ok(compartidas('u1'), 'u1 lista sus tareas compartidas');
  // Nadie lista las de otro, ni sin aprobación.
  await no(compartidas('u3', 'u1'), 'u3 no lista las de u1');
  await no(compartidas('pend'), 'una cuenta pendiente no lista');
  // Leer una por una sigue igual: u3 la ve; quien no está, no.
  await ok(fsMod.getDoc(ref(as('u3'), 'frame_projects', 'tShared')), 'u3 lee la compartida');
  await no(fsMod.getDoc(ref(as('u3'), 'frame_projects', 'tManual')), 'u3 no lee una de ws1 que no le compartieron');
  await ok(fsMod.getDoc(ref(as('u2'), 'frame_projects', 'tLegacy')), 'una tarea vieja (sin viewerIds) se lee por el tablero');
});

test('ventas: sólo el equipo comercial lee; nadie escribe desde el navegador', { skip }, async () => {
  const s = (uid) => ref(as(uid), 'loopa_sales', 's1');
  await ok(fsMod.getDoc(s('u1')), 'comercial lee');
  await no(fsMod.getDoc(s('u2')), 'producción no ve montos');
  await no(fsMod.getDoc(s('u3')), 'otro tablero');
  await no(fsMod.getDoc(s(null)), 'sin sesión');
  await no(fsMod.getDoc(s('adm')), 'el admin no es comercial por serlo');
  // pend y rej ESTÁN en commercialUids: sin aprobación de plataforma no alcanza.
  await no(fsMod.getDoc(s('pend')), 'un usuario pendiente nunca, aunque esté en la lista');
  await no(fsMod.getDoc(s('rej')), 'uno rechazado tampoco');
  await no(fsMod.updateDoc(s('u1'), { status: 'cancelled' }), 'editar: sólo el servidor (D9)');
  await no(fsMod.setDoc(ref(as('u1'), 'loopa_sales', 's2'), { id: 's2', n: 1043 }), 'crear: sólo el servidor (D9)');
  await no(fsMod.deleteDoc(s('u1')), 'borrar');
});

test('outbox, correlativo y migraciones: cerrados a todos los clientes', { skip }, async () => {
  for (const [c, id] of [['loopa_integration_events', 'e1'], ['loopa_counters', 'sales'], ['loopa_migrations', 'run-a']]) {
    for (const uid of ['u1', 'adm']) {
      const db = as(uid);
      await no(fsMod.getDoc(ref(db, c, id)), `${uid} lee ${c}`);
      await no(fsMod.updateDoc(ref(db, c, id), { x: 1 }), `${uid} edita ${c}`);
      await no(fsMod.setDoc(ref(db, c, 'nuevo'), { x: 1 }), `${uid} crea en ${c}`);
    }
  }
  await no(fsMod.updateDoc(ref(as('u1'), 'loopa_counters', 'sales'), { next: 1 }), 'nadie reinicia el correlativo');
});

test('quién es comercial lo decide sólo el admin de plataforma', { skip }, async () => {
  await ok(fsMod.setDoc(ref(as('adm'), 'loopa_config', 'access'), { commercialUids: ['u1', 'u2'] }), 'admin agrega');
  await ok(fsMod.getDoc(ref(as('u1'), 'loopa_config', 'access')), 'comercial ve la lista');
  await no(fsMod.setDoc(ref(as('u1'), 'loopa_config', 'access'), { commercialUids: ['u1', 'u3'] }), 'un comercial no se suma gente');
  await no(fsMod.getDoc(ref(as('u3'), 'loopa_config', 'access')), 'otro tablero');
  await no(fsMod.setDoc(ref(as('adm'), 'loopa_config', 'access'), { commercialUids: 'u3' }), 'forma inválida');
  await no(fsMod.setDoc(ref(as('adm'), 'loopa_config', 'access'), { commercialUids: ['u1'], extra: true }), 'campos extra');
  await no(fsMod.deleteDoc(ref(as('adm'), 'loopa_config', 'access')), 'no se borra');
  await no(fsMod.getDoc(ref(as('u1'), 'loopa_config', 'otro')), 'un comercial sólo ve la lista, no otra configuración');
  await ok(fsMod.getDoc(ref(as('u1'), 'loopa_config', 'production')), 'comercial ve qué tableros son de producción');
  await no(fsMod.getDoc(ref(as('u3'), 'loopa_config', 'production')), 'ni comercial ni del tablero: no');
  await ok(fsMod.getDoc(ref(as('u5'), 'loopa_config', 'production')), 'miembro del tablero de producción (no comercial): sí, para Producción');
  await no(fsMod.getDoc(ref(as('u5'), 'loopa_config', 'access')), 'pero no la lista comercial');
  await no(fsMod.getDoc(ref(as('pend'), 'loopa_config', 'production')), 'miembro pendiente: no');
  await ok(fsMod.setDoc(ref(as('adm'), 'loopa_config', 'production'), { defaultWorkspaceId: 'ws1', allowedWorkspaceIds: ['ws1'] }), 'admin configura tableros');
  await no(fsMod.setDoc(ref(as('adm'), 'loopa_config', 'production'), { defaultWorkspaceId: 'ws1', allowedWorkspaceIds: ['ws1'], secreto: 'x' }), 'production no lleva otros campos (lo lee el equipo comercial)');
  await no(fsMod.setDoc(ref(as('u1'), 'loopa_config', 'production'), { defaultWorkspaceId: 'ws1', allowedWorkspaceIds: ['ws1', 'ws9'] }), 'un comercial no cambia tableros');
});

test('tarea de una venta: el equipo la trabaja, pero no toca procedencia, entrega ni la borra', { skip }, async () => {
  const t = ref(as('u2'), 'frame_projects', 'tSale');
  await ok(fsMod.updateDoc(t, { status: 'producing', checklist: [{ id: 'k1', text: 'Grabar', done: true }] }), 'avance');
  await ok(fsMod.updateDoc(t, { sessionDate: '2026-11-19' }), 'reprogramar mueve el día de trabajo');
  await ok(fsMod.updateDoc(t, { clientVisible: true }), 'compartir con el cliente');
  await no(fsMod.updateDoc(t, { deadline: '2026-11-30' }), 'la entrega la fija la venta');
  await no(fsMod.updateDoc(t, { deadline: '2026-11-25', sessionDate: '2026-11-25' }), 'si trabajo y entrega eran distintas, no se junta');
  for (const k of PROVENANCE) {
    await no(fsMod.updateDoc(t, { [k]: 'x' }), `procedencia ${k}`);
    if (k in SALE_TASK) await no(fsMod.updateDoc(t, { [k]: fsMod.deleteField() }), `quitar ${k}`);
  }
  await no(fsMod.updateDoc(t, { 'integration.generatedFingerprint': 'otra' }), 'ni por ruta anidada');
  await no(fsMod.updateDoc(t, { id: 'otro' }), 'el campo id no cambia');
  await no(fsMod.updateDoc(t, { clientId: 'cm' }), 'clientId no cambia');
  await no(fsMod.deleteDoc(t), 'cancelar nunca borra: se archiva (D14)');
  await ok(fsMod.updateDoc(t, { status: 'archived' }), 'archivar sí');
  await no(fsMod.getDoc(ref(as('u3'), 'frame_projects', 'tSale')), 'otro tablero no la ve (FRAME)');
});

test('tarjeta de venta día por día: trabajo y entrega se mueven sólo juntas', { skip }, async () => {
  const admin = (ctx) => fsMod.setDoc(fsMod.doc(ctx.firestore(), 'frame_projects', 'tFicha'), { ...SALE_TASK, id: 'tFicha', sessionDate: '2026-11-18', deadline: '2026-11-18' });
  await env.withSecurityRulesDisabled(admin);
  const t = ref(as('u2'), 'frame_projects', 'tFicha');
  await no(fsMod.updateDoc(t, { deadline: '2026-11-20' }), 'la entrega sola no');
  await ok(fsMod.updateDoc(t, { sessionDate: '2026-11-20', deadline: '2026-11-20' }), 'las dos juntas sí');
  await no(fsMod.updateDoc(t, { sessionDate: '2026-11-22', deadline: '2026-11-25' }), 'a días distintos no');
});

test('muro de la tarea: lo trabaja quien tiene acceso; nadie más', { skip }, async () => {
  const nodo = { id: 'n1', clase: 'nodo', tipo: 'nota', titulo: 'Idea', x: 0, y: 0, w: 280, datos: { texto: 'hola', color: '' } };
  const d = (u, tarea, id = 'n1') => fsMod.doc(as(u), 'frame_projects', tarea, 'muro', id);
  await ok(fsMod.setDoc(d('u2', 'tSale'), nodo), 'el equipo escribe, también en tarjetas de venta');
  await ok(fsMod.getDoc(d('u1', 'tSale')), 'el equipo lee');
  await ok(fsMod.setDoc(d('u2', 'tSale'), { ...nodo, x: 40 }), 'y actualiza');
  await no(fsMod.getDoc(d('u3', 'tSale')), 'otro tablero no lee');
  await no(fsMod.setDoc(d('u3', 'tSale', 'n9'), { ...nodo, id: 'n9' }), 'otro tablero no escribe');
  await no(fsMod.deleteDoc(d('u3', 'tSale')), 'otro tablero no borra');
  await no(fsMod.setDoc(d('u2', 'tSale', 'n2'), nodo), 'el id tiene que coincidir');
  await no(fsMod.setDoc(d('u2', 'tSale', 'n3'), { ...nodo, id: 'n3', clase: 'otra' }), 'clase conocida');
  await no(fsMod.setDoc(d('u2', 'tSale', 'n4'), { ...nodo, id: 'n4', viewerIds: ['x'] }), 'sin campos extraños');
  await ok(fsMod.setDoc(d('u2', 'tSale', 'c_a__b'), { id: 'c_a__b', clase: 'conexion', a: 'a', b: 'b' }), 'conexiones');
  await ok(fsMod.deleteDoc(d('u2', 'tSale')), 'el equipo borra');
});

// Punto A0: las reglas activas traían un cambio de FRAME (2026-10-15) que no
// estaba en el repo: edita la membresía de HOY, no la foto de viewerIds. u5
// entró a ws1 pero no figura en viewerIds de las tareas.
test('quien entró después al tablero edita, con los límites de LOOPA', { skip }, async () => {
  const t = ref(as('u5'), 'frame_projects', 'tSale');
  await ok(fsMod.updateDoc(t, { checklist: [{ id: 'k1', text: 'Grabar', done: true }] }), 'miembro de hoy edita el contenido');
  await no(fsMod.updateDoc(t, { deadline: '2026-11-30' }), 'pero la entrega de la venta no');
  await no(fsMod.updateDoc(t, { sourceSaleStatus: 'cancelled' }), 'ni la procedencia');
  await no(fsMod.updateDoc(t, { viewerIds: ['u5'] }), 'el contenido no cambia la ACL');
  await ok(fsMod.updateDoc(ref(as('u5'), 'frame_projects', 'tManual'), { deadline: '2026-11-26' }), 'en una manual, la entrega sí');
  await ok(fsMod.updateDoc(ref(as('u5'), 'frame_projects', 'tLegacy'), { status: 'done' }), 'tarea vieja sin workspaceIds: por su tablero');
  await no(fsMod.updateDoc(ref(as('u3'), 'frame_projects', 'tManual'), { title: 'x' }), 'de otro tablero, no');
  await no(fsMod.updateDoc(ref(as('pend'), 'frame_projects', 'tManual'), { title: 'x' }), 'miembro pendiente, no');
});

test('tarea manual: reglas de FRAME intactas (entrega editable, se puede borrar)', { skip }, async () => {
  const t = ref(as('u2'), 'frame_projects', 'tManual');
  await ok(fsMod.updateDoc(t, { deadline: '2026-11-25' }), 'entrega editable');
  await no(fsMod.updateDoc(t, { sourceSystem: 'loopa' }), 'no se disfraza de tarea de venta');
  await ok(fsMod.deleteDoc(t), 'borrar una manual');
});

test('crear tareas: nunca con procedencia de venta; clientId sólo de una ficha del tablero', { skip }, async () => {
  const db = as('u1');
  const base = { title: 'Nueva', status: 'briefing', checklist: [], workspaceId: 'ws1', workspaceIds: ['ws1'], viewerIds: ['u1', 'u2', 'pend', 'u5'] };
  await ok(fsMod.setDoc(ref(db, 'frame_projects', 'n1'), base), 'tarea normal');
  await ok(fsMod.setDoc(ref(db, 'frame_projects', 'n2'), { ...base, clientId: 'c1' }), 'con ficha del tablero');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'n3'), { ...base, sourceSystem: 'loopa', sourceSaleId: 's1' }), 'fabricar tarea de venta');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'n4'), { ...base, idempotencyKey: 'k-1' }), 'clave de idempotencia');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'n5'), { ...base, clientId: 'c2' }), 'ficha de otro tablero');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'n6'), { ...base, clientId: 'no-existe' }), 'ficha inexistente');
  for (const k of PROVENANCE) await no(fsMod.setDoc(ref(db, 'frame_projects', `p-${k}`), { ...base, [k]: 'x' }), `crear con ${k}`);
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'loopa_abc123'), base), 'los ids loopa_* son del servidor');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'n7'), { ...base, id: 'otro' }), 'id distinto del documento');
  await ok(fsMod.setDoc(ref(db, 'frame_projects', 'n8'), { ...base, id: 'n8' }), 'id igual al documento');
});

test('enlazar una tarea vieja a su ficha: una vez y sólo a una ficha del mismo tablero', { skip }, async () => {
  const t = ref(as('u2'), 'frame_projects', 'tLegacy');
  await no(fsMod.updateDoc(t, { clientId: 'c2' }), 'ficha de otro tablero');
  await no(fsMod.updateDoc(t, { clientId: 'no-existe' }), 'ficha inexistente');
  await no(fsMod.updateDoc(t, { clientId: '' }), 'vacío');
  await ok(fsMod.updateDoc(t, { clientId: 'c1' }), 'enlazar');
  await no(fsMod.updateDoc(t, { clientId: 'cm' }), 'después no cambia');
  await no(fsMod.updateDoc(t, { clientId: fsMod.deleteField() }), 'ni se quita');
});

test('fichas de cliente: lo comercial lo escribe el servidor; con historial no se borran', { skip }, async () => {
  const db = as('u2');
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), { name: 'Ferretería Norte S.A.', notes: 'ok' }), 'editar la ficha');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), { commercial: { telefono: '0000' } }), 'datos comerciales');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), { legacyLoopaIds: [] }), 'vínculo con LOOPA');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), { commercial: fsMod.deleteField() }), 'quitar lo comercial');
  await no(fsMod.deleteDoc(ref(db, 'frame_clients', 'cm')), 'con historial comercial no se borra');
  await ok(fsMod.deleteDoc(ref(db, 'frame_clients', 'c1')), 'una ficha sin historial sí (FRAME)');
  // Creada desde LOOPA (saveClient) sin vender: sólo «commercial». Se borra.
  await env.withSecurityRulesDisabled(async (ctx) => { await fsMod.setDoc(ref(ctx.firestore(), 'frame_clients', 'cl'), { id: 'cl', name: 'KM Motos', workspaceId: 'ws1', commercial: { empresa: 'KM Motos' }, createdBy: 'u1' }); });
  await ok(fsMod.deleteDoc(ref(db, 'frame_clients', 'cl')), 'creada en LOOPA sin ventas sí se borra');
  // u5 es miembro de los dos tableros: el rechazo es por la regla de LOOPA,
  // no porque no pertenezca al tablero destino.
  await no(fsMod.updateDoc(ref(as('u5'), 'frame_clients', 'cm'), { workspaceId: 'ws2' }), 'no se muda de tablero');
  await no(fsMod.updateDoc(ref(as('u5'), 'frame_clients', 'c1'), { workspaceId: 'ws2' }), 'ni una ficha sin historial');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), { id: 'otro' }), 'el id no cambia');
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cold'), { id: 'cold', notes: 'x' }), 'una ficha vieja sin id puede recibir el suyo (set de FRAME)');
  // Ficha con ventas nuevas (hasSales): igual de protegida que una migrada.
  await no(fsMod.deleteDoc(ref(db, 'frame_clients', 'cs')), 'con ventas nuevas no se borra');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cs'), { hasSales: false }), 'la marca de ventas es del servidor');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cs'), { hasSales: fsMod.deleteField() }), 'ni se quita');
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cw'), { id: 'cw', name: 'W', workspaceId: 'ws1', hasSales: true }), 'ni se crea marcada');
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cs'), { notes: 'editable' }), 'el resto de la ficha sí');
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cx'), { id: 'cx', name: 'X', workspaceId: 'ws1', commercial: {} }), 'crear con datos comerciales');
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cy'), { id: 'otro', name: 'Y', workspaceId: 'ws1' }), 'id distinto del documento');
  await ok(fsMod.setDoc(ref(db, 'frame_clients', 'cz'), { id: 'cz', name: 'Z', workspaceId: 'ws1' }), 'crear una ficha normal');
  // FRAME guarda la ficha completa con set(): si conserva lo comercial tal cual, vale.
  let cur;
  await env.withSecurityRulesDisabled(async (ctx) => { cur = (await fsMod.getDoc(ref(ctx.firestore(), 'frame_clients', 'cm'))).data(); });
  await ok(fsMod.setDoc(ref(db, 'frame_clients', 'cm'), { ...cur, notes: 'set completo' }), 'set completo que conserva lo comercial');
  const { commercial, ...sinComercial } = cur;
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cm'), sinComercial), 'set que pierde lo comercial');
});

test('catálogo: el equipo comercial lo lee; nadie lo escribe desde el navegador', { skip }, async () => {
  await ok(fsMod.getDoc(ref(as('u1'), 'loopa_services', 'SRV-1')), 'comercial lee');
  await no(fsMod.getDoc(ref(as('u2'), 'loopa_services', 'SRV-1')), 'producción no ve precios');
  await no(fsMod.updateDoc(ref(as('u1'), 'loopa_services', 'SRV-1'), { precio: 1 }), 'precio: sólo el servidor');
  await no(fsMod.updateDoc(ref(as('u1'), 'loopa_services', 'SRV-1'), { executionPlan: { enabled: true } }), 'plantilla: nunca desde el navegador');
  await no(fsMod.setDoc(ref(as('u1'), 'loopa_services', 'SRV-2'), { id: 'SRV-2' }), 'crear: sólo el servidor');
});

test('auditoría de fichas: quién creó o editó lo escribe sólo el servidor', { skip }, async () => {
  const db = as('u2');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cl-audit'), { createdBy: 'u2' }), 'no se reescribe quién creó');
  await no(fsMod.updateDoc(ref(db, 'frame_clients', 'cl-audit'), { updatedBy: 'u2' }), 'ni quién editó');
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cl-nuevo'), { id: 'cl-nuevo', name: 'N', workspaceId: 'ws1', createdBy: 'u2' }), 'ni se crea con autor falso');
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cl-audit'), { notes: 'ok' }), 'el resto de la ficha sí');
});

test('FRAME sigue creando y editando fichas con su forma real (createdAt incluido)', { skip }, async () => {
  const db = as('u2');
  // Forma exacta de clients.jsx (Nuevo cliente) después de stampWs.
  const frame = { id: 'cl1731300000abc', name: 'Cliente FRAME', industry: 'Sin categoría', color: 'var(--resource-blue)', initials: 'CF',
    contact: { name: '—', email: '—', phone: '—' }, tags: [], notes: '', createdAt: '2026-11-10', workspaceId: 'ws1' };
  await ok(fsMod.setDoc(ref(db, 'frame_clients', frame.id), frame), 'FRAME crea su ficha');
  await ok(fsMod.setDoc(ref(db, 'frame_clients', frame.id), { ...frame, notes: 'editada' }), 'FRAME la edita con set completo');
  await no(fsMod.setDoc(ref(db, 'frame_clients', frame.id), { ...frame, createdAt: '2020-01-01' }), 'createdAt no se reescribe');
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cl-otra'), { ...frame, id: 'cl-otra', createdBy: 'u1' }), 'el autor lo pone sólo el servidor');
});

// ── Tanda 3.6: la app de FRAME con sus ajustes (loopa-fusion.js de FRAME) ──
// Los patrones de escritura de FRAME, armados con las MISMAS funciones que
// usa FRAME, contra el borrador. Sin el repo de FRAME se saltea (con
// REQUIRE_FRAME=1, falla).
// Fase 4: el código de Producción (antes FRAME) vive en _fuente/estudio.
const FRAME_REPO = process.env.FRAME_REPO || path.join(__dirname, '..', '..', '_fuente', 'estudio');
const frameFusion = fs.existsSync(path.join(FRAME_REPO, 'loopa-fusion.js')) ? require(path.join(FRAME_REPO, 'loopa-fusion.js')) : null;
if (!frameFusion && process.env.REQUIRE_FRAME === '1' && EMU) throw new Error(`REQUIRE_FRAME=1 y no está loopa-fusion.js en ${FRAME_REPO}`);
const skipFrame = skip || (frameFusion ? false : 'sin el repo de FRAME (FRAME_REPO)');

test('FRAME 3.6: borrar va en un lote — una tarea manual se va a la papelera; una de venta, no (y no deja fantasma)', { skip: skipFrame }, async () => {
  const db = as('u2');
  // Manual: papelera + borrado juntos.
  const b1 = fsMod.writeBatch(db);
  b1.set(ref(db, 'frame_trash', 'tManual'), { ...MANUAL_TASK, deletedAt: '2026-11-10T00:00:00Z' });
  b1.delete(ref(db, 'frame_projects', 'tManual'));
  await ok(b1.commit(), 'manual: papelera y borrado');
  // De venta: el lote entero se rechaza, sin copia en la papelera.
  const b2 = fsMod.writeBatch(db);
  b2.set(ref(db, 'frame_trash', 'tSale'), { ...SALE_TASK, deletedAt: '2026-11-10T00:00:00Z' });
  b2.delete(ref(db, 'frame_projects', 'tSale'));
  await no(b2.commit(), 'de venta: no se borra');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fantasma = await fsMod.getDoc(fsMod.doc(ctx.firestore(), 'frame_trash', 'tSale'));
    assert.equal(fantasma.exists(), false, 'sin copia fantasma');
  });
  // Lo que hace FRAME en su lugar: archivarla.
  assert.equal(frameFusion.isFromSale(SALE_TASK), true);
  await ok(fsMod.updateDoc(ref(db, 'frame_projects', 'tSale'), { status: 'archived' }), 'archivar la de venta');
});

test('FRAME 3.6: duplicar una tarea de venta da una manual (con procedencia se rechazaría)', { skip: skipFrame }, async () => {
  const db = as('u2');
  const copia = frameFusion.duplicateOf(SALE_TASK, { newId: 'pCopia1', wsId: 'ws1', viewerIds: ['u1', 'u2', 'pend', 'u5'], now: '2026-11-10T00:00:00Z', clientIdsInTarget: ['c1'] });
  await ok(fsMod.setDoc(ref(db, 'frame_projects', 'pCopia1'), copia), 'copia manual con su ficha');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'pCopia2'), { ...SALE_TASK, id: 'pCopia2', title: 'x (copia)' }), 'copia con procedencia (lo que hacía FRAME)');
  // A otro tablero: sin la ficha de ws1.
  const otra = frameFusion.duplicateOf(SALE_TASK, { newId: 'pCopia3', wsId: 'ws2', viewerIds: ['u3', 'u5'], now: 'x', clientIdsInTarget: [] });
  await ok(fsMod.setDoc(ref(as('u5'), 'frame_projects', 'pCopia3'), otra), 'copia en otro tablero, sin ficha ajena');
});

test('FRAME 3.6: restaurar de la papelera una tarea cuya ficha se borró: vuelve sin ficha', { skip: skipFrame }, async () => {
  const db = as('u2');
  const guardada = { ...LEGACY_TASK, id: 'tVuelve', clientId: 'c-borrada', workspaceIds: ['ws1'], viewerIds: ['u1', 'u2'] };
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'tVuelve'), { ...guardada, viewerIds: ['u1', 'u2', 'pend', 'u5'] }), 'con la ficha borrada se rechaza');
  const r = frameFusion.restorableFromTrash(guardada, { originId: 'ws1', clientOk: false });
  assert.equal(r.ok, true);
  // Como restoreTrashItem de FRAME: nace con la ACL del tablero principal.
  await ok(fsMod.setDoc(ref(db, 'frame_projects', 'tVuelve'), { ...r.project, workspaceIds: ['ws1'], viewerIds: ['u1', 'u2', 'pend', 'u5'] }), 'sin ficha, vuelve');
  assert.equal(frameFusion.restorableFromTrash(SALE_TASK, { originId: 'ws1', clientOk: true }).ok, false, 'una de venta no se restaura');
});

test('FRAME 3.6: editar una ficha con update de lo que cambió deja intacto lo comercial', { skip: skipFrame }, async () => {
  const db = as('u2');
  // La copia que tiene FRAME en pantalla está desactualizada: LOOPA cambió el teléfono.
  const enPantalla = { id: 'cm', name: 'Ferretería Norte', workspaceId: 'ws1', commercial: { nombreLoopa: 'Ferretería Norte', telefono: 'VIEJO' }, legacyLoopaIds: ['CL-1'] };
  const editada = { ...enPantalla, name: 'Ferretería del Norte' };
  await no(fsMod.setDoc(ref(db, 'frame_clients', 'cm'), editada), 'set() completo con lo comercial viejo (lo que hacía FRAME)');
  const patch = frameFusion.clientUpdatePatch(enPantalla, editada);
  assert.deepEqual(patch, { name: 'Ferretería del Norte' });
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), patch), 'update sólo del nombre');
  await env.withSecurityRulesDisabled(async (ctx) => {
    const d = (await fsMod.getDoc(fsMod.doc(ctx.firestore(), 'frame_clients', 'cm'))).data();
    assert.equal(d.name, 'Ferretería del Norte');
    assert.equal(d.commercial.telefono, '9999-0000', 'lo comercial del servidor, intacto');
  });
  assert.equal(frameFusion.clientHasSales(enPantalla), true, 'y FRAME no ofrece borrarla');
  await no(fsMod.deleteDoc(ref(db, 'frame_clients', 'cm')), 'las reglas tampoco');
});

test('FRAME 3.6 (revisión): ficha con los campos que agrega stampWs, portal, favorito y restaurar con ficha', { skip: skipFrame }, async () => {
  const db = as('u2');
  // FRAME arma la ficha con stampWs: en una ficha de LOOPA eso agrega startDate,
  // workspaceIds y viewerIds además del cambio.
  const enPantalla = { id: 'cm', name: 'Ferretería Norte', workspaceId: 'ws1', commercial: { nombreLoopa: 'Ferretería Norte', telefono: '9999-0000' }, legacyLoopaIds: ['CL-1'] };
  const stamp = (o) => ({ ...o, startDate: '2026-11-10', workspaceIds: ['ws1'], viewerIds: ['u1', 'u2', 'pend', 'u5'] });
  const patch = frameFusion.clientUpdatePatch(enPantalla, stamp({ ...enPantalla, notes: 'nota' }));
  assert.deepEqual(Object.keys(patch).sort(), ['notes', 'startDate', 'viewerIds', 'workspaceIds']);
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), patch), 'update con los campos de stampWs');
  // Portal: sólo token y publicado.
  const portal = frameFusion.clientUpdatePatch(stamp(enPantalla), stamp({ ...enPantalla, portalToken: 'tok-1', portalPublished: true }));
  assert.deepEqual(portal, { portalToken: 'tok-1', portalPublished: true });
  await ok(fsMod.updateDoc(ref(db, 'frame_clients', 'cm'), portal), 'publicar el portal');
  // Favorito en una tarea de venta: sólo el campo (un set() completo con una copia vieja se rechaza).
  await ok(fsMod.updateDoc(ref(db, 'frame_projects', 'tSale'), { favorite: true }), 'favorito con update');
  await no(fsMod.setDoc(ref(db, 'frame_projects', 'tSale'), { ...SALE_TASK, sourceSaleStatus: 'viejo', favorite: true }), 'set() con procedencia vieja');
  // Restaurar con su ficha (c1 sigue en ws1), en el mismo lote que borra la papelera (como FRAME).
  const guardada = { ...MANUAL_TASK, id: 'tConFicha', clientId: 'c1' };
  await env.withSecurityRulesDisabled(async (ctx) => { await fsMod.setDoc(fsMod.doc(ctx.firestore(), 'frame_trash', 'tConFicha'), { ...guardada, deletedAt: 'x' }); });
  const r = frameFusion.restorableFromTrash(guardada, { originId: 'ws1', clientOk: true });
  assert.equal(r.project.clientId, 'c1');
  const b = fsMod.writeBatch(db);
  b.set(ref(db, 'frame_projects', 'tConFicha'), { ...r.project, workspaceIds: ['ws1'], viewerIds: ['u1', 'u2', 'pend', 'u5'] });
  b.delete(ref(db, 'frame_trash', 'tConFicha'));
  await ok(b.commit(), 'restaurar con su ficha y vaciar la papelera, juntos');
});

test('resultados del cliente en redes: sólo el equipo comercial, un mes calendario por documento', { skip }, async () => {
  const r = (uid, id = 'c1_2026-10') => ref(as(uid), 'loopa_results', id);
  const doc = (uid, extra = {}) => ({ id: 'c1_2026-10', clientId: 'c1', mes: '2026-10', redes: { meta_ads: { inversion: 300, moneda: 'USD', mensajes: 60 } }, ventas: {}, notas: '', anuncios: [], fuentes: [{ tipo: 'manual' }], updatedAt: fsMod.serverTimestamp(), updatedBy: uid, ...extra });
  await ok(fsMod.setDoc(r('u1'), doc('u1')), 'el comercial carga un mes');
  await ok(fsMod.getDoc(r('u1')), 'y lo lee');
  await no(fsMod.getDoc(r('u2')), 'quien no es comercial no lo ve');
  await no(fsMod.setDoc(r('u2'), doc('u2')), 'ni lo escribe');
  await no(fsMod.setDoc(r('u1', 'c1_2026-13'), doc('u1', { id: 'c1_2026-13', mes: '2026-13' })), 'mes inválido');
  await no(fsMod.setDoc(r('u1', 'c1_2026-11'), doc('u1', { id: 'c1_2026-11' })), 'el id no coincide con cliente y mes');
  await no(fsMod.setDoc(r('u1'), doc('u1', { redes: { otra_red: {} } })), 'red desconocida');
  await no(fsMod.setDoc(r('u1'), doc('u1', { extra: 1 })), 'campos extra');
  await no(fsMod.setDoc(r('u1'), doc('u2')), 'firma como otro');
  await ok(fsMod.setDoc(r('u1'), doc('u1', { corte: '2026-10-15', avance: [{ fecha: '2026-10-15', resultados: 30 }] })), 'mes en curso: corte y avance');
  await no(fsMod.setDoc(r('u1'), doc('u1', { corte: '15/10/2026' })), 'corte con otra forma');
  await ok(fsMod.deleteDoc(r('u1')), 'el comercial lo borra');
});

test('tanda 3.8: gastos y configuración comercial, sólo el equipo comercial', { skip }, async () => {
  const g = (uid, id = 'GV-1') => ref(as(uid), 'loopa_expenses', id);
  const cfg = (uid) => ref(as(uid), 'loopa_config', 'main');
  await ok(fsMod.getDoc(g('u1')), 'comercial lee un gasto');
  await ok(fsMod.getDoc(cfg('u1')), 'comercial lee la configuración');
  for (const uid of ['u2', 'u3', 'pend', null]) {
    await no(fsMod.getDoc(g(uid)), `${uid} no ve gastos`);
    await no(fsMod.getDoc(cfg(uid)), `${uid} no ve la configuración comercial`);
    await no(fsMod.setDoc(g(uid, 'GV-X'), { id: 'GV-X', kind: 'fixed', concepto: 'Renta', categoria: 'Local', monto: 1, nota: '', activo: true }), `${uid} no crea gastos`);
  }
  const nuevo = { id: 'GV-2', kind: 'variable', fecha: '2026-11-10', concepto: 'Taxi', categoria: 'Transporte', monto: 120, nota: '' };
  await ok(fsMod.setDoc(g('u1', 'GV-2'), nuevo), 'crea un gasto variable');
  await ok(fsMod.setDoc(g('u1', 'GF-1'), { id: 'GF-1', kind: 'fixed', concepto: 'Renta', categoria: 'Local', monto: 6000, nota: '', activo: true }), 'crea un gasto fijo');
  await no(fsMod.setDoc(g('u1', 'GV-3'), { ...nuevo, id: 'GV-3', fecha: '10/11/2026' }), 'fecha inválida');
  await no(fsMod.setDoc(g('u1', 'GV-4'), { ...nuevo, id: 'otro' }), 'id distinto del documento');
  await no(fsMod.setDoc(g('u1', 'GV-5'), { ...nuevo, id: 'GV-5', kind: 'regalo' }), 'tipo inventado');
  await no(fsMod.setDoc(g('u1', 'GV-6'), { ...nuevo, id: 'GV-6', monto: '120' }), 'monto como texto');
  await no(fsMod.setDoc(g('u1', 'GV-7'), { ...nuevo, id: 'GV-7', extra: 1 }), 'campos extra');
  await no(fsMod.setDoc(g('u1', 'GV-8'), { ...nuevo, id: 'GV-8', migration: { hash: 'x' } }), 'no se fabrica una marca de migración');
  await ok(fsMod.setDoc(g('u1'), { monto: 650, nota: 'subió' }, { merge: true }), 'edita un gasto migrado (merge)');
  await no(fsMod.updateDoc(g('u1'), { legacyId: 'otro' }), 'lo migrado no cambia');
  await no(fsMod.setDoc(g('u1'), { id: 'GV-1', kind: 'variable', fecha: '2026-11-01', concepto: 'Hosting', categoria: 'Software', monto: 1, nota: '' }), 'un set completo borraría la marca de migración');
  await ok(fsMod.deleteDoc(g('u1', 'GV-2')), 'borra un gasto');
  await no(fsMod.deleteDoc(g('u2', 'GF-1')), 'producción no borra gastos');
  await ok(fsMod.setDoc(cfg('u1'), { categorias: ['Redes', 'Web'] }, { merge: true }), 'edita la configuración');
  await no(fsMod.setDoc(cfg('u1'), { secreto: 1 }, { merge: true }), 'configuración: forma cerrada');
  await no(fsMod.setDoc(cfg('u1'), { migration: { hash: 'x' } }, { merge: true }), 'configuración: la marca de migración no cambia');
  await no(fsMod.setDoc(cfg('u2'), { categorias: [] }, { merge: true }), 'producción no edita la configuración comercial');
  await no(fsMod.deleteDoc(cfg('adm')), 'la configuración no se borra');
});

// ── Rangos y permisos (2026-12-10) ─────────────────────────────────────
// Pedido de Ángel: todos trabajan las tarjetas (checklist, estado,
// producción, entrega); borrar tarjetas, configurar el tablero, las fichas,
// los tableros y lo comercial dependen del rango.
const EQUIPO_R = ['coord', 'colab', 'viejo', 'papelera', 'portalista'];
async function sembrarRangos() {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (c, id, d) => fsMod.setDoc(fsMod.doc(db, c, id), d);
    await put('frame_users', 'colab', { status: 'active', name: 'Colaboradora', rango: 'colaborador', permisos: COLAB });
    await put('frame_users', 'coord', { status: 'active', name: 'Coordinador', rango: 'coordinador', permisos: COORD });
    await put('frame_users', 'viejo', { status: 'active', name: 'Cuenta de antes de los rangos' });
    await put('frame_users', 'papelera', { status: 'active', name: 'Sólo papelera', rango: 'coordinador', permisos: PERM(['borrarTareas', 'todosClientes']) });
    await put('frame_users', 'portalista', { status: 'active', name: 'Sólo portal', rango: 'comercial', permisos: PERM(['portal']) });
    await put('frame_users', 'vend', { status: 'active', name: 'Vende y ve resultados', rango: 'comercial', permisos: PERM(['ventas', 'resultados']) });
    await put('frame_users', 'vend2', { status: 'active', name: 'Vende y lleva gastos', rango: 'comercial', permisos: PERM(['ventas', 'gastos']) });
    await put('loopa_config', 'access', { commercialUids: ['u1', 'pend', 'rej', 'vend', 'vend2'] });
    await put('frame_workspaces', 'wsR', { name: 'Equipo', kind: 'team', ownerId: 'coord', memberIds: EQUIPO_R });
    await put('frame_workspaces', 'wsC', { name: 'De la colaboradora', kind: 'team', ownerId: 'colab', memberIds: ['colab'] });
    await put('frame_workspaces', 'wsP', { name: 'Mi tablero', kind: 'personal', ownerId: 'colab', memberIds: ['colab'] });
    // Tarjetas sin cliente: abiertas a todo el tablero (clientes por equipo).
    await put('frame_projects', 'tR', { ...MANUAL_TASK, id: 'tR', workspaceId: 'wsR', workspaceIds: ['wsR'], viewerIds: EQUIPO_R, equipoCliente: { todos: true } });
    await put('frame_trash', 'tBorrada', { ...MANUAL_TASK, id: 'tBorrada', workspaceId: 'wsR', workspaceIds: ['wsR'], viewerIds: EQUIPO_R, equipoCliente: { todos: true }, deletedAt: '2026-12-09T10:00:00.000Z' });
    await put('frame_workspaces/wsR/config', 'kanban_columns', { columns: [{ id: 'briefing', label: 'Brief' }] });
    await put('frame_workspaces/wsR/config', 'daily_routine', { tasks: [{ id: 'r1', text: 'Responder mensajes' }], today: { date: '2026-12-10', checks: {} }, history: [], config: { carryOver: false } });
    await put('frame_workspaces/wsP/config', 'display_settings', { previewFields: { client: true } });
    await put('frame_clients', 'cR', { id: 'cR', name: 'Cliente del equipo', workspaceId: 'wsR', equipo: { portalista: true } });
  });
}
const nuevaR = (id) => ({ title: 'Nueva', status: 'briefing', checklist: [], workspaceId: 'wsR', workspaceIds: ['wsR'], viewerIds: EQUIPO_R, equipoCliente: { todos: true }, id });

test('rangos: todos trabajan las tarjetas; crear y borrar según el permiso', { skip }, async () => {
  await sembrarRangos();
  const tarea = (uid) => ref(as(uid), 'frame_projects', 'tR');
  for (const uid of ['colab', 'viejo', 'portalista']) {
    await ok(fsMod.updateDoc(tarea(uid), { checklist: [{ id: 'k1', text: 'Grabar', done: true }], status: 'producing' }), `${uid} trabaja la tarjeta (checklist y estado)`);
  }
  await ok(fsMod.updateDoc(tarea('colab'), { status: 'delivered' }), 'y la entrega');
  // Crear: Colaborador y cuenta sin rango (tabla inicial) sí; sin el permiso, no.
  await ok(fsMod.setDoc(ref(as('colab'), 'frame_projects', 'tC1'), nuevaR('tC1')), 'colaborador crea');
  await ok(fsMod.setDoc(ref(as('viejo'), 'frame_projects', 'tC2'), nuevaR('tC2')), 'cuenta sin rango crea');
  await no(fsMod.setDoc(ref(as('portalista'), 'frame_projects', 'tC3'), nuevaR('tC3')), 'sin «Crear tareas» no crea');
  // Borrar: sólo con «Borrar tarjetas», y la papelera igual.
  await no(fsMod.deleteDoc(tarea('colab')), 'colaborador no borra');
  await no(fsMod.deleteDoc(tarea('viejo')), 'cuenta sin rango no borra');
  await no(fsMod.setDoc(ref(as('colab'), 'frame_trash', 'tR'), { ...nuevaR('tR'), deletedAt: '2026-12-10T10:00:00.000Z' }), 'colaborador no manda a la papelera');
  const dbc = as('coord');
  const lote = fsMod.writeBatch(dbc);
  lote.set(fsMod.doc(dbc, 'frame_trash', 'tR'), { ...nuevaR('tR'), deletedAt: '2026-12-10T10:00:00.000Z' });
  lote.delete(fsMod.doc(dbc, 'frame_projects', 'tR'));
  await ok(lote.commit(), 'coordinador la manda a la papelera (lote de la app)');
  await no(fsMod.deleteDoc(ref(as('colab'), 'frame_trash', 'tR')), 'colaborador no vacía la papelera');
  // Restaurar vuelve con su id: alcanza con «Borrar tarjetas», sin «Crear tareas».
  const dbp = as('papelera');
  const vuelta = fsMod.writeBatch(dbp);
  vuelta.set(fsMod.doc(dbp, 'frame_projects', 'tBorrada'), nuevaR('tBorrada'));
  vuelta.delete(fsMod.doc(dbp, 'frame_trash', 'tBorrada'));
  await ok(vuelta.commit(), 'restaurar de la papelera');
  await no(fsMod.setDoc(ref(as('papelera'), 'frame_projects', 'tC4'), nuevaR('tC4')), 'pero no crea una tarea nueva');
  await ok(fsMod.deleteDoc(ref(as('coord'), 'frame_trash', 'tR')), 'coordinador vacía la papelera');
});

test('rangos: configuración del tablero, rutina, fichas y tableros según el permiso', { skip }, async () => {
  await sembrarRangos();
  const cfg = (uid, d, ws = 'wsR') => ref(as(uid), `frame_workspaces/${ws}/config`, d);
  await no(fsMod.setDoc(cfg('colab', 'kanban_columns'), { columns: [] }), 'colaborador no cambia las columnas');
  await ok(fsMod.setDoc(cfg('coord', 'kanban_columns'), { columns: [{ id: 'x', label: 'X' }] }), 'coordinador sí');
  await ok(fsMod.setDoc(cfg('colab', 'project_types'), { types: [] }), 'sembrar la primera vez es de cualquier miembro');
  await no(fsMod.setDoc(cfg('colab', 'project_types'), { types: [{ id: 'x' }] }), 'después, cambiarla no');
  await ok(fsMod.updateDoc(cfg('colab', 'daily_routine'), { 'today.checks': { r1: true } }), 'tildar la rutina es de todos');
  await ok(fsMod.updateDoc(cfg('viejo', 'daily_routine'), { today: { date: '2026-12-11', checks: {}, debt: {} }, history: [{ date: '2026-12-10', completed: 1, total: 1 }] }), 'el reinicio del día también');
  await no(fsMod.updateDoc(cfg('colab', 'daily_routine'), { tasks: [] }), 'cambiar sus tareas, no');
  await no(fsMod.updateDoc(cfg('colab', 'daily_routine'), { 'config.carryOver': true }), 'ni el arrastre');
  await ok(fsMod.updateDoc(cfg('coord', 'daily_routine'), { tasks: [] }), 'coordinador edita la rutina');
  await ok(fsMod.updateDoc(cfg('colab', 'display_settings', 'wsP'), { previewFields: { client: false } }), 'su tablero personal lo configura cualquiera');
  await no(fsMod.deleteDoc(cfg('colab', 'kanban_columns')), 'colaborador no borra la configuración');
  // Fichas de cliente.
  const ficha = (uid) => ref(as(uid), 'frame_clients', 'cR');
  await no(fsMod.updateDoc(ficha('colab'), { name: 'Otro nombre' }), 'colaborador no edita fichas');
  await no(fsMod.setDoc(ref(as('colab'), 'frame_clients', 'cN'), { id: 'cN', name: 'Nuevo', workspaceId: 'wsR' }), 'ni las crea');
  await no(fsMod.deleteDoc(ficha('colab')), 'ni las borra');
  await ok(fsMod.updateDoc(ficha('coord'), { name: 'Cliente renombrado' }), 'coordinador edita');
  await ok(fsMod.setDoc(ref(as('coord'), 'frame_clients', 'cN'), { id: 'cN', name: 'Nuevo', workspaceId: 'wsR' }), 'y crea');
  await ok(fsMod.updateDoc(ficha('portalista'), { portalToken: 'p'.repeat(48), portalPublished: true }), 'con «Portal» se publica el portal');
  await no(fsMod.updateDoc(ficha('portalista'), { name: 'Otro' }), 'pero no se edita la ficha');
  // Tableros de equipo e invitaciones.
  await no(fsMod.setDoc(ref(as('colab'), 'frame_workspaces', 'wsN'), { name: 'Nuevo', kind: 'team', ownerId: 'colab', memberIds: ['colab'] }), 'colaborador no crea tableros de equipo');
  await ok(fsMod.setDoc(ref(as('colab'), 'frame_workspaces', 'wsP2'), { name: 'Mío', kind: 'personal', ownerId: 'colab', memberIds: ['colab'] }), 'el personal sí');
  await ok(fsMod.setDoc(ref(as('coord'), 'frame_workspaces', 'wsN2'), { name: 'Equipo nuevo', kind: 'team', ownerId: 'coord', memberIds: ['coord'] }), 'coordinador crea uno de equipo');
  const invitar = (uid, ws) => fsMod.setDoc(ref(as(uid), 'frame_invites', `${ws}__nueva@demo.test`), { workspaceId: ws, email: 'nueva@demo.test', workspaceName: 'X' });
  await no(invitar('colab', 'wsC'), 'sin «Tableros e invitaciones» no invita, ni a su propio tablero');
  await ok(invitar('coord', 'wsR'), 'coordinador invita');
});

test('rangos: el rango y los permisos los pone sólo el Dueño', { skip }, async () => {
  await sembrarRangos();
  const yo = ref(as('colab'), 'frame_users', 'colab');
  await ok(fsMod.updateDoc(yo, { name: 'Colaboradora Ana' }), 'cada uno edita sus datos');
  await no(fsMod.updateDoc(yo, { 'permisos.borrarTareas': true }), 'nadie se da permisos');
  await no(fsMod.updateDoc(yo, { rango: 'coordinador' }), 'ni se cambia el rango');
  await no(fsMod.updateDoc(yo, { permisos: fsMod.deleteField() }), 'ni se borra la copia para volver a la tabla inicial');
  await no(fsMod.updateDoc(ref(as('viejo'), 'frame_users', 'viejo'), { permisos: COORD }), 'una cuenta sin copia tampoco se la inventa');
  await no(fsMod.setDoc(ref(as('nuevo'), 'frame_users', 'nuevo'), { status: 'pending', name: 'Nuevo', rango: 'coordinador' }), 'el alta no trae rango');
  await ok(fsMod.setDoc(ref(as('nuevo'), 'frame_users', 'nuevo'), { status: 'pending', name: 'Nuevo' }), 'el alta normal sigue igual');
  await ok(fsMod.updateDoc(ref(as('adm'), 'frame_users', 'colab'), { rango: 'coordinador', permisos: COORD }), 'el Dueño cambia el rango');
  const tabla = { comercial: PERM(['crearTareas', 'clientes', 'portal', 'ventas', 'resultados', 'metricas']), coordinador: COORD, colaborador: COLAB };
  const rangos = (uid) => ref(as(uid), 'loopa_config', 'rangos');
  await ok(fsMod.setDoc(rangos('adm'), { tabla, updatedAt: fsMod.serverTimestamp(), updatedBy: 'adm' }), 'el Dueño guarda la tabla');
  await no(fsMod.setDoc(rangos('adm'), { tabla, extra: 1, updatedAt: fsMod.serverTimestamp(), updatedBy: 'adm' }), 'tabla: forma cerrada');
  await no(fsMod.setDoc(rangos('adm'), { tabla: { ...tabla, dueno: COORD }, updatedAt: fsMod.serverTimestamp(), updatedBy: 'adm' }), 'el Dueño no va en la tabla');
  await no(fsMod.setDoc(rangos('adm'), { tabla, updatedAt: fsMod.serverTimestamp(), updatedBy: 'otro' }), 'firma como otro');
  await no(fsMod.getDoc(rangos('coord')), 'sólo el Dueño la lee');
  await no(fsMod.setDoc(rangos('coord'), { tabla, updatedAt: fsMod.serverTimestamp(), updatedBy: 'coord' }), 'y la escribe');
});

test('rangos: gastos y resultados piden su permiso, además de ser del equipo comercial', { skip }, async () => {
  await sembrarRangos();
  const g = (uid) => ref(as(uid), 'loopa_expenses', 'GV-1');
  await ok(fsMod.getDoc(g('vend')), 'lee gastos (se leen junto con la configuración comercial)');
  await no(fsMod.updateDoc(g('vend'), { monto: 600 }), 'sin «Gastos» no los cambia');
  await no(fsMod.deleteDoc(g('vend')), 'ni los borra');
  await ok(fsMod.updateDoc(g('vend2'), { monto: 600 }), 'con «Gastos» sí');
  const r = (uid) => ref(as(uid), 'loopa_results', 'c1_2026-10');
  const mes = (uid) => ({ id: 'c1_2026-10', clientId: 'c1', mes: '2026-10', redes: { meta_ads: { inversion: 300 } }, updatedAt: fsMod.serverTimestamp(), updatedBy: uid });
  await ok(fsMod.setDoc(r('vend'), mes('vend')), 'con «Resultados» carga un mes');
  await ok(fsMod.getDoc(r('vend')), 'y lo ve');
  await no(fsMod.getDoc(r('vend2')), 'sin «Resultados» no los ve');
  await no(fsMod.setDoc(r('vend2'), mes('vend2')), 'ni los carga');
  await no(fsMod.getDoc(r('coord')), 'ni quien no es del equipo comercial');
});

test('puntos (ADR-0005): el saldo lo ven quien vende o gasta puntos y lo escribe sólo el servidor; la tarjeta por puntos se trabaja pero no se borra', { skip }, async () => {
  await sembrarRangos();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await fsMod.setDoc(fsMod.doc(db, 'loopa_points', 'cR'), { clientId: 'cR', saldo: 100, lotes: [], version: 1 });
    await fsMod.setDoc(fsMod.doc(db, 'loopa_point_moves', 'm1'), { id: 'm1', clientId: 'cR', tipo: 'compra', puntos: 100, saldo: 100 });
    await fsMod.setDoc(fsMod.doc(db, 'frame_projects', 'tPts'), { ...MANUAL_TASK, id: 'tPts', workspaceId: 'wsR', workspaceIds: ['wsR'], viewerIds: EQUIPO_R, equipoCliente: { todos: true },
      modalidad: { tipo: 'puntos', pedidoId: 'p1', puntos: 20 } });
  });
  await ok(fsMod.getDoc(ref(as('coord'), 'loopa_points', 'cR')), 'quien gasta puntos ve el saldo');
  await ok(fsMod.getDoc(ref(as('u1'), 'loopa_points', 'cR')), 'el equipo comercial también');
  await no(fsMod.getDoc(ref(as('colab'), 'loopa_points', 'cR')), 'la colaboradora no');
  await ok(fsMod.getDocs(fsMod.query(fsMod.collection(as('coord'), 'loopa_point_moves'), fsMod.where('clientId', '==', 'cR'))), 'los movimientos');
  await no(fsMod.getDocs(fsMod.query(fsMod.collection(as('colab'), 'loopa_point_moves'), fsMod.where('clientId', '==', 'cR'))), 'la colaboradora no ve movimientos');
  await no(fsMod.getDoc(ref(as('coord'), 'loopa_services', 'SRV-1')), 'el catálogo trae precios: lo pide al servidor (sólo nombres y puntos)');
  await no(fsMod.setDoc(ref(as('coord'), 'loopa_points', 'cR'), { clientId: 'cR', saldo: 999 }), 'nadie escribe el saldo desde la app');
  await no(fsMod.setDoc(ref(as('adm'), 'loopa_point_moves', 'm2'), { id: 'm2', clientId: 'cR', tipo: 'ajuste', puntos: 5 }), 'ni el Dueño: va por el servidor');
  await no(fsMod.setDoc(ref(as('adm'), 'loopa_point_orders', 'o1'), { id: 'o1', clientId: 'cR' }), 'los pedidos tampoco');
  const t = (uid) => ref(as(uid), 'frame_projects', 'tPts');
  await ok(fsMod.updateDoc(t('colab'), { status: 'producing', checklist: [{ id: 'k1', text: 'Grabar', done: true }] }), 'se trabaja como cualquier tarjeta');
  await no(fsMod.updateDoc(t('coord'), { 'modalidad.puntos': 1 }), 'la modalidad no se toca');
  await no(fsMod.updateDoc(t('coord'), { modalidad: fsMod.deleteField() }), 'ni se quita');
  await no(fsMod.deleteDoc(t('coord')), 'con «Borrar tarjetas» igual no se borra');
  await ok(fsMod.updateDoc(t('coord'), { status: 'archived' }), 'se archiva');
});

test('compras web: las lee el equipo comercial y las escribe sólo el servidor', { skip }, async () => {
  await sembrarRangos();
  await env.withSecurityRulesDisabled(async (ctx) => {
    await fsMod.setDoc(fsMod.doc(ctx.firestore(), 'loopa_web_compras', 'w1'), { id: 'w1', estado: 'nueva', nombre: 'Ana', telefono: '99991234' });
    await fsMod.setDoc(fsMod.doc(ctx.firestore(), 'loopa_web_limites', '2026-12-15'), { total: 1, ips: {} });
  });
  await ok(fsMod.getDocs(fsMod.query(fsMod.collection(as('u1'), 'loopa_web_compras'), fsMod.where('estado', '==', 'nueva'))), 'el equipo comercial ve las nuevas');
  await no(fsMod.getDoc(ref(as('coord'), 'loopa_web_compras', 'w1')), 'quien no es comercial no');
  await no(fsMod.getDoc(ref(as(null), 'loopa_web_compras', 'w1')), 'ni la web sin sesión: los datos del visitante no se leen de vuelta');
  await no(fsMod.setDoc(ref(as(null), 'loopa_web_compras', 'w2'), { id: 'w2', estado: 'nueva' }), 'la página no escribe directo: va por loopaWebCompra');
  await no(fsMod.updateDoc(ref(as('u1'), 'loopa_web_compras', 'w1'), { estado: 'contactada' }), 'marcarla también va por el servidor');
  await no(fsMod.getDoc(ref(as('adm'), 'loopa_web_limites', '2026-12-15')), 'los topes no los lee nadie');
});

// ── Clientes por equipo (2026-12-14) ──────────────────────────────
// Estar en el tablero ya no alcanza: cada uno ve los clientes de cuyo equipo
// forma parte, salvo quien tiene «Ver todos los clientes».
async function sembrarEquipos() {
  await sembrarRangos();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const put = (c, id, d) => fsMod.setDoc(fsMod.doc(db, c, id), d);
    await put('frame_users', 'colab2', { status: 'active', name: 'Colaborador 2', rango: 'colaborador', permisos: COLAB });
    await put('frame_users', 'colabCli', { status: 'active', name: 'Colaborador con fichas', rango: 'colaborador', permisos: PERM(['crearTareas', 'clientes']) });
    const miembros = ['coord', 'colab', 'colab2', 'colabCli'];
    await put('frame_workspaces', 'wsE', { name: 'Producción', kind: 'team', ownerId: 'coord', memberIds: miembros });
    await put('frame_clients', 'cA', { id: 'cA', name: 'Café Aurora', workspaceId: 'wsE', equipo: { colab: true } });
    await put('frame_clients', 'cB', { id: 'cB', name: 'Ferretería Sol', workspaceId: 'wsE', equipo: { colab2: true } });
    const base = { ...MANUAL_TASK, workspaceId: 'wsE', workspaceIds: ['wsE'], viewerIds: miembros };
    await put('frame_projects', 'tA', { ...base, id: 'tA', client: 'Café Aurora', clientId: 'cA', equipoCliente: { colab: true } });
    await put('frame_projects', 'tB', { ...base, id: 'tB', client: 'Ferretería Sol', clientId: 'cB', equipoCliente: { colab2: true } });
    await put('frame_projects', 'tI', { ...base, id: 'tI', client: 'Interno', equipoCliente: { todos: true } });
    // Todavía sin la copia del equipo (la completa la app de quien ve todo).
    await put('frame_projects', 'tN', { ...base, id: 'tN', client: 'Café Aurora', clientId: 'cA' });
    await put('frame_projects/tB/comments', 'k1', { id: 'k1', userId: 'colab2', text: 'Listo', at: '2026-12-14' });
    await put('frame_trash', 'tX', { ...base, id: 'tX', client: 'Ferretería Sol', clientId: 'cB', deletedAt: '2026-12-13T10:00:00.000Z' });
  });
}
const enE = (db, ...filtros) => fsMod.getDocs(fsMod.query(fsMod.collection(db, 'frame_projects'), fsMod.where('workspaceId', '==', 'wsE'), ...filtros));
const ids = (snap) => snap.docs.map(d => d.id).sort();

test('clientes por equipo: cada uno ve las tarjetas de sus clientes y las sin cliente', { skip }, async () => {
  await sembrarEquipos();
  const t = (uid, id) => ref(as(uid), 'frame_projects', id);
  await ok(fsMod.getDoc(t('colab', 'tA')), 'colab ve la tarjeta de su cliente');
  await no(fsMod.getDoc(t('colab', 'tB')), 'no la de otro cliente');
  await ok(fsMod.getDoc(t('colab', 'tI')), 'sí la que no es de un cliente');
  await no(fsMod.getDoc(t('colab', 'tN')), 'una sin la copia del equipo, todavía no');
  await ok(fsMod.getDoc(t('coord', 'tB')), 'quien ve todos, ve todas');
  await ok(fsMod.getDoc(t('coord', 'tN')), 'también las sin copia');
  // Consultas: las de la app según quién es.
  await no(enE(as('colab')), 'colab no puede pedir el tablero entero');
  await ok(enE(as('colab'), fsMod.where('equipoCliente.colab', '==', true)), 'pide las de sus clientes');
  assert.deepEqual(ids(await enE(as('colab'), fsMod.where('equipoCliente.colab', '==', true))), ['tA']);
  assert.deepEqual(ids(await enE(as('colab'), fsMod.where('equipoCliente.todos', '==', true))), ['tI']);
  await no(enE(as('colab'), fsMod.where('equipoCliente.colab2', '==', true)), 'ni las del equipo de otro');
  assert.deepEqual(ids(await enE(as('coord'))), ['tA', 'tB', 'tI', 'tN']);
  // La bandeja: varios tableros a la vez.
  await ok(fsMod.getDocs(fsMod.query(fsMod.collection(as('colab'), 'frame_projects'), fsMod.where('workspaceId', 'in', ['wsE', 'wsC']), fsMod.where('equipoCliente.colab', '==', true))), 'la bandeja con varios tableros');
  // Lo de adentro de la tarjeta sigue a la tarjeta.
  await no(fsMod.getDocs(fsMod.collection(as('colab'), 'frame_projects/tB/comments')), 'colab no lee comentarios de otro cliente');
  await ok(fsMod.getDocs(fsMod.collection(as('colab2'), 'frame_projects/tB/comments')), 'colab2 sí');
});

test('clientes por equipo: fichas, papelera y escribir', { skip }, async () => {
  await sembrarEquipos();
  const fichas = (uid, ...f) => fsMod.getDocs(fsMod.query(fsMod.collection(as(uid), 'frame_clients'), fsMod.where('workspaceId', '==', 'wsE'), ...f));
  await ok(fsMod.getDoc(ref(as('colab'), 'frame_clients', 'cA')), 'colab ve la ficha de su cliente');
  await no(fsMod.getDoc(ref(as('colab'), 'frame_clients', 'cB')), 'no la de otro');
  await no(fichas('colab'), 'ni pide todas');
  assert.deepEqual(ids(await fichas('colab', fsMod.where('equipo.colab', '==', true))), ['cA']);
  assert.deepEqual(ids(await fichas('coord')), ['cA', 'cB']);
  // Papelera: mezcla clientes, es de quien ve todos.
  const papelera = (uid) => fsMod.getDocs(fsMod.query(fsMod.collection(as(uid), 'frame_trash'), fsMod.where('workspaceId', '==', 'wsE')));
  await no(papelera('colab'), 'colab no lee la papelera');
  await ok(papelera('coord'), 'coord sí');
  // Trabajar: sólo lo que uno ve.
  const t = (uid, id) => ref(as(uid), 'frame_projects', id);
  await ok(fsMod.updateDoc(t('colab', 'tA'), { status: 'producing' }), 'colab trabaja la de su cliente');
  await no(fsMod.updateDoc(t('colab', 'tB'), { status: 'producing' }), 'no la de otro');
  await no(fsMod.updateDoc(t('colab', 'tA'), { equipoCliente: { colab: true, colab2: true } }), 'la copia del equipo no se inventa');
  await no(fsMod.updateDoc(t('colab', 'tA'), { equipoCliente: { todos: true } }), 'ni se abre');
  // Crear: para un cliente que uno ve, con la copia correcta.
  const nueva = (id, extra) => ({ ...MANUAL_TASK, id, workspaceId: 'wsE', workspaceIds: ['wsE'], viewerIds: ['coord', 'colab', 'colab2', 'colabCli'], ...extra });
  await ok(fsMod.setDoc(t('colab', 'n1'), nueva('n1', { client: 'Café Aurora', clientId: 'cA', equipoCliente: { colab: true } })), 'para su cliente');
  await ok(fsMod.setDoc(t('colab', 'n2'), nueva('n2', { client: 'Interno', equipoCliente: { todos: true } })), 'sin cliente');
  await no(fsMod.setDoc(t('colab', 'n3'), nueva('n3', { client: 'Ferretería Sol', clientId: 'cB', equipoCliente: { colab2: true } })), 'no para otro cliente');
  await no(fsMod.setDoc(t('colab', 'n4'), nueva('n4', { client: 'Café Aurora', clientId: 'cA', equipoCliente: { colab: true, colab2: true } })), 'ni con una copia inventada');
  await no(fsMod.setDoc(t('colab', 'n5'), nueva('n5', { client: 'Interno' })), 'sin la copia no la vería: se rechaza');
  await ok(fsMod.setDoc(t('coord', 'n6'), nueva('n6', { client: 'Interno' })), 'quien ve todos crea como antes');
  // Cambiar el equipo de un cliente y sus tarjetas, en un lote.
  const db = as('coord');
  const lote = fsMod.writeBatch(db);
  lote.update(fsMod.doc(db, 'frame_clients', 'cA'), { equipo: { colab: true, colab2: true } });
  lote.update(fsMod.doc(db, 'frame_projects', 'tA'), { equipoCliente: { colab: true, colab2: true } });
  lote.update(fsMod.doc(db, 'frame_projects', 'tN'), { equipoCliente: { colab: true, colab2: true } });
  await ok(lote.commit(), 'el equipo y sus tarjetas, juntos');
  await ok(fsMod.getDoc(t('colab2', 'tA')), 'colab2 ya la ve');
  await ok(fsMod.getDoc(t('colab', 'tN')), 'y la que no tenía copia, también');
  await no(fsMod.updateDoc(t('coord', 'tB'), { equipoCliente: { coord: true } }), 'ni quien ve todos pone una copia distinta');
  // Fichas: el equipo no lleva la clave reservada; quien no ve todos se incluye.
  await no(fsMod.updateDoc(ref(as('coord'), 'frame_clients', 'cB'), { equipo: { todos: true } }), '«todos» no es un uid');
  await ok(fsMod.setDoc(ref(as('colabCli'), 'frame_clients', 'cC'), { id: 'cC', name: 'Nuevo', workspaceId: 'wsE', equipo: { colabCli: true } }), 'crea una ficha y queda en su equipo');
  await no(fsMod.setDoc(ref(as('colabCli'), 'frame_clients', 'cD'), { id: 'cD', name: 'Otro', workspaceId: 'wsE' }), 'una que no vería, no');
  await no(fsMod.updateDoc(ref(as('colabCli'), 'frame_clients', 'cB'), { equipo: { colab2: true, colabCli: true } }), 'no se suma a un cliente que no ve');
});
