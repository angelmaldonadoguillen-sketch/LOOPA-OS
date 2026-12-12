# ADR-0005 · Sistema de puntos y modalidad de las tarjetas

Fecha: 2026-12-10 · Estado: aprobado en lo de negocio (Ángel), en construcción por tandas.

## Contexto

Hasta hoy un cliente compra un paquete cerrado en lempiras (Esencial, Impulso,
Continuidad, Plan mensual ID Motos…) y la venta genera sus tarjetas. Desde
ahora el cliente **compra puntos** y los gasta a su gusto: arma su paquete o
pide pieza por pieza. Además, cada tarjeta del tablero tiene que decir **de
dónde viene y cómo se comporta** (normal, de una venta, por puntos, y otras que
van a venir), porque cada una tiene su propia dinámica.

## Decisiones de negocio (Ángel, 2026-12-10)

1. **Los puntos se restan al pedir.** Se apartan al crear la tarjeta. Si se
   cancela antes de entrar a producción (sigue en la primera columna del
   tablero), vuelven al saldo. Nunca se puede pedir más de lo que hay.
2. **Vencen según el paquete.** Cada paquete de puntos dice su vigencia en
   días (o «no vence»). Se gastan primero los puntos que vencen antes.
3. **Elige el equipo.** El equipo crea las tarjetas por puntos a pedido del
   cliente. El cliente ve su saldo y en qué se gastó desde su portal.
4. **Los planes fijos pasan a combos en puntos.** Esencial, Impulso y
   Continuidad dejan de venderse en lempiras y quedan como armados sugeridos
   que se pagan con puntos. La venta activa de ID Motos sigue igual hasta que
   termine (sus tarjetas son «De una venta»).

## Modelo

### Catálogo (`loopa_services`)

- **Paquete de puntos** (`clase: 'puntos'`): `puntos: { cantidad, vigenciaDias|null }`
  y `precio` en lempiras. Se vende en Nueva venta como cualquier producto (se
  puede llevar más de uno). No genera tarjetas.
- **Ítem** (`clase: 'item'`): suma `item.puntos` (entero ≥ 0). Con 0 no se
  puede pedir con puntos. Un ítem interno (`soloPaquete`) sólo va en combos.
- **Combo** (`clase: 'paquete'`, antes «paquete»): cada entregable copia los
  puntos de su ítem. Los puntos del combo son la suma por entrega (como el
  costo). Ya no se vende en lempiras: el servidor rechaza líneas nuevas de
  combos en una venta.

### Saldo del cliente (sólo lo escribe el servidor)

- `loopa_points/{clientId}`: `{ clientId, saldo, lotes[], version, updatedAt }`.
  Un **lote** es una compra (o un ajuste): `{ id, puntos, restante, desde,
  vence|null, origen }`. `vence` es el último día en que se puede usar.
- `loopa_point_moves/{id}`: cada movimiento: `compra`, `gasto`, `devolucion`,
  `vencimiento`, `anulacion`, `ajuste`, con `puntos` (+/−), `saldo` después,
  los lotes que tocó y la referencia (venta, pedido, tarjeta).
- `loopa_point_orders/{pedidoId}`: un pedido con puntos (uno o varios ítems y
  combos, cada uno con su inicio) y las tarjetas que creó.
- **Orden de gasto:** primero el lote que vence antes; los que no vencen, al
  final; a igual vencimiento, el más viejo.
- **Vencimiento perezoso:** la pantalla calcula lo disponible con la fecha de
  hoy; el servidor registra el `vencimiento` la próxima vez que toca el saldo.

### Modalidad de la tarjeta

El campo nuevo es `modalidad` (no «origen»: `origen` ya significa «la tarjeta
vive en otro tablero»). Un registro compartido (`modalidades.js`, servidor y
pantalla) define cada tipo y su dinámica:

| Tipo | Quién la crea | Borrar | Bloquea | Cobro |
|---|---|---|---|---|
| `normal` | el tablero | papelera (permiso «Borrar tarjetas») | nada | ninguno |
| `venta` | el servidor, desde una venta | se archiva | cliente, paquete, fecha | la venta |
| `puntos` | el servidor, desde un pedido | «Devolver puntos» si sigue en la primera columna | cliente | puntos del cliente |

