'use strict';
// ─────────────────────────────────────────────────────────────────
// Agente «content manager» del sistema de Axioma (LOOPA / FRAME).
//
// Una pasada: lee las tarjetas abiertas de los tableros vigilados, ve qué
// está vencido, por vencer, sin responsable, sin arrancar o quieto, y lo dice
// DENTRO del sistema: un comentario firmado por el agente en cada tarjeta
// (mencionando a los responsables), un aviso en la campanita de cada persona
// y un resumen diario a los supervisores. Deja todo en loopa_agente_reportes.
//
// No depende de Firebase: recibe una «fuente» (fuente-firestore.js en
// producción, una en memoria en las pruebas). Nace apagado: sin
// loopa_config/agente_content.activo == true no escribe nada.
// ─────────────────────────────────────────────────────────────────
const crypto = require('crypto');
const F = require('./fechas');
const { ajustes: leerAjustes } = require('./ajustes');
const { revisarTarjeta, toca } = require('./reglas');
const T = require('./textos');
const R = require('./responsables');

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const primerNombre = (u, uid) => String((u && (u.name || u.displayName)) || uid).trim().split(/\s+/)[0] || uid;

const terminada0 = (ws, card) => ws.terminadas.has(card.status);

async function revisar(fuente, { nowIso = new Date().toISOString(), simular = false, forzar = false } = {}) {
  const a = leerAjustes(await fuente.ajustes());
  if (!a.activo && !forzar) return { status: 'apagado' };
  const escribir = !simular && a.comentar;
  const hoy = F.hoyLocal(nowIso);
  const reporte = { id: `${hoy}-${nowIso.slice(11, 16).replace(':', '')}`, hoy, at: nowIso, simulado: !escribir, tarjetas: [], comentarios: 0, avisos: 0, errores: [] };
  if (!F.esHabil(hoy, a.feriados) && !forzar) return { status: 'dia-libre', hoy };

  // Tableros y columnas.
  const tableros = (await fuente.workspaces()).filter(w => !a.workspaceIds.length || a.workspaceIds.includes(w.id));
  const porWs = new Map(tableros.map(w => {
    const cols = Array.isArray(w.columnas) ? w.columnas : [];
    const term = new Set([...(a.columnasTerminadas.length ? a.columnasTerminadas : cols.slice(-1)), 'archived']);
    return [w.id, { ...w, primera: cols[0] || 'briefing', terminadas: term }];
  }));
  const tarjetas = await fuente.tarjetas([...porWs.keys()]);

  const usuarios = new Map();
  const usuario = async (uid) => { if (!usuarios.has(uid)) usuarios.set(uid, await fuente.usuario(uid)); return usuarios.get(uid); };
  const activo = (u) => u && u.status === 'active';

  const ultimaPorPersona = new Map();  // uid → ISO más reciente que se le vio
  const abiertasPorPersona = new Map(); // uid → Map(cardId → { titulo, peso, ws })
  const conteo = {};
  let comentados = 0;

  // Las de fecha más próxima primero: si se llega al tope, se dijo lo urgente.
  tarjetas.sort((x, y) => String(F.dia(x.deadline) || '9999').localeCompare(String(F.dia(y.deadline) || '9999')));

  for (const card of tarjetas) {
    const ws = porWs.get(card.workspaceId);
    if (!ws || card.status === 'archived') continue;
    try {
      const act = await fuente.actividad(card.id, a.botUid);
      for (const [uid, at] of Object.entries(act.porPersona || {})) if (!ultimaPorPersona.has(uid) || at > ultimaPorPersona.get(uid)) ultimaPorPersona.set(uid, at);
      const terminada = terminada0(ws, card);
      const ultimoCliente = card.clientId ? await fuente.ultimoComentarioCliente(card.clientId, card.id) : null;
      // Responsables por tipo: si la tarjeta es de video o de diseño y le
      // falta alguno de los responsables de ese tipo, se le pone.
      if (a.responsablesPorTipo.activo && !terminada0(ws, card)) {
        const p = R.propuesta(card, ws.tipos, a.responsablesPorTipo.reglas, { modo: a.responsablesPorTipo.modo, grupos: a.responsablesPorTipo.grupos || undefined });
        if (p.cambia) {
          const validos = [];
          for (const uid of p.despues) if (activo(await usuario(uid)) && (ws.memberIds || []).includes(uid)) validos.push(uid);
          const antes = p.antes;
          const cambia = validos.length !== antes.length || validos.some(x => !antes.includes(x));
          if (cambia && validos.length) {
            reporte.asignaciones = reporte.asignaciones || [];
            reporte.asignaciones.push({ id: card.id, titulo: card.title || '', grupo: p.grupo, antes, despues: validos });
            if (escribir) await fuente.asignar(card.id, validos);
            card.assignees = validos;
          }
        }
      }
      // Un responsable dado de baja cuenta como sin responsable.
      const vivos = [];
      for (const uid of (Array.isArray(card.assignees) ? card.assignees : [])) if (typeof uid === 'string' && uid && activo(await usuario(uid))) vivos.push(uid);
      const hallazgos = revisarTarjeta({ ...card, assignees: vivos }, { hoy, nowIso, ajustes: a, primera: ws.primera, terminada, ultimaActividad: act.ultima || null, ultimoCliente });
      const asignados = vivos;
      if (!terminada) for (const uid of asignados) {
        const l = abiertasPorPersona.get(uid) || new Map();
        l.set(card.id, { cardId: card.id, titulo: String(card.title || ''), ws: card.workspaceId, peso: 0 });
        abiertasPorPersona.set(uid, l);
      }
      if (!hallazgos.length) continue;

      const estado = (await fuente.estado(card.id)) || { reglas: {} };
      const nuevos = hallazgos.filter(h => toca(h, estado.reglas[h.regla], hoy, a.feriados));
      hallazgos.forEach(h => { conteo[h.regla] = (conteo[h.regla] || 0) + 1; });
      const fila = { id: card.id, titulo: card.title || '', reglas: hallazgos.map(h => h.regla), comentadas: [] };
      reporte.tarjetas.push(fila);
      if (!nuevos.length) continue;
      if (comentados >= a.maxComentariosPorPasada) { fila.tope = true; continue; }

      const personas = [];
      for (const uid of asignados) { const u = await usuario(uid); if (activo(u)) personas.push({ uid, nombre: primerNombre(u, uid) }); }
      const texto = T.comentario(nuevos, personas.map(p => p.nombre));
      const commentId = `ag${sha(`${card.id}:${hoy}:${nuevos.map(h => h.regla).join(',')}`).slice(0, 22)}`;
      fila.comentadas = nuevos.map(h => h.regla);
      fila.texto = texto;
      // Peso para elegir la más urgente de cada persona.
      const peso = nuevos.some(h => h.regla === 'vencida') ? 3 : nuevos.some(h => h.regla === 'venceHoy') ? 2 : 1;
      for (const p of personas) { const x = abiertasPorPersona.get(p.uid) && abiertasPorPersona.get(p.uid).get(card.id); if (x) x.peso = peso; }

      if (escribir) {
        await fuente.comentar(card.id, {
          id: commentId, userId: a.botUid, authorType: 'agente', authorName: a.nombre, text: texto, at: nowIso,
          agente: { reglas: nuevos.map(h => h.regla), dia: hoy },
        });
        const reglas = { ...estado.reglas };
        for (const h of nuevos) reglas[h.regla] = { dia: hoy, ...(h.clave !== undefined ? { clave: h.clave } : {}) };
        await fuente.guardarEstado(card.id, { cardId: card.id, reglas, actualizado: nowIso });
        reporte.comentarios++;
      }
      comentados++;
    } catch (err) {
      reporte.errores.push({ cardId: card.id, error: String(err && err.message || err).slice(0, 200) });
    }
  }

  // Avisos por persona: uno al día, con su tarjeta más urgente.
  const avisos = [];
  for (const [uid, lista] of abiertasPorPersona) {
    const marcadas = [...lista.values()].filter(x => x.peso > 0);
    if (!marcadas.length) continue;
    const u = await usuario(uid);
    if (!activo(u)) continue;
    const peor = [...marcadas].sort((x, y) => y.peso - x.peso)[0];
    avisos.push({ uid, aviso: { id: `agente-${hoy}-${uid}`.slice(0, 120), type: 'mention', body: T.avisoPersona(primerNombre(u, uid), marcadas.length, peor.titulo).slice(0, 480), projectId: peor.cardId, projectTitle: peor.titulo.slice(0, 160), workspaceId: peor.ws, createdAt: nowIso } });
  }

  // Personas con trabajo abierto que no se ven en el sistema.
  const inactivas = [];
  for (const uid of abiertasPorPersona.keys()) {
    const u = await usuario(uid);
    if (!activo(u) || uid === a.botUid) continue;
    const ult = F.diaDeInstante(ultimaPorPersona.get(uid));
    const dias = ult ? F.habilesEntre(ult, hoy, a.feriados) : null;
    if (dias === null || dias >= a.diasPersonaInactiva) inactivas.push({ uid, nombre: primerNombre(u, uid), dias });
  }
  reporte.inactivas = inactivas;
  reporte.conteo = conteo;

  // Resumen a supervisores: uno al día.
  let supervisores = a.supervisores;
  if (!supervisores.length) {
    const miembros = [...new Set(tableros.flatMap(w => w.memberIds || []))];
    supervisores = [];
    for (const uid of miembros) { const u = await usuario(uid); if (activo(u) && u.platformAdmin === true) supervisores.push(uid); }
  }
  const textoResumen = T.resumen(conteo, inactivas);
  reporte.resumen = textoResumen;
  for (const uid of supervisores) avisos.push({ uid, aviso: { id: `agente-resumen-${hoy}`, type: 'mention', body: textoResumen, createdAt: nowIso } });

  if (escribir) {
    const wsDe = tableros[0] && tableros[0].id;
    for (const { uid, aviso } of avisos) {
      try { if (await fuente.avisar(uid, { workspaceId: wsDe || '', ...aviso, senderId: a.botUid, read: false })) reporte.avisos++; }
      catch (err) { reporte.errores.push({ aviso: aviso.id, error: String(err && err.message || err).slice(0, 200) }); }
    }
  }
  reporte.avisosPlaneados = avisos.map(x => ({ uid: x.uid, body: x.aviso.body }));
  if (!simular) await fuente.guardarReporte(reporte.id, reporte);
  return { status: 'ok', ...reporte };
}

module.exports = { revisar };
