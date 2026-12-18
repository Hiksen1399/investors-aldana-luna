# VERIFICACIÓN-001 · Precios en tiempo real con múltiples proveedores

| Campo | Valor |
|---|---|
| Spec | [SPEC-001](001-precios-tiempo-real-multiproveedor.md) · Plan: [001-plan.md](001-plan.md) · Tasks: [001-tasks.md](001-tasks.md) |
| Fecha | 2026-12-18 |
| Entorno | Local, base `mi_portafolio_ia`, usuario de QA ficticio. Cadena configurada y **con las tres keys**: `twelve-data → finnhub → alpha-vantage` (2026-12-18). |

## 1. Criterios de aceptación

| CA | Resultado | Evidencia |
|---|---|---|
| CA-01 Activo de EE. UU. con el principal | ✅ | NVDA y MSFT con precio en vivo de Twelve Data ("Actual · Twelve Data · hace 1 min", variación diaria), valor de mercado y ganancia no realizada sobre el costo FIFO. |
| CA-02 Activo no cubierto por el principal | ✅ | **En vivo (2026-12-18):** compra de VWCE (XETRA, EUR). Twelve Data (`VWCE:XETR`, `VWCE:XHAM`) responde `PLAN_RESTRICTED`; Finnhub (`VWCE.DE`, `VWCE.F`) responde 403; **Alpha Vantage cubre `VWCE.DEX`** (validado, EUR). Dashboard: "177,96 USD +2,96 % · Retrasado · Alpha Vantage · cierre del 17 de dic"; el EUR se convierte a la moneda base con el tipo de cambio de Twelve Data; ganancia no realizada sobre el costo. |
| CA-03 Límite agotado | ✅ | **En vivo (2026-12-18, con la key de Finnhub):** (1) con cupo → `TWELVE_DATA`; (2) cupo de Twelve Data agotado (8/8 por minuto) → log "Fallback para NVDA: twelve-data: sin cupo → finnhub" y precio de `FINNHUB`; (3) sin cupo en ninguno → `STALE` con el último valor. También hay una prueba unitaria con un 429 real del proveedor. |
| CA-04 Activo sin cobertura | ✅ | SAP sin proveedor → la transacción se guarda, `priceResolution = UNSUPPORTED`, el resumen muestra "1 posición… se valora al costo", la fila muestra "Sin precio · costo como referencia" (420 EUR, ganancia 0) y el resumen no se rompe. |
| CA-05 Corrección manual | ✅ | Modal "Corregir símbolo". `SAP:XETR` rechazado ("Twelve Data no cotiza…: el plan actual no incluye ese mercado"). `SAP:NYSE` aceptado como **Manual · validado**; la tabla pasó a precio en vivo; una resolución automática posterior lo respetó; auditoría `market-data.mapping.update` con el antes y el después. |
| CA-06 Seguridad | ✅ | Las keys de Twelve Data y de Gemini no aparecen en `frontend/dist`, `backend/dist` ni en el log del backend. `/api/market-data/providers` muestra el estado y el cupo, no las keys. |
| CA-07 Regresión | ✅ | Backend: 109 pruebas (18 de esta spec). Frontend: 1/1. `npm run build` OK. |

**RF-13 (reproceso):** `npm run market-data:revalidate -w backend` → los 2 mapeos heredados (MSFT y NVDA) quedaron validados (`RESOLVED`). Con `-- --all` se agregaron los respaldos de Finnhub a NVDA y MSFT (redundancia, RF-05).

## 2. Hallazgos durante la verificación (corregidos)

| # | Hallazgo | Corrección |
|---|---|---|
| H-1 | Twelve Data devuelve "available starting with the Grow plan" con un código HTTP de error, y se clasificaba como "símbolo no encontrado". | Los errores HTTP se clasifican por el mensaje del cuerpo → `PLAN_RESTRICTED`. |
| H-2 | La antigüedad mostraba "hace 2 h": Twelve Data informa la hora de apertura de la vela diaria. | En tiempo real se mide desde la última consulta; en proveedores retrasados, desde la fecha del dato. |
| H-3 | Antes de esta spec, una posición sin precio hacía fallar todo el resumen en vivo (`Promise.all`). | Valoración tolerante (`tryGetQuote`): el costo como referencia, incluso si falla el tipo de cambio. |
| H-5 | Alpha Vantage gratis exige 1 llamada por segundo. Su aviso de "spreading out… (1 request per second)" menciona "premium" y se clasificaba como plan no cubierto, así que VWCE quedó `UNSUPPORTED` en el primer intento. | Los avisos de límite se evalúan antes que los de plan (`RATE_LIMIT_EXCEEDED`), y el adaptador espacia las llamadas 1,2 s de forma automática. Pruebas unitarias nuevas. |
| H-4 | La Bolsa de Londres cotiza en peniques (GBX o GBp, confirmado en Alpha Vantage y Twelve Data). | RNF-09: normalización ÷100 a GBP. |

## 3. Pendiente

Todos los criterios de aceptación están cumplidos en vivo. Queda, opcional, pasar la lista real de activos para correr `qa/spike-proveedores.mjs` con ella. Si son más de unos 5 activos europeos, conviene revisar D-01 (25 llamadas al día de Alpha Vantage).
