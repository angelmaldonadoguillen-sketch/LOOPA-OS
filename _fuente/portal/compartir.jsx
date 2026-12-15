// ═══════════════════════════════════════════════════════════════
// Axioma · Compartir el portal del cliente (2026-12-10)
//
// El portal es la página del cliente: ahí ve sus puntos, pide sus piezas y
// sigue el avance de cada trabajo. No tiene usuario ni contraseña: el enlace
// (un código de 48 caracteres) es la llave. Se manda por WhatsApp o correo.
//
// Ángel (2026-12-10): «se genera la venta y ni sé cómo compartirle su usuario
// y link de portal al cliente». Por eso el portal se publica solo al vender
// un plan (Nueva venta) y se comparte desde la venta y desde la ficha.
//
// Publicar escribe dos documentos, en este orden:
//   1. frame_client_portals/{token}: la página pública, todavía sin tareas.
//   2. frame_clients/{id}: portalToken y portalPublished.
// Al cambiar la ficha, Producción vuelve a armar la página con las tareas
// del cliente (estudio/app.jsx, «Sincronizar portal»); por eso la ficha va
// segunda. Las reglas piden el permiso «Portal del cliente» (o «Clientes»)
// en el tablero del cliente.
// ═══════════════════════════════════════════════════════════════

