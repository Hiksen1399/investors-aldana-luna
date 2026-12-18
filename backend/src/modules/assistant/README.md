# Módulo `assistant` · Registro de inversiones automatizado con IA

Implementa [SPEC-002](../../../../specs/002-asistente-ia-mcp.md) (Fase 1: chat e imagen). Plan técnico: [002-plan.md](../../../../specs/002-plan.md).

## Flujo

```
Angular (/app/asistente) ──POST /api/assistant/chat (SSE, JWT)──► assistant.routes
  └─ AssistantOrchestrator: router de skills → Gemini (function calling) → ToolRegistry → services existentes
       └─ las tools de escritura solo crean PROPUESTAS (assistant_proposals)
Tarjeta en el chat ──POST /api/assistant/proposals/:id/confirm──► ProposalService → transactionService (source AI_ASSISTANT)
```

- **El LLM nunca escribe en la base de datos.** Solo el endpoint de confirmación, que llama la UI, ejecuta cambios.
- **El `userId` sale siempre del JWT.** Los argumentos que propone el modelo nunca lo definen.
- **La API key de Gemini vive solo en `backend/.env`.** El navegador nunca habla con Google.

## Piezas

| Archivo | Qué hace |
|---|---|
| `llm/gemini.provider.ts` | Adaptador de Gemini con streaming, reintentos, modelo de respaldo y manejo de `thoughtSignature`. |
| `skills/skills.ts`, `skills/skill-router.ts` | Skills S1 (consultas), S2 (registro) y S3 (recomendaciones), y su selección por mensaje. |
| `tools/*` | Registro de tools en formato MCP, lectura y homologación con Twelve Data. |
| `proposal.service.ts` | Propuestas de crear, modificar, eliminar y reemplazar; duplicados, concurrencia y compensación. |
| `assistant.orchestrator.ts` | Bucle de tool use y eventos SSE. |
| `conversation.service.ts`, `usage.service.ts`, `retention.*` | Historial, límites diarios y retención. |

## Variables (`backend/.env`)

| Variable | Valor por defecto | Uso |
|---|---|---|
| `GEMINI_API_KEY` | vacía | Sin ella, el chat muestra "Asistente no configurado". |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Modelo principal. |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` | Respaldo si el principal está saturado; admite una lista separada por comas. |
| `ASSISTANT_DAILY_MESSAGES` | `100` | Mensajes por usuario y día. |
| `ASSISTANT_DAILY_IMAGES` | `20` | Imágenes por usuario y día. |
| `ASSISTANT_DAILY_TOKENS` | `400000` | Tokens por usuario y día. |
| `ASSISTANT_MAX_TOOL_ITERATIONS` | `8` | Pasos máximos por mensaje. |
| `ASSISTANT_HISTORY_MESSAGES` | `40` | Mensajes que se reenvían como contexto. |

## Pruebas

```powershell
npm test -w backend -- --run
```

Las pruebas usan un LLM simulado y no consumen tokens. La prueba de humo con Gemini real está en `qa/smoke.mjs` y usa un usuario ficticio.
