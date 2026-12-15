'use strict';
// Lo que escribe el agente. Todo en un solo lugar para ajustar el tono.
const F = require('./fechas');

const lista = (xs, max = 4) => (xs.length <= max ? xs.join(', ') : `${xs.slice(0, max).join(', ')} y ${xs.length - max} más`);
const avance = (h) => (h.total ? ` El checklist va ${h.total - h.faltan.length} de ${h.total}.` : '');
const quedan = (h) => (h.faltan.length ? ` Falta: ${lista(h.faltan)}.` : '');

const FRASES = {
  vencida: (h) => `Esta tarjeta venció el ${F.bonita(h.datos.deadline)} (${h.datos.atraso === 1 ? 'hace 1 día hábil' : `hace ${h.datos.atraso} días hábiles`}).${avance(h)}${quedan(h)} ¿Qué la está frenando y para cuándo queda? Si depende del cliente o de otra persona, déjalo escrito aquí.`,
  venceHoy: (h) => `Esta tarjeta vence hoy.${avance(h)}${quedan(h)} Si no sale hoy, escribe aquí la nueva fecha y el motivo.`,
  porVencer: (h) => `Vence el ${F.bonita(h.datos.deadline)}.${avance(h)}${quedan(h)} ¿Vamos a tiempo?`,
  sinResponsable: () => 'Esta tarjeta no tiene responsable. Alguien tiene que tomarla para que no se quede quieta.',
  noArranco: (h) => `Debía arrancar el ${F.bonita(h.datos.inicio)} y sigue en la primera columna sin avance. Cuando empieces, muévela y marca el checklist.`,
  sinMovimiento: (h) => `No veo movimiento aquí desde el ${F.bonita(h.datos.desde)} (${h.datos.dias} días hábiles).${quedan(h)} Deja una línea de cómo va, aunque sea corta.`,
  checklistListo: () => 'Todo el checklist está marcado. Si ya está entregada, pásala a la columna de terminado; si falta algo, agrégalo al checklist.',
  clienteSinRespuesta: (h) => `El cliente comentó en su portal hace ${h.datos.horas} horas y no tiene respuesta. Respóndele desde la pestaña Comentarios.`,
};
const ORDEN = ['vencida', 'venceHoy', 'porVencer', 'noArranco', 'sinMovimiento', 'clienteSinRespuesta', 'sinResponsable', 'checklistListo'];

// Un comentario por tarjeta: menciona a los responsables y junta lo que toca.
function comentario(hallazgos, nombres) {
  const hs = [...hallazgos].sort((a, b) => ORDEN.indexOf(a.regla) - ORDEN.indexOf(b.regla));
  const menciones = nombres.length ? nombres.map(n => `@${n}`).join(' ') + ' ' : '';
  // porVencer y venceHoy no se dicen si ya está vencida (no pasa: son excluyentes).
  const lineas = hs.map(h => FRASES[h.regla](h));
  return (menciones + lineas.join('\n\n')).slice(0, 4800);
}

const ETIQUETA = {
  vencida: ['vencida', 'vencidas'], venceHoy: ['vence hoy', 'vencen hoy'], porVencer: ['por vencer', 'por vencer'], noArranco: ['sin arrancar', 'sin arrancar'],
  sinMovimiento: ['sin movimiento', 'sin movimiento'], clienteSinRespuesta: ['con cliente sin respuesta', 'con cliente sin respuesta'],
  sinResponsable: ['sin responsable', 'sin responsable'], checklistListo: ['lista para cerrar', 'listas para cerrar'],
};

function avisoPersona(nombre, n, peor) {
  return `${nombre}, tienes ${n === 1 ? '1 tarjeta que necesita' : `${n} tarjetas que necesitan`} tu atención${peor ? `, la más urgente: «${peor}»` : ''}. Te dejé el detalle en los comentarios de cada una.`;
}

function resumen(conteo, inactivas) {
  const partes = Object.entries(conteo).filter(([, n]) => n > 0).sort((a, b) => ORDEN.indexOf(a[0]) - ORDEN.indexOf(b[0])).map(([r, n]) => `${n} ${ETIQUETA[r][n === 1 ? 0 : 1]}`);
  const base = partes.length ? `Revisión del equipo: ${partes.join(', ')}.` : 'Revisión del equipo: todo al día.';
  const quien = inactivas.length ? ` Sin actividad en el sistema: ${inactivas.map(p => `${p.nombre} (${typeof p.dias === 'number' ? `${p.dias} días hábiles` : 'sin registro'})`).join(', ')}.` : '';
  return (base + quien).slice(0, 480);
}

module.exports = { comentario, avisoPersona, resumen, ETIQUETA, ORDEN };
