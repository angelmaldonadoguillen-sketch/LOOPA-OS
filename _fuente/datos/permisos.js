// ═══════════════════════════════════════════════════════════════
// Axioma · rangos y permisos por usuario (2026-12-10)
//
// Cada persona tiene un RANGO (Dueño, Comercial, Coordinador, Colaborador).
// Qué puede hacer cada rango lo dice una tabla que el Dueño ajusta en
// Sistema › Usuarios. Ángel (2026-12-10): «todos tienen que poder llenar los
// checklist, trabajar en los tableros, poner en producción, entregar… excepto
// borrar tarjetas». Por eso trabajar las tarjetas no es un permiso: lo hace
// todo el que está en el tablero. Los permisos son lo que va más allá.
//
// Dónde se guarda:
//   loopa_config/rangos      { tabla: { comercial: {permiso: bool}, … } }
//                            la tabla; sólo la lee y la escribe el Dueño.
//   frame_users/{uid}        rango + permisos (copia de la fila de su rango)
//                            cada uno lee el suyo; así nadie más necesita
//                            leer la tabla.
//   loopa_config/access      commercialUids: quién tiene acceso a ventas.
//                            Lo exigen las reglas y el servidor desde antes;
//                            se recalcula con el permiso «ventas».
//
// El Dueño es el admin de plataforma (platformAdmin): siempre tiene todo y su
// columna no se edita.
//
// Puro: sin DOM ni Firebase (salvo el pequeño almacén del final, que usa React
// si existe). Se prueba con Node (integracion/test/permisos.test.cjs).
// ═══════════════════════════════════════════════════════════════