Las tarjetas viejas no tienen el campo: `venta` si tienen `sourceSystem:
'loopa'`, si no `normal`. Tipos que pueden venir después con su propia
dinámica: cortesía, interna, retrabajo, extra (se cobra aparte), suscripción.

### Permisos

Permiso nuevo **«Gastar puntos»** (crear tarjetas por puntos y devolverlos):
Comercial y Coordinador sí, Colaborador no. Ajustar saldos a mano: sólo el
Dueño. Leer saldos: equipo comercial o quien tenga «Gastar puntos».

### Reglas

`loopa_points`, `loopa_point_moves` y `loopa_point_orders`: lectura para el
equipo comercial y para quien tenga «Gastar puntos»; ninguna escritura desde
el navegador. En `frame_projects`, `modalidad` es un campo del servidor y una
tarjeta por puntos no se borra desde el navegador (se devuelve por el servidor).

## Flujos

1. **Vender puntos:** Nueva venta → paquete de puntos. Al confirmarse la
   venta, el servidor crea un lote por línea (`compra`). Si la venta se anula,
   lo que quede de esos lotes sale del saldo (`anulacion`); si se vuelve a
   confirmar, vuelve. Corre después de guardar la venta y en el barrido, y es
   idempotente.
2. **Gastar:** Tablero → Nueva tarea → «Por puntos»: cliente, ítems y combos
   con su inicio, total contra el saldo. El servidor, en una transacción,
   descuenta (lotes en orden), guarda el pedido y crea las tarjetas (una por
   entrega, con el proceso como checklist, en la primera columna).
3. **Devolver:** desde la tarjeta, mientras siga en la primera columna. Los
   puntos vuelven a sus lotes; si un lote ya venció, esos puntos vencen.
4. **Ajustar:** el Dueño suma o resta puntos con una nota.

## Tandas

1. Catálogo en puntos: paquetes de puntos, puntos por ítem, combos.
2. Saldo del cliente: la venta acredita, ficha del cliente con saldo y
   movimientos, ajuste del Dueño.
3. Modalidad en el tablero: registro, insignia, filtro, reglas.
4. Gastar y devolver desde el tablero; permiso «Gastar puntos».
5. Portal: saldo e historial para el cliente.
6. Métricas: puntos vendidos, gastados, pendientes y por vencer.

## Decisión 2026-12-10: con dinero, solo paquetes de puntos

Ángel: «elimina el sistema de venta por valor en dinero y que solo se puedan
comprar los tres paquetes fijos … y elimina los paquetes por valor monetario».

- **El punto vale L 100** a precio de lista (`LoopaPuntos.VALOR`, constante:
  `loopa_config/main` tiene forma cerrada en las reglas). Los paquetes grandes
  regalan puntos (`LoopaPuntos.relacion`).
- **Tres paquetes**: Inicio 70 pts · L 6,900 · 60 días; Crecimiento 140 pts ·
  L 11,900 · 60 días; Pro 240 pts · L 18,900 · 90 días.
