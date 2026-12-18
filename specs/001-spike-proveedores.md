# SPIKE-001 · Cobertura de proveedores de precios (D-01)

| Campo | Valor |
|---|---|
| Spec | [SPEC-001](001-precios-tiempo-real-multiproveedor.md) · decisión D-01 |
| Fecha | 2026-12-18 |
| Script | `qa/spike-proveedores.mjs` (acepta un JSON con la lista real de activos) |

## 1. Lista de activos

La lista real **no se pudo obtener de la base de datos**. La base original `mi_portafolio` (consultada en modo solo lectura) tiene 1 usuario y 1 portafolio, pero 0 cuentas, 0 activos, 0 transacciones y 0 importaciones. Se usó una **muestra representativa** de 15 activos: 5 de EE. UU. (como en Hapi o en XTB `.US`) y 10 de bolsas europeas con el sufijo de XTB.

## 2. Resultado: Twelve Data, plan gratuito actual (Basic)

| Mercado | Cobertura | Detalle |
|---|---|---|
| EE. UU. (NASDAQ, NYSE): AAPL, NVDA, KO, VOO, QQQ | ✅ **5/5** | Precio en vivo con el mercado abierto. |
| XETRA (SAP, VWCE, EUNL), LSE (CSPX, VUSA), Euronext (ASML, MC) | ❌ 0/7 | "Available starting with the **Grow** or Venture plan". |
| BME (ITX), Milán (ENI) | ❌ 0/2 | Requiere el plan **Pro**. |
| Varsovia (CDR) | ❌ 0/1 | Requiere el plan **Ultra**. |

**Conclusión:** el plan gratuito actual cubre todo lo de EE. UU. y **nada** de las bolsas europeas que ofrece XTB.

## 3. Condiciones vigentes de los candidatos (2026-12-18)

| Proveedor | Plan gratuito | Europa gratis | Observaciones |
|---|---|---|---|
| Twelve Data | 800 créditos al día, 8 por minuto; no comercial | ❌ | Según su página oficial, Grow (unos USD 29 al mes) cubre XETRA, LSE y Euronext en tiempo real. |
| Finnhub | 60 llamadas por minuto | ❌ Solo EE. UU. | Muy buen **respaldo para EE. UU.** (redundancia ante el límite de Twelve Data). Lo internacional es de pago. |
| Alpha Vantage | **25 llamadas al día**, 5 por minuto | ✅ Con sufijo (SAP.DEX, CSPX.LON) | Último precio o cierre, **no** en tiempo real. Con 25 al día solo sirve para pocos activos europeos y refrescos espaciados. |
| EODHD | **20 llamadas al día**, cierre diario y tickers de demostración | ❌ En la práctica | De pago desde unos USD 19,99 al mes (solo cierre diario). |

Fuentes: [Twelve Data pricing](https://twelvedata.com/pricing), [Finnhub pricing](https://finnhub.io/pricing), [Alpha Vantage API key](https://www.alphavantage.co/support/api-key), [EODHD pricing](https://eodhd.com/pricing). Las condiciones cambian a menudo: se verifican de nuevo al implementar.

## 4. Implicaciones para D-01

La elección depende de **si el usuario tiene activos de bolsas europeas en XTB**:

| Escenario | Recomendación |
|---|---|
| **Solo activos de EE. UU.** | Principal: Twelve Data gratis. Secundario: **Finnhub gratis**, como redundancia ante límites o caídas (RF-05). Costo: $0. |
| **Algunos europeos (pocos)** | Lo anterior, más **Alpha Vantage gratis** solo para los europeos, con caché larga (varios refrescos al día) y marcados como retrasados. Costo: $0. |
| **Muchos europeos o se quiere tiempo real** | **Twelve Data Grow** (de pago), que cubre XETRA, LSE y Euronext con un solo proveedor. Requiere revisar D-02 (la v1 era gratuita). Finnhub sigue como respaldo para EE. UU. |

Mientras tanto, la arquitectura de cadena de proveedores de SPEC-001 (RF-01) es la misma en los tres escenarios: cambiar de escenario solo requiere configuración.
