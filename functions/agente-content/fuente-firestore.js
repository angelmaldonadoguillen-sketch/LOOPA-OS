'use strict';
// La fuente del agente sobre Firestore (firebase-admin). Lo único que toca
// la base: lee tarjetas, actividad y comentarios; escribe comentarios del
// agente, avisos de la campanita, su propio estado y los reportes.
const AJUSTES = ['loopa_config', 'agente_content'];
const ESTADO = 'loopa_agente_estado';
const REPORTES = 'loopa_agente_reportes';

function fuenteFirestore(db) {
  const tokens = new Map();
  return {
    async ajustes() { const s = await db.collection(AJUSTES[0]).doc(AJUSTES[1]).get(); return s.exists ? s.data() : null; },

    async workspaces() {
      const snap = await db.collection('frame_workspaces').get();
      const out = [];
      for (const d of snap.docs) {
        const w = d.data() || {};
        const memberIds = Array.isArray(w.memberIds) ? w.memberIds : [];
        if (!memberIds.length) continue;
        const cols = await db.collection(`frame_workspaces/${d.id}/config`).doc('kanban_columns').get();
        const columnas = cols.exists && Array.isArray(cols.data().columns) ? cols.data().columns.map(c => c && c.id).filter(Boolean) : [];
        const tp = await db.collection(`frame_workspaces/${d.id}/config`).doc('project_types').get();
        const tipos = tp.exists && Array.isArray(tp.data().types) ? tp.data().types.filter(t => t && t.id).map(t => ({ id: t.id, label: t.label || '' })) : [];
        out.push({ id: d.id, name: w.name || d.id, memberIds, columnas, tipos });
      }
      return out;
    },

    async tarjetas(wsIds) {
      const out = [];
      for (let i = 0; i < wsIds.length; i += 30) {
        const snap = await db.collection('frame_projects').where('workspaceId', 'in', wsIds.slice(i, i + 30)).get();
        snap.docs.forEach(d => { const c = d.data(); if (c && c.status !== 'archived') out.push({ id: d.id, ...c }); });
      }
      return out;
    },

    // Lo último que hizo cada persona en la tarjeta (historial y comentarios),
    // sin contar al agente.
    async actividad(cardId, botUid) {
      const porPersona = {};
      const ver = (uid, at) => { if (typeof uid === 'string' && uid && uid !== botUid && typeof at === 'string' && (!porPersona[uid] || at > porPersona[uid])) porPersona[uid] = at; };
      const ref = db.collection('frame_projects').doc(cardId);
      const [act, com] = await Promise.all([
        ref.collection('activity').orderBy('at', 'desc').limit(30).get(),
        ref.collection('comments').orderBy('at', 'desc').limit(30).get(),
      ]);
      act.docs.forEach(d => ver(d.data().actorId, d.data().at));
      com.docs.forEach(d => ver(d.data().userId, d.data().at));
      const ultima = Object.values(porPersona).sort().pop() || null;
      return { ultima, porPersona };
    },

    async ultimoComentarioCliente(clientId, cardId) {
      if (!tokens.has(clientId)) {
        const c = await db.collection('frame_clients').doc(clientId).get();
        const t = c.exists ? c.data().portalToken : null;
        tokens.set(clientId, typeof t === 'string' && t && !t.includes('/') && c.data().portalPublished === true ? t : null);
      }
      const token = tokens.get(clientId);
      if (!token) return null;
      const snap = await db.collection(`frame_client_portals/${token}/comments`).where('projectId', '==', cardId).get();
      const xs = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
      const u = xs.pop();
      return u ? { id: u.id, at: u.at, authorType: u.authorType } : null;
    },

    async usuario(uid) { if (typeof uid !== 'string' || !uid || uid.includes('/')) return null; const s = await db.collection('frame_users').doc(uid).get(); return s.exists ? s.data() : null; },
    async estado(cardId) { const s = await db.collection(ESTADO).doc(cardId).get(); return s.exists ? s.data() : null; },
    async guardarEstado(cardId, v) { await db.collection(ESTADO).doc(cardId).set(v); },
    async asignar(cardId, uids) { await db.collection('frame_projects').doc(cardId).update({ assignees: uids }); },
    async comentar(cardId, c) { await db.collection('frame_projects').doc(cardId).collection('comments').doc(c.id).create(c); },
    async avisar(uid, aviso) {
      if (typeof uid !== 'string' || !uid || uid.includes('/')) return false;
      try { await db.collection(`frame_notifications/${uid}/items`).doc(aviso.id).create(aviso); return true; }
      catch (err) { if (err && (err.code === 6 || err.code === 'already-exists')) return false; throw err; }
    },
    async guardarReporte(id, r) { await db.collection(REPORTES).doc(id).set(r); },
  };
}

module.exports = { fuenteFirestore };
