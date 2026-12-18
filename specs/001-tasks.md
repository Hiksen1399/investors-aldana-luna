# TASKS-001 · Precios en tiempo real con múltiples proveedores

Plan: [001-plan.md](001-plan.md).

| # | Task | Cubre | Estado |
|---|---|---|---|
| T-01 | Migración: origen, validación y moneda del mapeo, y estado de resolución del activo. | RF-03, RF-09 | ✅ |
| T-02 | `env.ts` y `.env.example`: cadena, keys y límites. | RF-01, RNF-01, RNF-03 | ✅ |
| T-03 | `PLAN_RESTRICTED`, limitador y registro compartido de proveedores. | RNF-03, RF-05 | ✅ |
| T-04 | Adaptadores `FinnhubProvider` y `AlphaVantageProvider`. | RF-02 | ✅ |
| T-05 | Cadena de cotización con respaldo, `priceStatus` y GBX. | RF-04, RF-05, RF-07, RF-10, RF-11, RNF-06, RNF-09 | ✅ |
| T-06 | `AssetPriceResolver`: resolución validada y precio inmediato. | RF-03, RF-06 | ✅ |
| T-07 | Comando `market-data:revalidate`. | RF-13 | ✅ |
| T-08 | Valoración tolerante: posiciones `UNSUPPORTED` con el costo como referencia. | RF-08, CA-04 | ✅ |
| T-09 | Endpoints de mapeo manual con permisos y auditoría. | RF-09, D-05, CA-05 | ✅ |
| T-10 | Frontend: estado, proveedor y antigüedad, y modal "Corregir símbolo". | RF-08, RF-09 | ✅ |
| T-11 | Pruebas unitarias y regresión. | RNF-05, CA-07 | ✅ |
| T-12 | Verificación en vivo y documento de verificación. | CA-01 a CA-07 | ✅ |

Verificación: [001-verificacion.md](001-verificacion.md). CA-01 a CA-07 cumplidos en vivo (2026-12-18).
