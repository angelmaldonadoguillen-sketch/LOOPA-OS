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
   - una campaña que se lleva casi toda la pauta (sin detalle por tienda);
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
6. **Costo por lead de cada tienda** (`PanelTiendas`): la tienda sale del
   nombre de la campaña, el conjunto o el anuncio (`zonaDe`, nombres de lugares
   de Honduras). Usa el nivel que más pauta cubre. Barras contra el promedio.
   Si ningún nombre dice la tienda, explica en 3 pasos cómo armar y exportar
   por conjunto de anuncios para verla.
7. **Mejores y peores** (`PanelRanking`), del nivel más fino que haya: los 3
   leads más baratos, los 3 más caros (con cuánto pagaron de más) y lo que
   gastó sin traer leads.
8. **Detalle** (`PanelDetalle`): pestañas Campañas / Conjuntos / Anuncios
   según lo cargado. Barra de reparto de la pauta por estado, y una fila por
   cada uno con inversión, leads, costo por lead (semáforo contra el
   promedio), cambio contra el mes anterior, frecuencia, CTR, CPM y alcance
   cuando existen, la tienda como etiqueta y el conjunto o campaña de origen.
9. **Cargar datos** (abajo, plegado): importar el CSV o editar a mano, igual
   que antes. El cargador diario sigue funcionando sin cambios.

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
| `zona` | tienda o lugar sacado del nombre |
| `frecuencia`, `alcance`, `impresiones`, `clics` | entrega |
| `activa` | según la columna Entrega |
| `al` | último día con datos de esa fila |
| `objetivo` | `leads` u `otro` |

Un CSV nuevo reemplaza las filas de su nivel y deja las otras
(`juntarFilas`), con el tope de 300 de la base (primero campañas, después
conjuntos y anuncios por gasto).

## Funciones nuevas (`_fuente/datos/resultados.js`, puras y con pruebas)

`niveles`, `juntarFilas`, `juntarAvance`, `zonaDe`, `zonas`,
`lineaAcumulada`, `tramo`, `serieDiaria`, `semanas`, `cierreEstimado`,
`contraAnterior`, `diasSinCarga`, `contraMesAnterior`, `ranking`,
`diagnostico`. `campanas` ahora acepta el nivel y calcula el promedio con la
regla de arriba. Pruebas: `integracion/test/resultados.test.cjs` (20).

## Propuesta pendiente: el cargador diario

Hoy la tarea de las 7:00 exporta por **campaña**. Con eso la pantalla ya
muestra todo lo de arriba menos tiendas, frecuencia por tienda y el ranking de
anuncios. Para exprimirla hay que cambiar el informe que exporta:

- nivel **conjunto de anuncios** (y, si se puede, un segundo informe por
  anuncio);
- columnas: Alcance, Impresiones, Frecuencia, Clics en el enlace, Entrega e
  indicador de resultado;
- opcional: desglose por día, para tener el avance exacto.

Esto toca la skill `resultados-diarios` y su script: **se hace sólo con el sí
de Ángel y después de publicar la pantalla nueva** (la publicada hoy no
entiende esos niveles).

## Cómo se probó

- Unitarias: 379/379 (`node --test integracion/test/*.test.cjs`).
- Contrato de Producción: 11/20, las mismas 9 fallas de antes.
- Local con los datos reales de un cliente (un mes en curso y uno cerrado),
  sólo lectura.
- CSV inventados (anuncios por día y conjuntos) importados en un cliente de
  prueba sin guardar: diagnóstico, tiendas, ranking, entrega y detalle.
- Sin errores en la consola.
