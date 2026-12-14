// ═══════════════════════════════════════════════════════════════
// Axioma · Usuarios: rango de cada persona y qué puede cada rango (2026-12-10)
//
// Sólo la ve el Dueño (admin de plataforma): es el único que puede leer todos
// los perfiles y la tabla de permisos. Cada cambio se guarda en el momento y
// en un solo lote: la tabla (loopa_config/rangos), la copia de permisos de
// cada perfil afectado (frame_users) y quién tiene acceso a ventas
// (loopa_config/access). Ver datos/permisos.js.
// ═══════════════════════════════════════════════════════════════

function UsrAvatar({ u, size = 32 }) {
  const foto = typeof u.avatar === 'string' && /^(https?:|data:image\/)/.test(u.avatar) ? u.avatar : '';
  const iniciales = (u.initials || (u.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('') || '?').toUpperCase();
  return (
    <span className="usr-avatar" style={{ width: size, height: size, background: foto ? 'transparent' : (u.color || 'rgb(55, 55, 55)') }} aria-hidden="true">
      {foto ? <img src={foto} alt="" /> : iniciales}
    </span>
  );
}

function UsrSwitch({ on, disabled, onChange, label, title }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} title={title || label}
      className={`usr-switch ${on ? 'on' : ''}`} disabled={disabled} onClick={() => onChange && onChange(!on)}>
      <span className="usr-switch-bola" />
    </button>
  );
}

