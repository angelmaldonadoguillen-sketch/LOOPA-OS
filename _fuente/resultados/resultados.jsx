// ═══════════════════════════════════════════════════════════════
// LOOPA OS · Resultados del cliente en redes (2026-11-17)
//
// La raíz es el MES CALENDARIO (del 1 al último día), aparte del plan: datos
// netos de cada mes, comparables entre sí. Se cargan a mano (red por red) o
// con el CSV que exporta el Administrador de anuncios de Meta; los carga el
// equipo o Claude, que los copia de Meta Business Suite y TikTok Studio.
// Cuando haya API, escribe el mismo documento (loopa_results).
//
// 2026-12-12 · versión profesional de la pauta (pedido de Ángel: «está muy
// básica… exprimir al máximo los datos de las campañas»). De arriba abajo:
//   1. Qué mirar: el diagnóstico, de lo urgente a lo que conviene repetir.
//   2. Las cifras del mes con su ritmo y el cierre estimado.
//   3. La curva del mes y la semana contra la anterior, día por día.
//   4. El embudo del mes (personas, clics y leads; sin ventas: Axioma no
//      las carga) y los mejores y peores.
//   5. El detalle por campaña, conjunto o anuncio (frecuencia, CTR y CPM
//      cuando el informe los trae) contra el mes anterior.
//   6. Orgánico, los últimos 6 meses, las cargas y el formulario.
//
// 2026-12-13 · Datos estándar para cualquier negocio (regla de Ángel): nada
// pensado para un solo cliente. Se quitó «costo por lead de cada tienda», que
// salía de nombres de lugares de Honduras en los conjuntos; en su lugar, el
// embudo, que sirve igual para todos. Cargar a mano es escribir como se dice:
// una casilla entiende «invertimos L 12 mil y llegaron 950 mensajes» y cada
// campo acepta «15 mil», «1.5k» o «L 12,345.67».
//
// Cálculos en datos/resultados.js (LoopaResultados), probados con Node.
// ═══════════════════════════════════════════════════════════════

const RESULTADOS_LOCAL = 'loopa-resultados';

// Lectura y escritura: Firestore con la fusión; este navegador sin ella.
function useResultadosCliente(clienteId) {
  const [docs, setDocs] = useState({});
  const [estado, setEstado] = useState('cargando'); // cargando | listo | sin-acceso | error
  useEffect(() => {
    if (!clienteId) { setDocs({}); setEstado('listo'); return undefined; }
    setEstado('cargando');
    if (FUSION_FB) {
      return FUSION_FB.db.collection('loopa_results').where('clientId', '==', clienteId).onSnapshot(q => {
        const m = {};
        q.docs.forEach(d => { const x = d.data(); if (LoopaResultados.esMes(x.mes)) m[x.mes] = { ...x, id: d.id }; });
        setDocs(m); setEstado('listo');
      }, e => setEstado(e && e.code === 'permission-denied' ? 'sin-acceso' : 'error'));
    }
    try {
      const todos = JSON.parse(localStorage.getItem(RESULTADOS_LOCAL) || '{}');
      const m = {};
      Object.values(todos).forEach(x => { if (x.clientId === clienteId && LoopaResultados.esMes(x.mes)) m[x.mes] = x; });
      setDocs(m);
    } catch (e) { setDocs({}); }
    setEstado('listo');
    return undefined;
  }, [clienteId]);

  const guardar = async (doc) => {
    if (FUSION_FB) {
      const uid = FUSION_FB.auth.currentUser && FUSION_FB.auth.currentUser.uid;
      await FUSION_FB.db.collection('loopa_results').doc(doc.id).set({
        ...doc, updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: uid,
      });
      return;
    }
    const todos = JSON.parse(localStorage.getItem(RESULTADOS_LOCAL) || '{}');
    todos[doc.id] = { ...doc, updatedAt: new Date().toISOString(), updatedBy: 'local' };
    localStorage.setItem(RESULTADOS_LOCAL, JSON.stringify(todos));
    setDocs(d => ({ ...d, [doc.mes]: todos[doc.id] }));
  };
  return { docs, estado, guardar };
}

