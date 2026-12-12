// ═══════════════════════════════════════════════════════════════
// Axioma · Pedidos con puntos (ADR-0005, 2026-12-10)
//
// La bandeja de lo que los clientes piden desde su portal. Cada pedido
// aparta puntos del cliente y espera acá hasta que el equipo:
//   · lo agenda: Axioma propone las fechas con la misma agenda que usa el
//     servidor (LoopaPuntos.agenda) y se pueden cambiar; al confirmar se
//     crean las tarjetas en el tablero del cliente, o
//   · se lo devuelve con una nota: los puntos vuelven a su saldo.
// La ven el Dueño y los rangos con «Gastar puntos». Lee loopa_point_orders
// (las reglas se lo permiten a esos rangos); escribe sólo el servidor.
// ═══════════════════════════════════════════════════════════════

const PED_ESTADOS = {
  enviado: { label: 'Por agendar', tono: 'warn' },
  agendado: { label: 'Agendado', tono: 'ok' },
  devuelto: { label: 'Devuelto al cliente', tono: 'dim' },
  cancelado: { label: 'Lo canceló el cliente', tono: 'dim' },
};
const pedPts = (n) => `${Number(n || 0).toLocaleString('es-HN')} ${Math.abs(Number(n || 0)) === 1 ? 'punto' : 'puntos'}`;
const pedQue = (p) => (p.lineas || []).map(l => (l.cantidad > 1 ? `${l.nombre} ×${l.cantidad}` : l.nombre)).join(' + ') || p.titulo || 'Pedido';
const pedDia = (s) => (s ? parseYmd(s).toLocaleDateString('es-HN', { weekday: 'short', day: 'numeric', month: 'short' }) : '—');
const pedCuando = (iso) => {
  if (!iso) return '';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'recién';
  if (min < 60) return `hace ${min} min`;
  if (min < 60 * 24) return `hace ${Math.round(min / 60)} h`;
  const d = Math.round(min / 1440);
  return d === 1 ? 'ayer' : `hace ${d} días`;
};