const LoopaPortalCliente = (() => {
  const TOKEN = /^[0-9a-f]{48}$/;
  // El enlace se manda afuera. Desde la versión local con los datos reales
  // tiene que ser el de la página publicada: 127.0.0.1 no le abre a nadie más.
  const PUBLICA = 'https://angelmaldonadoguillen-sketch.github.io/LOOPA-OS/';
  const esLocal = () => /^(127\.0\.0\.1|localhost|\[::1\])$/.test(window.location.hostname);
  // Del enlace de la página quedan sólo los parámetros que eligen de dónde
  // salen los datos (?datos=fusion&servidor=emulador en el emulador): sin
  // ellos el portal no encuentra el servidor. La pantalla (?ruta=) se va.
  const MODO = ['datos', 'servidor', 'produccion'];
  const conToken = (base, token) => {
    const u = new URL(base);
    const modo = MODO.filter(k => u.searchParams.has(k)).map(k => [k, u.searchParams.get(k)]);
    u.search = '';
    u.hash = '';
    modo.forEach(([k, v]) => u.searchParams.set(k, v));
    u.searchParams.set('portal', token);
    return u.toString();
  };
  // El que se manda al cliente.
  const enlace = (token) => conToken(esLocal() && window.LOOPA_FUSION_REAL === true ? PUBLICA : window.location.href, token);
  // El que abre quien está trabajando («Ver como el cliente»): esta misma
  // versión, para que se vea lo que se está probando.
  const vista = (token) => conToken(window.location.href, token);

  const nuevoToken = () => {
    const b = new Uint8Array(24);
    window.crypto.getRandomValues(b);
    return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  };
  const iniciales = (n) => String(n || '').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(p => p[0]).join('').toUpperCase() || 'CL';

  // Publica el portal (si ya lo estaba, no toca nada). Devuelve el token.
  async function publicar(clienteId) {
    const db = window.db;
    if (!db || !clienteId) throw new Error('Sin conexión con la base de datos.');
    const ref = db.collection('frame_clients').doc(clienteId);
    const d = await ref.get();
    if (!d.exists) throw new Error('Todavía no encuentro la ficha del cliente: probá de nuevo en un momento.');
    const c = d.data();
    if (c.portalPublished === true && TOKEN.test(c.portalToken || '')) return c.portalToken;
    const token = TOKEN.test(c.portalToken || '') ? c.portalToken : nuevoToken();
    await db.collection('frame_client_portals').doc(token).set({
      workspaceId: String(c.workspaceId || ''),
      clientId: String(clienteId),
      clientName: String(c.name || 'Cliente').slice(0, 200),
      clientInitials: (String(c.initials || '').slice(0, 4)) || iniciales(c.name),
      clientColor: String(c.color || 'var(--resource-blue)').slice(0, 64),
      studioName: 'Axioma Latam',
      studioAvatar: '',
      published: true,
      updatedAt: new Date().toISOString(),
      taskIds: [],
      tasks: [],
    });
    await ref.update({ portalToken: token, portalPublished: true });
    return token;
  }

  // WhatsApp: los números de Honduras se guardan con o sin el 504.
  const whatsapp = (telefono, texto) => {
    let n = String(telefono || '').replace(/\D/g, '');
    if (n.length === 8) n = `504${n}`;
    const q = `text=${encodeURIComponent(texto)}`;
    return n.length >= 10 ? `https://wa.me/${n}?${q}` : `https://wa.me/?${q}`;
  };
  const correo = (email, texto) => {
    const e = /\S+@\S+\.\S+/.test(String(email || '')) ? String(email).trim() : '';
    return `mailto:${e}?subject=${encodeURIComponent('Tu portal de Axioma Latam')}&body=${encodeURIComponent(texto)}`;
  };
  const mensaje = (nombre, url, puntos) => {
    // El nombre completo: muchos clientes son negocios («Hola Panadería Sol»).
    const quien = String(nombre || '').trim().replace(/\s+/g, ' ');
    const pts = Number(puntos) > 0 ? ` Ya tenés ${Number(puntos).toLocaleString('es-HN')} puntos para usar.` : '';
    return `Hola${quien ? ` ${quien}` : ''}, este es tu portal de Axioma Latam:\n${url}\n\n`
      + `Ahí ves tus puntos, pedís tus piezas y seguís el avance de cada trabajo.${pts}\n\n`
      // ADR-0006: el enlace alcanza para mirar; para pedir o comentar se
      // confirma el dispositivo una vez con un código.
      + 'Para mirar, entrás directo con el enlace. La primera vez que quieras pedir, cambiar algo o comentar, '
      + 'te pedimos un código de 6 números que te llega al correo (o te lo pasamos por aquí). '
      + 'Después ese teléfono o compu queda listo por 90 días. No compartas el enlace ni el código.';
  };
  const mensajeError = (e) => (e && (e.code === 'permission-denied' || /permission/i.test(String(e.message || '')))
    ? 'Tu rango no puede publicar portales. Lo publica el Dueño o alguien con el permiso «Portal del cliente».'
    : (e && e.message) || 'No se pudo publicar el portal.');

  return { TOKEN, enlace, vista, publicar, whatsapp, correo, mensaje, mensajeError };
})();