const fmtN = (n) => (typeof n === 'number' ? n.toLocaleString('es-HN', { maximumFractionDigits: 2 }) : '—');
// Montos redondos grandes sin centavos (L 1,500); los chicos, como un costo por
// lead, siempre con centavos (L 7.00, no L 7).
const fmtPlata = (moneda, n) => (typeof n === 'number' ? `${moneda === 'HNL' ? 'L' : '$'} ${n.toLocaleString('es-HN', { minimumFractionDigits: Number.isInteger(n) && Math.abs(n) >= 100 ? 0 : 2, maximumFractionDigits: 2 })}` : '—');
const fmtInversion = (inv) => {
  const m = Object.keys(inv || {});
  return m.length ? m.map(k => fmtPlata(k, inv[k])).join(' + ') : '—';
};
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
const rsFecha = (f) => (f ? `${Number(f.slice(8, 10))} ${MESES_CORTOS[Number(f.slice(5, 7)) - 1]}` : '');
const fmtRango = (t) => (t ? `${rsFecha(t.desde)} al ${rsFecha(t.hasta)}` : '');
const fmtPct = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('es-HN', { maximumFractionDigits: 1 })} %`;
const diasEntre = (a, b) => Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 864e5);
// Un cambio es bueno o malo según la métrica: el costo que sube es malo; la
// inversión no es buena ni mala (se muestra en gris).
const colorCambio = (v, alReves, neutro) => (v === null || v === undefined || v === 0 || neutro ? 'var(--muted)' : (alReves ? v < 0 : v > 0) ? 'var(--ok)' : 'var(--danger)');

// Cambio contra el mes anterior. `alReves`: subir es malo (costo por resultado).
function Delta({ valor, alReves = false, neutro = false, contra = 'vs mes anterior' }) {
  if (valor === null || valor === undefined) return null;
  return <div className="delta" style={{ color: colorCambio(valor, alReves, neutro) }}>{valor > 0 ? '▲' : valor < 0 ? '▼' : '■'} {Math.abs(valor)} % {contra}</div>;
}

// Mes en curso: a cuánto llegaría el mes si sigue igual.
const Proyeccion = ({ texto }) => (texto ? <div className="resultados-proy">→ {texto} al cierre</div> : null);

// Semáforo de campañas, conjuntos y anuncios (LoopaResultados.campanas).
const ESTADO_CAMPANA = {
  bien: { color: 'var(--ok)', texto: 'Bajo el promedio' },
  ojo: { color: 'var(--warn)', texto: 'Hasta 1.5 veces el promedio' },
  mal: { color: 'var(--danger)', texto: 'Caro: más de 1.5 veces el promedio' },
  'sin-leads': { color: 'var(--danger)', texto: 'Gastó y no trajo leads' },
  otro: { color: 'var(--muted)', texto: 'Otro objetivo (clics)' },
};
// Diagnóstico (LoopaResultados.diagnostico).
const NIVEL_DIAG = {
  alta: { color: 'var(--danger)', uno: 'urgente', varios: 'urgentes' },
  media: { color: 'var(--warn)', uno: 'para mejorar', varios: 'para mejorar' },
  bien: { color: 'var(--ok)', uno: 'que funciona', varios: 'que funcionan' },
  info: { color: 'var(--info)', uno: 'dato', varios: 'datos' },
};
const NOMBRE_NIVEL = {
  campana: { uno: 'campaña', varios: 'campañas', los: 'las campañas', titulo: 'Campañas', nueva: 'nueva' },
  conjunto: { uno: 'conjunto', varios: 'conjuntos', los: 'los conjuntos', titulo: 'Conjuntos de anuncios', nueva: 'nuevo' },
  anuncio: { uno: 'anuncio', varios: 'anuncios', los: 'los anuncios', titulo: 'Anuncios', nueva: 'nuevo' },
};

// 1 · Qué mirar: lo urgente arriba, con qué hacer en cada punto.
function Diagnostico({ items, cerrado }) {
  const [todos, setTodos] = useState(false);
  if (!items.length) return null;
  const ver = todos ? items : items.slice(0, 6);
  const cuenta = (n) => items.filter(i => i.nivel === n).length;
  return (
    <section className="panel crop rs-diag" aria-label="Diagnóstico">
      <div className="panel-head">
        <div className="panel-title">{cerrado ? 'Lo que dejó el mes' : 'Qué mirar hoy'}</div>
        <div className="rs-diag-cuenta">
          {['alta', 'media', 'bien', 'info'].filter(cuenta).map(n => (
            <span key={n} className="rs-pill" style={{ '--tono': NIVEL_DIAG[n].color }}><i />{cuenta(n)} {cuenta(n) === 1 ? NIVEL_DIAG[n].uno : NIVEL_DIAG[n].varios}</span>
          ))}
        </div>
      </div>
      <div className="panel-body rs-diag-lista">
        {ver.map(it => (
          <div key={it.clave} className="rs-diag-item" style={{ '--tono': NIVEL_DIAG[it.nivel].color }}>
            <span className="rs-diag-punto" aria-hidden="true" />
            <div className="rs-diag-texto">
              <div className="rs-diag-titulo">{it.titulo}</div>
              {it.detalle && <div className="rs-diag-detalle">{it.detalle}</div>}
              {it.accion && <div className="rs-diag-accion">{it.accion}</div>}
            </div>
          </div>
        ))}
      </div>
      {items.length > 6 && <div className="rs-diag-pie"><button className="btn sm ghost" onClick={() => setTodos(v => !v)}>{todos ? 'Ver menos' : `Ver ${items.length - 6} más`}</button></div>}
    </section>
  );
}

// Curva de leads acumulados del mes: lo cargado (línea llena), hacia dónde va
// (punteada) y, de fondo, el ritmo del mes anterior.
function CurvaLeads({ puntos, ultimoDia, proyeccion, anteriorTotal, anteriorDias, hoyDia }) {
  const W = 640, H = 190, PL = 8, PR = 56, PT = 14, PB = 24;
  const maxY = Math.max(1, proyeccion || 0, anteriorTotal || 0, ...puntos.map(p => p.resultados || 0)) * 1.08;
  const x = (dia) => PL + (dia / ultimoDia) * (W - PL - PR);
  const y = (v) => PT + (1 - v / maxY) * (H - PT - PB);
  const linea = puntos.map((p, i) => `${i ? 'L' : 'M'}${x(p.dia).toFixed(1)},${y(p.resultados).toFixed(1)}`).join(' ');
  const area = puntos.length > 1 ? `${linea} L${x(puntos[puntos.length - 1].dia).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z` : '';
  const ult = puntos[puntos.length - 1];
  const marcas = [1, 8, 15, 22, ultimoDia];
  return (
    <svg className="resultados-curva" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Leads acumulados del mes">
      {[0.25, 0.5, 0.75, 1].map(f => <line key={f} x1={PL} x2={W - PR} y1={y(maxY / 1.08 * f)} y2={y(maxY / 1.08 * f)} className="rc-grid" />)}
      <line x1={PL} x2={W - PR} y1={y(0)} y2={y(0)} className="rc-base" />
      {marcas.map(d => <text key={d} x={x(d)} y={H - 6} className="rc-eje" textAnchor="middle">{d}</text>)}
      {anteriorTotal > 0 && (
        <g>
          <line x1={x(0)} y1={y(0)} x2={x(ultimoDia)} y2={y(anteriorTotal * ultimoDia / (anteriorDias || ultimoDia))} className="rc-anterior" />
          <text x={W - PR + 6} y={y(anteriorTotal * ultimoDia / (anteriorDias || ultimoDia)) + 4} className="rc-eje">mes ant.</text>
        </g>
      )}
      {hoyDia > 0 && hoyDia < ultimoDia && <line x1={x(hoyDia)} x2={x(hoyDia)} y1={PT} y2={y(0)} className="rc-hoy" />}
      {area && <path d={area} className="rc-area" />}
      {linea && <path d={linea} className="rc-linea" />}
      {ult && proyeccion > 0 && ult.dia < ultimoDia && (
        <g>
          <line x1={x(ult.dia)} y1={y(ult.resultados)} x2={x(ultimoDia)} y2={y(proyeccion)} className="rc-proy" />
          <circle cx={x(ultimoDia)} cy={y(proyeccion)} r="3.5" className="rc-proy-punto" />
          <text x={x(ultimoDia) + 6} y={y(proyeccion) + 4} className="rc-valor rc-valor--dim">{fmtN(proyeccion)}</text>
        </g>
      )}
      {puntos.slice(1).map(p => <circle key={p.dia} cx={x(p.dia)} cy={y(p.resultados)} r="3.5" className="rc-punto" />)}
      {ult && ult.dia > 0 && <text x={x(ult.dia)} y={y(ult.resultados) - 9} className="rc-valor" textAnchor="middle">{fmtN(ult.resultados)}</text>}
    </svg>
  );
}

// Leads por día de las dos últimas semanas: la anterior en gris, la última en
// color; la raya es el promedio de cada semana. Más claro: día estimado.
function BarrasDiarias({ dias, moneda }) {
  if (!dias.length) return null;
  const W = 360, H = 112, PT = 10, PB = 18, gap = 4;
  const n = dias.length, corte = Math.max(0, n - 7);
  const bw = (W - gap * (n - 1)) / n;
  const max = Math.max(1, ...dias.map(d => d.resultados)) * 1.12;
  const y = (v) => PT + (1 - v / max) * (H - PT - PB);
  const x0 = (i) => i * (bw + gap);
  const prom = (xs) => (xs.length ? xs.reduce((s, d) => s + d.resultados, 0) / xs.length : null);
  const pa = prom(dias.slice(0, corte)), pu = prom(dias.slice(corte));
  const etiquetas = [...new Set([0, corte, n - 1])];
  return (
    <svg className="rs-barras" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Leads por día de las últimas dos semanas">
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="rc-base" />
      {dias.map((d, i) => (
        <rect key={d.fecha} x={x0(i)} y={y(d.resultados)} width={bw} height={Math.max(1, y(0) - y(d.resultados))} rx="3"
          className={`rs-barra${i >= corte ? ' rs-barra--ultima' : ''}${d.estimado ? ' rs-barra--est' : ''}`}>
          <title>{`${rsFecha(d.fecha)}: ${fmtN(d.resultados)} leads · ${fmtPlata(moneda, d.inversion)}${d.costo !== null ? ` · ${fmtPlata(moneda, d.costo)} por lead` : ''}${d.estimado ? ' (estimado)' : ''}`}</title>
        </rect>
      ))}
      {pa !== null && <line x1={x0(0)} x2={x0(corte - 1) + bw} y1={y(pa)} y2={y(pa)} className="rs-prom" />}
      {pu !== null && <line x1={x0(corte)} x2={x0(n - 1) + bw} y1={y(pu)} y2={y(pu)} className="rs-prom rs-prom--ultima" />}
      {etiquetas.map(i => <text key={i} x={x0(i) + bw / 2} y={H - 4} textAnchor="middle" className="rc-eje">{rsFecha(dias[i].fecha)}</text>)}
    </svg>
  );
}

// 3 · Los últimos 7 días contra los 7 anteriores.
function PanelSemana({ sem, dias, moneda, cerrado }) {
  if (!sem) {
    return (
      <div className="panel crop">
        <div className="panel-head"><div className="panel-title">Semana contra semana</div></div>
        <div className="panel-body dim rs-vacio">Con una semana de cargas aparece la comparación día por día.</div>
      </div>
    );
  }
  const u = sem.ultima, a = sem.anterior, k = sem.cambio || {};
  const filas = [
    { l: 'Leads', u: fmtN(u.resultados), a: a ? fmtN(a.resultados) : '—', d: k.resultados },
    { l: 'Costo por lead', u: u.costo !== null ? fmtPlata(moneda, u.costo) : '—', a: a && a.costo !== null ? fmtPlata(moneda, a.costo) : '—', d: k.costo, alReves: true },
    { l: 'Inversión', u: fmtPlata(moneda, u.inversion), a: a ? fmtPlata(moneda, a.inversion) : '—', d: k.inversion, neutro: true },
    { l: 'Leads por día', u: fmtN(Math.round(u.resultados / u.dias)), a: a ? fmtN(Math.round(a.resultados / a.dias)) : '—', d: k.resultados },
  ];
  return (
    <div className="panel crop rs-semana">
      <div className="panel-head"><div className="panel-title">{cerrado ? 'Última semana del mes' : 'Últimos 7 días'} <span className="dim">· contra los 7 anteriores</span></div></div>
      <div className="panel-body">
        <BarrasDiarias dias={dias} moneda={moneda} />
        <div className="rs-sem-leyenda">
          {a && <span><i className="rs-l-ant" />{fmtRango(a)}</span>}
          <span><i className="rs-l-ult" />{fmtRango(u)}</span>
        </div>
        <div className="rs-sem-tabla" role="table" aria-label="Semana contra semana">
          <div role="row" className="rs-sem-cab"><span role="columnheader" /><span role="columnheader">Últimos 7</span><span role="columnheader">Anteriores</span><span role="columnheader">Cambio</span></div>
          {filas.map(f => (
            <div role="row" key={f.l}>
              <span role="cell" className="dim">{f.l}</span>
              <span role="cell" className="mono">{f.u}</span>
              <span role="cell" className="mono dim">{f.a}</span>
              <span role="cell" className="mono" style={{ color: colorCambio(f.d, f.alReves, f.neutro) }}>{f.d === null || f.d === undefined ? '—' : fmtPct(f.d)}</span>
            </div>
          ))}
        </div>
        {(u.estimado || (a && a.estimado)) && <div className="rs-nota">Estimado: en los días sin carga, lo del tramo se reparte parejo.</div>}
      </div>
    </div>
  );
}

// 3 · Bajo la curva: contra el mes anterior completo. En curso, cuánto falta
// para superarlo y qué día se supera al ritmo de hoy; cerrado, la diferencia.
const mayusRs = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');
function ContraAnterior({ ca, s, moneda, mesAnt, mesNombre, ritmoTxt }) {
  if (!ca) return null;
  const a = ca.anterior;
  const plata = (n, m) => (n !== null && n !== undefined ? `${fmtPlata(m || moneda, n)} por lead` : '');
  const signo = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtN(Math.abs(n))}`;
  const base = { l: `${mayusRs(mesAnt)} cerró con`, v: `${fmtN(a.resultados)} leads`, sub: plata(a.costo, a.moneda) };
  const items = ca.cerrado ? [
    base,
    { l: `${mayusRs(mesNombre)} cerró con`, v: `${fmtN(s.resultados)} leads`, sub: plata(s.costoPorResultado, s.moneda) },
    { l: 'Diferencia', v: `${signo(ca.diferencia)} leads`, color: colorCambio(ca.cambio), sub: `${ca.cambio !== null ? `${fmtPct(ca.cambio)} leads` : ''}${ca.cambioCosto !== null ? ` · costo por lead ${fmtPct(ca.cambioCosto)}` : ''}` },
  ] : ca.yaSuperado ? [
    base,
    { l: 'Ya lo superaste', v: `${signo(ca.diferencia)} leads`, color: 'var(--ok)', sub: `el ${rsFecha(ca.supera)}, con ${ca.restan} ${ca.restan === 1 ? 'día' : 'días'} por delante` },
    ca.cierre !== null && { l: `Si sigue como ${ritmoTxt}`, v: `${fmtN(ca.cierre)} leads`, sub: ca.cambioCierre !== null ? `${fmtPct(ca.cambioCierre)} contra ${mesAnt}` : '' },
  ] : [
    base,
    { l: 'Para superarlo faltan', v: `${fmtN(ca.faltan)} leads`, sub: ca.porDia ? `${fmtN(ca.porDia)} por día en los ${ca.restan} ${ca.restan === 1 ? 'día' : 'días'} que quedan` : 'y el mes ya termina' },
    ca.ritmo !== null && {
      l: `Al ritmo de ${ritmoTxt}`, v: ca.supera ? `lo superás el ${rsFecha(ca.supera)}` : 'no llega', color: ca.supera ? 'var(--ok)' : 'var(--warn)',
      sub: ca.supera ? `${fmtN(Math.round(ca.ritmo))} leads por día` : `cerraría con ${fmtN(ca.cierre)}${ca.cambioCierre !== null ? ` (${fmtPct(ca.cambioCierre)})` : ''}`,
    },
  ];
  return (
    <div className="rs-meta" aria-label={`Contra ${mesAnt}`}>
      {items.filter(Boolean).map(x => (
        <div key={x.l}>
          <span className="dim">{x.l}</span>
          <b className="mono" style={x.color ? { color: x.color } : undefined}>{x.v}</b>
          {x.sub && <small className="dim">{x.sub}</small>}
        </div>
      ))}
    </div>
  );
}

// 4 · Embudo del mes: el mismo para cualquier negocio (2026-12-13). El mismo
// día, rediseñado («parece sacado de Claude… metele sazón»): el embudo es una
// forma, un cuerno que se angosta de las personas alcanzadas a las que
// escribieron, y no una lista de barras. Cada paso es una compuerta con su
// tono: un solo azul que se aclara hacia el final (rampa ordinal validada
// contra la tarjeta oscura: un tono, claridad que sube pareja, el extremo
// oscuro a 2.6:1). El color va con el paso, no con su lugar: los leads son del
// mismo azul con o sin clics. El alto va en raíz cúbica para que se vea la
// caída (de 120 mil personas a 1,700 mensajes) sin que el último paso
// desaparezca; lo exacto lo dicen los números. Al entrar se llena de izquierda
// a derecha y las cifras cuentan hasta su valor (nada con «reducir
// movimiento»).
//
// Después, el mismo día («no cargamos ventas del cliente… más gráficos,
// elementos que ayuden a entender el mensaje»): sin el paso de ventas, un ícono
// por paso (personas, un clic, un mensaje) y, abajo, la lectura en mil puntos:
// mil personas del primer paso, una por punto, y se encienden las que
// siguieron. Se entiende sin saber de porcentajes: «de cada mil personas, 14
// escribieron». Sigue al llenado: los puntos se encienden cuando el cuerno
// termina de llenarse, y al señalar un paso se ven los suyos.
const PASO_EMBUDO = {
  alcance: { l: 'personas alcanzadas', costo: 'por cada mil personas', mil: 'De cada mil personas que vieron los anuncios', punto: 'Cada punto es una persona.' },
  impresiones: { l: 'veces que se mostró', costo: 'por cada mil veces', mil: 'Por cada mil veces que se mostraron los anuncios', punto: 'Cada punto es una vez que se mostró.' },
  clics: { l: 'hicieron clic', costo: 'por clic' },
  leads: { l: 'escribieron o dejaron sus datos', costo: 'por lead' },
};
const TONO_PASO = { alcance: 'rgb(62, 100, 168)', impresiones: 'rgb(62, 100, 168)', clics: 'rgb(94, 135, 201)', leads: 'rgb(130, 166, 222)' };
const DE_PASO = { alcance: 'de las personas', impresiones: 'de las veces', clics: 'de los que hicieron clic' };
const HIZO = { clics: 'hizo clic', leads: 'escribió o dejó sus datos' };
const fmtTasa = (t) => `${t.toLocaleString('es-HN', { maximumFractionDigits: t < 1 ? 2 : 1 })} %`;
const sinMovimiento = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Qué es cada paso, de un vistazo: personas, vistas, un clic, un mensaje. Con
// el trazo de los íconos de la app (Icon) y el tono del paso.
const TRAZO_PASO = {
  alcance: <><circle cx="9" cy="8" r="3.5" /><path d="M2 20c0-3.9 3.1-7 7-7s7 3.1 7 7M16 4.5a3.5 3.5 0 0 1 0 7M18 13.5c2.4.9 4 3.2 4 6.5" /></>,
  impresiones: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  clics: <path d="M5 3l14 7.5-6.5 2L10 19 5 3z" />,
  leads: <path d="M4 5h16v11H9l-5 4V5z" />,
};
function IconoPaso({ id }) {
  return (
    <svg className="rs-emb-icono" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true" focusable="false" style={{ color: TONO_PASO[id] }}>
      {TRAZO_PASO[id]}
    </svg>
  );
}

