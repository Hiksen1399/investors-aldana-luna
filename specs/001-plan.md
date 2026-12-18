# PLAN-001 · Precios en tiempo real con múltiples proveedores

| Campo | Valor |
|---|---|
| Spec | [SPEC-001](001-precios-tiempo-real-multiproveedor.md) (aprobada 2026-12-18) |
| Tasks | [001-tasks.md](001-tasks.md) |
| Spike | [001-spike-proveedores.md](001-spike-proveedores.md) |

## 1. Cadena de proveedores (RF-01, D-01)

`MARKET_DATA_PROVIDERS=twelve-data,finnhub,alpha-vantage`. Si la variable no existe, se usa la antigua `MARKET_DATA_PROVIDER` (compatibilidad). Un proveedor sin API key se omite de la cadena.

| Clave | Adaptador | Uso | Límite interno (RNF-03) | Caché de cotización |
|---|---|---|---|---|
| `twelve-data` | `TwelveDataProvider` (existente) | Principal; EE. UU. en vivo; tipos de cambio | 8/min, 800/día | 60 s abierto / 15 min cerrado (actual) |
| `finnhub` | `FinnhubProvider` (nuevo) | Respaldo de EE. UU. (redundancia) | 55/min | igual que el principal |
| `alpha-vantage` | `AlphaVantageProvider` (nuevo) | Activos europeos (retrasado); tipos de cambio de respaldo | 5/min, 25/día | `ALPHAVANTAGE_MIN_REFRESH_MINUTES` (120) |

- **Registro único (`providers/provider-registry.ts`):** instancias compartidas envueltas en un `RateLimitedProvider`, que cuenta los créditos de **todos** los usos: precios, importaciones y asistente. Si no queda cupo, lanza `RATE_LIMIT_EXCEEDED` y la cadena pasa al siguiente proveedor.
- **Errores:** nuevo código `PLAN_RESTRICTED` ("available starting with the Grow plan", Finnhub 403), que se trata como falta de cobertura.

## 2. Modelo de datos (migración `market_data_chain`)

- `asset_provider_symbols`:
  - `origin` (`AUTO`, `MANUAL`, `LEGACY`): las filas existentes pasan a `LEGACY`;
  - `validated_at`: confirmación de que el proveedor cotiza el activo;
  - `quote_currency`: moneda en la que el proveedor entrega el precio (GBX, por ejemplo).
- `assets`:
  - `price_resolution` (`PENDING`, `RESOLVED`, `UNSUPPORTED`);
  - `price_resolved_at`.

## 3. Resolución validada (RF-03, RF-06, RF-13)

`AssetPriceResolver.resolve(assetId)`:

1. Toma pistas del activo: ticker, nombre, moneda, bolsa y sufijo XTB del mapeo de origen (`.DE` → Alemania, etc.).
2. Recorre los proveedores en orden:
   - **Mapeo `MANUAL`:** se respeta.
   - **Mapeo sin validar:** se prueba primero.
   - **Sin mapeo:** se busca con `searchSymbols` y se elige el candidato por símbolo exacto, país, bolsa, moneda y similitud de nombre.
3. **Confirmación:** se pide una cotización. Solo si responde, se guarda el mapeo `AUTO` validado y la cotización queda en caché (precio inmediato, RF-06). Si el plan no lo permite (`PLAN_RESTRICTED`), pasa al siguiente proveedor.
4. **Cuándo se detiene:** con el primer proveedor que confirma. Los marcados como "redundantes" (Finnhub) también se mapean para tener respaldo.
5. **Sin ningún proveedor:** el activo queda `UNSUPPORTED`.

Cuándo se dispara:

- **Al registrar una operación:** cuando `transactionService.create` confirma la transacción, en segundo plano y sin bloquear la respuesta. Cubre los registros manuales, las importaciones y el asistente.
- **Al pedir un precio:** si el activo está `PENDING` y no tiene mapeos (resolución perezosa de activos antiguos).
- **Por comando (RF-13):** `npm run market-data:revalidate -w backend` revalida los activos `LEGACY` o `PENDING`.

`transaction.service` deja de inventar el mapeo `twelve-data/<ticker>`: solo guarda el `providerSymbol` explícito (importación o asistente) como **pista sin validar**.

## 4. Cotización con respaldo (RF-04, RF-05, RF-07, RF-10, RF-11)

`MarketDataService.getQuote`:

1. **Caché fresca** (con el TTL del proveedor que la entregó) → `PRICED`.
2. **Proveedores mapeados en orden** (los mapeos `MANUAL` primero):
   - con error de cobertura (`SYMBOL_NOT_FOUND`, `PLAN_RESTRICTED`), el mapeo se desactiva y se pasa al siguiente;
   - con error de disponibilidad (límite, timeout o caída), se pasa al siguiente.
   - Cada respaldo queda en el log (RNF-06).
3. **Ninguno responde:** se usa la caché con `STALE`.
4. **Sin caché:** el estado es `UNSUPPORTED` o `PENDING`.

`tryGetQuote` no lanza errores: lo usa la valoración. Las posiciones sin precio usan el **costo como valor de referencia** y su ganancia no realizada es 0. Los precios en GBX o GBp se dividen entre 100 (RNF-09).

El historial y los tipos de cambio usan la misma cadena. Los tipos de cambio los dan Twelve Data (forex gratuito) y Alpha Vantage (`CURRENCY_EXCHANGE_RATE`).

## 5. Corrección manual (RF-09, D-05)

| Endpoint | Para qué |
|---|---|
| `GET /api/market-data/assets/:id/mapping` | Ver el estado y los mapeos del activo. |
| `GET /api/market-data/assets/:id/candidates?q=` | Buscar candidatos en todos los proveedores. |
| `PUT /api/market-data/assets/:id/mapping` | Fijar el símbolo de un proveedor. |

- **Permisos:** `OWNER`, `ADMIN` o `EDITOR` de un portafolio que contenga el activo.
- **Validación:** se cotiza antes de guardar, para confirmar que el proveedor lo soporta.
- **Origen:** el mapeo guardado es `MANUAL`, con prioridad sobre el automático, y nunca se sobrescribe.
- **Auditoría:** `market-data.mapping.update`, con el símbolo anterior y el nuevo.

UI: en la tabla de posiciones, la acción "Corregir símbolo" abre un modal con la búsqueda de candidatos.

## 6. Frontend (RF-08)

La tabla de posiciones muestra el precio, la variación diaria, la insignia de estado y el proveedor con la antigüedad del dato. Insignias:

- **Actual** (`PRICED`);
- **Retrasado** (Alpha Vantage);
- **Desactualizado** (`STALE`);
- **Sin precio** (`UNSUPPORTED`): muestra el costo como referencia, un aviso y el botón "Corregir símbolo".

## 7. Pruebas

- **Unitarias:**
  - adaptadores con HTTP simulado: formatos reales de Alpha Vantage (verificados con la key de demostración) y de Finnhub según su documentación;
  - limitador;
  - cadena de respaldo, por cobertura y por disponibilidad;
  - resolución validada, normalización GBX y posiciones `UNSUPPORTED`.

  Ninguna prueba consume créditos (RNF-05).
- **En vivo:** Twelve Data real. Finnhub y Alpha Vantage, cuando el usuario agregue sus keys.
