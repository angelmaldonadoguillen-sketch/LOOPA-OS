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
