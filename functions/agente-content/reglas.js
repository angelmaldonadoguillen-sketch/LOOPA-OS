'use strict';
// Qué le ve el agente a una tarjeta. Función pura: recibe la tarjeta y lo que
// se leyó de ella, devuelve los hallazgos. No escribe nada.
const F = require('./fechas');

const pendientes = (card) => (Array.isArray(card.checklist) ? card.checklist.filter(i => i && !i.done) : []);
const totalChecklist = (card) => (Array.isArray(card.checklist) ? card.checklist.length : 0);

// ctx: { hoy, ajustes, primera, terminada (bool), ultimaActividad (ISO|null),
//        ultimoCliente: { id, at, authorType } | null, nowIso }
function revisarTarjeta(card, ctx) {
  const { hoy, ajustes: a } = ctx;
  if (ctx.terminada) return [];
  const out = [];
  const faltan = pendientes(card);
  const total = totalChecklist(card);
  const deadline = F.dia(card.deadline);
  const inicio = F.dia(card.startDate);
  const asignados = Array.isArray(card.assignees) ? card.assignees.filter(x => typeof x === 'string' && x) : [];

  if (deadline && deadline < hoy) {
    out.push({ regla: 'vencida', cada: a.repetir.vencida, datos: { deadline, atraso: Math.max(1, F.habilesEntre(deadline, hoy, a.feriados)) } });
  } else if (deadline && deadline === hoy) {
    out.push({ regla: 'venceHoy', clave: deadline, datos: { deadline } });
  } else if (deadline && faltan.length && F.habilesEntre(hoy, deadline, a.feriados) <= a.diasPorVencer) {
    out.push({ regla: 'porVencer', clave: deadline, datos: { deadline, habiles: F.habilesEntre(hoy, deadline, a.feriados) } });
  }

  if (!asignados.length) out.push({ regla: 'sinResponsable', cada: a.repetir.sinResponsable, datos: {} });

  const enPrimera = card.status === ctx.primera;
  const nadaHecho = total > 0 ? faltan.length === total : true;
  if (enPrimera && inicio && inicio < hoy && nadaHecho && F.habilesEntre(inicio, hoy, a.feriados) >= 1) {
    out.push({ regla: 'noArranco', clave: inicio, datos: { inicio } });
  }

  // Si ya está vencida, el recordatorio de vencida pregunta lo mismo.
  if (!enPrimera && !(deadline && deadline < hoy)) {
    const ult = F.diaDeInstante(ctx.ultimaActividad) || inicio;
    if (ult && ult < hoy && F.habilesEntre(ult, hoy, a.feriados) >= a.diasSinMovimiento) {
      out.push({ regla: 'sinMovimiento', cada: a.repetir.sinMovimiento, datos: { desde: ult, dias: F.habilesEntre(ult, hoy, a.feriados) } });
    }
  }

  if (total > 0 && faltan.length === 0) out.push({ regla: 'checklistListo', clave: `listo-${total}`, datos: {} });

  const c = ctx.ultimoCliente;
  if (c && c.authorType === 'client' && typeof c.at === 'string') {
    const horas = (Date.parse(ctx.nowIso) - Date.parse(c.at)) / 3600000;
    if (horas >= a.horasClienteSinRespuesta) out.push({ regla: 'clienteSinRespuesta', clave: c.id, datos: { horas: Math.floor(horas) } });
  }
  return out.map(h => ({ ...h, faltan: faltan.map(i => String(i.text || '').trim()).filter(Boolean), total, asignados }));
}

// ¿Toca comentar este hallazgo hoy? Según lo que ya se dijo (estado).
// Los que tienen `clave` se dicen una vez por clave; los que tienen `cada`,
// cada N días hábiles.
function toca(h, previo, hoy, feriados) {
  if (!previo) return true;
  if (h.clave !== undefined) return previo.clave !== h.clave;
  if (!previo.dia) return true;
  if (previo.dia === hoy) return false;
  return F.habilesEntre(previo.dia, hoy, feriados) >= (h.cada || 1);
}

module.exports = { revisarTarjeta, toca, pendientes };
