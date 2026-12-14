# ADR-0006 · Resultados de Meta Ads: de tablero de cifras a guía de decisiones

Fecha: 2026-12-12 · Estado: construido y probado en local, sin publicar.

## Contexto

La pantalla Comercial › Resultados mostraba cuatro cifras del mes (leads, costo
por lead, inversión, alcance), una tabla de campañas y unas alertas sueltas.
Servía para saber *cuánto*, no *qué hacer*. Pedido (2026-12-12): exprimir los
datos de las campañas y mostrar todo lo que ayude a mejorar los resultados:
costo por mensaje por conjunto o tienda, frecuencia, tendencia semanal contra
la anterior, mejores y peores anuncios, alertas de anuncios sin resultados.

Regla que se mantiene: **un mensaje es un lead** (conversación iniciada o
formulario completado).

## Diseño, de arriba hacia abajo

1. **Qué mirar hoy** (`Diagnostico`). Lista ordenada de lo más grave a lo
   bueno: urgente (rojo), para mejorar (ámbar), lo que funciona (verde) y
   datos (azul). Cada ítem dice qué pasó, con cifras, y **qué hacer** (→).
   Muestra 6 y «Ver N más». En un mes cerrado se titula «Lo que dejó el mes».
   Lo que detecta:
   - datos viejos (el corte tiene más de un día);
   - gasto sin leads en algo que buscaba leads (con sus clics);
   - frecuencia alta (≥ 4 media, ≥ 6 alta), del nivel más fino que la trae;
   - campañas, conjuntos o anuncios que cuestan más de 1.5 veces el promedio,
     con cuánto se pagó de más y cuántos leads traería esa plata en lo mejor;
   - lo que buscaba otro objetivo (clics) cuando se quieren mensajes;
   - el costo por lead que se dispara en la última semana;
   - una campaña que se lleva casi toda la pauta (sin detalle por conjunto);
   - días sin carga (su parte se reparte pareja y se marca como estimada);
   - lo bueno: el lead más barato y el avance contra los mismos días del mes
     anterior.
2. **Cifras del mes** (`rs-cifras`): leads, costo por lead, inversión, leads
   por día y cierre estimado (leads y pauta si sigue como los últimos 7 días),
   cada una contra los mismos días del mes anterior.
3. **Entrega** (`rs-entrega`), cuando el informe trae esas columnas: alcance,
   impresiones, frecuencia, CPM, CTR y costo por clic.
4. **Leads del mes** (`CurvaLeads`): curva acumulada, proyección al cierre y
   ritmo del mes anterior. Debajo, **contra el mes anterior**
   (`ContraAnterior`): con cuánto cerró, cuántos faltan (y a cuántos por día) y
   qué día se supera al ritmo actual, o con cuánto cerraría si no llega.
5. **Últimos 7 días contra los 7 anteriores** (`PanelSemana`): barras diarias
   y tabla de leads, costo por lead, inversión y leads por día con su cambio.
6. **Embudo del mes** (`PanelEmbudo`, desde el 2026-12-13; reemplaza a las
   tiendas): personas alcanzadas (o veces que se mostró) → clics → leads →
   ventas, con la tasa entre pasos, el costo de cada paso y, con el monto
   vendido, cuánto vuelve por cada lempira o dólar de pauta. Es igual para
   cualquier negocio. Si faltan las ventas, las pide con un botón.
7. **Mejores y peores** (`PanelRanking`), del nivel más fino que haya: los 3
   leads más baratos, los 3 más caros (con cuánto pagaron de más) y lo que
   gastó sin traer leads.
8. **Detalle** (`PanelDetalle`): pestañas Campañas / Conjuntos / Anuncios
   según lo cargado. Barra de reparto de la pauta por estado, y una fila por
   cada uno con inversión, leads, costo por lead (semáforo contra el
   promedio), cambio contra el mes anterior, frecuencia, CTR, CPM y alcance
   cuando existen, y el conjunto o campaña de origen.
9. **Cargar datos** (abajo, plegado): importar el CSV, escribir los datos como
   se dicen («invertimos L 12 mil y llegaron 950 mensajes») o campo por
   campo, con la pestaña **Ventas** (cantidad y monto).

Estilo de la casa: sin mayúsculas, rellenos suaves, colores `--ok`, `--warn`,
`--danger`, `--info`, decimales con punto (es-HN), montos chicos siempre con
centavos (L 7.00).

## Reglas de cálculo