// Lo que se ve: si el portal está publicado, el enlace y cómo mandarlo; si no,
// el botón para publicarlo (o quién puede hacerlo).
//   auto        publica apenas existe la ficha (la venta recién registrada)
//   puntos      se menciona en el mensaje («Ya tenés 240 puntos para usar»)
//   onPublicar / onDesactivar: la ficha del cliente usa los de Producción,
//               que además arman las tareas del portal.
// Acceso del cliente (ADR-0006): un código para pasarle por WhatsApp cuando
// no le llega el correo, y cerrar todas sus sesiones (perdió el teléfono, dejó
// de trabajar con alguien de su equipo). Regenerar el enlace también las cierra.
function AccesoPortal({ clienteId, telefono = '' }) {
  const [codigo, setCodigo] = useState(null);
  const [trabajando, setTrabajando] = useState('');
  const [aviso, setAviso] = useState('');
  const [confirmar, setConfirmar] = useState(false);
  const llamar = (accion) => window.functions.httpsCallable('loopaPortalAccesoEquipo')({ clientId: clienteId, accion }).then(r => (r && r.data) || {});
  const darCodigo = async () => {
    setTrabajando('codigo'); setAviso('');
    try { const r = await llamar('codigo'); setCodigo(r); }
    catch (e) { setAviso((e && e.message) || 'No se pudo crear el código.'); }
    finally { setTrabajando(''); }
  };
  const cerrar = async () => {
    setTrabajando('cerrar'); setAviso('');
    try { await llamar('cerrar'); setAviso('Listo: todos los dispositivos del cliente tienen que volver a confirmar con un código.'); setConfirmar(false); }
    catch (e) { setAviso((e && e.message) || 'No se pudieron cerrar las sesiones.'); }
    finally { setTrabajando(''); }
  };
  const textoCodigo = codigo ? `Tu código para el portal de Axioma Latam es ${codigo.codigo}. Vence en ${codigo.minutos} minutos.` : '';
  return (
    <div className="pc-acceso">
      <div className="pc-acciones">
        <button className="pc-btn" disabled={!!trabajando} onClick={darCodigo}><Icon name="check" size={13} /> {trabajando === 'codigo' ? 'Creando…' : 'Dar código de acceso'}</button>
        {confirmar
          ? <><button className="pc-btn" disabled={!!trabajando} onClick={cerrar}>{trabajando === 'cerrar' ? 'Cerrando…' : 'Sí, cerrar todas'}</button><button className="pc-btn" onClick={() => setConfirmar(false)}>No</button></>
          : <button className="pc-btn" disabled={!!trabajando} onClick={() => setConfirmar(true)}>Cerrar sesiones del portal</button>}
      </div>
      {codigo && (
        <div className="pc-texto">
          Código: <b className="mono">{codigo.codigo}</b> · vale {codigo.minutos} minutos.{' '}
          <a href={LoopaPortalCliente.whatsapp(telefono, textoCodigo)} target="_blank" rel="noopener noreferrer">Mandarlo por WhatsApp</a>
        </div>
      )}
      {aviso && <div className="pc-texto" role="status">{aviso}</div>}
    </div>
  );
}