const LoopaPermisos = (function () {
  const RANGOS = [
    { id: 'dueno', label: 'Dueño', desc: 'Todo, incluidos los usuarios y sus permisos.' },
    { id: 'comercial', label: 'Comercial', desc: 'Vende y sigue a los clientes.' },
    { id: 'coordinador', label: 'Coordinador', desc: 'Organiza la producción y el equipo.' },
    { id: 'colaborador', label: 'Colaborador', desc: 'Trabaja las tarjetas de sus tableros.' },
  ];
  const RANGOS_EDITABLES = ['comercial', 'coordinador', 'colaborador'];
  const RANGO_POR_DEFECTO = 'colaborador';

  // Lo que todos pueden, sin permiso: no se apaga.
  const BASE = 'Todos ven sus tableros y trabajan las tarjetas: checklist, estado, producción, entrega, muro y comentarios.';

  // `requiere`: sólo tiene efecto si el rango también tiene ese permiso.
  const PERMISOS = [
    { id: 'crearTareas', grupo: 'produccion', label: 'Crear tareas', desc: 'Tareas nuevas en sus tableros, también duplicando.' },
    { id: 'borrarTareas', grupo: 'produccion', label: 'Borrar tarjetas', desc: 'Mandarlas a la papelera, restaurarlas y vaciarla.' },
    { id: 'configTablero', grupo: 'produccion', label: 'Configurar el tablero', desc: 'Columnas, tipos de tarjeta, campos visibles y rutina.' },
    { id: 'clientes', grupo: 'produccion', label: 'Editar clientes', desc: 'Crear, cambiar y borrar fichas de clientes.' },
    { id: 'portal', grupo: 'produccion', label: 'Portal del cliente', desc: 'Crear y quitar el enlace que ve el cliente.' },
    // Sistema de puntos (ADR-0005): pedir con el saldo del cliente desde el tablero.
    { id: 'puntos', grupo: 'produccion', label: 'Gastar puntos', desc: 'Pedir ítems y combos con los puntos del cliente y devolverlos.' },
    { id: 'tableros', grupo: 'produccion', label: 'Tableros e invitaciones', desc: 'Crear tableros e invitar o quitar gente.' },
    { id: 'ventas', grupo: 'comercial', label: 'Ventas', desc: 'Nueva venta, Ventas, cobros y saldos de clientes.' },
    { id: 'productos', grupo: 'comercial', label: 'Productos y precios', desc: 'Crear y cambiar productos del catálogo.', requiere: 'ventas' },
    { id: 'resultados', grupo: 'comercial', label: 'Resultados de clientes', desc: 'Pauta y redes de cada cliente.', requiere: 'ventas' },
    { id: 'metricas', grupo: 'comercial', label: 'Métricas con montos', desc: 'Venta, cobrado y ganancia del período.', requiere: 'ventas' },
    { id: 'gastos', grupo: 'comercial', label: 'Gastos', desc: 'Gastos fijos y variables del estudio.', requiere: 'ventas' },
    { id: 'configComercial', grupo: 'comercial', label: 'Configuración comercial', desc: 'Formas de pago, categorías, canales y moneda.', requiere: 'ventas' },
  ];
  const GRUPOS = [
    { id: 'produccion', label: 'Producción' },
    { id: 'comercial', label: 'Comercial' },
  ];
  const IDS = PERMISOS.map(p => p.id);

  const fila = (ids) => Object.fromEntries(IDS.map(id => [id, ids.includes(id)]));
  const TABLA_INICIAL = {
    comercial: fila(['crearTareas', 'clientes', 'portal', 'puntos', 'ventas', 'resultados', 'metricas']),
    coordinador: fila(['crearTareas', 'borrarTareas', 'configTablero', 'clientes', 'portal', 'puntos', 'tableros']),
    colaborador: fila(['crearTareas']),
  };
  const TODOS = fila(IDS);
  const NINGUNO = fila([]);

  const esRango = (r) => RANGOS.some(x => x.id === r);

  // Sólo los permisos conocidos, siempre booleanos; uno con `requiere` sin su
  // base queda apagado (así nadie ve Gastos sin tener acceso a ventas).
  function normalizarFila(f) {
    const src = f && typeof f === 'object' ? f : {};
    const out = Object.fromEntries(IDS.map(id => [id, src[id] === true]));
    for (const p of PERMISOS) if (p.requiere && !out[p.requiere]) out[p.id] = false;
    return out;
  }

  // La tabla guardada, completa: un rango o permiso que falta toma el valor
  // inicial; uno que sobra se descarta.
  function normalizarTabla(t) {
    const src = t && typeof t === 'object' ? t : {};
    return Object.fromEntries(RANGOS_EDITABLES.map(r => [r, normalizarFila(src[r] && typeof src[r] === 'object' ? { ...TABLA_INICIAL[r], ...src[r] } : TABLA_INICIAL[r])]));
  }

  // El rango de un perfil (frame_users). El admin de plataforma es el Dueño.
  function rangoDe(perfil) {
    if (!perfil) return null;
    if (perfil.platformAdmin === true) return 'dueno';
    return RANGOS_EDITABLES.includes(perfil.rango) ? perfil.rango : RANGO_POR_DEFECTO;
  }

  // Lo que puede una persona: su copia guardada; si no tiene (cuenta de
  // antes de los rangos), lo de su rango según la tabla, o la inicial.
  function resolver(perfil, tabla) {
    const rango = rangoDe(perfil);
    if (!rango) return { rango: null, esDueno: false, permisos: { ...NINGUNO } };
    if (rango === 'dueno') return { rango, esDueno: true, permisos: { ...TODOS } };
    const guardados = perfil.permisos && typeof perfil.permisos === 'object' ? perfil.permisos : null;
    const permisos = guardados ? normalizarFila(guardados) : normalizarTabla(tabla)[rango];
    return { rango, esDueno: false, permisos };
  }

  // Quién va en loopa_config/access.commercialUids: los Dueños y quien tenga
  // «ventas», sólo cuentas activas. Ordenado y sin repetidos (comparar fácil).
  function comercialesDe(usuarios, tabla) {
    const t = normalizarTabla(tabla);
    const uids = (usuarios || [])
      .filter(u => u && u.id && u.status === 'active')
      .filter(u => { const r = rangoDe(u); return r === 'dueno' || !!(t[r] && t[r].ventas); })
      .map(u => u.id);
    return [...new Set(uids)].sort();
  }

  // Qué hay que escribir para que cada perfil activo refleje la tabla: sólo
  // los que cambian. Devuelve [{ id, rango, permisos }].
  function perfilesAActualizar(usuarios, tabla) {
    const t = normalizarTabla(tabla);
    const out = [];
    for (const u of usuarios || []) {
      if (!u || !u.id || u.platformAdmin === true) continue;
      const rango = rangoDe(u);
      const permisos = t[rango];
      const actual = u.permisos && typeof u.permisos === 'object' ? normalizarFila(u.permisos) : null;
      const igual = u.rango === rango && actual && IDS.every(id => actual[id] === permisos[id]);
      if (!igual) out.push({ id: u.id, rango, permisos });
    }
    return out;
  }

  function mismaLista(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const x = [...a].sort(), y = [...b].sort();
    return x.every((v, i) => v === y[i]);
  }

  // ── Almacén de la sesión ───────────────────────────────────────
  // El perfil propio lo escucha app.jsx; Producción (otro ámbito) y LOOPA
  // leen lo mismo de acá. Hasta que llega el perfil, nada destructivo.
  let actual = { listo: false, rango: null, esDueno: false, permisos: { ...NINGUNO } };
  const subs = new Set();
  function fijar(perfil) {
    actual = { listo: true, ...resolver(perfil, null) };
    subs.forEach(f => { try { f(); } catch (e) { /* un suscriptor roto no frena al resto */ } });
  }
  function limpiar() {
    actual = { listo: false, rango: null, esDueno: false, permisos: { ...NINGUNO } };
    subs.forEach(f => { try { f(); } catch (e) { /* ídem */ } });
  }
  const estado = () => actual;
  const puede = (id) => actual.esDueno || actual.permisos[id] === true;
  function suscribir(f) { subs.add(f); return () => subs.delete(f); }
  function usePermisos() {
    const [, forzar] = React.useReducer(x => x + 1, 0);
    React.useEffect(() => suscribir(forzar), []);
    return { ...actual, puede: (id) => actual.esDueno || actual.permisos[id] === true };
  }

  return {
    RANGOS, RANGOS_EDITABLES, RANGO_POR_DEFECTO, BASE, PERMISOS, GRUPOS, IDS, TABLA_INICIAL,
    esRango, normalizarFila, normalizarTabla, rangoDe, resolver, comercialesDe, perfilesAActualizar, mismaLista,
    fijar, limpiar, estado, puede, suscribir, usePermisos,
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LoopaPermisos;