- **Promedio** (la vara del semáforo, del ranking y del diagnóstico): costo
  por lead de la plata que buscaba leads. Entra lo que gastó sin traer
  ninguno; no entra lo que buscaba otro objetivo. Así es el mismo número en
  campañas, conjuntos y anuncios. Puede diferir del costo por lead de la
  cuenta, que divide toda la inversión; la tabla lo aclara cuando pasa.
- **Semáforo**: bien hasta el promedio; ojo hasta 1.5 veces; mal más arriba.
  Compara montos, no veces redondeadas. Las veces se muestran con dos
  decimales cuando el redondeo caería justo en un corte (1.51, no 1.5).
- **Objetivo**: sale del indicador de resultado del informe de Meta (mensajes
  o formularios = leads; otro = clics u otro). Sin indicador, se hereda de los
  hermanos con el mismo padre o, si todo el informe tiene un solo objetivo, de
  ese. Una fila con gasto, 0 leads y objetivo de leads es «sin leads» (alerta);
  con otro objetivo es «otro objetivo» (sólo informa).
- **Avance diario**: si el CSV trae desglose por día se guarda el avance
  exacto de cada día; si no, la diferencia entre cargas se reparte pareja
  entre los días sin carga y se marca como estimada.

## Modelo de datos (`loopa_results`)

Sin cambios de reglas: las reglas no validan los ítems de `anuncios`.
Cada fila de `anuncios` suma, cuando el CSV los trae:

| campo | qué es |
|---|---|
| `nivel` | `campana`, `conjunto` o `anuncio` (sin nivel = campaña, como antes) |
| `campana`, `conjunto` | de dónde viene la fila |
| `frecuencia`, `alcance`, `impresiones`, `clics` | entrega |
| `activa` | según la columna Entrega |
| `al` | último día con datos de esa fila |
| `objetivo` | `leads` u `otro` |

Un CSV nuevo reemplaza las filas de su nivel y deja las otras
(`juntarFilas`), con el tope de 300 de la base (primero campañas, después
conjuntos y anuncios por gasto).

## Funciones nuevas (`_fuente/datos/resultados.js`, puras y con pruebas)

`niveles`, `juntarFilas`, `juntarAvance`, `embudo`, `leerTexto`, `monedaEn`,
`lineaAcumulada`, `tramo`, `serieDiaria`, `semanas`, `cierreEstimado`,
`contraAnterior`, `diasSinCarga`, `contraMesAnterior`, `ranking`,
`diagnostico`. `campanas` ahora acepta el nivel y calcula el promedio con la
regla de arriba. `numero` entiende los números como se escriben. Pruebas:
`integracion/test/resultados.test.cjs` (26).

## El cargador diario (hecho el 2026-12-12)

Hoy la tarea de las 7:00 exporta por **campaña**. Con eso la pantalla ya
muestra todo lo de arriba menos la frecuencia y el ranking por conjunto o
anuncio. Para exprimirla hay que cambiar el informe que exporta:

- nivel **conjunto de anuncios** (y, si se puede, un segundo informe por
  anuncio);
- columnas: Alcance, Impresiones, Frecuencia, Clics en el enlace, Entrega e
  indicador de resultado;
- opcional: desglose por día, para tener el avance exacto.

Esto toca la skill `resultados-diarios` y su script: **se hace sólo con el sí
de Ángel y después de publicar la pantalla nueva** (la publicada hoy no
entiende esos niveles).

## 2026-12-13 · Datos estándar para cualquier negocio

Regla de Ángel: la plataforma no muestra nada armado para un cliente en
particular, y los datos se escriben como se dicen.

- **Se quitó**: el panel de tiendas, la lista de lugares de Honduras
  (`LUGARES`), `zonaDe`/`zonas`, la etiqueta de tienda del detalle, el
  campo `zona` de las filas y los textos que pedían nombrar los conjuntos por
  tienda. Las filas viejas que tengan `zona` guardada no molestan: no se lee.
- **Se agregó**: el embudo del mes (`embudo`); `numero` con «15 mil»,
  «1.5k», «2 millones», «L 12,345.67» o «12.345,67» (en lo que se cuenta,
  «1.850» es 1,850); `leerTexto`, que reparte una frase en redes y campos y
  avisa lo que no entiende; `monedaEn` («L 8 mil» pone lempiras); la pestaña
  Ventas, lo leído debajo de cada campo («= L 8,000») y un aviso que no deja
  guardar algo que no se entiende.
- **Orgánico**: el alcance suma sólo Facebook, Instagram y TikTok
  (`alcanceOrganico`); el de la pauta va en la entrega y en el embudo.
- **Carga diaria**: el script informa el conjunto más barato y el más caro
  (`masBarato`, `masCaro`) en vez de tiendas.
