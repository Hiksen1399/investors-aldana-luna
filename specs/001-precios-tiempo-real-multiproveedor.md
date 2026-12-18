# SPEC-001 · Precios en tiempo real con múltiples proveedores

| Campo | Valor |
|---|---|
| Estado | **Implementada y verificada (2026-12-18)**: CA-01 a CA-07 en vivo, con las tres keys. Plan: [001-plan.md](001-plan.md) · Tasks: [001-tasks.md](001-tasks.md) · Spike: [001-spike-proveedores.md](001-spike-proveedores.md) · Verificación: [001-verificacion.md](001-verificacion.md) |
| Fecha | 2026-12-12 |
| Rama | `feature/asistente-ia-mcp` |
| Depende de | ninguna |
| Bloquea a | SPEC-002 (el asistente registra activos que deben quedar con precio) |
| Cambios | 2026-12-14: revisión contra el código; §1.3 amplía los puntos donde `twelve-data` está fijo.<br>2026-12-14: D-02 resuelta (opción C); se agrega RNF-08 (licencias).<br>2026-12-14: D-04 resuelta (opción A, Yahoo excluido).<br>2026-12-14: D-03 resuelta (opción A, 60 s fijo, riesgo de créditos aceptado).<br>2026-12-14: D-05 resuelta (opción A); RF-09 detalla permisos, auditoría y el origen del mapeo.<br>2026-12-14: SPEC-002 adelantó la resolución validada (RF-03) **solo para los activos que registra el asistente**: los homologa contra Twelve Data antes de proponerlos. El resto de SPEC-001 sigue pendiente de D-01.<br>2026-12-18: spike de D-01 realizado ([001-spike-proveedores.md](001-spike-proveedores.md)). La base original no tiene activos cargados; se usó una muestra representativa.<br>2026-12-18: **D-01 resuelta (escenario 2) y spec aprobada.** Se agrega RNF-09 (GBX → GBP).<br>2026-12-18: **implementada y verificada** (ver [001-verificacion.md](001-verificacion.md)). |

---

## 1. Contexto

La plataforma obtiene precios con Twelve Data (`backend/src/modules/market-data`). El diseño ya separa el puerto `MarketDataProvider` del adaptador `TwelveDataProvider`, guarda las cotizaciones en caché en `latest_market_quotes` y, si el proveedor falla, devuelve el último valor conocido (`stale: true`).

El análisis del código y de las condiciones del proveedor encontró estos problemas:

1. **Hay un solo proveedor.** `env.MARKET_DATA_PROVIDER` admite un único valor. Si Twelve Data no cubre un activo, ese activo se queda sin precio para siempre.
2. **El plan gratuito de Twelve Data (Basic) cubre solo EE. UU.** (acciones, forex y cripto), con 8 créditos por minuto y 800 por día, y su licencia no permite uso comercial. Los activos de XTB en bolsas europeas (por ejemplo, sufijos `.DE` o `.UK`) probablemente queden sin cobertura.
3. **El símbolo se asigna sin validar.** Al registrar un activo manualmente, `transaction.service.ts → resolveAssetId()` crea el mapeo `twelve-data / <ticker>` sin comprobar que el símbolo exista en el proveedor. El error solo aparece después, al consultar el precio (`SYMBOL_NOT_FOUND`).
   - **El proveedor `'twelve-data'` está fijo en el código en varios puntos**, no solo en la transacción manual: `import.service.ts` (al confirmar un lote crea o reemplaza el mapeo `twelve-data`), `symbol-mapper.service.ts` (`targetProvider = 'twelve-data'` por defecto) e `import-asset-resolver.service.ts`, que instancia `TwelveDataProvider` directamente en lugar de usar el puerto `MarketDataProvider`. Todos deben pasar por la cadena de proveedores (RF-01, RF-03).
4. **No existe un estado visible de "activo sin precio".** El usuario solo ve un mensaje de error genérico.
5. **El "tiempo real" actual es polling cada 60 s** (`MarketDataStore`) con una caché de 60 s. Con varios activos, el límite diario del plan gratuito se agota en pocas horas de mercado.

## 2. Objetivo

