# TASKS-002 · Registro de inversiones automatizado con IA (Fase 1)

Plan: [002-plan.md](002-plan.md). Cada task indica los requisitos (RF, RNF) y criterios (CA) que cubre.

| # | Task | Cubre | Estado |
|---|---|---|---|
| T-01 | Entorno: base de datos propia `mi_portafolio_ia`, dependencias y `.env.example` con las variables del asistente. | RF-16 | ✅ |
| T-02 | Migración Prisma: `AI_ASSISTANT`, retención en el perfil y tablas del asistente. | RF-04, RF-04b, RF-10 | ✅ |
| T-03 | `env.ts`: `GEMINI_*` y `ASSISTANT_*`. El backend arranca aunque no haya key. | RF-16, CA-16 | ✅ |
| T-04 | Adaptador `GeminiLlmProvider` e interfaz `LlmProvider`. | RNF-08, §3.1 | ✅ |
| T-05 | Skills S1, S2 y S3, más el router. | RF-06, RF-17, RF-18, CA-10, CA-11, CA-17, CA-18 | ✅ |
| T-06 | Registro de tools en formato MCP, tools de lectura y homologación con Twelve Data. | RF-07, RF-08, CA-03, CA-12 | ✅ |
| T-07 | Tools de propuesta y `proposal.service` (crear, modificar, eliminar, reemplazar, duplicados, FIFO). | RF-09 a RF-12, CA-02, CA-06 a CA-09 | ✅ |
| T-08 | Orquestador con SSE, persistencia de conversaciones, uso diario y auditoría. | RF-02 a RF-05, RF-14, RF-15, RNF-05 | ✅ |
| T-09 | Retención: servicio, scheduler y endpoints de configuración y vista previa. | RF-04b, CA-19, CA-20 | ✅ |
| T-10 | Frontend: menú, ruta, página de chat, streaming e imágenes. | RF-01 a RF-05, RF-14, CA-01, CA-05 | ✅ |
| T-11 | Frontend: tarjeta de confirmación (crear, modificar, eliminar, reemplazar). | RF-09, CA-08, CA-08b, CA-08c | ✅ |
| T-12 | Frontend: sección "Asistente IA" en Configuración. | RF-04b, CA-20 | ✅ |
| T-13 | Pruebas unitarias con LLM simulado y build completo. | RNF-09, RNF-11, CA-14 | ✅ |
| T-14 | Verificación manual en el navegador con datos ficticios y guion de pruebas. | §10, CA-01 a CA-20 | ✅ |

Verificación: [002-verificacion.md](002-verificacion.md) (20/20 criterios de aceptación cumplidos, 2026-12-14).
