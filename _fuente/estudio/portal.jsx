// ─────────────────────────────────────────────────────────────────
// PORTAL DE CLIENTE — proyección pública, nunca el documento interno
// ─────────────────────────────────────────────────────────────────

const createClientPortalToken = () => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
};

// El enlace que se manda: el de la página publicada aunque se trabaje en la
// versión local (portal/compartir.jsx).
const clientPortalUrl = (token) => {
  if (typeof LoopaPortalCliente !== 'undefined') return LoopaPortalCliente.enlace(token);
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('portal', token);
  return url.toString();
};

// `columns` son las columnas del tablero. No se proyectan al documento —la
// forma pública no cambia— pero sirven para que una tarea sin checklist no
// informe 0%: el avance sale de en qué fase está.
const buildClientPortalDocument = (client, projects, workspace, published = client.portalPublished === true, columns = []) => {
  const name = String(client.name || '').trim().toLowerCase();

  // Un checklist vacío no significa "no se empezó", significa que el creativo
  // no lo usa. Informar 0% en una tarea que va por la mitad le dice al cliente
  // exactamente lo contrario de lo que pasa.
  const columnas = (columns && columns.length ? columns : STATUSES);
  const fases = columnas.map(c => c.id);
  const avancePorFase = (project) => {
    if (isClosed(project)) return 100;
    const i = fases.indexOf(project.status);
    if (i < 0 || fases.length < 2) return 0;
    // Entrar en una fase no es haberla terminado: se informa el piso de la
    // fase, nunca de más. La última no llega a 100 hasta que se entrega.
    return Math.round((i / fases.length) * 100);
  };

  // Las fases viajan DENTRO de cada tarea, no como clave nueva del documento.
  // La regla valida las claves de arriba con hasOnly y limita tasks a una
  // lista de 100, pero no mira la forma de cada elemento. Así el portal puede
  // dibujar la línea de proceso sin publicar reglas nuevas — y sin el riesgo
  // de que un documento con una clave de más quede rechazado en silencio.
  const etiquetasFases = columnas.map(c => String(c.label || c.id || '')).slice(0, 12);

  // La imagen de la tarjeta. Primero la portada que puso el creativo; si no
  // hay, la primera imagen que ya compartió. Un trabajo audiovisual se
  // reconoce por la imagen antes que por el título, y en una lista de seis
  // trabajos es la diferencia entre buscar y ver.
  //
  // Sólo https: una portada de color o una ruta interna no son una imagen que
  // el cliente pueda abrir.
  // Compartido salvo que el creativo lo apague, igual que las tareas con
  // clientVisible. Sin el campo se comparte: los recursos viejos no traen
  // ninguno y no tendrían por qué quedar ocultos.
  const compartido = item => item.clientVisible !== false;

  // Una imagen pegada dentro del brief vive en frame-descriptions. Aunque un
  // documento antiguo la haya guardado también entre los recursos o como
  // portada, sigue siendo contenido editorial: nunca se publica como archivo
  // ni se usa para identificar la tarea en el portal del cliente.
  const esImagenDelBrief = item => {
    const url = String(typeof item === 'string' ? item : item?.url || '');
    return /(?:\/|%2f)frame-descriptions(?:\/|%2f)/i.test(url);
  };

  const portadaDe = (project) => {
    const cover = project.cover;
    if (cover && cover.type === 'image' && /^https:\/\//i.test(String(cover.value || '')) && !esImagenDelBrief(String(cover.value))) {
      // Si esa imagen es un recurso que el creativo apagó, no se usa de
      // portada: apagarla y verla igual en la tarjeta sería peor que no
      // tener el interruptor.
      const oculta = (project.deliverables || []).some(item =>
        item.url === cover.value && !compartido(item));
      if (!oculta) return String(cover.value);
    }
    const disponible = (project.deliverables || []).find(item =>
      compartido(item) && !esImagenDelBrief(item) && item.kind === 'photos' && /^https:\/\//i.test(String(item.url || '')));
    return disponible ? String(disponible.url) : '';
  };
  const visible = (projects || [])
    // Visible por defecto: al publicar un cliente entran todas sus tareas.
    // Sólo se excluye una cuando el creativo lo decide explícitamente.
    .filter(project => String(project.client || '').trim().toLowerCase() === name && project.clientVisible !== false)
    // Una pieza por puntos que se devolvió o se cambió queda archivada: no es
    // un trabajo entregado y no se muestra (ADR-0006). Antes salía como lista.
    .filter(project => !(project.modalidad && (project.modalidad.devuelto || project.modalidad.cambiado)))
    .map(project => {
      const checklist = project.checklist || [];
      const completed = checklist.filter(item => item.done).length;
      return {
        id: String(project.id),
        title: String(project.title || ''),
        type: getType(project.type).label,
        // El icono y el color del tipo, para que la pastilla del portal sea la
        // misma que ve el creativo y no una etiqueta gris cualquiera.
        typeIcon: String(getType(project.type).icon || 'folder'),
        typeColor: String(getType(project.type).color || 'var(--resource-neutral)').slice(0, 64),
        status: getStatus(project.status).label,
        statusId: String(project.status || ''),
        startDate: String(project.startDate || ''),
        deadline: String(project.deadline || ''),
        progress: checklist.length ? Math.round((completed / checklist.length) * 100) : avancePorFase(project),
        phases: etiquetasFases,
        // Una tarea entregada tiene todas las fases cumplidas, esté en la
        // columna que esté. -1 cuando el estado no pertenece al tablero
        // (columnas viejas o borradas): ahí no se dibuja la línea en vez de
        // dibujarla mal.
        phaseIndex: isClosed(project) ? etiquetasFases.length : fases.indexOf(project.status),
        cover: portadaDe(project),
        // Pieza pedida con puntos: de qué pedido es, para agruparla en «Tus pedidos».
        ...(project.modalidad && project.modalidad.tipo === 'puntos' ? {
          pedidoId: String(project.modalidad.pedidoId || '').slice(0, 140),
          puntos: Number(project.modalidad.puntos) || 0,
        } : {}),
        deliverables: (project.deliverables || []).filter(item => compartido(item) && !esImagenDelBrief(item)).map(item => ({
          name: String(item.name || 'Entregable'),
          kind: String(item.kind || 'file'),
          url: /^https:\/\//i.test(String(item.url || '')) ? String(item.url) : '',
        })).slice(0, 20),
      };
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  return {
    workspaceId: String(client.workspaceId || workspace?.id || ''),
    clientId: String(client.id),
    clientName: String(client.name || 'Cliente'),
    clientInitials: String(client.initials || String(client.name || 'Cliente').slice(0, 2).toUpperCase()).slice(0, 4),
    clientColor: String(client.color || 'var(--resource-blue)').slice(0, 64),
    // El cliente le compra a Axioma Latam: el nombre del tablero es interno.
    studioName: 'Axioma Latam',
    studioAvatar: String(workspace?.members?.[workspace?.ownerId]?.avatar || ''),
    published: published === true,
    updatedAt: new Date().toISOString(),
    taskIds: published ? visible.slice(0, 100).map(task => task.id) : [],
    tasks: published ? visible.slice(0, 100) : [],
  };
};

// ── Línea de proceso ─────────────────────────────────────────────
// Contesta las tres preguntas del cliente de un vistazo: dónde va, qué ya
// pasó y qué falta. Un porcentaje solo dice "62%" y no significa nada para
// quien no conoce el trabajo por dentro.
//
// Son segmentos y no puntos con etiqueta: cinco etiquetas no entran en 375px
// sin abreviarlas hasta volverlas ilegibles. El nombre de la fase actual va
// aparte, en texto, que es el único que importa leer.
const PhaseLine = ({ phases, phaseIndex, size = 'sm' }) => {
  if (!Array.isArray(phases) || phases.length < 2) return null;
  const i = Number(phaseIndex);
  if (!Number.isFinite(i) || i < 0) return null;
  const alto = size === 'lg' ? 5 : 3;

  return (
    <div className="flex items-center gap-1" role="img"
         aria-label={`Fase ${Math.min(i + 1, phases.length)} de ${phases.length}`}>
      {phases.map((label, index) => {
        const cumplida = index < i;
        const actual   = index === i;
        return (
          <span key={index} className="flex-1 rounded-full transition-[background] duration-500"
                title={label}
                style={{
                  height: actual ? alto + 2 : alto,
                  background: cumplida ? 'var(--resource-green)'
                            : actual   ? 'var(--accent)'
                            : 'var(--surface-3)',
                }} />
        );
      })}
    </div>
  );
};

// La pastilla del tipo, con el mismo icono y color que ve el creativo. Una
// etiqueta gris que dice "Post" obliga a leerla; con su color se reconoce.
const TypeChip = ({ task }) => {
  if (!task.type) return null;
  const color = task.typeColor || 'var(--resource-neutral)';
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium"
          style={{ color, background: colorAlpha(color, 14), boxShadow: `inset 0 0 0 1px ${colorAlpha(color, 30)}` }}>
      <Icon name={task.typeIcon || 'folder'} size={11} />
      {task.type}
    </span>
  );
};

// El nombre de la fase donde está, y cuántas quedan. "Edición · 3 de 5" le
// dice al cliente que faltan dos pasos, no sólo que estamos editando.
const phaseText = (task) => {
  const phases = Array.isArray(task.phases) ? task.phases : [];
  const i = Number(task.phaseIndex);
  if (!phases.length || !Number.isFinite(i) || i < 0) return task.status;
  if (i >= phases.length) return task.status;
  return `${phases[i]} · ${i + 1} de ${phases.length}`;
};

// ── Tus puntos (ADR-0005, 2026-12-10) ────────────────────────────
// El cliente compró puntos y acá los reparte: elige cuántas piezas quiere de
// cada ítem y envía el pedido. Los puntos quedan apartados hasta que el
// equipo lo agenda (las piezas aparecen en «Tus trabajos») o se lo devuelve
// con una nota; mientras tanto lo puede cancelar. Todo pasa por funciones
// del servidor con el token del portal: el cliente no lee ni escribe puntos
// directo. Sin puntos (o con el servidor de antes) la sección no aparece.
const ptsTxt = (n) => `${Number(n || 0).toLocaleString('es-HN')} ${Math.abs(Number(n || 0)) === 1 ? 'punto' : 'puntos'}`;
const ESTADO_PEDIDO_PORTAL = {
  enviado: { texto: 'Esperando que lo agenden', color: 'var(--warn)' },
  agendado: { texto: 'Agendado', color: 'var(--resource-green)' },
  devuelto: { texto: 'Te lo devolvieron', color: 'var(--text-dim)' },
  cancelado: { texto: 'Cancelado', color: 'var(--text-muted)' },
};
const volvio = (n) => (Number(n) === 1 ? 'volvió' : 'volvieron');
const queDelPedido = (p) => (p.lineas || []).map(l => (l.cantidad > 1 ? `${l.nombre} ×${l.cantidad}` : l.nombre)).join(' + ');

// ── Acceso del dispositivo (ADR-0006) ────────────────────────────
// El enlace alcanza para mirar. Para pedir, cambiar, cancelar o comentar,
// el cliente confirma este dispositivo una vez con un código de 6 números
// (al correo de su ficha, o el que le pasa el equipo por WhatsApp). La
// sesión vive 90 días en este navegador; el servidor la puede cerrar.
const CLAVE_SESION = (token) => `loopa-portal-sesion:${token}`;
const leerSesion = (token) => { try { return window.localStorage.getItem(CLAVE_SESION(token)) || ''; } catch { return ''; } };
const guardarSesion = (token, s) => {
  try { if (s) window.localStorage.setItem(CLAVE_SESION(token), s); else window.localStorage.removeItem(CLAVE_SESION(token)); } catch { /* modo privado: dura lo que la pestaña */ }
};
const llamarPortal = (fn, data) => window.functions.httpsCallable(fn)(data).then(r => (r && r.data) || {});
const codigoDeError = (e) => (e && e.details && e.details.code) || '';


// ── Cuentas del cliente (2026-12-15) ─────────────────────────────
// «Si ya tiene puntos, que se loguee.» El cliente guarda su acceso (correo y
// contraseña, o Google) desde su portal con el dispositivo confirmado, y
// después entra desde ?entrar sin buscar el enlace. La sesión de Firebase
// Auth no se guarda en el navegador (Persistence.NONE) y se cierra apenas el
// servidor responde: el portal sigue con su propia sesión de dispositivo, y
// la app del equipo (misma página) nunca ve a un cliente con sesión abierta.
// Google se prende cuando esté activado en Firebase (Authentication › Google)
// y el dominio de la app esté en «Dominios autorizados».
const GOOGLE_ACTIVO = false;
const authCliente = async () => {
  const a = firebase.auth();
  await a.setPersistence(firebase.auth.Auth.Persistence.NONE);
  return a;
};
const mensajeCuenta = (e) => {
  const c = (e && e.code) || '';
  if (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found' || c === 'auth/invalid-login-credentials') return 'El correo o la contraseña no coinciden.';
  if (c === 'auth/invalid-email') return 'Revisá el correo.';
  if (c === 'auth/weak-password') return 'La contraseña necesita al menos 8 caracteres.';
  if (c === 'auth/too-many-requests') return 'Demasiados intentos. Esperá unos minutos y probá de nuevo.';
  if (c === 'auth/popup-closed-by-user' || c === 'auth/cancelled-popup-request') return '';
  if (c === 'auth/network-request-failed') return 'Sin conexión. Revisá internet y probá de nuevo.';
  return (e && e.message && !/^Firebase/.test(e.message) ? e.message : '') || 'No se pudo completar. Probá de nuevo.';
};
// El enlace del portal, con los parámetros que eligen de dónde salen los datos.
const enlacePortal = (token) => {
  const u = new URL(window.location.href);
  const modo = ['datos', 'servidor', 'produccion'].filter(k => u.searchParams.has(k)).map(k => [k, u.searchParams.get(k)]);
  u.search = ''; u.hash = '';
  modo.forEach(([k, v]) => u.searchParams.set(k, v));
  u.searchParams.set('portal', token);
  return u.toString();
};
const INICIO_URL = 'https://beta.axiomalatam.com/';
// El lockup oficial de Axioma Latam (el mismo de axiomalatam.com).
const LOGO_AXIOMA = ["M172.51,73.8c-3.63,6.01-9.41,8.96-17.35,8.96-14.52,0-23.02-10.43-23.02-28.24s8.39-28.01,23.02-28.01c8.05,0,13.5,2.61,17.24,8.28l.23-7.03h8.62v53.76h-8.17l-.57-7.71ZM142,54.63c0,13.38,5.22,20.64,14.74,20.64,5.1,0,9.19-2.04,11.46-5.67,2.27-3.74,3.52-9.07,3.52-14.74,0-13.5-5.22-20.87-14.86-20.87s-14.86,7.26-14.86,20.64Z","M184.87,27.75h10.66l12.82,18.94,12.02-18.94h10.21l-17.47,25.52,18.94,28.24h-10.66l-14.63-22.34-14.06,22.34h-10.32l19.73-28.81-17.24-24.95Z","M244.64,10.63c0,3.74-2.5,6.12-6.24,6.12-3.97,0-6.35-2.38-6.35-6.24,0-3.63,2.5-6.01,6.24-6.01s6.35,2.38,6.35,6.12ZM233.52,27.75h9.53v53.76h-9.53V27.75Z","M298.17,54.52c0,17.69-9.64,28.24-25.86,28.24s-25.97-10.43-25.97-28.58,9.87-27.79,25.97-27.79,25.86,10.43,25.86,28.13ZM256.21,54.29c0,13.61,5.56,20.98,15.99,20.98s16.11-7.15,16.11-20.64-5.67-20.64-16.11-20.64-15.99,7.26-15.99,20.3Z","M301.46,27.75h8.62l.57,6.69c3.86-5.67,8.51-7.94,16.11-7.94,8.17,0,12.93,2.95,15.54,9.64,4.08-6.69,9.41-9.64,17.58-9.64,7.71,0,13.04,3.06,15.54,8.85,1.59,3.74,2.27,8.96,2.27,16.67v29.49h-9.53v-28.13c0-14.52-2.61-19.39-10.55-19.39-5.22,0-9.07,2.5-11.12,7.37-1.36,3.29-2.04,7.83-2.04,14.86v25.29h-9.64v-28.13c0-14.52-2.72-19.39-10.55-19.39-5.33,0-9.19,2.5-11.23,7.37-1.47,3.4-2.04,7.71-2.04,15.31v24.84h-9.53V27.75Z","M420.78,73.8c-3.63,6.01-9.41,8.96-17.35,8.96-14.52,0-23.02-10.43-23.02-28.24s8.39-28.01,23.02-28.01c8.05,0,13.5,2.61,17.24,8.28l.23-7.03h8.62v53.76h-8.17l-.57-7.71ZM390.27,54.63c0,13.38,5.22,20.64,14.74,20.64,5.1,0,9.19-2.04,11.46-5.67,2.27-3.74,3.52-9.07,3.52-14.74,0-13.5-5.22-20.87-14.86-20.87s-14.86,7.26-14.86,20.64Z","M109.3,54h-26.94l-11.83,5.03-5.8-2.01,34.79-34.79-6.68-6.68-19.05,19.05-4.81,11.92-5.53,2.68V0h-9.44v26.94l5.03,11.83-2.01,5.8L22.22,9.79l-6.68,6.68,19.05,19.05,11.92,4.81,2.68,5.53H0v9.44h26.94l11.83-5.03,5.8,2.01L9.79,87.07l6.68,6.68,19.05-19.05,4.81-11.92,5.53-2.68v49.2h9.44v-26.94l-5.03-11.83,2.01-5.8,34.79,34.79,6.68-6.68-19.05-19.05-11.92-4.81-2.68-5.53h49.2v-9.44ZM59.23,58.14c0,.59-.47,1.06-1.06,1.06h-6.95c-.59,0-1.06-.47-1.06-1.06v-6.95c0-.59.47-1.06,1.06-1.06h6.95c.59,0,1.06.47,1.06,1.06v6.95Z","M450.86,31.93h5.44v49.62h-5.44V31.93Z","M482.59,77.14c-2.07,3.43-5.38,5.12-9.91,5.12-8.29,0-13.15-5.96-13.15-16.13s4.79-16,13.15-16c4.6,0,7.71,1.49,9.85,4.73l.13-4.02h4.92v30.7h-4.66l-.32-4.4ZM465.17,66.19c0,7.64,2.98,11.79,8.42,11.79,2.91,0,5.25-1.17,6.54-3.24,1.29-2.14,2.01-5.18,2.01-8.42,0-7.71-2.98-11.92-8.49-11.92s-8.49,4.15-8.49,11.79Z","M489.88,55.25v-4.41h4.66l.26-9.33,4.92-.91v10.23h8.03v4.41h-8.03v15.42c0,5.31.97,6.74,4.6,6.74,1.04,0,1.49-.06,2.72-.39l.91,4.34c-2.01.45-3.24.58-4.99.58-3.82,0-6.09-1.04-7.38-3.24-.91-1.68-1.23-3.69-1.23-8.42v-15.03h-4.47Z","M529.91,77.14c-2.07,3.43-5.38,5.12-9.91,5.12-8.29,0-13.15-5.96-13.15-16.13s4.79-16,13.15-16c4.6,0,7.71,1.49,9.85,4.73l.13-4.02h4.92v30.7h-4.66l-.32-4.4ZM512.48,66.19c0,7.64,2.98,11.79,8.42,11.79,2.91,0,5.25-1.17,6.54-3.24,1.29-2.14,2.01-5.18,2.01-8.42,0-7.71-2.98-11.92-8.49-11.92s-8.49,4.15-8.49,11.79Z","M539.88,50.84h4.92l.32,3.82c2.2-3.24,4.86-4.53,9.2-4.53,4.66,0,7.38,1.68,8.87,5.51,2.33-3.82,5.38-5.51,10.04-5.51,4.41,0,7.45,1.75,8.87,5.05.91,2.14,1.3,5.12,1.3,9.52v16.84h-5.44v-16.06c0-8.29-1.49-11.08-6.02-11.08-2.98,0-5.18,1.42-6.35,4.21-.78,1.88-1.17,4.47-1.17,8.49v14.44h-5.51v-16.06c0-8.29-1.55-11.08-6.02-11.08-3.04,0-5.25,1.42-6.41,4.21-.84,1.94-1.17,4.4-1.17,8.74v14.19h-5.44v-30.7Z"];
const LogoAxioma = ({ className }) => (
  <svg className={className} viewBox="0 0 583.41 109.29" fill="currentColor" role="img" aria-label="Axioma Latam">{LOGO_AXIOMA.map((d, i) => <path key={i} d={d} />)}</svg>
);
const COMPRAR_URL = 'https://beta.axiomalatam.com/puntos/';

const BotonGoogle = ({ disabled, onClick, children }) => (
  <button type="button" className="fc-boton pp-google" disabled={disabled} onClick={onClick}>{children}</button>
);

// En el portal: guardar el acceso. Sólo con el dispositivo confirmado.
const GuardarAcceso = ({ token, sesion, cuentas, onGuardado }) => {
  const [abierto, setAbierto] = React.useState(false);
  const [correo, setCorreo] = React.useState('');
  const [clave, setClave] = React.useState('');
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState('');
  const [listo, setListo] = React.useState('');

  const vincular = async (entrar) => {
    if (ocupado) return;
    setOcupado(true); setError('');
    const a = await authCliente();
    try {
      await entrar(a);
      const r = await llamarPortal('loopaClienteVincular', { token, sesion });
      setListo(r.email || correo);
      setAbierto(false); setClave('');
      onGuardado && onGuardado();
    } catch (e) {
      setError(mensajeCuenta(e));
    } finally {
      try { await a.signOut(); } catch { /* ya estaba afuera */ }
      setOcupado(false);
    }
  };
  const conCorreo = () => vincular(async (a) => {
    const email = correo.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw Object.assign(new Error(''), { code: 'auth/invalid-email' });
    if (clave.length < 8) throw Object.assign(new Error(''), { code: 'auth/weak-password' });
    try { await a.createUserWithEmailAndPassword(email, clave); }
    catch (e) {
      // Ya tiene cuenta con ese correo: entra con su contraseña.
      if (e && e.code === 'auth/email-already-in-use') {
        try { await a.signInWithEmailAndPassword(email, clave); }
        catch (e2) { throw Object.assign(new Error('Ese correo ya tiene una contraseña: escribí la tuya.'), { code: 'propia' }); }
      } else throw e;
    }
  });
  const conGoogle = () => vincular(async (a) => { await a.signInWithPopup(new firebase.auth.GoogleAuthProvider()); });

  if (!sesion || !Array.isArray(cuentas)) return null;
  if (listo || cuentas.length) return (
    <div className="max-w-5xl mb-10 pp-acceso-guardado" role="status">
      {listo
        ? <>Listo. La próxima vez entrás con <b>{listo}</b> desde «Entrar a mi portal» en axiomalatam.com, sin buscar este enlace.</>
        : <>Entrás a tu portal con <b>{cuentas.join(', ')}</b>.</>}
    </div>
  );
  return (
    <section className="max-w-5xl mb-10 pp" data-test="guardar-acceso">
      <div className="surf-panel p-5 sm:p-7 pp-acceso">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold">Entrá sin buscar este enlace</h2>
          <p className="text-[13px] mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            Guardá tu acceso y la próxima vez entrás con tu correo desde axiomalatam.com.
          </p>
        </div>
        {!abierto ? (
          <div className="pp-acciones">
            <button className="fc-boton primario" onClick={() => setAbierto(true)}>Guardar mi acceso</button>
            {GOOGLE_ACTIVO && <BotonGoogle disabled={ocupado} onClick={conGoogle}>Usar mi cuenta de Google</BotonGoogle>}
          </div>
        ) : (
          <form className="pp-acceso-form" onSubmit={e => { e.preventDefault(); conCorreo(); }}>
            <input className="pp-campo" type="email" autoComplete="email" placeholder="Tu correo" aria-label="Tu correo" value={correo} disabled={ocupado} onChange={e => setCorreo(e.target.value)} />
            <input className="pp-campo" type="password" autoComplete="new-password" placeholder="Una contraseña (8 o más)" aria-label="Contraseña" value={clave} disabled={ocupado} onChange={e => setClave(e.target.value)} />
            {error && <div className="fc-ajuste-error" role="alert">{error}</div>}
            <div className="pp-acciones">
              <button type="submit" className="fc-boton primario" disabled={ocupado}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
              <button type="button" className="fc-boton" disabled={ocupado} onClick={() => { setAbierto(false); setError(''); }}>Ahora no</button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
};

// ?entrar: el cliente entra con su cuenta y llega a su portal.
const ClienteEntrar = () => {
  const [correo, setCorreo] = React.useState('');
  const [clave, setClave] = React.useState('');
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState('');
  const [aviso, setAviso] = React.useState('');

  const entrar = async (conCuenta) => {
    if (ocupado) return;
    setOcupado(true); setError(''); setAviso('');
    const a = await authCliente();
    try {
      await conCuenta(a);
      const r = await llamarPortal('loopaClienteEntrar', {});
      guardarSesion(r.token, r.sesion);
      try { await a.signOut(); } catch { /* sigue */ }
      window.location.replace(enlacePortal(r.token));
      return;
    } catch (e) {
      setError(mensajeCuenta(e));
      try { await a.signOut(); } catch { /* ya estaba afuera */ }
    }
    setOcupado(false);
  };
  const conCorreo = () => entrar(async (a) => {
    if (!correo.trim() || !clave) throw Object.assign(new Error('Escribí tu correo y tu contraseña.'), { code: 'faltan' });
    await a.signInWithEmailAndPassword(correo.trim(), clave);
  });
  const conGoogle = () => entrar(async (a) => { await a.signInWithPopup(new firebase.auth.GoogleAuthProvider()); });
  const olvide = async () => {
    setError(''); setAviso('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim())) { setError('Escribí tu correo y tocá de nuevo «Olvidé mi contraseña».'); return; }
    try {
      await firebase.auth().sendPasswordResetEmail(correo.trim());
      setAviso(`Si ${correo.trim()} tiene acceso, te llega un correo para crear una contraseña nueva.`);
    } catch (e) {
      if (e && e.code === 'auth/user-not-found') setAviso(`Si ${correo.trim()} tiene acceso, te llega un correo para crear una contraseña nueva.`);
      else setError(mensajeCuenta(e));
    }
  };

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--bg)' }}>
      {/* La misma barra que axiomalatam.com: 72px de alto, logo de 39px (32 en teléfono). */}
      <header className="pp-barra">
        <div className="pp-barra-in">
          <a href={INICIO_URL} aria-label="Axioma Latam, inicio"><LogoAxioma className="pp-barra-logo" /></a>
          <a className="pp-barra-volver" href={INICIO_URL}>Volver al inicio</a>
        </div>
      </header>
      <div className="flex-1 flex items-center justify-center p-5">
      <main className="w-full max-w-sm" data-test="cliente-entrar">
        <h1 className="font-display text-3xl font-bold">Entrá a tu portal</h1>
        <p className="text-[14px] mt-2 mb-7 leading-relaxed" style={{ color: 'var(--text-muted)' }}>Tus puntos, tus pedidos y el avance de cada pieza.</p>
        <form className="pp-acceso-form" onSubmit={e => { e.preventDefault(); conCorreo(); }}>
          <input className="pp-campo" type="email" autoComplete="email" placeholder="Tu correo" aria-label="Tu correo" value={correo} disabled={ocupado} onChange={e => setCorreo(e.target.value)} />
          <input className="pp-campo" type="password" autoComplete="current-password" placeholder="Tu contraseña" aria-label="Tu contraseña" value={clave} disabled={ocupado} onChange={e => setClave(e.target.value)} />
          {error && <div className="fc-ajuste-error" role="alert">{error}</div>}
          {aviso && <div className="pp-aviso" role="status">{aviso}</div>}
          <button type="submit" className="fc-boton primario pp-entrar" disabled={ocupado}>{ocupado ? 'Entrando…' : 'Entrar'}</button>
          {GOOGLE_ACTIVO && <BotonGoogle disabled={ocupado} onClick={conGoogle}>Entrar con Google</BotonGoogle>}
          <button type="button" className="pp-link self-start" disabled={ocupado} onClick={olvide}>Olvidé mi contraseña</button>
        </form>
        <div className="pp-entrar-pie">
          <p>¿Primera vez? Abrí el enlace de tu portal que te mandamos por WhatsApp y guardá tu acceso desde ahí.</p>
          <p>¿Todavía no tenés puntos? <a className="pp-link" href={COMPRAR_URL}>Elegí un plan</a></p>
        </div>
      </main>
      </div>
    </div>
  );
};

const VerificarDispositivo = ({ token, onListo, onCerrar }) => {
  const [paso, setPaso] = React.useState('inicio'); // inicio | codigo
  const [correo, setCorreo] = React.useState('');
  const [porWhatsapp, setPorWhatsapp] = React.useState(false);
  const [codigo, setCodigo] = React.useState('');
  const [ocupado, setOcupado] = React.useState(false);
  const [error, setError] = React.useState('');

  const pedir = async () => {
    if (ocupado) return;
    setOcupado(true); setError('');
    try {
      const r = await llamarPortal('loopaPortalCodigo', { token });
      setCorreo(r.correo || ''); setPorWhatsapp(false); setPaso('codigo');
    } catch (e) {
      if (codigoDeError(e) === 'no_email') { setPorWhatsapp(true); setPaso('codigo'); }
      else setError((e && e.message) || 'No se pudo enviar el código. Probá de nuevo.');
    } finally { setOcupado(false); }
  };
  const verificar = async () => {
    const c = codigo.replace(/\D/g, '');
    if (c.length !== 6 || ocupado) return;
    setOcupado(true); setError('');
    try {
      const r = await llamarPortal('loopaPortalVerificar', { token, codigo: c });
      guardarSesion(token, r.sesion);
      onListo(r.sesion);
    } catch (e) {
      setError((e && e.message) || 'No se pudo confirmar el código.');
    } finally { setOcupado(false); }
  };

  return (
    <div className="fixed inset-0 z-[70] backdrop flex items-center justify-center p-4" onClick={onCerrar} role="dialog" aria-label="Confirmar que sos vos">
      <div className="surf-panel max-w-md w-full p-6 sm:p-8" onClick={e => e.stopPropagation()}>
        <h2 className="font-display text-xl font-bold mb-2">Confirmá que sos vos</h2>
        {paso === 'inicio' ? (
          <>
            <p className="text-[13px] leading-relaxed mb-5" style={{ color: 'var(--text-muted)' }}>
              Para pedir, cambiar o comentar, confirmamos este dispositivo una sola vez con un código de 6 números. Después queda listo por 90 días.
            </p>
            {error && <div className="fc-ajuste-error mb-3" role="alert">{error}</div>}
            <div className="pp-acciones">
              <button className="fc-boton primario" disabled={ocupado} onClick={pedir}>{ocupado ? 'Enviando…' : 'Enviarme el código'}</button>
              <button className="fc-boton" onClick={() => { setPorWhatsapp(true); setPaso('codigo'); }}>Ya tengo un código</button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] leading-relaxed mb-4" style={{ color: 'var(--text-muted)' }}>
              {porWhatsapp
                ? 'Escribí el código que te pasó el equipo de Axioma Latam. Si no lo tenés, pedíselo por WhatsApp.'
                : `Te mandamos el código a ${correo}. Vence en 10 minutos.`}
            </p>
            <input className="pp-codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000" aria-label="Código de 6 números"
              value={codigo} disabled={ocupado} onChange={e => setCodigo(e.target.value.replace(/[^\d ]/g, ''))}
              onKeyDown={e => { if (e.key === 'Enter') verificar(); }} />
            {error && <div className="fc-ajuste-error mt-3" role="alert">{error}</div>}
            <div className="pp-acciones mt-4">
              <button className="fc-boton primario" disabled={ocupado || codigo.replace(/\D/g, '').length !== 6} onClick={verificar}>{ocupado ? 'Confirmando…' : 'Confirmar'}</button>
              {!porWhatsapp && <button className="fc-boton" disabled={ocupado} onClick={pedir}>Mandar otro</button>}
              <button className="fc-boton" disabled={ocupado} onClick={onCerrar}>Ahora no</button>
            </div>
          </>
        )}
        <p className="text-[11px] mt-5" style={{ color: 'var(--text-dim)' }}>Sin el código, quien tenga tu enlace sólo puede mirar el avance: no puede pedir ni cambiar nada.</p>
      </div>
    </div>
  );
};

const ESTADO_PIEZA = { 'por-empezar': 'Por empezar', 'en-proceso': 'En proceso', cambiada: 'Cambiada', devuelta: 'Devuelta', archivada: 'Archivada', 'sin-tarjeta': '' };
const diferencia = (n) => (n > 0 ? `usa ${ptsTxt(n)} más` : n < 0 ? `te ${-n === 1 ? 'vuelve' : 'vuelven'} ${ptsTxt(-n)}` : 'mismos puntos');

// Qué es y qué incluye un ítem, para que el cliente sepa qué está pidiendo.
const QueIncluye = ({ it }) => {
  const [ver, setVer] = React.useState(false);
  const incluye = Array.isArray(it.incluye) ? it.incluye : [];
  if (!it.que && !incluye.length) return null;
  return (
    <div className="pp-item-que">
      {it.que && <p>{it.que}</p>}
      {incluye.length > 0 && <button className="pp-link" aria-expanded={ver} onClick={() => setVer(v => !v)}>{ver ? 'Ocultar qué incluye' : 'Qué incluye'}</button>}
      {ver && <ul>{incluye.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    </div>
  );
};

const PortalEspera = ({ espera, items = [] }) => {
  const [ver, setVer] = React.useState(false);
  const plan = espera.plan || {};
  const piezas = (espera.piezas || []).filter(p => p.nombre);
  return (
    <section className="mb-10 pp" data-test="portal-espera">
      <div className="flex items-baseline justify-between gap-3 mb-4">
        <h2 className="font-display text-lg font-bold">Tus puntos</h2>
        <span className="pp-espera-estado"><i aria-hidden="true" />Plan reservado</span>
      </div>
      <div className="surf-panel p-5 sm:p-7">
        <div className="pp-espera-saldo">
          <div className="font-display text-4xl sm:text-5xl font-bold tnum">{Number(plan.puntos || 0).toLocaleString('es-HN')}</div>
          <div className="text-[13px] mt-1" style={{ color: 'var(--text-muted)' }}>puntos del plan {plan.nombre}, todavía sin activar</div>
        </div>
        <p className="pp-espera-texto">
          Reservaste el plan {plan.nombre} (L {Number(plan.precio || 0).toLocaleString('es-HN')}). Te vamos a escribir por WhatsApp para conocer tu marca,
          entender qué necesitás y ver juntos cómo te ayudamos. Cuando cerremos los detalles, tus puntos se activan acá y podés repartirlos en tus piezas.
        </p>
        {piezas.length > 0 && (
          <p className="pp-espera-texto" style={{ color: 'var(--text-muted)' }}>
            Lo que tenés en mente: {piezas.map(p => `${p.cantidad} ${p.nombre.toLowerCase()}`).join(', ')}.
          </p>
        )}
        {items.length > 0 && (
          <div className="mt-4">
            <button className="pp-link" aria-expanded={ver} onClick={() => setVer(v => !v)}>{ver ? 'Ocultar lo que vas a poder pedir' : 'Ver lo que vas a poder pedir'}</button>
            {ver && (
              <div className="pp-items mt-3">
                {items.map(it => (
                  <div key={it.id} className="pp-item">
                    <div className="min-w-0">
                      <div className="pp-item-nombre">{it.nombre}</div>
                      <div className="pp-item-sub">{ptsTxt(it.puntos)}{it.detalle ? ` · ${it.detalle}` : ''}</div>
                      <QueIncluye it={it} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

const PortalPuntos = ({ token, tasks = [], sesion = '', pedirAcceso, sesionCaida, onInfo }) => {
  const [info, setInfo] = React.useState(null); // null: cargando; false: sin puntos
  const [abierto, setAbierto] = React.useState(false);
  const [cant, setCant] = React.useState({});
  const [nota, setNota] = React.useState('');
  // Una operación por pedido: si la red corta y se reintenta igual, no se envía
  // dos veces; si el cliente cambia el pedido, es otra operación.
  const [opId, setOpId] = React.useState(nuevoOpId);
  const [reemplaza, setReemplaza] = React.useState(null); // pedido «enviado» que se está cambiando
  const [enviando, setEnviando] = React.useState(false);
  const [error, setError] = React.useState('');
  const [aviso, setAviso] = React.useState('');
  const [confirmar, setConfirmar] = React.useState('');
  const [cancelando, setCancelando] = React.useState('');
  const [verMovs, setVerMovs] = React.useState(false);
  const [cambiando, setCambiando] = React.useState(null); // pieza que se está cambiando
  const [swapOp, setSwapOp] = React.useState(nuevoOpId);

  const llamar = (fn, data) => llamarPortal(fn, { token, sesion, ...data });
  const cargar = React.useCallback(() => {
    if (!window.functions) { setInfo(false); return Promise.resolve(); }
    return llamar('loopaPortalPoints', {}).then(d => {
      setInfo(d);
      onInfo && onInfo(d);
      if (sesion && d.dispositivo && d.dispositivo.verificado === false && sesionCaida) sesionCaida();
    }, () => setInfo(false));
  }, [token, sesion]);
  React.useEffect(() => { cargar(); }, [cargar]);

  // Toda acción pide el dispositivo confirmado. Si la sesión venció o el
  // equipo la cerró, se vuelve a pedir el código y lo elegido se queda.
  const conAcceso = async (fn) => {
    if (!sesion) { pedirAcceso(); return; }
    try { await fn(); } catch (e) {
      if (codigoDeError(e) === 'device_not_verified') { sesionCaida && sesionCaida(); pedirAcceso(); return; }
      setError((e && e.message) || 'No se pudo completar. Probá de nuevo.');
    }
  };

  if (!info) return null;
  const items = info.items || [];
  const pedidos = info.pedidos || [];
  const movs = info.movimientos || [];
  // Compra desde la web sin pagar (2026-12-15): el portal ya existe y muestra
  // el plan en espera; los puntos aparecen cuando el equipo registra la venta.
  if (info.espera && !(info.disponible > 0) && !movs.length) return <PortalEspera espera={info.espera} items={items} />;
  if (!(info.disponible > 0) && !pedidos.length && !movs.length) return null;

  const porId = new Map(items.map(it => [it.id, it]));
  const lineas = items.filter(it => cant[it.id] > 0).map(it => ({ it, cantidad: cant[it.id] }));
  const total = lineas.reduce((a, l) => a + l.it.puntos * l.cantidad, 0);
  // Al cambiar un pedido enviado, sus puntos vuelven antes de apartar el nuevo.
  const disponible = info.disponible + (reemplaza ? reemplaza.puntos : 0);
  const quedan = disponible - total;
  const proximo = (info.porVencer || [])[0];
  const hoy0 = new Date(); hoy0.setHours(0, 0, 0, 0);
  const urgeVencer = !!proximo && (new Date(`${proximo.vence}T00:00`) - hoy0) / 86400000 <= 14;
  const cambiar = (it, d) => { setError(''); setOpId(nuevoOpId()); setCant(c => ({ ...c, [it.id]: Math.max(0, Math.min(50, (c[it.id] || 0) + d)) })); };
  const tareaDe = new Map((tasks || []).map(t => [t.id, t]));

  const enviar = () => conAcceso(async () => {
    if (!total || quedan < 0 || enviando) return;
    setEnviando(true); setError('');
    try {
      const r = await llamar('loopaPortalOrder', {
        opId, lineas: lineas.map(l => ({ serviceId: l.it.id, cantidad: l.cantidad })), nota: nota.trim(),
        ...(reemplaza ? { reemplaza: reemplaza.id } : {}),
      });
      setAviso(reemplaza
        ? `Listo: cambiaste tu pedido. Ahora usa ${ptsTxt(r.puntos || total)}.`
        : `Listo: enviaste tu pedido de ${ptsTxt(r.puntos || total)}. Cuando el equipo lo agende, sus piezas aparecen en «Tus trabajos».`);
      setCant({}); setNota(''); setOpId(nuevoOpId()); setAbierto(false); setReemplaza(null);
      await cargar();
    } finally { setEnviando(false); }
  });
  const cancelar = (p) => conAcceso(async () => {
    if (cancelando) return;
    setCancelando(p.id); setError('');
    try {
      const r = await llamar('loopaPortalCancel', { pedidoId: p.id });
      setAviso(r.puntos > 0
        ? `Cancelaste el pedido: ${ptsTxt(r.puntos)} ${volvio(r.puntos)} a tu saldo.`
        : 'Cancelaste el pedido. Sus puntos ya no estaban vigentes, así que no vuelven a tu saldo.');
      setConfirmar('');
      await cargar();
    } finally { setCancelando(''); }
  });
  const cambiarPedido = (p) => {
    if (!sesion) { pedirAcceso(); return; }
    const c = {};
    (p.lineas || []).forEach(l => { if (l.serviceId && porId.has(l.serviceId)) c[l.serviceId] = (c[l.serviceId] || 0) + (l.cantidad || 1); });
    setCant(c); setNota(p.nota || ''); setReemplaza(p); setOpId(nuevoOpId()); setAbierto(true); setAviso(''); setError('');
  };
  const cambiarPieza = (pieza, it) => conAcceso(async () => {
    if (enviando) return;
    setEnviando(true); setError('');
    try {
      const r = await llamar('loopaPortalSwap', { opId: swapOp, cardId: pieza.cardId, serviceId: it.id });
      const partes = [`Listo: cambiaste «${pieza.nombre}» por «${it.nombre}».`];
      if (r.extra > 0) partes.push(`Usó ${ptsTxt(r.extra)} más de tu saldo.`);
      if (r.devueltos > 0) partes.push(`${ptsTxt(r.devueltos)} ${volvio(r.devueltos)} a tu saldo.`);
      if (r.perdidos > 0) partes.push(`${ptsTxt(r.perdidos)} ya estaban vencidos y no vuelven.`);
      if (r.fecha) partes.push(`Nueva fecha: ${fmtDate(r.fecha)}.`);
      setAviso(partes.join(' '));
      setCambiando(null); setSwapOp(nuevoOpId());
      await cargar();
    } finally { setEnviando(false); }
  });

  return (
    <section className="mb-10 pp" data-test="portal-puntos">
      <div className="flex items-baseline justify-between gap-3 mb-4">
        <h2 className="font-display text-lg font-bold">Tus puntos</h2>
        {proximo && <span className="text-[11px] tnum" style={{ color: urgeVencer ? 'var(--warn)' : 'var(--text-muted)' }}>{ptsTxt(proximo.puntos)} {proximo.puntos === 1 ? 'vence' : 'vencen'} el {fmtDate(proximo.vence)}</span>}
      </div>
      <div className="surf-panel p-5 sm:p-7">
        <div className="pp-saldo">
          <div>
            <div className="font-display text-4xl sm:text-5xl font-bold tnum">{Number(info.disponible || 0).toLocaleString('es-HN')}</div>
            <div className="text-[13px] mt-1" style={{ color: 'var(--text-muted)' }}>{info.disponible === 1 ? 'punto disponible' : 'puntos disponibles'}</div>
          </div>
          {!abierto && info.disponible > 0 && items.length > 0 && (
            <button className="fc-boton primario pp-repartir" onClick={() => { setAbierto(true); setReemplaza(null); setAviso(''); setError(''); }}>Repartir mis puntos</button>
          )}
        </div>
        {aviso && <div className="pp-aviso" role="status">{aviso}</div>}
        {error && !abierto && <div className="fc-ajuste-error pp-error" role="alert">{error}</div>}

        {abierto && (
          <div className="pp-repartidor">
            <p className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              {reemplaza
                ? 'Estás cambiando un pedido que todavía no agendaron. Ajustá las cantidades: sus puntos vuelven y se aparta lo nuevo.'
                : 'Elegí cuántas piezas querés de cada cosa. Los puntos quedan apartados y el equipo agenda las fechas.'}
            </p>
            <div className="pp-items">
              {items.map(it => (
                <div key={it.id} className={`pp-item ${cant[it.id] ? 'on' : ''}`}>
                  <div className="min-w-0">
                    <div className="pp-item-nombre">{it.nombre}</div>
                    <div className="pp-item-sub">{ptsTxt(it.puntos)}{it.detalle ? ` · ${it.detalle}` : ''}</div>
                    <QueIncluye it={it} />
                  </div>
                  <span className="fc-pedido-cant">
                    <button aria-label={`Quitar ${it.nombre}`} disabled={!cant[it.id] || enviando} onClick={() => cambiar(it, -1)}>−</button>
                    <b className="tnum" aria-live="polite">{cant[it.id] || 0}</b>
                    <button aria-label={`Agregar ${it.nombre}`} disabled={enviando || it.puntos > quedan || (cant[it.id] || 0) >= 50} onClick={() => cambiar(it, 1)}>+</button>
                  </span>
                </div>
              ))}
            </div>
            <textarea className="pp-nota" rows={2} maxLength={300} placeholder="Algo que el equipo deba saber (opcional)" aria-label="Nota para el equipo"
              value={nota} disabled={enviando} onChange={e => { setNota(e.target.value); setOpId(nuevoOpId()); }} />
            <div className="pp-total">
              <span>{total ? `Usás ${ptsTxt(total)}` : 'Todavía no elegiste nada'}</span>
              <b className={`tnum ${quedan < 0 ? 'falta' : ''}`}>{quedan < 0 ? `Te faltan ${ptsTxt(-quedan)}` : `Te quedan ${ptsTxt(quedan)}`}</b>
            </div>
            {error && <div className="fc-ajuste-error" role="alert">{error}</div>}
            <div className="pp-acciones">
              <button className="fc-boton primario" disabled={!total || quedan < 0 || enviando} onClick={enviar}>{enviando ? 'Enviando…' : reemplaza ? 'Guardar cambio' : 'Enviar pedido'}</button>
              <button className="fc-boton" disabled={enviando} onClick={() => { setAbierto(false); setReemplaza(null); setCant({}); setError(''); }}>Cerrar</button>
            </div>
          </div>
        )}

        {pedidos.length > 0 && (
          <div className="pp-pedidos">
            <div className="ui-section-label mb-1">Tus pedidos</div>
            {pedidos.filter(p => !p.reemplazadoPor).map(p => {
              const e = ESTADO_PEDIDO_PORTAL[p.estado] || ESTADO_PEDIDO_PORTAL.agendado;
              const piezas = p.piezas || [];
              const fechas = piezas.map(x => x.fecha).filter(Boolean).sort();
              const listas = piezas.filter(x => { const t = tareaDe.get(x.cardId); return t && (t.progress >= 100 || ['delivered', 'archived'].includes(t.statusId)); }).length;
              return (
                <div key={p.id} className="pp-pedido">
                  <div className="pp-pedido-cab">
                    <span className="pp-pedido-que">{queDelPedido(p) || 'Pedido'}</span>
                    <span className="tnum pp-pedido-pts">{ptsTxt(p.puntos)}</span>
                  </div>
                  <div className="pp-pedido-estado">
                    <span style={{ color: e.color }}>{e.texto}</span>
                    {p.estado === 'agendado' && fechas.length > 0 && <span>{fechas.length === 1 ? ` · ${fmtDate(fechas[0])}` : ` · del ${fmtDate(fechas[0])} al ${fmtDate(fechas[fechas.length - 1])}`}</span>}
                    {p.estado === 'agendado' && piezas.length > 0 && <span> · {listas} de {piezas.length} {piezas.length === 1 ? 'lista' : 'listas'}</span>}
                    {p.estado !== 'agendado' && p.fecha && <span> · {fmtDate(p.fecha)}</span>}
                    {(p.estado === 'devuelto' || p.estado === 'cancelado') && p.devueltos > 0 && <span> · {volvio(p.devueltos)} {ptsTxt(p.devueltos)}</span>}
                  </div>
                  {p.nota && <div className="pp-pedido-nota">Tu nota: {p.nota}</div>}
                  {p.notaEquipo && <div className="pp-pedido-nota">El equipo: {p.notaEquipo}</div>}

                  {/* Cómo va cada pieza: su fase y su avance, los mismos de «Tus trabajos». */}
                  {p.estado === 'agendado' && piezas.length > 0 && (
                    <div className="pp-piezas">
                      {piezas.filter(x => x.estado !== 'cambiada' && x.estado !== 'devuelta').map(x => {
                        const t = tareaDe.get(x.cardId);
                        return (
                          <div key={x.cardId || x.nombre} className="pp-pieza">
                            <div className="pp-pieza-cab">
                              <span className="pp-pieza-nombre">{x.nombre}</span>
                              <span className="tnum pp-pieza-fecha">{x.fecha ? fmtDate(x.fecha) : ''}</span>
                            </div>
                            {t ? (
                              <>
                                <div className="pp-pieza-fase"><span>{phaseText(t)}</span><span className="tnum">{t.progress}%</span></div>
                                <PhaseLine phases={t.phases} phaseIndex={t.phaseIndex} />
                              </>
                            ) : (
                              <div className="pp-pieza-fase"><span>{ESTADO_PIEZA[x.estado] || ''}</span></div>
                            )}
                            {x.cambiable && cambiando !== x.cardId && (
                              <button className="pp-link" onClick={() => { setCambiando(x.cardId); setSwapOp(nuevoOpId()); setError(''); }}>Cambiar por otro ítem</button>
                            )}
                            {cambiando === x.cardId && (
                              <div className="pp-cambio">
                                <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>Todavía no empezó, así que podés cambiarla. ¿Por cuál?</p>
                                {items.filter(it => it.id !== x.serviceId).map(it => {
                                  const dif = it.puntos - (x.puntos || 0);
                                  return (
                                    <button key={it.id} className="pp-cambio-op" disabled={enviando || dif > info.disponible} onClick={() => cambiarPieza(x, it)}>
                                      <span>{it.nombre}</span><small>{ptsTxt(it.puntos)} · {dif > info.disponible ? `te faltan ${ptsTxt(dif - info.disponible)}` : diferencia(dif)}</small>
                                    </button>
                                  );
                                })}
                                <button className="pp-link" disabled={enviando} onClick={() => setCambiando(null)}>No cambiar</button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {p.estado === 'enviado' && (confirmar === p.id ? (
                    <div className="pp-pedido-acciones">
                      <span>¿Cancelar este pedido? Los puntos vuelven a tu saldo.</span>
                      <button className="fc-boton" disabled={!!cancelando} onClick={() => cancelar(p)}>{cancelando === p.id ? 'Cancelando…' : 'Sí, cancelar'}</button>
                      <button className="fc-boton" disabled={!!cancelando} onClick={() => setConfirmar('')}>No</button>
                    </div>
                  ) : (
                    <div className="pp-pedido-acciones">
                      <button className="pp-link" onClick={() => cambiarPedido(p)}>Cambiar pedido</button>
                      <button className="pp-link" onClick={() => setConfirmar(p.id)}>Cancelar pedido</button>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {movs.length > 0 && (
          <div className="pp-movs">
            <button className="pp-link" aria-expanded={verMovs} onClick={() => setVerMovs(v => !v)}>{verMovs ? 'Ocultar movimientos' : 'Ver movimientos de tus puntos'}</button>
            {verMovs && movs.map(m => (
              <div key={m.id} className="fc-mov">
                <span className="fc-mov-que">{TIPO_MOV[m.tipo] || m.tipo}{m.detalle && <small>{m.detalle}</small>}</span>
                <span className={`fc-mov-pts tnum ${m.puntos > 0 ? 'mas' : 'menos'}`}>{m.puntos > 0 ? '+' : '−'}{Math.abs(m.puntos).toLocaleString('es-HN')}</span>
                <span className="fc-mov-fecha tnum">{fmtDate(m.fecha)} · saldo {Number(m.saldo || 0).toLocaleString('es-HN')}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

const ClientPortal = ({ token }) => {
  const [portal, setPortal] = React.useState(null);
  // Dispositivo confirmado (ADR-0006): mirar no lo necesita; actuar sí.
  const [sesion, setSesion] = React.useState(() => {
    try {
      const m = /(?:^#|&)s=([a-f0-9]{64})(?:&|$)/.exec(window.location.hash || '');
      if (m) { guardarSesion(token, m[1]); window.history.replaceState(null, '', window.location.pathname + window.location.search); }
    } catch { /* sin historial: queda en la barra */ }
    return leerSesion(token);
  });
  const [cuentas, setCuentas] = React.useState(null);
  const [pidiendoAcceso, setPidiendoAcceso] = React.useState(false);
  const sesionCaida = React.useCallback(() => { guardarSesion(token, ''); setSesion(''); }, [token]);
  const salir = async () => {
    try { await llamarPortal('loopaPortalSalir', { token, sesion }); } catch { /* igual se olvida acá */ }
    sesionCaida();
  };
  const enviarComentario = async (c) => {
    try {
      await llamarPortal('loopaPortalComment', {
        token, sesion, opId: c.id, projectId: c.projectId, text: c.text,
        ...(c.attachmentUrl ? { attachmentUrl: c.attachmentUrl, attachmentName: c.attachmentName } : {}),
      });
    } catch (e) {
      if (codigoDeError(e) === 'device_not_verified') { sesionCaida(); setPidiendoAcceso(true); }
      throw e;
    }
  };
  const [loading, setLoading] = React.useState(true);
  const [unavailable, setUnavailable] = React.useState(false);
  const [openTask, setOpenTask] = React.useState(null);
  // Visor a tamaño completo. Abrir la imagen en otra pestaña deja al cliente
  // fuera del seguimiento y con una URL de Storage en la barra; acá se mira y
  // se vuelve con Escape.
  const [lightbox, setLightbox] = React.useState('');

  React.useEffect(() => {
    if (!lightbox) return;
    const esc = e => { if (e.key === 'Escape') setLightbox(''); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [lightbox]);

  // Cuántos comentarios tiene cada trabajo. Es una sola escucha para todo el
  // portal, no una por tarjeta: los comentarios ya viven en una subcolección
  // del mismo documento y el cliente ya tiene permiso de leerlos.
  const [conteoComentarios, setConteoComentarios] = React.useState({});
  React.useEffect(() => {
    if (!/^[a-f0-9]{48}$/.test(token || '')) return;
    const unsub = window.db.collection('frame_client_portals').doc(token).collection('comments')
      .onSnapshot(snap => {
        const cuenta = {};
        snap.docs.forEach(doc => {
          const id = doc.data()?.projectId;
          if (id) cuenta[id] = (cuenta[id] || 0) + 1;
        });
        setConteoComentarios(cuenta);
      }, () => setConteoComentarios({}));
    return () => unsub();
  }, [token]);

  React.useEffect(() => {
    if (!/^[a-f0-9]{48}$/.test(token || '')) { setUnavailable(true); setLoading(false); return; }
    const unsub = window.db.collection('frame_client_portals').doc(token).onSnapshot(doc => {
      if (!doc.exists || doc.data()?.published !== true) setUnavailable(true);
      else { setPortal(doc.data()); setUnavailable(false); }
      setLoading(false);
    }, () => { setUnavailable(true); setLoading(false); });
    return () => unsub();
  }, [token]);


  if (loading) return <LoadingScreen />;
  if (unavailable || !portal) return (
    <div className="min-h-screen flex items-center justify-center p-6" style={{ background: 'var(--bg)' }}>
      <div className="surf-panel max-w-md w-full p-8 text-center">
        <FrameMark size={40} className="mx-auto mb-4 block" />
        <h1 className="font-display text-xl font-bold mb-2">Enlace no disponible</h1>
        <p className="text-[13px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>Este seguimiento no existe o el estudio dejó de compartirlo. Solicitá un enlace actualizado.</p>
      </div>
    </div>
  );

  const tasks = portal.tasks || [];
  const entregada = task => task.progress >= 100 || ['delivered', 'archived'].includes(task.statusId);
  const completed = tasks.filter(entregada).length;
  const overall = tasks.length ? Math.round(tasks.reduce((sum, task) => sum + Number(task.progress || 0), 0) / tasks.length) : 0;

  // ── Lo que el cliente vino a preguntar ──────────────────────────
  // "¿Cuándo me entregás?" se responde arriba de todo y sin tocar nada.
  //
  // Acá hubo un calendario mensual y se quitó a propósito: contestaba "cómo
  // está repartido el mes", que es la pregunta de quien planifica el trabajo,
  // no la de quien lo espera. Además obligaba a arrastrar 3,3 pantallas en un
  // teléfono. La línea de proceso de cada trabajo dice lo mismo y mejor.
  const pendientes = tasks.filter(t => !entregada(t))
    .sort((a, b) => (a.deadline || '9999-12-31').localeCompare(b.deadline || '9999-12-31'));
  const proxima = pendientes[0] || null;

  // Entregadas al final: ya no son noticia, pero sirven de historial.
  const enOrden = [...pendientes, ...tasks.filter(entregada)
    .sort((a, b) => (b.deadline || '').localeCompare(a.deadline || ''))];

  // Días hasta la entrega, en fechas locales. Se comparan strings AAAA-MM-DD
  // para no arrastrar la hora ni la zona horaria.
  const diasHasta = (iso) => {
    if (!iso) return null;
    const hoy = new Date(localISO(new Date(TODAY)) + 'T00:00');
    const fin = new Date(iso + 'T00:00');
    return Math.round((fin - hoy) / 86400000);
  };

  // El texto que el cliente lee. Es deliberadamente literal: el valor de esto
  // es que la fecha no se pueda leer de dos maneras.
  const cuando = (iso) => {
    const d = diasHasta(iso);
    if (d === null) return { texto: 'Sin fecha', color: 'var(--text-muted)' };
    if (d < 0)  return { texto: Math.abs(d) === 1 ? '1 día de atraso' : Math.abs(d) + ' días de atraso', color: 'var(--danger)' };
    if (d === 0) return { texto: 'Hoy', color: 'var(--warn)' };
    if (d === 1) return { texto: 'Mañana', color: 'var(--warn)' };
    return { texto: 'En ' + d + ' días', color: 'var(--text-dim)' };
  };

  return (
    // body está bloqueado por la aplicación principal. El portal necesita su
    // propio viewport desplazable; min-height lo hacía crecer fuera de una
    // página que no podía scrollear.
    <div className="h-screen overflow-y-auto overscroll-contain portal-page-scroll" style={{ background: 'var(--bg)', color: 'var(--text)' }}>
      <header className="px-5 sm:px-8 py-5 border-b border-app" style={{ background: 'var(--surface)' }}>
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {/* La foto del estudio va acá, que es donde identifica a quien
                comparte. Antes se usaba para firmar cada comentario del
                equipo, y le ponía la cara del dueño del tablero a lo que
                escribía cualquier otro. */}
            {portal.studioAvatar
              ? <img src={portal.studioAvatar} alt="" className="w-9 h-9 rounded-lg object-cover flex-shrink-0" />
              : <div className="w-9 h-9 rounded-lg flex items-center justify-center font-display font-bold flex-shrink-0" style={{ background: 'var(--accent)', color: 'var(--accent-on)' }}>{String(portal.studioName || 'F').trim().slice(0, 1).toUpperCase()}</div>}
            <div className="min-w-0"><div className="font-semibold truncate">{portal.studioName}</div><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Seguimiento compartido</div></div>
          </div>
          <div className="text-[11px] tnum" style={{ color: 'var(--text-muted)' }}>Actualizado {relativeTime(portal.updatedAt)}</div>
        </div>
      </header>

      <main className="max-w-[1440px] mx-auto px-5 sm:px-8 py-8 sm:py-12">
        <div className="mb-8 max-w-5xl">
          <h1 className="font-display text-3xl sm:text-5xl font-bold balance mb-6">{portal.clientName}</h1>

          {/* Próxima entrega: la respuesta, antes que cualquier otra cosa. */}
          {proxima ? (
            <div className="surf-panel p-5 sm:p-7">
              <div className="ui-section-label mb-3">Próxima entrega</div>
              <h2 className="font-display text-xl sm:text-3xl font-bold pretty mb-4">{proxima.title}</h2>

              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-5">
                <span className="font-display text-2xl sm:text-3xl font-bold tnum">
                  {proxima.deadline ? fmtDateLong(proxima.deadline) : 'Sin fecha'}
                </span>
                <span className="text-[13px] font-semibold" style={{ color: cuando(proxima.deadline).color }}>
                  {cuando(proxima.deadline).texto}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 mb-2">
                <span className="text-[12px] font-medium">{phaseText(proxima)}</span>
                <span className="text-[12px] tnum" style={{ color: 'var(--text-muted)' }}>{proxima.progress}%</span>
              </div>
              {proxima.phases?.length > 1 && Number(proxima.phaseIndex) >= 0 ? (
                <PhaseLine phases={proxima.phases} phaseIndex={proxima.phaseIndex} size="lg" />
              ) : (
                <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--surface-3)' }}>
                  <div className="h-full rounded-full transition-[width] duration-500"
                       style={{ width: `${proxima.progress}%`, background: 'var(--accent)' }} />
                </div>
              )}

              <button onClick={() => setOpenTask(proxima)}
                      className="mt-5 text-[13px] font-semibold inline-flex items-center gap-1.5"
                      style={{ color: 'var(--accent-dim)' }}>
                Ver detalle <Icon name="chevronRight" size={13} />
              </button>
            </div>
          ) : (
            <div className="surf-panel p-5 sm:p-7">
              <div className="ui-section-label mb-2">Estado</div>
              <h2 className="font-display text-xl sm:text-2xl font-bold">
                {tasks.length ? 'Todo entregado' : 'Todavía no hay trabajos publicados'}
              </h2>
              {tasks.length > 0 && (
                <p className="text-[13px] mt-2" style={{ color: 'var(--text-muted)' }}>
                  {completed} de {tasks.length} trabajos completados.
                </p>
              )}
            </div>
          )}
        </div>

        {/* Sus puntos: cuánto le queda y en qué los usa. Después de la próxima
            entrega (la pregunta de siempre) y antes de la lista de trabajos. */}
        <div className="max-w-5xl"><PortalPuntos token={token} tasks={tasks} sesion={sesion} pedirAcceso={() => setPidiendoAcceso(true)} sesionCaida={sesionCaida} onInfo={d => setCuentas(Array.isArray(d.cuentas) ? d.cuentas : [])} /></div>
        <GuardarAcceso token={token} sesion={sesion} cuentas={cuentas} />

        {/* Los trabajos, en el orden en que llegan. Una lista se lee de un
            vistazo en el teléfono; una grilla de un mes no. */}
        {tasks.length > 0 && (
          <section className="mb-10">
            <div className="flex items-baseline justify-between gap-3 mb-4">
              <h2 className="font-display text-lg font-bold">Tus trabajos</h2>
              <span className="text-[11px] tnum" style={{ color: 'var(--text-muted)' }}>
                {completed} de {tasks.length} · {overall}% general
              </span>
            </div>
            <div className="space-y-2">
              {enOrden.map(task => {
                const listo = entregada(task);
                const c = cuando(task.deadline);
                return (
                  <button key={task.id} onClick={() => setOpenTask(task)}
                          className="w-full text-left surf surf-hover p-4">
                    <div className="flex items-start gap-3.5">
                      {/* La miniatura antes de abrir nada: en una lista de
                          trabajos audiovisuales, la imagen identifica más
                          rápido que el título. */}
                      {task.cover && (
                        <img src={task.cover} alt="" loading="lazy" referrerPolicy="no-referrer"
                             className="w-14 h-14 rounded-lg object-cover flex-shrink-0"
                             style={{ background: 'var(--surface-3)' }} />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold truncate">{task.title}</div>
                        <div className="flex items-center gap-2 mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          <span className="truncate">{listo ? task.status : phaseText(task)}</span>
                          {task.deadline && <span className="flex-shrink-0">· {fmtDate(task.deadline)}</span>}
                        </div>
                        {/* Tipo, y qué hay adentro sin tener que entrar. Los
                            contadores sólo aparecen cuando hay algo: un cero
                            ocupa el mismo lugar y no informa nada. */}
                        <div className="flex items-center gap-2 mt-2 flex-wrap">
                          <TypeChip task={task} />
                          {task.deliverables?.length > 0 && (
                            <span className="flex items-center gap-1 text-[11px] tnum" style={{ color: 'var(--text-muted)' }}
                                  title={task.deliverables.length + ' recurso(s) compartido(s)'}>
                              <Icon name="paperclip" size={11} />{task.deliverables.length}
                            </span>
                          )}
                          {conteoComentarios[task.id] > 0 && (
                            <span className="flex items-center gap-1 text-[11px] tnum" style={{ color: 'var(--text-muted)' }}
                                  title={conteoComentarios[task.id] + ' comentario(s)'}>
                              <Icon name="message" size={11} />{conteoComentarios[task.id]}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right flex-shrink-0">
                        {listo ? (
                          <span className="text-[12px] font-semibold" style={{ color: 'var(--resource-green)' }}>Entregado</span>
                        ) : (
                          <div className="text-[12px] font-semibold" style={{ color: c.color }}>{c.texto}</div>
                        )}
                      </div>
                    </div>
                    {/* La línea va abajo y a lo ancho: es lo que se mira de
                        reojo al recorrer la lista. */}
                    <div className="mt-3">
                      <PhaseLine phases={task.phases} phaseIndex={task.phaseIndex} />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

      </main>
      {openTask && (
        <div className="fixed inset-0 z-50 backdrop flex items-center justify-center p-4" onClick={() => setOpenTask(null)}>
          <div className="surf-panel w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={event => event.stopPropagation()}>
            <div className="p-5 sm:p-7">
              <div className="flex items-start justify-between gap-4"><div><div className="flex items-center gap-2 mb-2.5 flex-wrap"><TypeChip task={openTask} /><span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{openTask.status}</span></div><h2 className="font-display text-2xl font-bold pretty">{openTask.title}</h2></div><button onClick={() => setOpenTask(null)} className="p-2 rounded-md hover:bg-[var(--surface-3)]"><Icon name="x" size={15} /></button></div>
              {/* Acá NO va la portada, y se quitó dos veces por el mismo
                  motivo: la imagen sirve para reconocer el trabajo en la
                  lista, pero adentro la misma foto ya aparece abajo en
                  Recursos. Puesta arriba se veía dos veces en la misma
                  pantalla y empujaba fuera de la vista el estado, las fechas
                  y los comentarios — que es lo que el cliente vino a leer. */}

              {/* Fase actual, con la misma línea que la lista: el cliente no
                  tiene que traducir entre una vista y la otra. */}
              <div className="mt-5">
                <div className="flex items-center justify-between gap-3 mb-2">
                  <span className="text-[12px] font-medium">{phaseText(openTask)}</span>
                  <span className="text-[12px] tnum" style={{ color: 'var(--text-muted)' }}>{openTask.progress}%</span>
                </div>
                <PhaseLine phases={openTask.phases} phaseIndex={openTask.phaseIndex} size="lg" />
              </div>

              <div className="grid grid-cols-2 gap-3 my-5"><div className="surf p-3"><div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Inicio</div><div className="font-semibold tnum">{fmtDate(openTask.startDate)}</div></div><div className="surf p-3"><div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Fecha de entrega</div><div className="font-semibold tnum">{fmtDate(openTask.deadline)}</div></div></div>
              {openTask.deliverables?.length > 0 && <section className="mb-6"><h3 className="ui-section-label mb-3">Recursos compartidos</h3><div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{openTask.deliverables.map((item, index) => enlaceSeguro(item.url) ? (item.kind === 'photos' ? <button key={index} type="button" onClick={() => setLightbox(item.url)} className="surf overflow-hidden group text-left" aria-label={'Ver ' + item.name}><img src={item.url} alt={item.name} referrerPolicy="no-referrer" className="w-full h-24 object-cover transition-transform group-hover:scale-105" /><div className="px-2.5 py-2 text-[10px] truncate">{item.name}</div></button> : <a key={index} href={item.url} target="_blank" rel="noopener noreferrer" className="surf overflow-hidden group"><div className="h-20 flex items-center justify-center"><Icon name={item.kind === 'link' ? 'link' : item.kind === 'video' ? 'film' : 'paperclip'} size={18} /></div><div className="px-2.5 py-2 text-[10px] truncate">{item.name}</div></a>) : <div key={index} className="surf px-3 py-3 text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>{item.name}</div>)}</div></section>}
              <SharedClientComments portalToken={token} projectId={openTask.id} authorType="client" authorName={portal.clientName} clientInitials={portal.clientInitials || ''} clientColor={portal.clientColor || ''} studioAvatar={portal.studioAvatar || ''}
                enviarComentario={enviarComentario} puedeComentar={!!sesion} avisoComentar={() => setPidiendoAcceso(true)} />
            </div>
          </div>
        </div>
      )}

      {pidiendoAcceso && (
        <VerificarDispositivo token={token} onCerrar={() => setPidiendoAcceso(false)}
          onListo={s => { setSesion(s); setPidiendoAcceso(false); }} />
      )}

      {/* El dispositivo confirmado se puede soltar, por ejemplo en una compu prestada. */}
      <div className="max-w-5xl mx-auto px-5 pb-8 text-[11px]" style={{ color: 'var(--text-dim)' }}>
        {sesion
          ? <span>Este dispositivo está confirmado. <button className="pp-link" onClick={salir}>Cerrar sesión aquí</button></span>
          : <span>Estás mirando con el enlace. <button className="pp-link" onClick={() => setPidiendoAcceso(true)}>Confirmar que soy yo</button> para pedir, cambiar o comentar.</span>}
      </div>

      {/* Visor. z-index por encima del detalle, que ya está en 50: si no, la
          imagen se abre debajo de la tarjeta que la abrió. */}
      {lightbox && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4"
             style={{ background: 'rgba(0,0,0,0.92)' }}
             onClick={() => setLightbox('')} role="dialog" aria-label="Imagen a tamaño completo">
          <img src={lightbox} alt="" referrerPolicy="no-referrer"
               onClick={event => event.stopPropagation()}
               style={{ maxWidth: '92vw', maxHeight: '88vh', borderRadius: 10, objectFit: 'contain' }} />
          <button onClick={() => setLightbox('')} aria-label="Cerrar"
                  className="absolute top-4 right-4 w-10 h-10 rounded-full flex items-center justify-center"
                  style={{ background: 'rgba(255,255,255,.12)', color: '#fff' }}>
            <Icon name="x" size={18} />
          </button>
        </div>
      )}
    </div>
  );
};

Object.assign(window, { ClientPortal, createClientPortalToken, clientPortalUrl, buildClientPortalDocument });