function Usuarios({ uid, showToast }) {
  const P = LoopaPermisos;
  const [usuarios, setUsuarios] = useState(null);
  const [tabla, setTabla] = useState(P.normalizarTabla(null));
  const [comerciales, setComerciales] = useState([]);
  const [tableros, setTableros] = useState({});
  const [error, setError] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [rangoAprobar, setRangoAprobar] = useState({});

  useEffect(() => {
    if (!FUSION_FB) { setError('Los usuarios se administran con la base de datos en la nube.'); return undefined; }
    const db = FUSION_FB.db;
    const caer = (e) => setError(e && e.code === 'permission-denied' ? 'Sólo el Dueño administra los usuarios.' : 'No se pudieron leer los usuarios. Revisá la conexión.');
    const u1 = db.collection('frame_users').onSnapshot(q => setUsuarios(q.docs.map(d => ({ ...d.data(), id: d.id }))), caer);
    const u2 = db.collection('loopa_config').doc('rangos').onSnapshot(d => setTabla(P.normalizarTabla(d.exists ? d.data().tabla : null)), caer);
    const u3 = db.collection('loopa_config').doc('access').onSnapshot(d => setComerciales(d.exists && Array.isArray(d.data().commercialUids) ? d.data().commercialUids : []), caer);
    // Los tableros de equipo de cada persona (los que el Dueño integra).
    db.collection('frame_workspaces').where('memberIds', 'array-contains', uid).get().then(q => {
      const m = {};
      q.docs.forEach(d => {
        const w = d.data();
        if (w.kind !== 'team') return;
        (w.memberIds || []).forEach(id => { (m[id] = m[id] || []).push(w.name || 'Tablero'); });
      });
      setTableros(m);
    }).catch(() => setTableros({}));
    return () => { u1(); u2(); u3(); };
  }, [uid]);

  const orden = (a, b) => (a.id === uid ? -1 : b.id === uid ? 1 : (a.name || '').localeCompare(b.name || '', 'es'));
  const lista = usuarios || [];
  const activos = lista.filter(u => u.status === 'active').sort(orden);
  const pendientes = lista.filter(u => u.status === 'pending').sort(orden);
  const sinAcceso = lista.filter(u => u.status !== 'active' && u.status !== 'pending').sort(orden);
  const nombreRango = (id) => (P.RANGOS.find(r => r.id === id) || {}).label || id;
  const nombrePermiso = (id) => (P.PERMISOS.find(p => p.id === id) || {}).label || id;

  // Un solo lote: perfiles cambiados, copia de permisos de todos los activos
  // y la lista de acceso a ventas, sólo si cambia.
  const aplicar = async ({ tablaNueva = null, parches = {} }, okMsg) => {
    if (guardando) return false;
    const db = FUSION_FB.db;
    const t = tablaNueva || tabla;
    const despues = lista.map(u => (parches[u.id] ? { ...u, ...parches[u.id] } : u));
    const todo = { ...parches };
    for (const c of P.perfilesAActualizar(despues.filter(u => u.status === 'active'), t)) {
      todo[c.id] = { ...(todo[c.id] || {}), rango: c.rango, permisos: c.permisos };
    }
    const batch = db.batch();
    if (tablaNueva) {
      batch.set(db.collection('loopa_config').doc('rangos'), {
        tabla: tablaNueva, updatedAt: firebase.firestore.FieldValue.serverTimestamp(), updatedBy: uid,
      });
    }
    Object.entries(todo).forEach(([id, patch]) => batch.update(db.collection('frame_users').doc(id), patch));
    const com = P.comercialesDe(despues, t);
    if (!com.includes(uid)) com.push(uid); // nunca dejar al Dueño sin ventas
    if (!P.mismaLista(com, comerciales)) batch.set(db.collection('loopa_config').doc('access'), { commercialUids: [...com].sort() });
    setGuardando(true);
    try {
      await batch.commit();
      if (okMsg) showToast(okMsg);
      return true;
    } catch (e) {
      console.error('Usuarios:', e);
      showToast(e && e.code === 'permission-denied' ? 'La base de datos no aceptó el cambio (permisos).' : 'No se pudo guardar. Revisá la conexión.', 'err');
      return false;
    } finally { setGuardando(false); }
  };

  const cambiarRango = async (u, rango) => {
    if (u.id === uid || P.rangoDe(u) === rango) return;
    const nombre = u.name || u.email || 'Esta persona';
    if (rango === 'dueno') {
      const ok = await uiConfirm({ title: `${nombre} pasa a Dueño`, message: 'Va a poder ver y cambiar todo: ventas, montos, usuarios y permisos, igual que vos.', confirmLabel: 'Hacer Dueño' });
      if (!ok) return;
    } else if (P.rangoDe(u) === 'dueno') {
      const ok = await uiConfirm({ title: `${nombre} deja de ser Dueño`, message: `Pasa a ${nombreRango(rango)} y pierde lo que ese rango no tiene, incluida la administración de usuarios.`, confirmLabel: 'Cambiar rango' });
      if (!ok) return;
    }
    const patch = rango === 'dueno'
      ? { rango: 'dueno', platformAdmin: true }
      : { rango, platformAdmin: false, permisos: tabla[rango] };
    await aplicar({ parches: { [u.id]: patch } }, `${nombre} ahora es ${nombreRango(rango)}`);
  };

  const cambiarPermiso = async (rango, id, valor) => {
    const fila = P.normalizarFila({ ...tabla[rango], [id]: valor });
    const tablaNueva = { ...tabla, [rango]: fila };
    // Apagar Ventas apaga lo comercial que depende de él: se avisa antes.
    const caen = P.PERMISOS.filter(p => p.requiere === id && tabla[rango][p.id] && !fila[p.id]).map(p => p.label);
    if (caen.length) {
      const ok = await uiConfirm({ title: `Sin ${nombrePermiso(id).toLowerCase()} para ${nombreRango(rango)}`, message: `También se apaga: ${caen.join(', ')}.`, confirmLabel: 'Apagar' });
      if (!ok) return;
    }
    await aplicar({ tablaNueva });
  };

  const aprobar = async (u) => {
    const rango = rangoAprobar[u.id] || P.RANGO_POR_DEFECTO;
    await aplicar({ parches: { [u.id]: { status: 'active', rango, platformAdmin: false, permisos: tabla[rango] } } }, `${u.name || u.email} ya puede entrar, como ${nombreRango(rango)}`);
  };
  const quitarAcceso = async (u, pendiente) => {
    const nombre = u.name || u.email || 'Esta persona';
    const ok = await uiConfirm({
      title: pendiente ? `Rechazar a ${nombre}` : `Quitar el acceso a ${nombre}`,
      message: pendiente ? 'No va a poder entrar a Axioma.' : 'Deja de entrar a Axioma. Sus tareas y comentarios quedan; le podés devolver el acceso cuando quieras.',
      confirmLabel: pendiente ? 'Rechazar' : 'Quitar acceso', danger: true,
    });
    if (!ok) return;
    await aplicar({ parches: { [u.id]: { status: 'rejected' } } }, pendiente ? `${nombre}: solicitud rechazada` : `${nombre} ya no tiene acceso`);
  };
  const devolverAcceso = async (u) => {
    await aplicar({ parches: { [u.id]: { status: 'active' } } }, `${u.name || u.email} vuelve a tener acceso`);
  };

  const cabecera = (
    <div className="page-head">
      <div>
        <div className="page-kicker">Sistema</div>
        <div className="page-title">Usuarios</div>
        <div className="page-desc">Quién entra a Axioma, qué rango tiene y qué puede hacer cada rango.</div>
      </div>
    </div>
  );
  if (error) return <div>{cabecera}<div className="panel"><div className="panel-body muted">{error}</div></div></div>;
  if (!usuarios) return <div>{cabecera}<div className="panel"><div className="panel-body muted">Cargando…</div></div></div>;

  const filaPersona = (u, extra) => {
    const r = P.rangoDe(u);
    const suyos = tableros[u.id] || [];
    return (
      <div key={u.id} className="usr-fila">
        <UsrAvatar u={u} />
        <div className="usr-quien">
          <div className="usr-nombre">{u.name || 'Sin nombre'}{u.id === uid && <span className="usr-vos">vos</span>}</div>
          <div className="usr-sub">{[u.role, u.email].filter(Boolean).join(' · ')}</div>
          {suyos.length > 0 && <div className="usr-tableros">{suyos.map(n => <span key={n} className="usr-tablero">{n}</span>)}</div>}
        </div>
        {extra || (u.id === uid
          ? <span className="usr-rango-fijo" title="Tu propio rango no se cambia desde acá">{nombreRango(r)}</span>
          : (
            <>
              <select className="input mini usr-rango" value={r} disabled={guardando} aria-label={`Rango de ${u.name || u.email}`}
                onChange={e => cambiarRango(u, e.target.value)}>
                {P.RANGOS.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
              <button className="icon-btn danger usr-quitar" disabled={guardando} title="Quitar acceso" aria-label={`Quitar el acceso a ${u.name || u.email}`} onClick={() => quitarAcceso(u, false)}>
                <Icon name="x" size={12} />
              </button>
            </>
          ))}
      </div>
    );
  };

  // Un permiso nuevo (como «Gastar puntos») llega a cada perfil cuando el
  // Dueño guarda algo acá; este aviso lo hace a pedido, sin cambiar nada más.
  const desactualizados = tabla ? P.perfilesAActualizar(activos, tabla) : [];

  return (
    <div className="usuarios">
      {cabecera}

      {desactualizados.length > 0 && (
        <div className="usr-aviso" role="status">
          <span>{desactualizados.length === 1 ? 'Una persona tiene' : `${desactualizados.length} personas tienen`} los permisos de antes. Ponelos al día para que les llegue lo nuevo de su rango, como «Ver todos los clientes».</span>
          <button className="btn sm primary" disabled={guardando} onClick={() => aplicar({}, 'Permisos al día')}>Poner al día</button>
        </div>
      )}

      {pendientes.length > 0 && (
        <div className="panel crop usr-panel">
          <div className="panel-head"><div className="panel-title">Solicitudes de acceso</div><span className="usr-cuenta">{pendientes.length}</span></div>
          <div className="panel-body usr-lista">
            {pendientes.map(u => filaPersona(u, (
              <>
                <select className="input mini usr-rango" value={rangoAprobar[u.id] || P.RANGO_POR_DEFECTO} disabled={guardando} aria-label={`Rango para ${u.name || u.email}`}
                  onChange={e => setRangoAprobar(m => ({ ...m, [u.id]: e.target.value }))}>
                  {P.RANGOS_EDITABLES.map(id => <option key={id} value={id}>{nombreRango(id)}</option>)}
                </select>
                <button className="btn sm primary" disabled={guardando} onClick={() => aprobar(u)}>Aprobar</button>
                <button className="btn sm ghost" disabled={guardando} onClick={() => quitarAcceso(u, true)}>Rechazar</button>
              </>
            )))}
          </div>
        </div>
      )}

      <div className="panel crop usr-panel">
        <div className="panel-head"><div className="panel-title">Personas</div><span className="usr-sub" style={{ marginLeft: 'auto' }}>{activos.length} con acceso</span></div>
        <div className="panel-body usr-lista">{activos.map(u => filaPersona(u))}</div>
      </div>

      <div className="panel crop usr-panel">
        <div className="panel-head"><div className="panel-title">Qué puede cada rango</div></div>
        <div className="panel-body">
          <p className="usr-base">{P.BASE} Lo de abajo es lo que va más allá.</p>
          <div className="usr-tabla-caja">
            <table className="usr-tabla">
              <thead>
                <tr>
                  <th className="usr-th-permiso"><span className="sr-only">Permiso</span></th>
                  {P.RANGOS.map(r => <th key={r.id} title={r.desc}>{r.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {P.GRUPOS.map(g => (
                  <React.Fragment key={g.id}>
                    <tr className="usr-grupo"><td colSpan={P.RANGOS.length + 1}>{g.label}</td></tr>
                    {P.PERMISOS.filter(p => p.grupo === g.id).map(p => (
                      <tr key={p.id}>
                        <td>
                          <div className="usr-permiso">{p.label}</div>
                          <div className="usr-sub">{p.desc}{p.requiere ? ` Necesita «${nombrePermiso(p.requiere)}».` : ''}</div>
                        </td>
                        <td className="usr-celda"><span className="usr-siempre" title="El Dueño siempre puede todo" aria-label={`${p.label}: Dueño, siempre`}><Icon name="check" size={14} /></span></td>
                        {P.RANGOS_EDITABLES.map(r => {
                          const bloqueado = !!p.requiere && !tabla[r][p.requiere];
                          return (
                            <td key={r} className="usr-celda">
                              <UsrSwitch on={tabla[r][p.id]} disabled={guardando || bloqueado}
                                label={`${p.label}: ${nombreRango(r)}`}
                                title={bloqueado ? `Primero prendé «${nombrePermiso(p.requiere)}» para ${nombreRango(r)}` : undefined}
                                onChange={v => cambiarPermiso(r, p.id, v)} />
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {sinAcceso.length > 0 && (
        <div className="panel crop usr-panel">
          <div className="panel-head"><div className="panel-title">Sin acceso</div><span className="usr-sub" style={{ marginLeft: 'auto' }}>No pueden entrar</span></div>
          <div className="panel-body usr-lista">
            {sinAcceso.map(u => filaPersona(u, (
              <button className="btn sm" disabled={guardando} onClick={() => devolverAcceso(u)}>Devolver acceso</button>
            )))}
          </div>
        </div>
      )}
    </div>
  );
}