// Una cifra que cuenta hasta su valor al aparecer y, si cambia (se corrige un
// campo), desde la que mostraba: se ve qué cambió.
function CifraContada({ valor, retraso = 0 }) {
  const quieto = sinMovimiento();
  const [v, setV] = useState(quieto ? valor : 0);
  const ultimo = useRef(quieto ? valor : 0);
  const primera = useRef(true);
  useEffect(() => {
    const espera = primera.current ? retraso : 0;
    primera.current = false;
    if (sinMovimiento() || ultimo.current === valor) { ultimo.current = valor; setV(valor); return undefined; }
    const ini = ultimo.current;
    let raf = 0, t0 = 0;
    const paso = (t) => {
      const p = Math.min(1, Math.max(0, (t - t0) / 900));
      const x = ini + (valor - ini) * (1 - Math.pow(1 - p, 3));
      ultimo.current = x;
      setV(x);
      if (p < 1) raf = requestAnimationFrame(paso);
    };
    const reloj = setTimeout(() => { t0 = performance.now(); raf = requestAnimationFrame(paso); }, espera);
    // Si el navegador no dibuja (pestaña de fondo, equipo lento), igual queda la cifra final.
    const cierre = setTimeout(() => { cancelAnimationFrame(raf); ultimo.current = valor; setV(valor); }, espera + 1000);
    return () => { clearTimeout(reloj); clearTimeout(cierre); cancelAnimationFrame(raf); };
  }, [valor]);
  return fmtN(Math.round(v));
}

// El contorno del cuerno en un lienzo de 1000 × 100 que se estira al ancho
// del panel: plano hasta el primer paso, curvas suaves entre pasos y plano
// después del último. Las puntas, redondeadas (el lienzo es más ancho que
// alto: la curva va el doble de larga en x para que se vea redonda).
function caminoCuerno(alturas, n) {
  const r = (v) => Math.round(v * 100) / 100;
  const x = (i) => ((i + 0.5) / n) * 1000;
  const arriba = (h) => r(50 - 50 * h), abajo = (h) => r(50 + 50 * h);
  const k = alturas.length;
  const ry0 = Math.min(6, 40 * alturas[0]), ryN = Math.min(6, 40 * alturas[k - 1]);
  let d = `M0,${r(arriba(alturas[0]) + ry0)} Q0,${arriba(alturas[0])} ${r(2 * ry0)},${arriba(alturas[0])} L${r(x(0))},${arriba(alturas[0])}`;
  for (let i = 0; i < k - 1; i++) {
    const a = x(i), b = x(i + 1), m = (b - a) / 2;
    d += ` C${r(a + m)},${arriba(alturas[i])} ${r(b - m)},${arriba(alturas[i + 1])} ${r(b)},${arriba(alturas[i + 1])}`;
  }
  d += ` L${r(1000 - 2 * ryN)},${arriba(alturas[k - 1])} Q1000,${arriba(alturas[k - 1])} 1000,${r(arriba(alturas[k - 1]) + ryN)} L1000,${r(abajo(alturas[k - 1]) - ryN)} Q1000,${abajo(alturas[k - 1])} ${r(1000 - 2 * ryN)},${abajo(alturas[k - 1])}`;
  d += ` L${r(x(k - 1))},${abajo(alturas[k - 1])}`;
  for (let i = k - 1; i > 0; i--) {
    const a = x(i), b = x(i - 1), m = (a - b) / 2;
    d += ` C${r(a - m)},${abajo(alturas[i])} ${r(b + m)},${abajo(alturas[i - 1])} ${r(b)},${abajo(alturas[i - 1])}`;
  }
  return `${d} L${r(2 * ry0)},${abajo(alturas[0])} Q0,${abajo(alturas[0])} 0,${r(abajo(alturas[0]) - ry0)} Z`;
}

// Mil puntos en 50 × 20. Los que se encienden salen de una secuencia que
// reparte parejo sin verse en fila (R2 de Roberts, con un leve corrimiento):
// siempre los mismos lugares, y los primeros quedan repartidos por todo el
// cuadro. Los de un paso son los primeros de la secuencia y los del paso
// anterior los incluyen: los que escribieron están entre los que hicieron clic.
const MIL_COLS = 50, MIL_FILAS = 20, MIL_PASO = 6;
let ordenMilHecho = null;
function ordenMil() {
  if (ordenMilHecho) return ordenMilHecho;
  const total = MIL_COLS * MIL_FILAS, usado = new Uint8Array(total), out = [];
  const ruido = (n, s) => { const x = Math.sin(n * 127.1 + s * 311.7) * 43758.5453; return x - Math.floor(x); };
  for (let n = 0; out.length < total && n < 60000; n++) {
    const c = Math.floor(((0.5 + 0.7548776662466927 * n) % 1) * MIL_COLS + (ruido(n, 1) - 0.5) * 2);
    const f = Math.floor(((0.5 + 0.5698402909980532 * n) % 1) * MIL_FILAS + (ruido(n, 2) - 0.5) * 1.4);
    if (c < 0 || c >= MIL_COLS || f < 0 || f >= MIL_FILAS || usado[f * MIL_COLS + c]) continue;
    usado[f * MIL_COLS + c] = 1;
    out.push(f * MIL_COLS + c);
  }
  for (let i = 0; i < total; i++) if (!usado[i]) out.push(i);
  ordenMilHecho = out;
  return out;
}
// Escritas tal cual: el armado borra el CSS de las clases que no aparecen en el código.
const CLASE_LUZ = { clics: 'rs-mil-luz rs-mil-luz--clics', leads: 'rs-mil-luz rs-mil-luz--leads' };
const CLASE_FOCO_MIL = { alcance: 'rs-mil foco-base', impresiones: 'rs-mil foco-base', clics: 'rs-mil foco-clics', leads: 'rs-mil foco-leads' };

function LecturaMil({ pasos, foco, desde, fijar }) {
  const base = pasos[0];
  const siguen = pasos.slice(1).filter(p => p.mil !== null && p.mil <= 1000);
  const ultimo = siguen[siguen.length - 1];
  if (!PASO_EMBUDO[base.id].mil || !ultimo || Math.round(ultimo.mil) < 1) return null;
  const orden = ordenMil();
  // Cada paso, una capa sobre la anterior: primero se encienden los que hicieron
  // clic y después, entre ellos, los que escribieron.
  let t = desde;
  const capas = siguen.map(p => {
    const k = Math.round(p.mil);
    const cada = Math.min(45, 650 / k);
    const capa = { id: p.id, k, desde: t, cada, puntos: orden.slice(0, k) };
    t += Math.round(k * cada) + 160;
    return capa;
  });
  const dicho = (p) => { const k = Math.round(p.mil); return `${fmtN(k)} ${k === 1 ? HIZO[p.id] : PASO_EMBUDO[p.id].l}`; };
  // Al señalar un paso de arriba, su fila queda y las otras se apagan (el primero no tiene fila: se aviva el fondo).
  const focoFila = foco && foco !== base.id ? foco : null;
  return (
    <div className={`rs-mil-caja${focoFila ? ' hay-foco' : ''}`}>
      <figure className="rs-mil-figura">
        <svg className={(foco && CLASE_FOCO_MIL[foco]) || 'rs-mil'} viewBox={`0 0 ${MIL_COLS * MIL_PASO} ${MIL_FILAS * MIL_PASO}`} aria-hidden="true" focusable="false">
          <defs>
            <pattern id="rs-mil-punto" width={MIL_PASO} height={MIL_PASO} patternUnits="userSpaceOnUse">
              <circle cx={MIL_PASO / 2} cy={MIL_PASO / 2} r="1.2" fill={TONO_PASO[base.id]} />
            </pattern>
          </defs>
          <rect className="rs-mil-fondo" width={MIL_COLS * MIL_PASO} height={MIL_FILAS * MIL_PASO} fill="url(#rs-mil-punto)" />
          {capas.map(c => c.puntos.map((pos, i) => (
            <circle key={`${c.id}-${pos}`} className={CLASE_LUZ[c.id]} fill={TONO_PASO[c.id]} r={c.id === ultimo.id ? 2.7 : 2.1}
              cx={(pos % MIL_COLS) * MIL_PASO + MIL_PASO / 2} cy={Math.floor(pos / MIL_COLS) * MIL_PASO + MIL_PASO / 2}
              style={{ animationDelay: `${fijar(`luz-${c.id}-${pos}`, Math.round(c.desde + i * c.cada), Math.round(i * Math.min(c.cada, 12)))}ms` }} />
          )))}
        </svg>
        <figcaption>{PASO_EMBUDO[base.id].punto}</figcaption>
      </figure>
      <div className="rs-mil-texto">
        <p className="rs-mil-intro" aria-hidden="true">{PASO_EMBUDO[base.id].mil}</p>
        {capas.map(c => (
          <div key={c.id} className={`rs-mil-fila${focoFila === c.id ? ' es-foco' : ''}`} aria-hidden="true">
            <i style={{ background: TONO_PASO[c.id] }} />
            <b><CifraContada valor={c.k} retraso={c.desde} /></b>
            <span>{c.k === 1 ? HIZO[c.id] : PASO_EMBUDO[c.id].l}</span>
          </div>
        ))}
        <p className="rs-oculto">{`${PASO_EMBUDO[base.id].mil}, ${siguen.map(dicho).join(' y ')}.`}</p>
      </div>
    </div>
  );
}