Que **todo activo registrado** (de forma manual, por importación o mediante el asistente de IA) quede asociado automáticamente a un proveedor de precios que lo soporte. Así su precio, su valor de mercado y su ganancia o pérdida no realizada se actualizan casi en tiempo real en el dashboard. Si el proveedor principal no lo cubre, el sistema debe usar un proveedor alternativo sin intervención del usuario.

## 3. Definiciones

- **Tiempo real (v1):** precio con una antigüedad de 60 s o menos durante el horario de mercado, obtenido por polling. El streaming por WebSocket queda fuera de alcance (ver §5).
- **Proveedor principal / secundario:** orden de prioridad configurable en la cadena de proveedores.
- **Mapeo:** fila de `asset_provider_symbols` que relaciona un activo con su símbolo en un proveedor concreto.
- **Estado de precio:** `PRICED` (precio vigente), `STALE` (último valor conocido, vencido), `UNSUPPORTED` (ningún proveedor lo cubre) o `PENDING` (resolución en curso).

## 4. Historias de usuario

- **HU-01:** Como inversionista, al registrar una compra quiero ver de inmediato el precio actual del activo y mi ganancia o pérdida en el dashboard.
- **HU-02:** Como inversionista con activos fuera de EE. UU., quiero que, si Twelve Data no cubre mi activo, la plataforma use otro proveedor automáticamente.
- **HU-03:** Como inversionista, quiero saber de qué proveedor viene cada precio, qué tan reciente es y si está retrasado o desactualizado.
- **HU-04:** Como inversionista, quiero corregir manualmente el símbolo de un activo cuando la resolución automática elija uno equivocado (por ejemplo, la bolsa incorrecta).
- **HU-05:** Como inversionista, quiero que si todos los proveedores fallan siga viendo el último precio conocido, claramente marcado, en lugar de un error.

## 5. Fuera de alcance (v1)

- Streaming por WebSocket o precios tick a tick (requiere planes de pago).
- Contratar planes de pago. Es una decisión de negocio (ver D-02); el diseño debe permitirlo solo con configuración.
- Datos fundamentales, noticias o indicadores técnicos.
- Fuentes no oficiales sin licencia clara, como el scraping de Yahoo Finance (D-04 resuelta: excluidas).

## 6. Requisitos funcionales

| ID | Requisito |
|---|---|
| RF-01 | **Cadena de proveedores configurable.** `MARKET_DATA_PROVIDERS` acepta una lista ordenada (por ejemplo, `twelve-data,<secundario>`). Se mantiene la compatibilidad con la variable actual `MARKET_DATA_PROVIDER`. |
| RF-02 | **Nuevo adaptador.** Se implementa al menos un proveedor secundario que cumpla íntegramente la interfaz `MarketDataProvider` (`getQuote`, `getQuotes`, `searchSymbols`, `getHistoricalPrices`) y traduzca sus errores a `MarketDataProviderError` con los mismos códigos. |
| RF-03 | **Resolución validada al registrar un activo.** Al crear un activo nuevo (manual, importación o asistente), el backend busca el símbolo en los proveedores en orden de prioridad (`searchSymbols`) y guarda el mapeo **solo si el proveedor lo confirma**, teniendo en cuenta ticker, bolsa, moneda y país (se reutiliza la lógica de `import-asset-resolver.service.ts`). |
| RF-04 | **Fallback por cobertura.** Si un activo no tiene mapeo en el proveedor principal, o este responde `SYMBOL_NOT_FOUND`, la cotización se obtiene del siguiente proveedor que tenga un mapeo válido. |
| RF-05 | **Fallback por disponibilidad.** Si el proveedor responde `RATE_LIMIT_EXCEEDED`, `MARKET_DATA_TIMEOUT` o `PROVIDER_UNAVAILABLE`, se intenta el siguiente proveedor con mapeo válido. Si ninguno responde, se devuelve la caché con `stale: true`. |
| RF-06 | **Precio inmediato.** Al confirmarse una transacción que crea o usa un activo sin cotización en caché, se solicita su primera cotización en ese momento, sin esperar al siguiente ciclo de polling. |
| RF-07 | **Estado de precio expuesto.** Las respuestas de `/market-data/*` y `/portfolios/:id/live-summary` incluyen `priceStatus` (`PRICED`, `STALE`, `UNSUPPORTED`, `PENDING`) además de los campos actuales (`provider`, `providerTimestamp`, `isDelayed`, `delayMinutes`, `stale`). |
| RF-08 | **Visualización en el frontend.** El dashboard y la tabla de posiciones muestran, por activo, el precio, la variación diaria, el valor de mercado, la ganancia o pérdida no realizada (monto y %), el proveedor y la antigüedad del dato. Los activos `UNSUPPORTED` muestran el costo como valor de referencia y un aviso. |
| RF-09 | **Corrección manual del símbolo.** Se agrega un endpoint y una UI para buscar un activo en los proveedores configurados y fijar su mapeo. Un mapeo manual tiene prioridad sobre el automático; para distinguirlos, `asset_provider_symbols` necesita un campo nuevo que indique el origen (manual o automático). **Permisos (D-05):** puede corregirlo cualquier usuario que tenga el activo en un portafolio donde su rol sea `OWNER`, `ADMIN` o `EDITOR`; un `VIEWER` no puede. Como los activos son globales, la corrección aplica a todos los usuarios. Cada cambio se registra en `audit_logs` (`action = market-data.mapping.update`) con el símbolo anterior y el nuevo, para poder revertirlo. |
| RF-10 | **Historial OHLCV con fallback.** `getHistoricalPrices` aplica la misma cadena de proveedores que las cotizaciones. |
| RF-11 | **Tipos de cambio con fallback.** `getExchangeRate` aplica la misma cadena, de modo que la ganancia o pérdida en moneda base siga calculándose aunque falle un proveedor. |
| RF-12 | **Ahorro de créditos.** Solo se refrescan los activos con posición abierta. Las cotizaciones se deduplican entre usuarios (la caché es por activo) y se usan peticiones por lotes cuando el proveedor lo permite. |
| RF-13 | **Reproceso de activos existentes.** Un comando o endpoint administrativo revalida los mapeos de los activos que hoy tienen `twelve-data/<ticker>` sin validar y los marca como `UNSUPPORTED` o los reasigna. |