function CompartirPortal({ clienteId, nombre = '', telefono = '', email = '', puntos = 0, auto = false, compacto = false, onPublicar = null, onDesactivar = null }) {
  const [estado, setEstado] = useState(undefined); // undefined: leyendo · null: sin ficha todavía
  const [trabajando, setTrabajando] = useState('');
  const [error, setError] = useState('');
  const [copiado, setCopiado] = useState(false);
  const intentado = useRef(false);
  const permisos = LoopaPermisos.usePermisos();
  const puedePublicar = permisos.esDueno || permisos.puede('portal') || permisos.puede('clientes');

  useEffect(() => {
    if (!clienteId || !window.db) { setEstado(null); return undefined; }
    return window.db.collection('frame_clients').doc(clienteId).onSnapshot(
      d => setEstado(d.exists ? { token: String(d.data().portalToken || ''), publicado: d.data().portalPublished === true } : null),
      () => setEstado(null));
  }, [clienteId]);

  const publicar = async () => {
    if (trabajando) return;
    setTrabajando('publicar'); setError('');
    try { await (onPublicar ? onPublicar() : LoopaPortalCliente.publicar(clienteId)); }
    catch (e) { setError(LoopaPortalCliente.mensajeError(e)); }
    finally { setTrabajando(''); }
  };
  const desactivar = async () => {
    if (trabajando || !onDesactivar) return;
    setTrabajando('desactivar'); setError('');
    try { await onDesactivar(); }
    catch (e) { setError((e && e.message) || 'No se pudo desactivar el portal.'); }
    finally { setTrabajando(''); }
  };
  // La venta recién hecha: se publica sola en cuanto la ficha existe.
  useEffect(() => {
    if (!auto || intentado.current || !estado || estado.publicado || !puedePublicar || !permisos.listo) return;
    intentado.current = true;
    publicar();
  }, [auto, estado, puedePublicar, permisos.listo]);

  // Sin la nube (LOOPA local de una sola persona) no hay portal.
  if (!window.db) return null;
  const listo = !!estado && estado.publicado && LoopaPortalCliente.TOKEN.test(estado.token);
  // Leyendo, publicando, o a punto de publicar solo (venta recién hecha).
  const esperando = estado === undefined || !permisos.listo || trabajando === 'publicar'
    || (auto && !error && (estado === null || (!estado.publicado && puedePublicar)));
  const url = listo ? LoopaPortalCliente.enlace(estado.token) : '';
  const texto = listo ? LoopaPortalCliente.mensaje(nombre, url, puntos) : '';
  const copiar = () => {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(url).then(() => { setCopiado(true); setTimeout(() => setCopiado(false), 2000); });
  };

  let cuerpo;
  if (listo) {
    cuerpo = (
      <>
        {!compacto && <p className="pc-texto">Mandale este enlace: con él ve sus puntos y el avance. Para pedir, cambiar o comentar confirma su dispositivo con un código de 6 números (al correo de la ficha, o el que le das acá).</p>}
        <div className="pc-enlace mono" title={url}>{url}</div>
        <div className="pc-acciones">
          <a className="pc-btn principal" href={LoopaPortalCliente.whatsapp(telefono, texto)} target="_blank" rel="noopener noreferrer" data-test="portal-whatsapp">
            <Icon name="chat" size={13} /> Mandar por WhatsApp
          </a>
          <button className="pc-btn" onClick={copiar} data-test="portal-copiar">
            <Icon name={copiado ? 'check' : 'copy'} size={13} /> {copiado ? 'Copiado' : 'Copiar enlace'}
          </button>
          {!compacto && (
            <a className="pc-btn" href={LoopaPortalCliente.correo(email, texto)}>
              <Icon name="send" size={13} /> Correo
            </a>
          )}
          <a className="pc-btn" href={LoopaPortalCliente.vista(estado.token)} target="_blank" rel="noopener noreferrer" title="Abre el portal tal como lo ve el cliente">
            <Icon name="open" size={13} /> Ver como el cliente
          </a>
        </div>
        <AccesoPortal clienteId={clienteId} telefono={telefono} />
        {onDesactivar && (
          <button className="pc-quitar" disabled={!!trabajando} onClick={desactivar}>
            {trabajando === 'desactivar' ? 'Desactivando…' : 'Desactivar el portal'}
          </button>
        )}
      </>
    );
  } else if (esperando) {
    cuerpo = <p className="pc-texto">Preparando el portal…</p>;
  } else if (estado === null) {
    cuerpo = <p className="pc-texto">El portal se puede publicar cuando la ficha del cliente termine de guardarse.</p>;
  } else if (puedePublicar) {
    cuerpo = (
      <>
        <p className="pc-texto">{compacto ? 'Todavía no está publicado.' : 'Todavía no está publicado. Al publicarlo te queda el enlace para mandárselo: ahí ve sus puntos, pide sus piezas y sigue el avance.'}</p>
        <div className="pc-acciones">
          <button className="pc-btn principal" onClick={publicar} data-test="portal-publicar"><Icon name="link" size={13} /> Publicar y compartir</button>
        </div>
      </>
    );
  } else {
    cuerpo = <p className="pc-texto">Todavía no está publicado. Lo publica el Dueño o alguien con el permiso «Portal del cliente».</p>;
  }

  return (
    <div className={compacto ? 'pc pc-compacto' : 'pc'} data-test="compartir-portal">
      <div className="pc-cab">
        <span className="pc-titulo"><Icon name="link" size={14} /> Portal del cliente</span>
        <span className={listo ? 'pc-estado on' : 'pc-estado'}>{listo ? 'Publicado' : 'Sin publicar'}</span>
      </div>
      {cuerpo}
      {error && <div className="pc-error" role="alert">{error}</div>}
    </div>
  );
}
