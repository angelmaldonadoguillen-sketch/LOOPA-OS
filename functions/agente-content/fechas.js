'use strict';
// Fechas en días locales de Tegucigalpa (UTC-6, sin horario de verano).
const OFFSET_MIN = -6 * 60;
const pad = (n) => String(n).padStart(2, '0');
const esFecha = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.slice(0, 10)) && !Number.isNaN(Date.parse(v.slice(0, 10) + 'T00:00:00Z'));
const dia = (v) => (esFecha(v) ? v.slice(0, 10) : null);

function hoyLocal(nowIso) {
  const d = new Date(Date.parse(nowIso) + OFFSET_MIN * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
// Día local de un instante ISO (comentario, actividad).
const diaDeInstante = (iso) => (typeof iso === 'string' && !Number.isNaN(Date.parse(iso)) ? hoyLocal(iso) : null);

const aNum = (ymd) => Math.round(Date.parse(ymd + 'T00:00:00Z') / 86400000);
const deNum = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const sumarDias = (ymd, n) => deNum(aNum(ymd) + n);
const diaSemana = (ymd) => new Date(ymd + 'T00:00:00Z').getUTCDay(); // 0 dom … 6 sáb

// Días hábiles entre a y b (b > a cuenta positivo): cuenta los días hábiles
// después de a hasta b inclusive. Lun a vie, sin los feriados del ajuste.
function habilesEntre(a, b, feriados = []) {
  if (!a || !b || a === b) return 0;
  const signo = b > a ? 1 : -1;
  const [ini, fin] = signo > 0 ? [a, b] : [b, a];
  let n = 0;
  for (let x = aNum(ini) + 1; x <= aNum(fin); x++) {
    const d = deNum(x); const w = diaSemana(d);
    if (w !== 0 && w !== 6 && !feriados.includes(d)) n++;
  }
  return n * signo;
}
const esHabil = (ymd, feriados = []) => { const w = diaSemana(ymd); return w !== 0 && w !== 6 && !feriados.includes(ymd); };
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const bonita = (ymd) => `${DIAS[diaSemana(ymd)]} ${Number(ymd.slice(8, 10))} de ${MESES[Number(ymd.slice(5, 7)) - 1]}`;

module.exports = { esFecha, dia, hoyLocal, diaDeInstante, sumarDias, habilesEntre, esHabil, bonita };