## 7. Requisitos no funcionales

| ID | Requisito |
|---|---|
| RNF-01 | Las API keys de todos los proveedores viven solo en `backend/.env`. Nunca se envían al frontend ni se registran en logs. |
| RNF-02 | Cada llamada a un proveedor tiene un timeout de 8 s o menos. Una cotización con fallback completo responde en 10 s o menos (p95). |
| RNF-03 | Un limitador interno por proveedor impide superar sus límites de créditos (por minuto y por día) y, cuando se acercan al límite, deriva al siguiente proveedor. |
| RNF-04 | Compatibilidad: los endpoints existentes conservan su contrato; los campos nuevos son aditivos. |
| RNF-05 | Pruebas unitarias con mocks para cada adaptador y para la cadena de fallback. Ninguna prueba consume créditos reales. |
| RNF-06 | Trazabilidad: cada cotización guarda qué proveedor la entregó (`latest_market_quotes.provider`) y se registra en logs cuando ocurre un fallback. |
| RNF-07 | Los importes siguen usando `Decimal` y las fechas `TIMESTAMPTZ` en UTC, igual que el resto del sistema. |
| RNF-09 | **Moneda de cotización.** Los precios en subunidades (GBX o GBp de la Bolsa de Londres) se normalizan a la unidad (GBP ÷ 100) antes de valorar. |
| RNF-08 | **Licencias (D-02).** La v1 es de uso personal y no comercial, con planes gratuitos. Antes de cualquier uso comercial (cobrar, abrir el registro al público o gestionar dinero de terceros) se revisan los términos de cada proveedor configurado y se contratan los planes con licencia comercial que hagan falta. Cada proveedor documenta en `market-data/README.md` su plan, sus límites y su tipo de licencia. En ese mismo momento se revisa la regla de permisos de D-05 (con usuarios desconocidos, conviene limitar la corrección de mapeos a un administrador de la plataforma). |

## 8. Criterios de aceptación

**CA-01 · Activo de EE. UU. con proveedor principal**
- *Dado* que registro una compra de `AAPL` en una cuenta,
- *cuando* abro el dashboard,
- *entonces* veo el precio actual de Twelve Data con 60 s de antigüedad o menos, el valor de mercado y la ganancia o pérdida no realizada calculada sobre mi costo FIFO.

