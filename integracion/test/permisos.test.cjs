'use strict';
// Rangos y permisos por usuario (2026-12-10): tabla, perfil de cada uno y
// quién tiene acceso a ventas.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../_fuente/datos/permisos.js');

test('el Dueño (admin de plataforma) puede todo, aunque su copia diga otra cosa', () => {
  const r = P.resolver({ platformAdmin: true, rango: 'colaborador', permisos: { borrarTareas: false } }, null);
  assert.equal(r.rango, 'dueno');
  assert.equal(r.esDueno, true);
  assert.ok(P.IDS.every(id => r.permisos[id] === true));
});

test('cuenta sin rango: colaborador con la tabla inicial (trabaja, crea, no borra)', () => {
  const r = P.resolver({ status: 'active' }, null);
  assert.equal(r.rango, 'colaborador');
  assert.equal(r.permisos.crearTareas, true);
  assert.equal(r.permisos.borrarTareas, false);
  assert.equal(r.permisos.ventas, false);
  assert.equal(r.permisos.configTablero, false);
});

test('la copia guardada en el perfil manda sobre la tabla', () => {
  const r = P.resolver({ rango: 'colaborador', permisos: { borrarTareas: true } }, null);
  assert.equal(r.permisos.borrarTareas, true);
  assert.equal(r.permisos.crearTareas, false, 'lo que no está en la copia, no se tiene');
});

test('lo comercial sin «ventas» queda apagado, aunque venga prendido', () => {
  const f = P.normalizarFila({ ventas: false, gastos: true, metricas: true, borrarTareas: true, inventado: true });
  assert.equal(f.gastos, false);
  assert.equal(f.metricas, false);
  assert.equal(f.borrarTareas, true);
  assert.equal('inventado' in f, false);
  assert.equal(P.normalizarFila({ ventas: true, gastos: true }).gastos, true);
});

test('normalizarTabla: completa lo que falta, descarta lo que sobra y nunca incluye al Dueño', () => {
  const t = P.normalizarTabla({ coordinador: { borrarTareas: false }, dueno: { ventas: false }, raro: {} });
  assert.deepEqual(Object.keys(t).sort(), ['colaborador', 'comercial', 'coordinador']);
  assert.equal(t.coordinador.borrarTareas, false);
  assert.equal(t.coordinador.configTablero, true, 'lo no guardado toma el valor inicial');
  assert.deepEqual(t.colaborador, P.TABLA_INICIAL.colaborador);
});

test('comercialesDe: Dueños y rangos con ventas, sólo cuentas activas, ordenado', () => {
  const usuarios = [
    { id: 'z', status: 'active', platformAdmin: true },
    { id: 'c', status: 'active', rango: 'comercial' },
    { id: 'b', status: 'active', rango: 'coordinador' },
    { id: 'a', status: 'active' },
    { id: 'p', status: 'pending', rango: 'comercial' },
    { id: 'r', status: 'rejected', rango: 'comercial' },
  ];
  assert.deepEqual(P.comercialesDe(usuarios, null), ['c', 'z']);
  const t = P.normalizarTabla({ coordinador: { ventas: true } });
  assert.deepEqual(P.comercialesDe(usuarios, t), ['b', 'c', 'z']);
});

test('perfilesAActualizar: sólo los que cambian, nunca el Dueño', () => {
  const t = P.normalizarTabla(null);
  const usuarios = [
    { id: 'z', platformAdmin: true },
    { id: 'a' },
    { id: 'b', rango: 'colaborador', permisos: { ...t.colaborador } },
    { id: 'c', rango: 'coordinador', permisos: { ...t.colaborador } },
  ];
  const c = P.perfilesAActualizar(usuarios, t);
  assert.deepEqual(c.map(x => x.id), ['a', 'c']);
  assert.equal(c[0].rango, 'colaborador');
  assert.deepEqual(c[1].permisos, t.coordinador);
});

test('rangoDe y mismaLista', () => {
  assert.equal(P.rangoDe(null), null);
  assert.equal(P.rangoDe({ rango: 'dueno' }), 'colaborador', 'Dueño sólo con platformAdmin');
  assert.equal(P.rangoDe({ rango: 'coordinador' }), 'coordinador');
  assert.equal(P.mismaLista(['b', 'a'], ['a', 'b']), true);
  assert.equal(P.mismaLista(['a'], ['a', 'b']), false);
  assert.equal(P.mismaLista(null, []), false);
});