const LLENADO_MS = 1100;
function PanelEmbudo({ e, moneda, aprox }) {
  const [foco, setFoco] = useState(null);
  // El llenado escalonado es solo al aparecer el embudo (al entrar o con el
  // primer dato del mes): un paso que aparece después entra enseguida.
  // Cada pieza guarda la espera con la que apareció: si la página se vuelve a
  // dibujar a mitad del llenado (termina el destello de un campo), no se corre.
  const nacio = useRef(null);
  const esperas = useRef({});
  if (!e.pasos.length) return null;
  if (nacio.current === null) nacio.current = Date.now();
  const pasos = e.pasos;
  const n = pasos.length;
  const tope = Math.cbrt(Math.max(1, ...pasos.map(p => p.valor)));
  const alturas = pasos.map(p => Math.max(0.08, Math.cbrt(Math.max(0, p.valor)) / tope));
  const llenando = Date.now() - nacio.current < LLENADO_MS + 400;
  const llega = (x) => (llenando ? Math.round(120 + LLENADO_MS * (x / n)) : 0);
  const fijar = (clave, ms, tarde = 0) => {
    if (esperas.current[clave] === undefined) esperas.current[clave] = llenando ? ms : tarde;
    return esperas.current[clave];
  };
  const nombre = (p) => `${PASO_EMBUDO[p.id].l}${p.id === 'alcance' && aprox ? ' (aprox.)' : ''}`;
  // Lo que se lee con lector de pantalla (y lo que dice el paso al pasarle el mouse).
  const frase = (p, i) => {
    const ant = pasos[i - 1];
    return [
      `${fmtN(p.valor)} ${nombre(p)}`,
      ant && p.tasa !== null ? `${fmtTasa(p.tasa)} ${DE_PASO[ant.id]} ${HIZO[p.id]}` : null,
      p.costo !== null ? `${fmtPlata(moneda, p.costo)} ${PASO_EMBUDO[p.id].costo}` : null,
    ].filter(Boolean).join('. ');
  };
  const clase = (base, i) => `${base}${foco === i ? ' es-foco' : ''}`;
  const toque = (i) => ({ onMouseEnter: () => setFoco(i), onMouseLeave: () => setFoco(null), onFocus: () => setFoco(i), onBlur: () => setFoco(null) });
  return (
    <div className="panel crop rs-embudo">
      <div className="panel-head">
        <div className="panel-title">Embudo del mes</div>
        {e.inversion > 0 && <div className="rs-emb-pauta">con <b className="mono">{fmtPlata(moneda, e.inversion)}</b> de pauta</div>}
      </div>
      <div className="panel-body">
        <div className={`rs-emb${foco !== null ? ' hay-foco' : ''}`} style={{ '--n': n }} role="list" aria-label="Embudo del mes">
          <svg className="rs-cuerno" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <defs>
              <linearGradient id="rs-cuerno-tono" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1000" y2="0">
                {pasos.map((p, i) => <stop key={p.id} offset={((i + 0.5) / n).toFixed(4)} stopColor={TONO_PASO[p.id]} />)}
              </linearGradient>
            </defs>
            <path className="rs-cuerno-forma" d={caminoCuerno(alturas, n)} fill="url(#rs-cuerno-tono)" />
          </svg>
          {pasos.map((p, i) => (
            <React.Fragment key={p.id}>
              <div className={clase('rs-emb-arriba', i)} style={{ gridColumn: i + 1 }} aria-hidden="true">
                <b className="rs-emb-num"><CifraContada valor={p.valor} retraso={llega(i + 0.5)} /></b>
                <span className="rs-emb-que"><IconoPaso id={p.id} />{nombre(p)}</span>
              </div>
              <i className={clase('rs-emb-paso', i)} aria-hidden="true"
                style={{ gridColumn: i + 1, '--h': alturas[i], '--c': TONO_PASO[p.id], animationDelay: `${fijar(`paso-${p.id}`, llega(i + 0.5))}ms` }} />
              {i > 0 && p.tasa !== null && (
                <span className="rs-emb-tasa" aria-hidden="true" title={`${fmtTasa(p.tasa)} ${DE_PASO[pasos[i - 1].id]} ${HIZO[p.id]}`}
                  style={{ gridColumn: `${i} / span 2`, animationDelay: `${fijar(`tasa-${p.id}`, llega(i) + 120)}ms` }}>{fmtTasa(p.tasa)}</span>
              )}
              <div className={clase('rs-emb-abajo', i)} style={{ gridColumn: i + 1 }} aria-hidden="true">
                <b className="mono">{p.costo !== null ? fmtPlata(moneda, p.costo) : '—'}</b>
                <small>{PASO_EMBUDO[p.id].costo}</small>
              </div>
              <div className="rs-emb-toque" role="listitem" tabIndex={0} style={{ gridColumn: i + 1 }} {...toque(i)}>
                <span className="rs-oculto">{frase(p, i)}</span>
              </div>
            </React.Fragment>
          ))}
        </div>
        <LecturaMil pasos={pasos} foco={foco !== null ? pasos[foco].id : null} desde={llenando ? LLENADO_MS : 0} fijar={fijar} />
      </div>
    </div>
  );
}

// Carga en palabras (2026-12-13): detrás de la casilla va una copia exacta de
// lo escrito, con lo entendido resaltado; la casilla es transparente encima y
// se escribe normal. Mismo texto, misma letra y mismo ancho: el resaltado cae
// justo debajo de cada número. Dato = azul de los datos; duda = ámbar; un
// número que otro reemplazó, tachado.
// Las clases van escritas enteras: el armado borra el CSS de clases que no
// aparecen tal cual en el código.
const CLASE_MARCA = { dato: 'rs-marca--dato', palabra: 'rs-marca--palabra', duda: 'rs-marca--duda', pisado: 'rs-marca--pisado' };
function EspejoEscrito({ texto, marcas, foco }) {
  const partes = [];
  const vistas = {};
  let k = 0;
  [...marcas].sort((a, b) => a.i - b.i).forEach(m => {
    if (m.i < k || m.j <= m.i) return;
    if (m.i > k) partes.push(texto.slice(k, m.i));
    const base = `${m.tipo}|${m.red || ''}|${m.campo || ''}`;
    vistas[base] = (vistas[base] || 0) + 1;
    const enFoco = foco && m.red === foco.red && m.campo === foco.campo && (m.tipo === 'dato' || m.tipo === 'palabra');
    partes.push(<span key={`${base}|${vistas[base]}`} className={`rs-marca ${CLASE_MARCA[m.tipo] || ''}${enFoco ? ' es-foco' : ''}`}>{texto.slice(m.i, m.j)}</span>);
    k = m.j;
  });
  partes.push(texto.slice(k));
  return <div className="rs-escrito-espejo" aria-hidden="true">{partes}{'\u200b'}</div>;
}
// Lo entendido, por red y en el orden en que se escribió.
function gruposLectura(entendido) {
  const grupos = [];
  entendido.forEach(x => {
    let g = grupos.find(y => y.red === x.red);
    if (!g) grupos.push(g = { red: x.red, filas: [] });
    g.filas.push(x);
  });
  return grupos;
}

// 4 · Mejores y peores: del nivel más fino que haya (el anuncio que hay que tocar).
// El mismo anuncio puede estar en varios conjuntos: la clave lleva el conjunto.
const claveFila = (f) => f.id || `${f.campana || ''}/${f.conjunto || ''}/${f.nombre}`;
function PanelRanking({ rk, moneda, nivel, promedio }) {
  const nv = NOMBRE_NIVEL[nivel] || NOMBRE_NIVEL.campana;
  const Fila = ({ f, i, extra }) => (
    <div className="rs-rank-fila">
      <span className="rs-rank-n mono">{i + 1}</span>
      <div className="rs-rank-nombre"><span title={f.nombre}>{f.nombre}</span>{extra && <small className="dim" title={f.conjunto ? `en «${f.conjunto}»` : undefined}>{nivel === 'anuncio' && f.conjunto ? `en «${f.conjunto}» · ` : ''}{extra}</small>}</div>
      <span className="mono rs-rank-cifra">{f.costoPorLead !== null ? fmtPlata(moneda, f.costoPorLead) : fmtPlata(moneda, f.inversion)}</span>
    </div>
  );
  return (
    <div className="panel crop rs-ranking">
      <div className="panel-head"><div className="panel-title">Mejores y peores {nv.varios} <span className="dim">· costo por lead{promedio ? `, promedio ${fmtPlata(moneda, promedio)}` : ''}</span></div></div>
      <div className="panel-body">
        <div className="rs-rank-grupo">
          <div className="rs-rank-tit" style={{ '--tono': 'var(--ok)' }}><i />El lead más barato</div>
          {rk.mejores.length ? rk.mejores.map((f, i) => <Fila key={claveFila(f)} f={f} i={i} extra={`${fmtN(f.leads)} leads · ${f.participacion} % de la pauta`} />) : <div className="dim rs-rank-vacio">Ninguna con 2 % de la pauta o más bajo el promedio.</div>}
        </div>
        <div className="rs-rank-grupo">
          <div className="rs-rank-tit" style={{ '--tono': 'var(--danger)' }}><i />El lead más caro</div>
          {rk.peores.length ? rk.peores.map((f, i) => <Fila key={claveFila(f)} f={f} i={i} extra={`${f.veces} veces el promedio${f.deMas > 0 ? ` · pagó ${fmtPlata(moneda, f.deMas)} de más` : ''}`} />) : <div className="dim rs-rank-vacio">Ninguna por encima del promedio.</div>}
        </div>
        <div className="rs-rank-grupo">
          <div className="rs-rank-tit" style={{ '--tono': 'var(--muted)' }}><i />Gastaron sin traer leads</div>
          {rk.sinLeads.length ? rk.sinLeads.map((f, i) => <Fila key={claveFila(f)} f={f} i={i} extra={f.estado === 'otro' ? (f.clics > 0 ? `${fmtN(f.clics)} clics: buscaba otro objetivo` : 'otro objetivo') : (f.clics > 0 ? `${fmtN(f.clics)} clics y ningún mensaje` : 'ningún mensaje ni formulario')} />) : <div className="dim rs-rank-vacio">Ninguna: toda la pauta trajo leads.</div>}
        </div>
      </div>
    </div>
  );
}

// Reparto de la pauta por estado: dónde está la plata.
function RepartoPauta({ filas }) {
  const orden = ['bien', 'ojo', 'mal', 'sin-leads', 'otro'];
  const por = orden.map(k => ({ k, p: Math.round(filas.filter(f => f.estado === k).reduce((s, f) => s + f.participacion, 0) * 10) / 10 })).filter(x => x.p > 0);
  if (!por.length) return null;
  return (
    <div className="resultados-reparto">
      <div className="rr-barra">{por.map(x => <span key={x.k} style={{ width: `${x.p}%`, background: ESTADO_CAMPANA[x.k].color }} title={`${ESTADO_CAMPANA[x.k].texto}: ${x.p} %`} />)}</div>
      <div className="rr-leyenda">
        {por.map(x => <span key={x.k}><i style={{ background: ESTADO_CAMPANA[x.k].color }} />{ESTADO_CAMPANA[x.k].texto} <b className="mono">{x.p} %</b></span>)}
      </div>
    </div>
  );
}