**CA-02 · Activo no cubierto por el principal**
- *Dado* que registro un activo que Twelve Data no cubre en mi plan (por ejemplo, un ETF de XETRA),
- *cuando* se guarda la transacción,
- *entonces* el activo queda mapeado al proveedor secundario y el dashboard muestra su precio con `provider` = secundario.

**CA-03 · Límite de créditos agotado**
- *Dado* que Twelve Data responde `429` (límite agotado),
- *cuando* el dashboard refresca los precios,
- *entonces* los activos que tienen mapeo en el secundario se cotizan con él, y los demás muestran el último valor con `priceStatus = STALE`.

**CA-04 · Activo sin cobertura**
- *Dado* un activo que ningún proveedor encuentra,
- *cuando* se registra,
- *entonces* la transacción se guarda igualmente, el activo queda como `UNSUPPORTED` y el dashboard muestra el aviso y el costo como valor de referencia, sin romper el resumen del portafolio.

**CA-05 · Corrección manual**
- *Dado* un activo mal mapeado,
- *cuando* elijo el símbolo correcto en la UI,
- *entonces* la siguiente cotización usa el nuevo mapeo y este no se sobrescribe en la resolución automática.

**CA-06 · Seguridad**
- *Dado* cualquier respuesta de la API o cualquier log,
- *entonces* no aparece ninguna API key de proveedor.

**CA-07 · Regresión**
- Las pruebas actuales (`npm test -w backend -- --run`) siguen pasando y `npm run build` compila sin errores.

## 9. Decisiones abiertas

| ID | Decisión | Opciones | Recomendación |
|---|---|---|---|
| D-01 | Proveedor secundario | Escenarios del spike (§4 de [001-spike-proveedores.md](001-spike-proveedores.md)) | ✅ **Resuelta (2026-12-18): escenario 2, $0.** El usuario tiene activos de EE. UU. y europeos (lista pendiente). Cadena: **Twelve Data** (principal; EE. UU. en vivo) → **Finnhub** (respaldo de EE. UU.) → **Alpha Vantage** (activos europeos, precio retrasado con caché larga para respetar 25 llamadas al día). **Regla de revisión:** con más de unos 5 activos europeos, o si se necesita tiempo real en Europa, pasar a Twelve Data Grow (de pago) solo por configuración, revisando D-02. |
| D-02 | ¿Plan de pago? | A) Solo uso personal, B) Comercial desde ya, C) Personal ahora y comercial después | ✅ **Resuelta (2026-12-14): opción C.** La v1 usa planes gratuitos (uso personal y no comercial). El paso a planes de pago debe requerir solo configuración (RF-01) y queda condicionado a RNF-08. |
| D-03 | Frecuencia de refresco | A) 60 s fijo (actual), B) 60 s configurable con ahorro de créditos (pausa con pestaña oculta), C) Configurable por usuario | ✅ **Resuelta (2026-12-14): opción A.** Se mantiene el polling de 60 s del frontend tal como está. **Riesgo aceptado:** con el plan gratuito de Twelve Data (8 créditos/min, 800/día), con más de ~8 activos con posición abierta o con el dashboard abierto varias horas, parte de los precios pasa a `STALE`. Lo mitigan RF-04/RF-05 (reparto con el proveedor secundario), RF-12 y RNF-03. |
| D-04 | Fuentes no oficiales (Yahoo) | A) Excluir, B) Último recurso apagado por defecto, C) Un proveedor más | ✅ **Resuelta (2026-12-14): opción A, excluir.** Motivos: no tiene API oficial, sus términos prohíben el acceso automatizado y es inestable. Solo se vuelve a evaluar si la prueba de D-01 demuestra que ningún proveedor oficial gratuito cubre los activos del usuario. Mientras tanto, esos activos quedan como `UNSUPPORTED` (CA-04). |
| D-05 | ¿Quién puede corregir mapeos? | A) Cualquier usuario con permiso de edición sobre el activo, B) Solo un administrador de la plataforma (rol que no existe hoy), C) Mapeo propio por usuario | ✅ **Resuelta (2026-12-14): opción A.** Pueden corregirlo `OWNER`, `ADMIN` y `EDITOR` de un portafolio que tenga el activo, con auditoría del símbolo anterior y el nuevo (RF-09). Se revisa antes de cualquier uso comercial (RNF-08). |