test('almacén de la sesión: nada antes del perfil, después lo del rango', () => {
  P.limpiar();
  assert.equal(P.estado().listo, false);
  assert.equal(P.puede('crearTareas'), false);
  let avisos = 0;
  const off = P.suscribir(() => { avisos += 1; });
  P.fijar({ rango: 'coordinador', permisos: P.TABLA_INICIAL.coordinador });
  assert.equal(P.estado().listo, true);
  assert.equal(P.puede('borrarTareas'), true);
  assert.equal(P.puede('ventas'), false);
  P.fijar({ platformAdmin: true });
  assert.equal(P.puede('ventas'), true);
  off();
  P.limpiar();
  assert.equal(avisos, 2);
});

// Lo que pidió Ángel: todos trabajan las tarjetas (checklist, estado,
// producción, entrega), pero borrar tarjetas pide permiso. Estas marcas
// cuidan que un cambio en Producción no lo deshaga sin querer.
test('Producción: todos trabajan las tarjetas; borrar, crear y configurar dependen del rango', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const leer = (f) => fs.readFileSync(path.join(__dirname, '..', '..', '_fuente', f), 'utf8').replace(/\r\n/g, '\n');
  const est = leer('estudio/app.jsx');
  const cuerpo = (nombre) => {
    const i = est.indexOf(`  const ${nombre} = `);
    assert.ok(i > 0, `no está ${nombre}`);
    return est.slice(i, est.indexOf('\n  };\n', i));
  };
  assert.match(est, /const perm = LoopaPermisos\.usePermisos\(\);/);
  // Trabajar la tarjeta no pide permiso: ni la ficha ni el tablero.
  assert.doesNotMatch(cuerpo('handleUpdateProject'), /puede\(/);
  assert.match(est, /onUpdate=\{handleUpdateProject\}/);
  assert.match(est, /onUpdateProject=\{handleUpdateProject\}/);
  // Borrar: guarda en la acción y botones ocultos sin el permiso.
  assert.match(cuerpo('handleDeleteProject'), /^  const handleDeleteProject = async \(id\) => \{\n    if \(!puede\('borrarTareas', 'borrar tarjetas'\)\) return;/);
  assert.match(est, /onDelete=\{perm\.puede\('borrarTareas'\) && openProject\.workspaceId === wsId/);
  assert.equal((est.match(/onDeleteProject=\{perm\.puede\('borrarTareas'\) \? handleDeleteProject : undefined\}/g) || []).length, 3);
  for (const h of ['handleRestoreProject', 'handlePermanentDelete', 'handleRestoreAllTrash', 'handlePermanentDeleteAll']) {
    assert.match(cuerpo(h), /if \(!puede\('borrarTareas', 'usar la papelera'\)\) return;/, h);
  }
  assert.match(est, /if \(expired\.length > 0 && LoopaPermisos\.puede\('borrarTareas'\)\)/);
  // Crear y configurar.
  for (const h of ['handleCreateProject', 'handleQuickCreate', 'handleDuplicateProject']) {
    assert.match(cuerpo(h), /if \(!puede\('crearTareas', 'crear tareas'\)\) return;/, h);
  }
  for (const h of ['handleUpdateColumn', 'handleAddColumn', 'handleDeleteColumn', 'handleReorderColumns', 'handleCreateCustomType', 'handleUpdateCustomType', 'handleDeleteCustomType', 'handlePinView']) {
    assert.match(cuerpo(h), /if \(!puedeConfigurar\(\)\) return;/, h);
  }
  // El perfil de otro sólo lo edita el Dueño, y nunca se pisa el documento entero.
  const miembro = cuerpo('handleUpdateMember');
  assert.match(miembro, /LoopaPermisos\.estado\(\)\.esDueno/);
  assert.match(miembro, /\.update\(cambios\)/);
  assert.doesNotMatch(miembro, /\.set\(/);
  assert.match(est, /onDeleteMember=\{perm\.esDueno \? handleDeleteMember : undefined\}/);
  // Rutina: tildar es de todos; editarla, de quien configura.
  const rutina = leer('estudio/routine.jsx');
  assert.match(rutina, /const RoutineWidget = \(\{ workspaceId, enBarra = false, puedeEditar = true \}\) => \{/);
  assert.match(rutina, /\) : puedeEditar && \(\n\s*<button\n\s*onClick=\{\(\) => \{ setEditMode\(true\);/);
});

// ── Clientes por equipo (2026-12-14) ──────────────────────────────
test('«Ver todos los clientes»: Comercial y Coordinador sí, Colaborador no', () => {
  assert.ok(P.IDS.includes('todosClientes'));
  assert.equal(P.TABLA_INICIAL.comercial.todosClientes, true);
  assert.equal(P.TABLA_INICIAL.coordinador.todosClientes, true);
  assert.equal(P.TABLA_INICIAL.colaborador.todosClientes, false);
  // Una copia guardada de antes no lo trae: queda apagado hasta «Poner al día».
  const viejo = P.resolver({ rango: 'coordinador', permisos: { crearTareas: true } }, null);
  assert.equal(viejo.permisos.todosClientes, false);
  const pendientes = P.perfilesAActualizar([{ id: 'u1', status: 'active', rango: 'coordinador', permisos: { ...P.TABLA_INICIAL.coordinador, todosClientes: false } }], null);
  assert.deepEqual(pendientes.map(p => [p.id, p.permisos.todosClientes]), [['u1', true]]);
});

test('equipoDe y mismoEquipo: sólo uids en true, sin la clave reservada', () => {
  assert.deepEqual(P.equipoDe({ equipo: { b: true, a: true, x: false, todos: true } }), { a: true, b: true });
  assert.deepEqual(P.equipoDe({}), {});
  assert.equal(P.mismoEquipo({ a: true, b: true }, { b: true, a: true }), true);
  assert.equal(P.mismoEquipo({ a: true }, { a: true, b: true }), false);
  assert.equal(P.mismoEquipo({ a: true, b: false }, { a: true }), false);
  assert.equal(P.mismoEquipo(undefined, {}), false);
  assert.equal(P.mismoEquipo({}, {}), true);
});

test('equipoDeTarjeta: por clientId, por nombre en el tablero o abierta', () => {
  const fichas = [
    { id: 'c1', name: 'Café Aurora', workspaceId: 'ws1', equipo: { u1: true } },
    { id: 'c2', name: 'Ferretería Sol', workspaceId: 'ws1', equipo: { u2: true, u3: true } },
    { id: 'c3', name: 'Ferretería Sol', workspaceId: 'ws1', equipo: { u4: true } },
    { id: 'c4', name: 'Sin equipo', workspaceId: 'ws1' },
  ];
  const o = { wsId: 'ws1', completo: true };
  assert.deepEqual(P.equipoDeTarjeta({ clientId: 'c1', client: 'Otro', workspaceId: 'ws1' }, fichas, o), { u1: true });
  assert.deepEqual(P.equipoDeTarjeta({ client: 'Ferretería Sol', workspaceId: 'ws1' }, fichas, o), { u2: true, u3: true, u4: true });
  assert.deepEqual(P.equipoDeTarjeta({ client: 'Sin equipo', workspaceId: 'ws1' }, fichas, o), {});
  assert.deepEqual(P.equipoDeTarjeta({ client: ' café aurora ', workspaceId: 'ws1' }, fichas, o), { u1: true }, 'como la ficha: sin mayúsculas ni espacios');
  assert.deepEqual(P.equipoDeTarjeta({ client: 'Interno', workspaceId: 'ws1' }, fichas, o), { todos: true });
  assert.deepEqual(P.equipoDeTarjeta({ workspaceId: 'ws1' }, fichas, o), { todos: true });
  // Lo que no se puede saber no se toca.
  assert.equal(P.equipoDeTarjeta({ clientId: 'cX', workspaceId: 'ws1' }, fichas, o), null);
  assert.equal(P.equipoDeTarjeta({ client: 'Interno', workspaceId: 'ws1' }, fichas, { wsId: 'ws1', completo: false }), null);
  assert.equal(P.equipoDeTarjeta({ client: 'Café Aurora', workspaceId: 'ws2' }, fichas, o), null);
});

test('tarjetasAReconciliar: sólo las del tablero con la copia distinta', () => {
  const fichas = [{ id: 'c1', name: 'Café Aurora', workspaceId: 'ws1', equipo: { u1: true } }];
  const tarjetas = [
    { id: 't1', clientId: 'c1', workspaceId: 'ws1' },
    { id: 't2', clientId: 'c1', workspaceId: 'ws1', equipoCliente: { u1: true } },
    { id: 't3', client: 'Interno', workspaceId: 'ws1', equipoCliente: { u1: true } },
    { id: 't4', client: 'Café Aurora', workspaceId: 'ws2' },
  ];
  assert.deepEqual(P.tarjetasAReconciliar(tarjetas, fichas, 'ws1'), [
    { id: 't1', equipoCliente: { u1: true } },
    { id: 't3', equipoCliente: { todos: true } },
  ]);
});

test('veTarjeta y veFicha: como las reglas', () => {
  assert.equal(P.veTarjeta({ equipoCliente: { u1: true } }, 'u1', false), true);
  assert.equal(P.veTarjeta({ equipoCliente: { u1: true } }, 'u2', false), false);
  assert.equal(P.veTarjeta({ equipoCliente: { todos: true } }, 'u2', false), true);
  assert.equal(P.veTarjeta({}, 'u2', false), false);
  assert.equal(P.veTarjeta({}, 'u2', true), true);
  assert.equal(P.veFicha({ equipo: { u1: true } }, 'u1', false), true);
  assert.equal(P.veFicha({}, 'u1', false), false);
  assert.equal(P.veFicha({}, 'u1', true), true);
});