- **Con dinero solo se venden paquetes de puntos.** Nueva venta lista solo
  `clase: 'puntos'`; el servidor rechaza líneas nuevas de ítems y combos con
  `service_not_for_sale`. Las líneas que ya estaban en una venta siguen como
  están (la venta #1003 de ID Motos no cambia). Los servicios de antes sin
  clase siguen su camino (en producción no hay ninguno).
- **Todo combo se pide con puntos** (`cobroCombo` siempre da `puntos`; el campo
  `cobro` de antes ya no cuenta). Un combo sin ítems no tiene puntos y no se
  puede pedir. Un combo especial solo aparece y se pide para su cliente
  (`service_not_for_client`).
- **Los ítems ya no tienen precio en lempiras ni «sólo en paquetes»**: cualquier
  ítem con puntos y completo se pide solo o dentro de un combo. Su margen se
  mide contra el punto más barato que se vende.
- **Datos reales**: se archivaron Consultoría y Plan mensual TOONED (no tenían
  cómo valer puntos). Impulso, Continuidad y ID Motos quedan como combos en
  puntos. Puntos de cada ítem y los tres paquetes se cargan cuando estén
  publicadas las funciones y las reglas.

**Publicado 2026-12-10.** Ángel publicó `functions:loopa` (5 funciones nuevas de
puntos, 8 actualizadas) y las reglas. Desde la versión local se cargaron los
puntos de los 13 ítems y se crearon Inicio (SRV-MXIBGNTD4N5D), Crecimiento
(SRV-MXIBGWV93AM1) y Pro (SRV-MXIBH0LIX3W8). El catálogo de puntos del servidor
ofrece los 13 ítems y los combos Impulso 134, Continuidad 226 e ID Motos 164.
Nueva venta muestra los paquetes del más barato al más caro. La pantalla nueva
todavía no está subida: hasta entonces la app en línea (la vieja) no puede vender.

## Decisión 2026-12-10 (tarde): el cliente reparte sus puntos desde su portal

Ángel: «no existen los combos, solo los puntos, 3 planes; cuando ya se compran
los puntos el cliente elige cómo distribuirlos desde el panel del cliente, y
cuando guarda nos llega la distribución y lo pasamos a la agenda».

- **Servicios queda con Planes e Ítems.** Los combos Impulso, Continuidad y
  Plan mensual ID Motos se archivaron en los datos reales; la venta #1003 de
  ID Motos sigue igual. Los pedidos (del portal y del equipo) aceptan solo
  ítems: un combo da `service_not_for_points`.
- **El pedido del portal** (`loopa_point_orders`, `origen: 'portal'`): el
  cliente, con el enlace de su portal y sin sesión, elige cantidades de ítems
  (1 a 50 de cada uno, hasta 100 piezas y 20 líneas) y una nota. Al enviarlo
  los puntos quedan apartados (`estado: 'enviado'`, movimiento de gasto). Hasta
  10 pedidos esperando a la vez (`orders_limit`). La llave es el documento
  `frame_client_portals/{token}` publicado; un token que no existe o no está
  publicado da `not-found`.
- **El aviso**: a cada miembro activo del tablero del cliente que es Dueño o
  tiene «Gastar puntos» le llega `frame_notifications/{uid}/items/pedido-{id}`
  (`type: 'pedido'`). En la campanita sale con una moneda y abre la bandeja.
- **La bandeja Pedidos** (menú Producción, con el número de pendientes): la ve
  quien es Dueño o tiene «Gastar puntos». Lee `loopa_point_orders` (las reglas
  ya lo permiten a esos rangos); no escribe nada directo.
- **Agendar** (`loopaPointsSchedule`): propone fechas con `LoopaPuntos.agenda`,
  la misma función en el servidor y en la pantalla. Cada pieza se entrega
  cuando terminan sus días de producción desde el inicio y las demás se
  reparten hasta el día 30. El equipo cambia las fechas que quiera (de 7 días
  atrás a 366 adelante); al confirmar se crean las tarjetas en la primera
  columna con `clientVisible: true` y la nota del cliente en la descripción.
- **Devolver** (`loopaPointsReturn`, con nota) o **cancelar** desde el portal
  (`loopaPortalCancel`): solo mientras esté `enviado`. Los puntos vuelven a sus
  lotes; los que vencieron en el medio se pierden y se informa cuántos.
- **Una pieza agendada** se devuelve sola mientras siga en la primera columna
  (`loopaPointsRefund`, sin cambios).
- **El equipo también pide por el cliente** desde la ficha («Pedir con
  puntos»): queda agendado de una con la agenda propuesta (`origen: 'equipo'`).
- **El portal** muestra «Tus puntos»: saldo, lo próximo que vence, el
  repartidor, sus pedidos con su estado y la nota del equipo, y los
  movimientos. Sin saldo, pedidos ni movimientos la sección no aparece.

Funciones nuevas: `loopaPointsSchedule`, `loopaPointsReturn`,
`loopaPortalPoints`, `loopaPortalOrder`, `loopaPortalCancel`. `loopaPointsInfo`
responde `pedidos: 1` para que la pantalla sepa que el servidor ya agenda. Las
reglas no cambian.

### Revisión antes de publicar (2026-12-10, noche)

Una revisión aparte del servidor de pedidos encontró dos problemas serios y
cuatro menores, ya corregidos, cada uno con su prueba:

- **El enlace del portal no alcanzaba como llave.** Las reglas dejan que
  cualquier miembro de un tablero cree `frame_client_portals/{token}` con el
  `clientId` que quiera (por ejemplo, desde un tablero personal). Ahora
  `portalDe` exige también que la ficha del cliente (`frame_clients`) tenga ese
  `portalToken` y `portalPublished: true`, que sólo pone el equipo con «Portal
  del cliente». Si el equipo despublica el portal, el enlace deja de servir.
- **Lotes que cambiaban sin movimiento no se guardaban.** Anular la venta de
  un lote ya apartado (no le quedan puntos, no hay movimiento) no marcaba el
  lote como anulado; al cancelar el pedido, esos puntos volvían para gastarse.
  Tampoco se guardaba lo que vuelve a un lote anulado (se perdía al
  reconfirmar la venta). Ahora la venta, `cerrarPedido` y `pointsRefund`
  guardan los lotes siempre que cambien.
- **Devolver al cliente pide una nota** también en el servidor.
- **Un acuerdo especial de otro cliente** es, para los demás, «Ese ítem no
  está en el catálogo»: el error ya no dice su nombre.
- **El mismo `opId` con otro pedido** da `order_conflict` (el pedido guarda la
  `huella` de lo pedido). El portal, además, usa otra operación cuando el
  cliente cambia el pedido.
- **Hasta 20 pedidos por día y por portal** (`porDia`; cancelar no devuelve
  el cupo). El cupo vive en el saldo (`portal: { dia, pedidos }`) y se cuenta
  dentro de la transacción.
- **La nota del cliente va sin `<` ni `>`**: llega al muro de la tarjeta, que
  lee HTML, y una `<img>` sería una imagen de afuera en la pantalla del equipo.

Pendiente, sin apuro: `loopaPortalPoints` lee todos los movimientos del
cliente para mostrar los últimos 30. Con pocos clientes no pesa; con muchos,
conviene una consulta ordenada con límite (pide un índice compuesto).

## Decisión 2026-12-10 (noche): la venta es solo la compra de puntos

Ángel: «la pantalla de venta tiene incongruencias: podés poner en proceso un
proyecto y el cliente ni ha repartido los puntos; se genera la venta y ni sé
cómo compartirle su usuario y link de portal… soluciona toda la operación, que
no te dé miedo ser radical».

La operación queda en cinco pasos, y ninguno se salta:

1. **Se vende un plan** (Nueva venta: cliente, plan, cobro). La venta es la
   compra de puntos y nada más: no tiene estado de trabajo, fecha de entrega
   ni producción. Ventas muestra plan, puntos, total, por cobrar, cobro y
   fecha; filtra activas o anuladas; las ventas de antes dicen «Sistema
   anterior». El detalle muestra los puntos, cuándo vencen, los cobros y el
   portal, con «Anular venta» / «Reactivar venta». La campanita ya no avisa
   entregas de ventas y la barra de arriba cuenta «Pedidos por agendar».
2. **Se le manda el enlace.** Al registrar la venta el portal se publica solo
   (`_fuente/portal/compartir.jsx`: `LoopaPortalCliente` arma el enlace
   público y el mensaje; `CompartirPortal` da WhatsApp, Copiar, Correo y «Ver
   como el cliente»). El cliente no tiene usuario ni contraseña: el enlace es
   la llave. Publicar escribe primero el documento del portal y después el
   cliente. El mismo bloque vive en la ficha del cliente (Puntos → Portal →
   Este mes), con el saldo en el mensaje.
3. **El cliente reparte sus puntos** en su portal y envía el pedido.
4. **El equipo lo agenda** en Pedidos; recién ahí entran las tarjetas.
5. **El cliente sigue el avance** en el mismo enlace.

Además: la vista «Por venta» del tablero pasa a «Por pedido» (agrupa las
tarjetas por puntos por `modalidad.pedidoId` y línea; las del sistema
anterior, por venta). El documento del portal dice siempre
`studioName: 'Axioma Latam'`. Probado en el emulador de punta a punta (venta,
enlace, pedido desde el portal, agenda, tablero, avance en el portal).