// 5 · Detalle por campaña, conjunto o anuncio, ordenable, contra el mes anterior.
function PanelDetalle({ vista, nivel, setNivel, anterior, moneda, mesAnt, cuenta }) {
  const [orden, setOrden] = useState({ k: 'inversion', dir: -1 });
  const nvs = LoopaResultados.niveles(vista);
  const nv = nvs.includes(nivel) ? nivel : nvs[0];
  const c = LoopaResultados.campanas(vista, nv);
  const filas = LoopaResultados.contraMesAnterior(c.filas, anterior, nv);
  if (!filas.length) return null;
  const nombres = NOMBRE_NIVEL[nv];
  const maxInv = Math.max(1, ...filas.map(f => f.inversion));
  const hay = (k) => filas.some(f => typeof f[k] === 'number' && f[k] > 0);
  const hayAntes = filas.some(f => f.antes && f.antes.cambioCosto !== null && f.antes.cambioCosto !== undefined);
  const cols = [
    { k: 'nombre', l: nombres.titulo.split(' ')[0], w: 'minmax(220px, 2fr)', v: f => f.nombre.toLowerCase(), dir: 1 },
    { k: 'inversion', l: 'Inversión', w: 'minmax(210px, 1.5fr)', v: f => f.inversion },
    { k: 'leads', l: 'Leads', w: '76px', num: true, v: f => f.leads },
    { k: 'costo', l: 'Costo / lead', w: '132px', num: true, v: f => (f.costoPorLead === null ? Infinity : f.costoPorLead), dir: 1 },
    hayAntes && { k: 'antes', l: `vs ${mesAnt}`, w: '88px', num: true, v: f => (f.antes && f.antes.cambioCosto !== null ? f.antes.cambioCosto : -Infinity) },
    hay('frecuencia') && { k: 'frecuencia', l: 'Frecuencia', w: '88px', num: true, v: f => f.frecuencia || 0 },
    hay('ctr') && { k: 'ctr', l: 'CTR', w: '66px', num: true, v: f => f.ctr || 0 },
    hay('cpm') && { k: 'cpm', l: 'CPM', w: '84px', num: true, v: f => f.cpm || 0 },
    hay('alcance') && { k: 'alcance', l: 'Alcance', w: '88px', num: true, v: f => f.alcance || 0 },
  ].filter(Boolean);
  const col = cols.find(x => x.k === orden.k) || cols[1];
  const ordenadas = [...filas].sort((a, b) => {
    const va = col.v(a), vb = col.v(b);
    return (va < vb ? -1 : va > vb ? 1 : 0) * orden.dir;
  });
  const ordenar = (k) => setOrden(o => (o.k === k ? { k, dir: -o.dir } : { k, dir: (cols.find(x => x.k === k) || {}).dir || -1 }));
  const plantilla = { gridTemplateColumns: `14px ${cols.map(x => x.w).join(' ')}` };
  const al = filas[0] && filas[0].al && vista.corte && filas[0].al !== vista.corte ? filas[0].al : null;
  const sinEntrega = !hay('impresiones');
  const celda = (f, e, k) => {
    switch (k) {
      case 'nombre': return (
        <span className="rsd-nombre">
          <span title={f.nombre}>{f.nombre}</span>
          {(f.conjunto || f.campana || f.activa === false) && (
            <small>
              {(f.conjunto || f.campana) && <span className="dim" title={f.conjunto || f.campana}>en «{f.conjunto || f.campana}»</span>}
              {f.activa === false && <span className="dim">apagado</span>}
            </small>
          )}
        </span>
      );
      case 'inversion': return (
        <span className="rcc-inv">
          <span className="rcc-barra"><span style={{ width: `${Math.max(2, (f.inversion / maxInv) * 100)}%`, background: e.color }} /></span>
          <span className="mono">{fmtPlata(moneda, f.inversion)}</span>
          <span className="mono dim rcc-pct">{f.participacion} %</span>
        </span>
      );
      case 'leads': return <span className="mono">{f.leads > 0 ? fmtN(f.leads) : (f.estado === 'otro' && f.clics > 0 ? <span className="dim">{fmtN(f.clics)} clics</span> : '0')}</span>;
      case 'costo': return f.costoPorLead !== null
        ? <span className="rs-chip mono" style={{ '--tono': e.color }}>{fmtPlata(moneda, f.costoPorLead)}{f.veces !== null && f.veces > 1.5 ? ` · ${f.veces}×` : ''}</span>
        : <span className="rs-chip mono" style={{ '--tono': e.color }}>{f.estado === 'otro' ? 'otro objetivo' : 'sin leads'}</span>;
      case 'antes': return f.antes && f.antes.cambioCosto !== null && f.antes.cambioCosto !== undefined
        ? <span className="mono" style={{ color: colorCambio(f.antes.cambioCosto, true) }} title={`En ${mesAnt}: ${fmtPlata(moneda, f.antes.costoPorLead)} por lead`}>{fmtPct(f.antes.cambioCosto)}</span>
        : <span className="dim">{nombres.nueva}</span>;
      case 'frecuencia': return <span className="mono" style={{ color: f.frecuencia >= 4 ? 'var(--warn)' : undefined }}>{f.frecuencia ? f.frecuencia.toFixed(1) : '—'}</span>;
      case 'ctr': return <span className="mono">{f.ctr !== null ? `${f.ctr} %` : '—'}</span>;
      case 'cpm': return <span className="mono">{f.cpm !== null ? fmtPlata(moneda, f.cpm) : '—'}</span>;
      case 'alcance': return <span className="mono">{f.alcance ? fmtN(f.alcance) : '—'}</span>;
      default: return null;
    }
  };
  return (
    <div className="panel crop rs-detalle">
      <div className="panel-head" style={{ flexWrap: 'wrap', gap: 10 }}>
        <div className="panel-title">{nombres.titulo} <span className="dim">· {filas.length} · costo por lead contra el promedio{c.promedio !== null ? ` (${fmtPlata(moneda, c.promedio)})` : ''}{al ? ` · datos al ${rsFecha(al)}` : ''}</span></div>
        {nvs.length > 1 && (
          <div className="segmented" role="tablist" aria-label="Nivel" style={{ marginLeft: 'auto' }}>
            {nvs.map(x => <button key={x} role="tab" aria-selected={x === nv} className={x === nv ? 'on' : ''} onClick={() => setNivel(x)}>{NOMBRE_NIVEL[x].titulo.split(' ')[0]}</button>)}
          </div>
        )}
      </div>
      <div className="panel-body">
        <RepartoPauta filas={c.filas} />
        <div className="rs-tabla-scroll">
          <div className="rs-tabla" role="table" aria-label={`${nombres.titulo} del mes`}>
            <div className="rs-tfila rs-tcab" role="row" style={plantilla}>
              <span role="columnheader" />
              {cols.map(x => (
                <span role="columnheader" key={x.k} className={x.num ? 'num' : ''} aria-sort={orden.k === x.k ? (orden.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                  <button type="button" onClick={() => ordenar(x.k)}>{x.l}{orden.k === x.k ? (orden.dir > 0 ? ' ↑' : ' ↓') : ''}</button>
                </span>
              ))}
            </div>
            {ordenadas.map(f => {
              const e = ESTADO_CAMPANA[f.estado];
              return (
                <div key={claveFila(f)} className={`rs-tfila rs-t-${f.estado}`} role="row" style={plantilla}>
                  <span role="cell"><i className="rcc-punto" style={{ background: e.color }} title={e.texto} /></span>
                  {cols.map(x => <span role="cell" key={x.k} className={x.num ? 'num' : ''}>{celda(f, e, x.k)}</span>)}
                </div>
              );
            })}
          </div>
        </div>
        {c.promedio !== null && filas.some(f => f.estado === 'otro') && (
          <div className="rs-nota">El promedio ({fmtPlata(moneda, c.promedio)}) es el costo por lead de lo que buscaba leads: {nombres.los.split(' ')[0]} de otro objetivo (clics) no entran.{cuenta ? ` Con ${nombres.los.startsWith('las') ? 'ellas' : 'ellos'}, la cuenta da ${fmtPlata(moneda, cuenta)} por lead.` : ''}</div>
        )}
        {sinEntrega && <div className="rs-nota">Frecuencia, alcance, CTR y CPM aparecen cuando el informe trae Alcance, Impresiones y Clics en el enlace (la carga diaria hoy trae gasto y resultados).</div>}
      </div>
    </div>
  );
}

// Se entra desde la ficha del cliente (pedido de Ángel, 2026-11-17): `clienteInicial`
// es ese cliente y `onVolver` regresa a Clientes. El selector queda para cambiar.
function ResultadosRedes({ clientes, clienteInicial = '', onVolver }) {
  const lista = useMemo(() => [...(clientes || [])].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es')), [clientes]);
  const [clienteId, setClienteId] = useState(() => { if (clienteInicial) return clienteInicial; try { return localStorage.getItem('loopa-resultados-cliente') || ''; } catch (e) { return ''; } });
  useEffect(() => { if (clienteInicial) setClienteId(clienteInicial); }, [clienteInicial]);
  useEffect(() => {
    if (!lista.length) return;
    if (!lista.some(c => c.id === clienteId)) setClienteId(lista[0].id);
  }, [lista]);
  useEffect(() => { try { localStorage.setItem('loopa-resultados-cliente', clienteId); } catch (e) {} }, [clienteId]);

  const hoy = today();
  const [mes, setMes] = useState(() => LoopaResultados.mesActual(hoy));
  const { docs, estado, guardar } = useResultadosCliente(clienteId);
  const cliente = lista.find(c => c.id === clienteId);
  const R = LoopaResultados;
  const [nivel, setNivel] = useState(null);

  // Borrador del mes elegido: lo que se edita antes de guardar.
  // Hasta qué día llegan los datos: hoy en el mes en curso; un mes cerrado, completo.
  const corteDefecto = (m) => (LoopaResultados.enCurso(m, hoy) ? hoy : null);
  const vacio = () => ({ redes: {}, ventas: {}, notas: '', anuncios: [], fuentes: [], corte: corteDefecto(mes), avance: [] });
  const [borrador, setBorrador] = useState(vacio());
  const [red, setRed] = useState('meta_ads');
  const [avisos, setAvisos] = useState([]);
  const [guardando, setGuardando] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const cambiado = useRef(false);
  // Se tocó un campo a mano (no sólo el CSV): así la carga queda anotada como manual.
  const aMano = useRef(false);
  // Un CSV de otro mes: se aplica cuando ese mes ya está en pantalla (si no,
  // el cambio de mes lo borraba al limpiar el formulario).
  const csvPendiente = useRef(null);
  // Al cambiar de mes o de cliente: el formulario arranca de lo guardado.
  // Cuando llega una actualización de la base (por ejemplo, la propia
  // carga recién guardada) se recarga sólo si no hay cambios sin guardar, y
  // el mensaje de lo que pasó al guardar no se borra.
  const docMes = docs[mes];
  const baseDe = (d) => (d ? { redes: JSON.parse(JSON.stringify(d.redes || {})), ventas: { ...(d.ventas || {}) }, notas: d.notas || '', anuncios: d.anuncios || [], fuentes: d.fuentes || [], corte: d.corte || corteDefecto(mes), avance: d.avance || [] } : vacio());
  useEffect(() => {
    const base = baseDe(docs[mes]);
    const p = csvPendiente.current;
    if (p && p.mes === mes) {
      csvPendiente.current = null;
      cambiado.current = true;
      setBorrador(p.aplicar(base)); setAvisos(p.avisos); setMensaje(p.mensaje); setRed('meta_ads');
      return;
    }
    setBorrador(base);
    setAvisos([]); setMensaje(''); cambiado.current = false; aMano.current = false;
  }, [mes, clienteId]);
  useEffect(() => {
    if (cambiado.current) return;
    setBorrador(baseDe(docMes));
  }, [docMes]);

  const actual = docs[mes];
  const anterior = docs[R.mesAnterior(mes)];
  const cerrado = !R.enCurso(mes, hoy);
  const vista = cambiado.current ? borrador : (actual || borrador);
  const s = R.resumen(vista);
  const c = R.comparar(vista, anterior);
  // En curso: contra los mismos días del mes anterior, y el cierre estimado.
  const corteVista = vista.corte || corteDefecto(mes);
  const diasVista = R.diasCubiertos(mes, corteVista);
  const rit = cerrado ? {} : R.ritmo({ ...vista, mes }, mes, corteVista, anterior);
  const mesAnt = R.nombreMes(R.mesAnterior(mes)).split(' ')[0];
  const mesAntCorto = MESES_CORTOS[Number(R.mesAnterior(mes).slice(5, 7)) - 1];
  const contraTxt = cerrado ? `vs ${mesAnt}` : `vs mismos días de ${mesAnt}`;
  const d = (k) => (cerrado ? c[k] : rit[k]);
  const proy = cerrado ? null : R.proyeccion({ ...vista, mes }, mes, corteVista);
  const historial = Array.from({ length: 6 }, (_, i) => R.sumarMeses(mes, -i));
  const maxLeadsHist = Math.max(1, ...historial.map(m => (docs[m] ? R.resumen(docs[m]).resultados || 0 : 0)));
  // Columnas que se ven sólo si algún mes las tiene.
  const resHist = historial.map(m => (docs[m] ? R.resumen(docs[m]) : null)).filter(Boolean);
  const hayAlcance = resHist.some(r => typeof r.alcance === 'number' && r.alcance > 0);
  const haySeguidores = resHist.some(r => typeof r.seguidoresNuevos === 'number');

  // El análisis mira lo que está en pantalla (con el borrador, si hay cambios).
  const docsVista = { ...docs, [mes]: { ...vista, mes } };
  const diag = R.diagnostico(docsVista, mes, hoy);
  const sem = R.semanas(docsVista, mes, hoy);
  const cierre = cerrado ? null : R.cierreEstimado(docsVista, mes, hoy);
  const corteSem = R.corteDeMes(vista, mes, hoy);
  const dias14 = sem ? R.serieDiaria(docsVista, mes, R.sumarDias(corteSem, -13), corteSem, hoy) : [];
  const nvs = R.niveles(vista);
  const fino = nvs[nvs.length - 1] || 'campana';
  const campFino = R.campanas(vista, fino);
  const rk = R.ranking(campFino);
  const emb = R.embudo(vista);

  const ultimoDiaMes = R.ultimoDia(mes);
  const diaDatos = cerrado ? ultimoDiaMes : diasVista;
  let puntos = R.serieDelMes({ ...vista, mes }).filter(p => p.dia <= diaDatos);
  if (typeof s.resultados === 'number' && diaDatos > 0) {
    if (!puntos.length) puntos = [{ dia: 0, resultados: 0 }];
    puntos = [...puntos.filter(p => p.dia !== diaDatos), { dia: diaDatos, resultados: s.resultados }];
  }
  const anteriorTotal = anterior ? R.resumen(anterior).resultados : null;
  const [cargaAbierta, setCargaAbierta] = useState(false);
  const [frase, setFrase] = useState('');
  // El dato de «Lo que entendí» que tiene el mouse (se resalta en lo escrito) y
  // los campos que acaban de llenarse desde el texto (destellan un momento).
  const [focoLect, setFocoLect] = useState(null);
  const [recien, setRecien] = useState(null);
  const recienReloj = useRef(0);
  const escritoRef = useRef(null);
  // La casilla crece con lo escrito: nunca se desplaza, así el resaltado de
  // atrás queda siempre debajo de su texto.
  React.useLayoutEffect(() => {
    const el = escritoRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  });
  useEffect(() => () => clearTimeout(recienReloj.current), []);
  // La moneda de siempre del cliente (la del último mes con pauta): la que se
  // pone sola al escribir la inversión a mano. Sin historia, dólares.
  const monedaUsual = useMemo(() => {
    for (const m of Object.keys(docs).sort().reverse()) {
      const rs = docs[m].redes || {};
      const x = ['meta_ads', 'tiktok_ads'].map(id => rs[id] && rs[id].moneda).find(Boolean);
      if (x) return x;
    }
    return 'USD';
  }, [docs]);
  const monedaPauta = s.moneda || (vista.redes.meta_ads || {}).moneda || monedaUsual;
  const hayPauta = typeof s.resultados === 'number';
  const pauta = vista.redes.meta_ads || {};
  const mostrarCarga = cargaAbierta || !actual || cambiado.current;

  const esRedPauta = (id) => R.REDES.some(x => x.id === id && x.pauta);
  const setCampo = (redId, campo, valor) => {
    cambiado.current = true; aMano.current = true;
    setBorrador(b => {
      const antes = b.redes[redId] || {};
      // «L 8 mil» pone lempiras; sin moneda escrita, la de siempre del cliente.
      const escrita = campo === 'inversion' && esRedPauta(redId) ? R.monedaEn(valor) : null;
      const moneda = escrita ? { moneda: escrita } : (campo === 'inversion' && !antes.moneda && esRedPauta(redId) ? { moneda: monedaUsual } : {});
      return { ...b, redes: { ...b.redes, [redId]: { ...antes, [campo]: valor, ...moneda } } };
    });
  };
  // Carga en palabras: lo que se escribe pasa al formulario para revisarlo; no se guarda solo.
  const lectura = frase.trim() ? R.leerTexto(frase, { red }) : null;
  const usarFrase = () => {
    if (!lectura || !lectura.entendido.length) return;
    cambiado.current = true; aMano.current = true;
    setBorrador(b => {
      const redes = { ...b.redes };
      Object.keys(lectura.redes).forEach(id => {
        const nuevo = { ...(redes[id] || {}), ...lectura.redes[id] };
        if (nuevo.inversion !== undefined && !nuevo.moneda && esRedPauta(id)) nuevo.moneda = monedaUsual;
        redes[id] = nuevo;
      });
      return { ...b, redes };
    });
    const n = lectura.entendido.length;
    setRed(lectura.entendido[0].red);
    setRecien(new Set(lectura.entendido.map(x => `${x.red}.${x.campo}`)));
    clearTimeout(recienReloj.current);
    recienReloj.current = setTimeout(() => setRecien(null), 1900);
    setFocoLect(null);
    setMensaje(`Pasé ${n} ${n === 1 ? 'dato' : 'datos'} al formulario: revisalos y guardá.`);
    setFrase('');
  };
  // Cómo se entendió lo escrito en un campo («15 mil» = 15,000), o que no se entiende.
  const leidoDe = (crudo, plata) => {
    if (crudo === undefined || crudo === null || crudo === '' || typeof crudo === 'number') return null;
    const n = R.numero(crudo, { entero: !plata });
    if (n === null) return { mal: true };
    const t = String(crudo).trim();
    return t === String(n) || t === fmtN(n) ? null : { n };
  };

  const importarCsv = async (file) => {
    if (!file) return;
    const texto = await file.text();
    const r = R.leerCsvMetaAds(texto);
    const aplicar = (b) => ({
      ...b,
      redes: { ...b.redes, meta_ads: { ...(b.redes.meta_ads || {}), ...r.totales, ...(r.moneda ? { moneda: r.moneda } : {}) } },
      // Las filas reemplazan las de su nivel (campañas, conjuntos o anuncios).
      anuncios: R.juntarFilas(b.anuncios, r.anuncios, r.nivel),
      // Con desglose por día, el avance queda exacto día por día.
      ...(r.avance && r.avance.length ? { avance: R.juntarAvance(b.avance, r.avance) } : {}),
      fuentes: [...(b.fuentes || []), { red: 'meta_ads', tipo: 'csv', archivo: file.name.slice(0, 120), at: new Date().toISOString() }],
      // El informe llega hasta una fecha: los datos son «del 1 al» esa fecha.
      ...(r.corte ? { corte: r.corte } : {}),
    });
    const avisosCsv = r.corte && r.mes && !R.enCurso(r.mes, hoy)
      ? [...r.avisos, `El informe llega al ${Number(r.corte.slice(8, 10))} y ${R.nombreMes(r.mes)} ya cerró: faltan días. Exportalo del 1 al ${R.ultimoDia(r.mes)}.`]
      : r.avisos;
    // Por campaña, el mensaje de siempre (lo lee la carga diaria).
    const cuantos = r.nivel && r.nivel !== 'campana' ? `${r.anuncios.length} ${r.nivel === 'conjunto' ? 'conjuntos de anuncios' : 'anuncios'}${r.avance && r.avance.length ? ' con desglose por día' : ''}` : `${r.anuncios.length} anuncios`;
    const mensajeCsv = `CSV leído: ${cuantos}${r.corte ? `, datos al ${Number(r.corte.slice(8, 10))}` : ''}. Revisá y guardá.`;
    if (r.mes && r.mes !== mes) {
      const ok = await uiConfirm({ title: 'El informe es de otro mes', message: `El CSV es de ${R.nombreMes(r.mes)}. ¿Lo cargo en ${R.nombreMes(r.mes)}?`, confirmLabel: `Ir a ${R.nombreMes(r.mes)}` });
      if (!ok) return;
      csvPendiente.current = { mes: r.mes, aplicar, avisos: avisosCsv, mensaje: mensajeCsv };
      setMes(r.mes);
      return;
    }
    cambiado.current = true;
    setBorrador(aplicar);
    setRed('meta_ads');
    setAvisos(avisosCsv);
    setMensaje(mensajeCsv);
    if (r.nivel) setNivel(r.nivel);
  };

  const guardarMes = async () => {
    if (!clienteId) return;
    const malos = noSeEntiende();
    if (malos.length) { setMensaje(`No entiendo ${malos[0]}: corregilo o borralo antes de guardar.`); return; }
    const n = R.normalizar({ ...borrador, id: R.docId(clienteId, mes), clientId: clienteId, mes });
    const fuentes = [...(borrador.fuentes || [])];
    if (aMano.current || !fuentes.length) fuentes.push({ tipo: 'manual', at: new Date().toISOString() });
    setGuardando(true);
    try {
      const corte = R.enCurso(mes, hoy) ? (R.esFecha(borrador.corte) ? borrador.corte : hoy) : null;
      const punto = R.puntoDeAvance(n, corte || `${mes}-${String(R.ultimoDia(mes)).padStart(2, '0')}`);
      const avance = [...(borrador.avance || []).filter(a => a.fecha !== punto.fecha), punto].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-62);
      await guardar({ id: n.id, clientId: clienteId, mes, redes: n.redes, ventas: n.ventas, notas: n.notas, anuncios: n.anuncios, fuentes: fuentes.slice(-50), avance, ...(corte ? { corte } : {}) });
      cambiado.current = false; aMano.current = false;
      // Lo guardado queda en el formulario (el avance con esta carga incluida).
      setBorrador(x => ({ ...x, avance, ...(corte ? { corte } : {}) }));
      setMensaje(`✓ Guardado ${R.nombreMes(mes)}`);
    } catch (e) {
      setMensaje(e && e.code === 'permission-denied' ? 'No tenés permiso para guardar resultados.' : 'No se pudo guardar. Revisá la conexión.');
    } finally { setGuardando(false); }
  };

  const ultimaFuente = (actual && actual.fuentes && actual.fuentes.length) ? actual.fuentes[actual.fuentes.length - 1] : null;
  // Pestañas de la carga: una por red. Las ventas del cliente no se cargan (Axioma no las lleva).
  const PESTANAS = R.REDES.map(x => ({ id: x.id, label: x.label }));
  const redDef = R.REDES.find(x => x.id === red) || null;
  const valorRed = (redDef && borrador.redes[red]) || {};
  const conDatos = (id) => {
    const o = borrador.redes[id];
    return !!o && Object.keys(o).some(k => k !== 'moneda' && o[k] !== '' && o[k] !== undefined && o[k] !== null);
  };
  const nombreCampo = (campo) => (R.METRICAS[campo] ? R.METRICAS[campo].label : campo);
  const nombreRed = (id) => (R.REDES.find(x => x.id === id) || {}).label || id;
  // Lo que no se entiende no se descarta callado: se avisa antes de guardar.
  const noSeEntiende = () => {
    const out = [];
    const revisar = (o, donde) => Object.keys(o || {}).forEach(k => {
      if (k !== 'moneda' && typeof o[k] === 'string' && o[k].trim() && R.numero(o[k]) === null) out.push(`«${o[k].trim()}» en ${nombreCampo(k)}${donde ? ` (${donde})` : ''}`);
    });
    Object.keys(borrador.redes || {}).forEach(id => revisar(borrador.redes[id], nombreRed(id)));
    return out;
  };
  const cuandoCargo = (f) => {
    if (!f || !f.at) return '';
    const t = new Date(f.at);
    return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('es-HN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };

  if (!lista.length) {
    return <div className="panel crop"><div className="panel-body dim">Todavía no hay clientes. Creá uno en Clientes para cargar sus resultados.</div></div>;
  }

  // Cifras del mes. La inversión no es buena ni mala: va en gris.
  const leadsDia = hayPauta && diaDatos > 0 ? Math.round(s.resultados / diaDatos) : null;
  const cifras = hayPauta ? [
    { l: 'Leads', v: fmtN(s.resultados), sub: s.leads > 0 && s.mensajes > 0 ? `${fmtN(s.mensajes)} por mensaje · ${fmtN(s.leads)} por formulario` : (s.leads > 0 ? 'por formulario' : 'cada conversación es un lead'), delta: <Delta valor={d('resultados')} contra={contraTxt} />, acento: true },
    { l: 'Costo por lead', v: s.costoPorResultado !== null ? fmtPlata(s.moneda, s.costoPorResultado) : '—', delta: <Delta valor={d('costoPorResultado')} alReves contra={contraTxt} /> },
    { l: 'Inversión', v: fmtInversion(s.inversion), delta: <Delta valor={d('inversion')} neutro contra={contraTxt} /> },
    { l: 'Leads por día', v: fmtN(leadsDia), sub: sem ? `${fmtN(Math.round(sem.ultima.resultados / 7))} en los últimos 7 días` : `promedio de ${diaDatos} ${diaDatos === 1 ? 'día' : 'días'}` },
    cierre && { l: 'Cierre estimado', v: `${fmtN(cierre.resultados)} leads`, sub: `${fmtPlata(cierre.moneda || monedaPauta, cierre.inversion)} de pauta si sigue ${cierre.ritmo === 'semana' ? 'como los últimos 7 días' : 'al ritmo del mes'}` },
  ].filter(Boolean) : [];
  // Entrega de la cuenta (sólo si la carga la trae).
  const alc = typeof pauta.alcance === 'number' && pauta.alcance > 0 ? pauta.alcance : null;
  const imp = typeof pauta.impresiones === 'number' && pauta.impresiones > 0 ? pauta.impresiones : null;
  const inv = s.moneda ? s.inversion[s.moneda] : null;
  // Sin impresiones no hay entrega completa (los clics solos son de alguna campaña).
  const entrega = imp ? [
    alc && { l: 'Alcance', v: fmtN(alc), sub: alc && (vista.anuncios || []).length > 1 ? 'suma de las filas' : '' },
    { l: 'Impresiones', v: fmtN(imp) },
    alc && { l: 'Frecuencia', v: (imp / alc).toFixed(1), sub: 'veces por persona' },
    inv && { l: 'CPM', v: fmtPlata(monedaPauta, Math.round((inv / imp) * 100000) / 100), sub: 'costo por mil impresiones' },
    pauta.clics > 0 && { l: 'CTR', v: `${Math.round((pauta.clics / imp) * 10000) / 100} %`, sub: 'clics en el enlace' },
    pauta.clics > 0 && inv && { l: 'Costo por clic', v: fmtPlata(monedaPauta, Math.round((inv / pauta.clics) * 100) / 100) },
  ].filter(Boolean) : [];
  const hayOrganico = typeof s.reproducciones === 'number' || typeof s.interacciones === 'number' || typeof s.seguidoresNuevos === 'number' || s.alcanceOrganico > 0;
  const ca = hayPauta ? R.contraAnterior(docsVista, mes, hoy) : null;
  // La hora ya termina en «a. m.»: el punto final sólo si falta.
  const descPauta = `Meta Ads y redes, ${cerrado ? `todo ${R.nombreMes(mes)}` : `del 1 al ${diasVista} de ${R.nombreMes(mes).split(' ')[0]}`}${ultimaFuente ? ` · última carga ${cuandoCargo(ultimaFuente)}${ultimaFuente.tipo === 'csv' ? ' (CSV)' : ''}` : ''}`;

  return (
    <div className="resultados">
      <div className="page-head">
        <div>
          {onVolver
            ? <button className="resultados-volver" onClick={onVolver}><Icon name="arrow-l" size={11} /> Clientes</button>
            : <div className="page-kicker">Clientes</div>}
          <div className="page-title">Resultados{cliente ? <span className="resultados-titulo-cliente"> · {cliente.nombre}</span> : null}</div>
          <div className="page-desc">
            {hayPauta
              ? (descPauta.endsWith('.') ? descPauta : `${descPauta}.`)
              : 'Datos netos de cada mes calendario, aparte del plan vendido. Se cargan con el CSV de Meta Ads o escritos como se dicen.'}
          </div>
        </div>
        <div className="resultados-controles">
          <select className="select" value={clienteId} onChange={e => setClienteId(e.target.value)} aria-label="Cliente">
            {lista.map(cl => <option key={cl.id} value={cl.id}>{cl.nombre}{cl.empresa && cl.empresa !== cl.nombre ? ` · ${cl.empresa}` : ''}</option>)}
          </select>
          <div className="resultados-mes" role="group" aria-label="Mes">
            <button className="btn sm" onClick={() => setMes(R.mesAnterior(mes))} aria-label="Mes anterior"><Icon name="arrow-l" size={12} /></button>
            <span className="resultados-mes__nombre">{R.nombreMes(mes)}{!cerrado && <span className="resultados-curso">en curso · día {diasVista} de {R.ultimoDia(mes)}</span>}</span>
            <button className="btn sm" onClick={() => setMes(R.sumarMeses(mes, 1))} disabled={mes >= R.mesActual(hoy)} aria-label="Mes siguiente"><Icon name="arrow-r" size={12} /></button>
          </div>
        </div>
      </div>

      {estado === 'sin-acceso' && <div className="panel crop" style={{ marginBottom: 16 }}><div className="panel-body dim">Sólo el equipo comercial ve los resultados (hay montos de pauta).</div></div>}
      {estado === 'error' && <div className="panel crop" style={{ marginBottom: 16 }}><div className="panel-body" style={{ color: 'var(--danger)' }}>No se pudieron leer los resultados. Recargá la página.</div></div>}

      {hayPauta ? (
        <>
          <Diagnostico items={diag} cerrado={cerrado} />

          <div className="rs-cifras">
            {cifras.map(x => (
              <div key={x.l} className={`kpi rs-cifra${x.acento ? ' rs-cifra--acento' : ''}`}>
                <div className="label">{x.l}</div>
                <div className="value">{x.v}</div>
                {x.sub && <div className="rs-cifra-sub">{x.sub}</div>}
                {x.delta}
              </div>
            ))}
          </div>
          {entrega.length > 0 && (
            <div className="rs-entrega" aria-label="Entrega de los anuncios">
              {entrega.map(x => <div key={x.l}><span className="dim">{x.l}</span><b className="mono">{x.v}</b>{x.sub && <small className="dim">{x.sub}</small>}</div>)}
            </div>
          )}

          <div className="rs-dos">
            <div className="panel crop rs-curva">
              <div className="panel-head"><div className="panel-title">Leads del mes <span className="dim">· acumulados{!cerrado && cierre ? ', y hacia dónde va' : ''}</span></div></div>
              <div className="panel-body">
                <CurvaLeads puntos={puntos} ultimoDia={ultimoDiaMes} proyeccion={cierre ? cierre.resultados : (proy ? proy.resultados : null)} anteriorTotal={anteriorTotal} anteriorDias={R.ultimoDia(R.mesAnterior(mes))} hoyDia={cerrado ? 0 : diasVista} />
                <div className="rc-leyenda">
                  <span><i className="rcl-linea" />Leads acumulados</span>
                  {!cerrado && (cierre || proy) && <span><i className="rcl-proy" />{cierre && cierre.ritmo === 'semana' ? 'Si sigue como los últimos 7 días' : 'Si sigue igual'}</span>}
                  {anteriorTotal > 0 && <span><i className="rcl-ant" />Ritmo de {mesAnt}</span>}
                </div>
                <ContraAnterior ca={ca} s={s} moneda={monedaPauta} mesAnt={mesAnt} mesNombre={R.nombreMes(mes).split(' ')[0]} ritmoTxt={cierre && cierre.ritmo === 'semana' ? 'los últimos 7 días' : 'este mes'} />
              </div>
            </div>
            <PanelSemana sem={sem} dias={dias14} moneda={monedaPauta} cerrado={cerrado} />
          </div>

          <div className={campFino.filas.length > 0 ? 'rs-dos rs-dos--parejo' : 'rs-uno'}>
            <PanelEmbudo key={`${clienteId}-${mes}`} e={emb} moneda={monedaPauta} aprox={(vista.anuncios || []).length > 1} />
            {campFino.filas.length > 0 && <PanelRanking rk={rk} moneda={monedaPauta} nivel={fino} promedio={campFino.promedio} />}
          </div>

          <PanelDetalle vista={vista} nivel={nivel} setNivel={setNivel} anterior={anterior} moneda={monedaPauta} mesAnt={mesAntCorto} cuenta={s.costoPorResultado} />
        </>
      ) : (
        <div className="panel crop rs-sin-datos">
          <div className="panel-body">
            <b>Todavía no hay datos de pauta de {R.nombreMes(mes)}.</b>
            <span className="dim">Escribilos abajo, en «Cargar datos», como los dirías («invertimos L 12 mil y llegaron 950 mensajes»), o importá el CSV del Administrador de anuncios.</span>
          </div>
        </div>
      )}

      {/* Orgánico: sólo lo que tiene datos (una tarjeta en «—» no dice nada). */}
      {hayOrganico && (
        <div className="rs-organico">
          <div className="rs-seccion">Orgánico <span className="dim">· sin pauta</span></div>
          <div className="kpi-grid resultados-kpis">
            {typeof s.reproducciones === 'number' && <div className="kpi"><div className="label">Visualizaciones</div><div className="value">{fmtN(s.reproducciones)}</div><Delta valor={d('reproducciones')} contra={contraTxt} /><Proyeccion texto={proy && proy.reproducciones !== null ? fmtN(proy.reproducciones) : null} /></div>}
            {typeof s.interacciones === 'number' && <div className="kpi"><div className="label">Interacciones</div><div className="value">{fmtN(s.interacciones)}</div><Delta valor={d('interacciones')} contra={contraTxt} /><Proyeccion texto={proy && proy.interacciones !== null ? fmtN(proy.interacciones) : null} /></div>}
            {s.alcanceOrganico > 0 && <div className="kpi"><div className="label">Alcance (sumado)</div><div className="value">{fmtN(s.alcanceOrganico)}</div><Delta valor={d('alcanceOrganico')} contra={contraTxt} /></div>}
            {typeof s.seguidoresNuevos === 'number' && <div className="kpi"><div className="label">Seguidores nuevos</div><div className="value">{fmtN(s.seguidoresNuevos)}</div><Delta valor={d('seguidoresNuevos')} contra={contraTxt} /><Proyeccion texto={proy && proy.seguidoresNuevos !== null ? fmtN(proy.seguidoresNuevos) : null} /></div>}
          </div>
        </div>
      )}

      <div className="metrics-grid-2 rs-abajo">
        <div className="panel crop">
          <div className="panel-head"><div className="panel-title">Últimos 6 meses <span className="dim">· {cliente ? cliente.nombre : ''}</span></div></div>
          <div className="panel-body" style={{ overflowX: 'auto' }}>
            <table className="resultados-tabla">
              <thead><tr><th>Mes</th><th>Inversión</th><th>Leads</th><th>Costo / lead</th>{hayAlcance && <th>Alcance</th>}{haySeguidores && <th>Seguidores</th>}</tr></thead>
              <tbody>
                {historial.map(m => {
                  const r = R.resumen(docs[m] || {});
                  return (
                    <tr key={m} className={m === mes ? 'is-actual' : ''} onClick={() => setMes(m)} style={{ cursor: 'pointer' }}>
                      <td>{R.nombreMes(m)}{R.enCurso(m, hoy) && <span className="resultados-curso">{docs[m] && docs[m].corte ? `al ${Number(docs[m].corte.slice(8, 10))}` : 'en curso'}</span>}</td>
                      <td className="mono">{docs[m] ? fmtInversion(r.inversion) : <span className="dim">sin datos</span>}</td>
                      <td className="mono">{docs[m] && typeof r.resultados === 'number' ? (
                        <span className="rt-barra-celda"><span className="rt-barra" style={{ width: `${Math.max(3, Math.round((r.resultados / maxLeadsHist) * 64))}px` }} />{fmtN(r.resultados)}</span>
                      ) : (docs[m] ? '—' : '')}</td>
                      <td className="mono">{docs[m] && r.costoPorResultado !== null ? fmtPlata(r.moneda, r.costoPorResultado) : ''}</td>
                      {hayAlcance && <td className="mono">{docs[m] ? fmtN(r.alcance) : ''}</td>}
                      {haySeguidores && <td className="mono">{docs[m] ? fmtN(r.seguidoresNuevos) : ''}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {(vista.avance || []).length > 0 ? (
          <div className="panel crop">
            <div className="panel-head"><div className="panel-title">Avance del mes <span className="dim">· cada carga, acumulado a su fecha</span></div></div>
            <div className="panel-body" style={{ overflowX: 'auto' }}>
              <table className="resultados-tabla">
                <thead><tr><th>Datos al</th><th>Inversión</th><th>Leads</th><th>Nuevos</th><th>Por día</th>{haySeguidores && <th>Seguidores nuevos</th>}</tr></thead>
                <tbody>
                  {[...vista.avance].reverse().map((a, i, arr) => {
                    const prev = arr[i + 1];
                    const nuevos = typeof a.resultados === 'number' ? a.resultados - (prev && typeof prev.resultados === 'number' ? prev.resultados : 0) : null;
                    const nDias = prev ? diasEntre(prev.fecha, a.fecha) : Number(a.fecha.slice(8, 10));
                    return (
                      <tr key={a.fecha}>
                        <td className="mono">{a.fecha.slice(8, 10)}/{a.fecha.slice(5, 7)}</td>
                        <td className="mono">{a.inversion !== null && a.inversion !== undefined ? fmtPlata(a.moneda || 'USD', a.inversion) : '—'}</td>
                        <td className="mono">{fmtN(a.resultados)}</td>
                        <td className="mono dim">{nuevos !== null ? `+${fmtN(nuevos)}${nDias > 1 ? ` en ${nDias} días` : ''}` : '—'}</td>
                        <td className="mono">{nuevos !== null && nDias > 0 ? fmtN(Math.round(nuevos / nDias)) : '—'}</td>
                        {haySeguidores && <td className="mono">{fmtN(a.seguidoresNuevos)}</td>}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : <div />}
      </div>

      <div className="panel crop rs-carga">
        <div className="panel-head" style={{ flexWrap: 'wrap', gap: 8 }}>
          <div className="panel-title">Cargar datos <span className="dim">de {R.nombreMes(mes)}</span></div>
          <label className="btn sm" style={{ marginLeft: 'auto', cursor: 'pointer' }} title="Administrador de anuncios › Exportar › CSV, del 1 a la fecha de hoy (o al último día si el mes ya cerró). Sirve por campaña, por conjunto o por anuncio, con o sin desglose por día.">
            <Icon name="dl" size={11} /> Importar CSV de Meta Ads
            <input type="file" accept=".csv,text/csv" style={{ display: 'none' }} onChange={e => { importarCsv(e.target.files && e.target.files[0]); e.target.value = ''; }} />
          </label>
          {actual && !cambiado.current && (
            <button className="btn sm" onClick={() => setCargaAbierta(v => !v)} aria-expanded={mostrarCarga}>{mostrarCarga ? 'Cerrar' : 'Escribir datos'}</button>
          )}
        </div>
        {!mostrarCarga && (
          <div className="panel-body dim" style={{ fontSize: 13 }}>
            {mensaje || (ultimaFuente ? `Última carga: ${ultimaFuente.tipo === 'csv' ? `CSV ${ultimaFuente.archivo || ''}` : 'manual'} · ${cuandoCargo(ultimaFuente)}` : '')}
            {actual && actual.corte ? ` · datos al ${Number(actual.corte.slice(8, 10))}` : ''}
            {actual && actual.notas ? <div className="resultados-nota">{actual.notas}</div> : null}
          </div>
        )}
        {mostrarCarga && <div className="panel-body">
          {!cerrado && (
            <label className="field resultados-corte" title="Hasta qué día llegan los datos que cargás (el informe de Meta del 1 a esa fecha)">
              <span>Datos del 1 al</span>
              <input className="input mono" type="date" min={`${mes}-01`} max={hoy} value={borrador.corte || hoy} style={{ colorScheme: 'dark' }}
                onChange={e => { cambiado.current = true; setBorrador(b => ({ ...b, corte: e.target.value || hoy })); }} />
            </label>
          )}
          <div className="rs-escribir">
            <div className="rs-escribir-col">
              <label className="rs-escribir-tit" htmlFor="rs-escrito">Escribilo como lo dirías</label>
              <div className="rs-escrito">
                <EspejoEscrito texto={frase} marcas={lectura ? lectura.marcas : []} foco={focoLect} />
                <textarea id="rs-escrito" ref={escritoRef} rows="3" value={frase} spellCheck={false} onChange={e => setFrase(e.target.value)}
                  placeholder="Invertimos L 12 mil y llegaron 950 mensajes; alcance 85 mil. Instagram: 300 seguidores nuevos y 12 mil reproducciones." />
              </div>
            </div>
            <div className="rs-escribir-col">
              <div className="rs-escribir-tit" id="rs-entendi">Lo que entendí</div>
              <div className="rs-lectura" aria-live="polite" aria-labelledby="rs-entendi">
                {!lectura || (!lectura.entendido.length && !lectura.dudas.length) ? (
                  <p className="rs-lectura-vacia">Cada número que entienda aparece acá, con el dato al que va. No se guarda nada hasta que lo pases al formulario y guardes.</p>
                ) : (
                  <>
                    {gruposLectura(lectura.entendido).map(g => (
                      <div key={g.red} className="rs-lect-grupo">
                        <div className="rs-lect-red">{nombreRed(g.red)}</div>
                        {g.filas.map(x => (
                          <div key={x.campo} className={`rs-lect-fila${focoLect && focoLect.red === x.red && focoLect.campo === x.campo ? ' es-foco' : ''}`}
                            onMouseEnter={() => setFocoLect({ red: x.red, campo: x.campo })} onMouseLeave={() => setFocoLect(null)}>
                            <i aria-hidden="true" />
                            <span>{nombreCampo(x.campo)}</span>
                            <b key={x.valor} className="mono">{x.campo === 'inversion' ? fmtPlata(x.moneda || (borrador.redes[x.red] || {}).moneda || monedaPauta, x.valor) : fmtN(x.valor)}</b>
                          </div>
                        ))}
                      </div>
                    ))}
                    {lectura.dudas.map((t, i) => <div key={`duda-${i}`} className="rs-lect-fila rs-lect-duda"><i aria-hidden="true" /><span>{t}</span></div>)}
                    <button className="btn sm primary" onClick={usarFrase} disabled={!lectura.entendido.length}>Pasar al formulario</button>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="rs-campos-tit">O campo por campo</div>
          <div className="segmented resultados-redes" role="tablist" aria-label="Red">
            {PESTANAS.map(x => (
              <button key={x.id} role="tab" aria-selected={red === x.id} className={red === x.id ? 'on' : ''} onClick={() => setRed(x.id)}>
                {x.label}
                {conDatos(x.id) && <i className={`rs-tab-dato${recien && [...recien].some(k => k.startsWith(`${x.id}.`)) ? ' es-recien' : ''}`} aria-hidden="true" />}
                {conDatos(x.id) && <span className="rs-oculto"> (con datos)</span>}
              </button>
            ))}
          </div>
          <div className="resultados-campos">
            {redDef && redDef.pauta && (
              <label className="field"><span>Moneda</span>
                <select className="select" value={valorRed.moneda || monedaUsual} onChange={e => setCampo(red, 'moneda', e.target.value)}>
                  {R.MONEDAS.map(m => <option key={m} value={m}>{m}</option>)}
                </select>
              </label>
            )}
            {(redDef ? redDef.campos : []).map(id => ({ id, label: R.METRICAS[id].label, ayuda: R.METRICAS[id].ayuda })).map(c => {
              const crudo = valorRed[c.id];
              const plata = c.id === 'inversion';
              const leido = leidoDe(crudo, plata);
              return (
                <label key={c.id} className={`field${recien && recien.has(`${red}.${c.id}`) ? ' rs-campo--recien' : ''}`} title={c.ayuda}>
                  <span>{c.label}</span>
                  <input className="input mono" placeholder="—" value={crudo ?? ''} onChange={e => setCampo(red, c.id, e.target.value)} />
                  {leido && <small className={`rs-leido${leido.mal ? ' rs-leido--mal' : ''}`}>{leido.mal ? 'no lo entiendo' : `= ${plata ? fmtPlata(valorRed.moneda || monedaUsual, leido.n) : fmtN(leido.n)}`}</small>}
                </label>
              );
            })}
          </div>
          <label className="field" style={{ marginTop: 14 }}><span>Notas del mes</span>
            <textarea className="textarea" rows="2" value={borrador.notas} placeholder="Qué pasó este mes: campaña especial, feriado, cambio de oferta…" onChange={e => { cambiado.current = true; aMano.current = true; setBorrador(b => ({ ...b, notas: e.target.value })); }} /></label>
          {avisos.length > 0 && <div className="resultados-avisos">{avisos.map((a, i) => <div key={i}>· {a}</div>)}</div>}
          <div className="resultados-pie">
            <span className="dim" style={{ fontSize: 13 }}>
              {mensaje || (ultimaFuente ? `Última carga: ${ultimaFuente.tipo === 'csv' ? `CSV ${ultimaFuente.archivo || ''}` : 'manual'} · ${cuandoCargo(ultimaFuente)}` : 'Sin datos cargados para este mes')}
            </span>
            <button className="btn primary" onClick={guardarMes} disabled={guardando || estado === 'sin-acceso'}>{guardando ? 'Guardando…' : `Guardar ${R.nombreMes(mes)}`}</button>
          </div>
        </div>}
      </div>
    </div>
  );
}