- Sin cambios de reglas de Firestore: `ventas` ya era un mapa.

### El mismo día · estilo propio para el embudo y la carga

Ángel: «parece sacado de Claude… metele sazón, animación, diseño, criterio».

- **Embudo**: deja de ser una lista de barras y pasa a ser una forma: un cuerno
  que se angosta de la pauta a la venta, con una compuerta por paso. Un solo
  azul que se aclara hacia las ventas (rampa ordinal validada contra la tarjeta
  oscura, el color va con el paso y no con su lugar). Alto en raíz cúbica: se
  ve la caída sin que el último paso desaparezca. Arriba cuántos, en el cuerno
  cuántos siguieron (%), abajo lo que costó cada uno. Al entrar se llena de
  izquierda a derecha y las cifras cuentan hasta su valor (única animación del
  panel, nada con «reducir movimiento»). Sin ventas, el último paso queda
  dibujado vacío. Al señalar una columna (mouse o teclado) las demás se apagan.
- **Carga en palabras**: `leerTexto` devuelve `marcas` (dónde está cada dato,
  palabra, duda o número pisado en lo escrito). La casilla resalta en vivo cada
  número entendido (copia exacta detrás de una casilla transparente); al lado,
  «Lo que entendí» dato por dato, por red. Al pasarlo al formulario, los campos
  que se llenaron destellan y la pestaña que recibió datos late. Las pestañas
  con datos llevan un punto en vez de «·».
- Ojo con el armado: borra el CSS de las clases que no aparecen escritas tal
  cual en el código; las clases que se arman con una variable van en una tabla.

### El mismo día · sin ventas y la lectura en mil puntos

Ángel: «no cargamos ventas del cliente en Axioma… más gráficos, elementos que
nos ayuden a entender mejor el mensaje».

- **Sin ventas**: el embudo termina en los leads (sin el paso vacío ni el
  botón «Cargar ventas»), la carga ya no tiene la pestaña Ventas y
  `leerTexto` no las entiende: si se escriben, avisa que no se cargan y la
  plata de esa frase no pasa por inversión. Lo guardado antes en `ventas`
  se sigue leyendo y se vuelve a guardar igual (no se borra nada); `VENTAS`,
  `retorno` y `faltaVentas` salieron.
- **Íconos por paso**: personas, vistas, un clic, un mensaje, con el tono del
  paso.
- **La lectura en mil puntos**: debajo del cuerno, mil puntos (50 × 20), uno
  por persona del primer paso, y se encienden las que siguieron (`mil` en
  cada paso de `embudo`): «de cada mil personas que vieron los anuncios, 14
  escribieron». Con clics, primero se encienden los que hicieron clic y
  después, entre ellos, los que escribieron (más grandes y más claros). Los
  lugares salen de una secuencia que reparte parejo (R2 con un leve
  corrimiento): siempre los mismos. Se encienden cuando el cuerno termina de
  llenarse; al señalar un paso se ven los suyos.
- Cada pieza animada guarda la espera con la que apareció: si la página se
  vuelve a dibujar a mitad del llenado, no se adelanta.

## Cómo se probó

- Unitarias: 379/379 (`node --test integracion/test/*.test.cjs`).
- Contrato de Producción: 11/20, las mismas 9 fallas de antes.
- Local con los datos reales de un cliente (un mes en curso y uno cerrado),
  sólo lectura.
- CSV inventados (anuncios por día y conjuntos) importados en un cliente de
  prueba sin guardar: diagnóstico, tiendas, ranking, entrega y detalle.
- Sin errores en la consola.
- 2026-12-13: unitarias 385/385; vista local con un cliente inventado: una
  frase con pauta, Instagram y ventas, campos con «L 8 mil» y «1.250», el
  aviso de guardado con un valor que no se entiende (no guardó), el botón
  «Cargar ventas» del embudo y la vista de celular (375 px).
- 2026-12-13, estilo: unitarias 386/386; vista local con un cliente inventado:
  el embudo lleno, sin ventas y con ventas agregadas después, el llenado
  frenado para ver la animación, el panel a media pantalla (440 px) y en el
  celular (375 px), las marcas de la casilla (dato, palabra, duda y pisado,
  también en el celular), el destello al pasar al formulario. Sin errores en
  la consola.
- 2026-12-13, sin ventas y mil puntos: unitarias 386/386; vista local con un
  cliente inventado: embudo de dos pasos (personas y mensajes) y de tres (con
  clics), el llenado frenado para ver el orden, señalar cada paso, el panel a
  media pantalla (540 px) y el celular (375 px), una frase con ventas (avisa
  y no toca la inversión). Sin errores en la consola.
