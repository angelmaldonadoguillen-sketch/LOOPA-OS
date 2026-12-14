# ADR-0007 · Clientes por equipo

2026-12-14 · Estado: hecho en el repo; pendiente de publicar (app, servidor y reglas).

## El problema

Ángel: «como ahorita axioma se convirtió en un sistema todas las personas
invitadas pueden entrar a cualquier tablero de cualquier cliente».

Todos los clientes y todas las tarjetas viven en el tablero de Producción, y
las reglas sólo preguntaban si la persona pertenece a ese tablero. Para
trabajar hay que estar en él, así que quien entra ve todos los clientes.

## La decisión

- **Cada cliente tiene su equipo.** En la ficha del cliente, el bloque
  «Equipo» marca quiénes del tablero lo trabajan (`frame_clients.equipo`,
  `{uid: true}`). Lo cambia quien tiene «Editar clientes».
- **Permiso nuevo: «Ver todos los clientes»** (`todosClientes`). El Dueño lo
  tiene siempre; de entrada lo tienen Coordinador y Comercial; Colaborador no.
  Sin él, cada uno ve sólo los clientes de cuyo equipo forma parte: su ficha,
  sus tarjetas (con comentarios, muro e historial) y Producción.
- **Lo hacen cumplir las reglas**, no la pantalla. Cada tarjeta lleva una copia
  del equipo de su cliente (`frame_projects.equipoCliente`) para que las reglas
  puedan autorizar las consultas: la app pide «tablero X y
  `equipoCliente.<uid>` == true» y, aparte, las tarjetas sin cliente
  (`equipoCliente.todos` == true). Pedir el tablero entero se rechaza.
- **La copia se mantiene sola.** Las tarjetas nuevas nacen con ella (app y
  servidor: ventas y puntos). Las viejas, las del servidor anterior y las de un
  cliente al que se le cambió el equipo las completa el tablero de quien ve
  todos al abrirlo (`LoopaPermisos.tarjetasAReconciliar`). Las reglas sólo
  aceptan la copia correcta: con `clientId`, igual al equipo de la ficha (como
  queda después del lote); sin `clientId` (tarjetas hechas a mano, que se
  enlazan por nombre), la calcula la app.
- **La papelera** mezcla clientes: es de quien ve todos.

## Para publicarlo, en este orden

1. Publicar la app (index.html) y el servidor (functions). Con las reglas de
   hoy nadie pierde nada: la app sigue pidiendo lo de siempre y sólo pasa a
   pedir lo del equipo cuando las reglas lo rechazan.
2. El Dueño, en Usuarios, toca «Poner al día» (así Coordinador y Comercial
   reciben «Ver todos los clientes»).
3. El Dueño marca el equipo de cada cliente desde su ficha y abre el tablero de
   Producción para que se complete la copia en las tarjetas.
4. Publicar las reglas (`servidor-produccion/firestore.rules.v2`) en la consola
   de Firebase. Desde ahí, quien no ve todos ve sólo lo suyo.

## Límites conocidos

- Quien ve sólo su equipo no recibe tarjetas compartidas desde otro tablero
  (esa consulta no se puede filtrar por cliente).
- Los archivos de las tarjetas (Storage) siguen pidiendo estar en el tablero;
  para abrir uno hace falta el id de la tarjeta, que ya no se ve.
- Si quien cambia un equipo no ve todos los clientes, las tarjetas se ponen al
  día cuando alguien que ve todos abre el tablero.

## Pruebas

- `integracion/test/permisos.test.cjs`: permiso, equipo, copia y reconciliación.
- `integracion/test/planner.test.cjs`: la tarjeta de una venta nace con el equipo.
- `integracion/emulador/reglas.test.cjs` («clientes por equipo»): lecturas,
  consultas, escrituras, fichas y papelera bajo las reglas, en el emulador.
- `integracion/emulador/funciones.test.cjs`: un Colaborador en Producción con
  el servidor y las reglas emulados.
