'use strict';
// Responsables por tipo de trabajo. Clasifica una tarjeta como «video» o
// «diseno» (posts publicitarios y todo lo de diseño) por su tipo, el servicio
// de donde salió, sus etiquetas y su título. Lo que no se puede clasificar
// queda sin tocar y sale en el plan para decidirlo a mano.
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Palabras por grupo. Video va primero: un reel o un spot es video aunque se
// publique como post.
const GRUPOS_POR_DEFECTO = [
  { grupo: 'video', palabras: ['video', 'reel', 'spot', 'clip', 'tiktok', 'short', 'filmacion', 'grabacion', 'edicion de video', 'animacion', 'motion', 'youtube', 'podcast'] },
  { grupo: 'diseno', palabras: ['diseno', 'post', 'publicidad', 'publicitari', 'anuncio', 'arte', 'flyer', 'banner', 'carrusel', 'carousel', 'historia', 'story', 'stories', 'logo', 'grafic', 'brochure', 'afiche', 'poster', 'portada', 'branding', 'mockup', 'infografia'] },
];

// Texto que describe la tarjeta: tipo (id y nombre), servicio, etiquetas, título.
function textoDe(card, tipos) {
  const tipo = (tipos || []).find(t => t && t.id === card.type);
  const m = card.modalidad || {};
  return norm([card.type, tipo && tipo.label, m.nombre, ...(Array.isArray(card.tags) ? card.tags : []), card.title].filter(Boolean).join(' | '));
}

function clasificar(card, tipos, grupos = GRUPOS_POR_DEFECTO) {
  const t = textoDe(card, tipos);
  for (const g of grupos) {
    const hit = g.palabras.find(p => t.includes(norm(p)));
    if (hit) return { grupo: g.grupo, porque: hit };
  }
  return { grupo: null, porque: null };
}

// reglas: [{ grupo, uids: [...] }]. modo 'agregar' (suma los que falten y
// deja a los demás) o 'reemplazar' (deja sólo esos).
function propuesta(card, tipos, reglas, { modo = 'agregar', grupos } = {}) {
  const c = clasificar(card, tipos, grupos);
  const regla = c.grupo && (reglas || []).find(r => r.grupo === c.grupo);
  const antes = (Array.isArray(card.assignees) ? card.assignees : []).filter(x => typeof x === 'string' && x);
  if (!regla || !Array.isArray(regla.uids) || !regla.uids.length) return { ...c, antes, despues: antes, cambia: false };
  const despues = modo === 'reemplazar' ? [...regla.uids] : [...new Set([...antes, ...regla.uids])];
  const cambia = despues.length !== antes.length || despues.some(x => !antes.includes(x));
  return { ...c, antes, despues, agregados: despues.filter(x => !antes.includes(x)), quitados: antes.filter(x => !despues.includes(x)), cambia };
}

module.exports = { clasificar, propuesta, GRUPOS_POR_DEFECTO, norm };