// El detalle de un pedido por agendar: qué pidió, su nota, las fechas
// propuestas (editables) y las dos salidas.
function PedidoAgenda({ p, cliente, servidorListo, servidorFalta, showToast }) {
  const [inicio, setInicio] = useState(today());
  const [cambios, setCambios] = useState({});
  const [devolver, setDevolver] = useState(null); // null | nota
  const [enviando, setEnviando] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setInicio(today()); setCambios({}); setDevolver(null); setError(''); }, [p.id]);

  const lineas = p.lineas || [];
  const porLinea = Object.fromEntries(lineas.map(l => [l.lineId, l]));
  const piezas = LoopaPuntos.agenda(lineas, inicio).map(a => ({
    ...a,
    nombre: a.total > 1 ? `${porLinea[a.lineId].nombre} ${a.n}/${a.total}` : porLinea[a.lineId].nombre,
    propuesta: a.fecha,
    fecha: cambios[a.key] || a.fecha,
  }));
  const fechas = piezas.map(x => x.fecha).sort();
  const minFecha = LoopaPuntos.sumarDias(today(), -7);
  const maxFecha = LoopaPuntos.sumarDias(today(), 366);
  const fechaOk = (f) => LoopaPuntos.fechaReal(f) && f >= minFecha && f <= maxFecha;
  const listo = servidorListo && !enviando && fechaOk(inicio) && piezas.length > 0 && piezas.every(x => fechaOk(x.fecha));

  const agendar = async () => {
    if (!listo) return;
    setEnviando('agendar'); setError('');
    try {
      const r = await window.functions.httpsCallable('loopaPointsSchedule')({
        pedidoId: p.id, inicio,
        piezas: piezas.filter(x => x.fecha !== x.propuesta).map(x => ({ key: x.key, fecha: x.fecha })),
      });
      const n = (r && r.data && r.data.tarjetas) || piezas.length;
      showToast(`Listo: ${n} ${n === 1 ? 'tarjeta' : 'tarjetas'} de ${cliente} en el tablero`, 'ok');
    } catch (e) {
      setError((e && e.message) || 'No se pudo agendar el pedido.');
      setEnviando('');
    }
  };
  const devolverAlCliente = async () => {
    if (!servidorListo || enviando || devolver === null) return;
    setEnviando('devolver'); setError('');
    try {
      const r = await window.functions.httpsCallable('loopaPointsReturn')({ pedidoId: p.id, nota: devolver.trim() });
      const d = (r && r.data) || {};
      showToast(d.puntos > 0
        ? `Le devolviste el pedido a ${cliente}: ${d.puntos === 1 ? 'volvió' : 'volvieron'} ${pedPts(d.puntos)}${d.perdidos ? ` (${pedPts(d.perdidos)} no, porque ya no estaban vigentes)` : ''}`
        : `Le devolviste el pedido a ${cliente}. Sus puntos ya no estaban vigentes, así que no volvieron a su saldo`, 'ok');
    } catch (e) {
      setError((e && e.message) || 'No se pudo devolver el pedido.');
      setEnviando('');
    }
  };

  return (
    <div className="panel crop ped-detalle" data-test="pedido-detalle">
      <div className="panel-head">
        <div className="panel-title">{cliente}</div>
        <span className="ped-sub" style={{ marginLeft: 'auto' }}>Lo envió {pedCuando(p.at)} desde su portal</span>
      </div>
      <div className="panel-body">
        <div className="ped-lineas">
          {lineas.map(l => (
            <div key={l.lineId} className="ped-linea">
              <span>{l.nombre}{l.cantidad > 1 && <span className="ped-x"> ×{l.cantidad}</span>}</span>
              <span className="tnum ped-dim">{pedPts(l.total !== undefined ? l.total : l.puntos)}</span>
            </div>
          ))}
          <div className="ped-linea ped-total">
            <span>Total</span>
            <span className="tnum">{pedPts(p.puntos)} <span className="ped-dim">· {L(LoopaPuntos.enLempiras(p.puntos))}</span></span>
          </div>
        </div>
        {p.nota && <div className="ped-nota"><span className="ped-dim">Nota del cliente</span>{p.nota}</div>}

        <div className="ped-agenda-cab">
          <div>
            <div className="ped-titulo">Fechas de entrega</div>
            <div className="ped-sub">Cada pieza arranca cuando terminan sus días de producción; el resto se reparte en 30 días. Cambiá las que quieras.</div>
          </div>
          <label className="ped-inicio">
            <span>Empieza el</span>
            <input className="input mini mono" type="date" value={inicio} min={minFecha} max={maxFecha} style={{ colorScheme: 'dark' }}
              onChange={e => { setInicio(e.target.value || today()); setCambios({}); }} />
          </label>
        </div>
        <div className="ped-piezas">
          {piezas.map(x => (
            <div key={x.key} className={`ped-pieza ${x.fecha !== x.propuesta ? 'cambiada' : ''}`}>
              <span className="ped-pieza-nombre">{x.nombre}</span>
              <span className="ped-dim ped-pieza-dia">{pedDia(x.fecha)}</span>
              <input className="input mini mono" type="date" aria-label={`Fecha de ${x.nombre}`} value={x.fecha} min={minFecha} max={maxFecha} style={{ colorScheme: 'dark' }}
                onChange={e => { const f = e.target.value; setCambios(c => { const n = { ...c }; if (!f || f === x.propuesta) delete n[x.key]; else n[x.key] = f; return n; }); }} />
            </div>
          ))}
        </div>
        {fechas.length > 0 && <div className="ped-sub" style={{ marginTop: 8 }}>{piezas.length} {piezas.length === 1 ? 'tarjeta' : 'tarjetas'} · {fechas[0] === fechas[fechas.length - 1] ? `el ${pedDia(fechas[0])}` : `del ${pedDia(fechas[0])} al ${pedDia(fechas[fechas.length - 1])}`}. {piezas.length === 1 ? 'Entra en la primera columna del tablero y el cliente la ve' : 'Entran en la primera columna del tablero y el cliente las ve'} en su portal.</div>}

        {error && <div className="ped-error" role="alert">{error}</div>}
        {servidorFalta && <div className="ped-sub" style={{ marginTop: 10 }}>Agendar y devolver se activan cuando se publiquen las funciones nuevas.</div>}

        {devolver === null ? (
          <div className="ped-acciones">
            <button className="btn primary" disabled={!listo} onClick={agendar}>{enviando === 'agendar' ? 'Agendando…' : 'Agendar'}</button>
            <button className="btn ghost" disabled={!servidorListo || !!enviando} onClick={() => setDevolver('')}>Devolver al cliente</button>
          </div>
        ) : (
          <div className="ped-devolver">
            <div className="ped-titulo">Devolver al cliente</div>
            <div className="ped-sub">Los puntos vuelven a su saldo. La nota la lee en su portal.</div>
            <textarea className="input" rows={2} maxLength={300} autoFocus placeholder="Ej. Ese reel lo hacemos en enero, pedilo de nuevo la semana que viene" aria-label="Nota para el cliente"
              value={devolver} disabled={!!enviando} onChange={e => setDevolver(e.target.value)} />
            <div className="ped-acciones">
              <button className="btn primary" disabled={!servidorListo || !!enviando || !devolver.trim()} onClick={devolverAlCliente}>{enviando === 'devolver' ? 'Devolviendo…' : 'Devolver con esta nota'}</button>
              <button className="btn ghost" disabled={!!enviando} onClick={() => setDevolver(null)}>Volver</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Pedidos({ showToast, clientes = [] }) {
  const [pendientes, setPendientes] = useState(null);
  const [recientes, setRecientes] = useState([]);
  const [error, setError] = useState('');
  const [sel, setSel] = useState('');
  // ¿El servidor publicado ya agenda pedidos? Mientras se pregunta, los
  // botones esperan sin aviso; el aviso sale sólo si de verdad falta publicar.
  const srv = window.LoopaPuntosServidor ? window.LoopaPuntosServidor.use() : 'listo';
  const conPedidos = !window.LoopaPuntosServidor || window.LoopaPuntosServidor.pedidos();
  const servidorListo = srv === 'listo' && conPedidos;
  const servidorFalta = srv === 'falta' || (srv === 'listo' && !conPedidos);

  useEffect(() => {
    if (!window.db) { setPendientes([]); return undefined; }
    const col = window.db.collection('loopa_point_orders');
    const caer = () => { setPendientes([]); setError('Tu rango no ve los pedidos con puntos.'); };
    const u1 = col.where('estado', '==', 'enviado').onSnapshot(q => setPendientes(q.docs.map(d => ({ id: d.id, ...d.data() }))), caer);
    const u2 = col.orderBy('at', 'desc').limit(30).onSnapshot(q => setRecientes(q.docs.map(d => ({ id: d.id, ...d.data() })).filter(p => p.estado !== 'enviado')), () => setRecientes([]));
    return () => { u1(); u2(); };
  }, []);

  const nombreDe = (p) => p.clientName || (clientes.find(c => c.id === p.clientId) || {}).nombre || 'Cliente';
  // Los más viejos primero: es una fila.
  const cola = (pendientes || []).slice().sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const abierto = cola.find(p => p.id === sel) || cola[0] || null;

  const cabecera = (
    <div className="page-head">
      <div>
        <div className="page-kicker">Producción</div>
        <div className="page-title">Pedidos</div>
        <div className="page-desc">Lo que los clientes piden con sus puntos desde su portal. Agendalo para que entre al tablero, o devolvéselo con una nota.</div>
      </div>
    </div>
  );

  if (pendientes === null) return <div className="pedidos">{cabecera}<div className="ped-sub">Cargando los pedidos…</div></div>;

  return (
    <div className="pedidos">
      {cabecera}
      {error && <div className="ped-error">{error}</div>}

      {!error && cola.length === 0 && (
        <Empty icon="check" title="No hay pedidos por agendar">
          Cuando un cliente reparta sus puntos desde su portal, su pedido aparece acá y te llega un aviso.
        </Empty>
      )}

      {cola.length > 0 && (
        <div className="ped-grilla">
          <div className="panel crop ped-cola">
            <div className="panel-head"><div className="panel-title">Por agendar</div><span className="ped-cuenta">{cola.length}</span></div>
            <div className="panel-body ped-cola-lista">
              {cola.map(p => (
                <button key={p.id} className={`ped-item ${abierto && abierto.id === p.id ? 'on' : ''}`} onClick={() => setSel(p.id)} aria-current={abierto && abierto.id === p.id ? 'true' : undefined}>
                  <span className="ped-item-cliente">{nombreDe(p)}</span>
                  <span className="ped-item-que">{pedQue(p)}</span>
                  <span className="ped-item-pie"><span className="tnum">{pedPts(p.puntos)}</span><span>{pedCuando(p.at)}</span></span>
                </button>
              ))}
            </div>
          </div>
          {abierto && <PedidoAgenda key={abierto.id} p={abierto} cliente={nombreDe(abierto)} servidorListo={servidorListo} servidorFalta={servidorFalta} showToast={showToast} />}
        </div>
      )}

      {recientes.length > 0 && (
        <div className="panel crop ped-historial">
          <div className="panel-head"><div className="panel-title">Últimos pedidos</div></div>
          <div className="panel-body">
            {recientes.map(p => {
              const e = PED_ESTADOS[p.estado] || PED_ESTADOS.agendado;
              const fechas = (p.piezas || []).map(x => x.fecha).filter(Boolean).sort();
              return (
                <div key={p.id} className="ped-fila">
                  <div className="ped-fila-que">
                    <span className="ped-item-cliente">{nombreDe(p)}</span>
                    <span className="ped-dim"> · {pedQue(p)}</span>
                    {p.notaEquipo && <div className="ped-sub">Nota: {p.notaEquipo}</div>}
                  </div>
                  <span className="tnum ped-dim">{pedPts(p.puntos)}</span>
                  <span className={`ped-estado ${e.tono}`}>{e.label}</span>
                  <span className="ped-dim ped-fila-fecha">{p.estado === 'agendado' && fechas.length ? `${fmtFecha(fechas[0])} – ${fmtFecha(fechas[fechas.length - 1])}` : fmtFecha(p.fecha)}{p.origen === 'equipo' ? ' · lo armó el equipo' : ''}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
