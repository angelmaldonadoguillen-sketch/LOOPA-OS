'use strict';
// Ajustes del agente. Viven en loopa_config/agente_content; lo que falte
// toma estos valores. Nace APAGADO: sin `activo: true` no escribe nada.
const POR_DEFECTO = {
  activo: false,
  // false = sólo arma el reporte (loopa_agente_reportes) sin comentar ni avisar.
  comentar: true,
  // Tableros que vigila. Vacío = todos los tableros con miembros.
  workspaceIds: [],
  // Columnas que cuentan como terminado (ids de kanban_columns). Vacío =
  // la última columna de cada tablero. 'archived' siempre cuenta.
  columnasTerminadas: [],
  // Quién firma.
  botUid: 'agente-content-manager',
  nombre: 'Content Manager (agente)',
  // Reglas, en días hábiles.
  diasPorVencer: 2,          // aviso cuando faltan 2 días hábiles o menos
  diasSinMovimiento: 3,      // tarjeta en curso sin actividad
  diasPersonaInactiva: 2,    // persona con trabajo abierto sin actividad en el sistema
  horasClienteSinRespuesta: 24,
  // Cada cuántos días hábiles se repite un mismo recordatorio en la tarjeta.
  repetir: { vencida: 1, sinResponsable: 2, sinMovimiento: 3 },
  // Quién recibe el resumen diario y los escalamientos (uids). Vacío = los
  // platformAdmin activos que sean miembros de los tableros vigilados.
  supervisores: [],
  feriados: [],              // ['2026-12-25', …]
  maxComentariosPorPasada: 60,
  // Responsables por tipo de trabajo. Apagado hasta que se ponga true.
  // reglas: [{ grupo: 'diseno' | 'video', uids: [...] }]. modo: 'agregar'
  // (suma a los que falten, deja a los demás) o 'reemplazar'.
  responsablesPorTipo: { activo: false, modo: 'agregar', reglas: [], grupos: null },
};

function ajustes(doc) {
  const d = doc && typeof doc === 'object' ? doc : {};
  const a = { ...POR_DEFECTO, ...d, repetir: { ...POR_DEFECTO.repetir, ...(d.repetir || {}) } };
  a.activo = d.activo === true;
  a.comentar = d.comentar !== false;
  const r = d.responsablesPorTipo && typeof d.responsablesPorTipo === 'object' ? d.responsablesPorTipo : {};
  a.responsablesPorTipo = {
    activo: r.activo === true,
    modo: r.modo === 'reemplazar' ? 'reemplazar' : 'agregar',
    reglas: Array.isArray(r.reglas) ? r.reglas.filter(x => x && typeof x.grupo === 'string' && Array.isArray(x.uids)) : [],
    grupos: Array.isArray(r.grupos) ? r.grupos : null,
  };
  for (const k of ['workspaceIds', 'columnasTerminadas', 'supervisores', 'feriados']) if (!Array.isArray(a[k])) a[k] = [];
  return a;
}
module.exports = { POR_DEFECTO, ajustes };
