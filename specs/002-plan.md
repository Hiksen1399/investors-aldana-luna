# PLAN-002 · Registro de inversiones automatizado con IA (Fase 1)

| Campo | Valor |
|---|---|
| Spec | [SPEC-002](002-asistente-ia-mcp.md) (aprobada 2026-12-14) |
| Tasks | [002-tasks.md](002-tasks.md) |
| Fecha | 2026-12-14 |

## 1. Entorno

- **Base de datos propia:** el repo `ia` usa `mi_portafolio_ia` en el mismo contenedor de PostgreSQL. El original sigue con `mi_portafolio`, intacta.
- **Base anterior:** existía una `mi_portafolio_ia` con datos de prueba de una sesión del 2026-12-01. Se renombró a `mi_portafolio_ia_old_20261201` (recuperable) y se creó una limpia.
- **Datos de prueba:** solo usuarios y operaciones ficticios (medida de D-08).
- **Dependencias nuevas:**
  - backend: `@google/genai` (SDK oficial de Gemini);
  - frontend: `marked` (markdown → HTML, saneado por Angular).

## 2. Modelo de Gemini (D-15)

`GEMINI_MODEL=gemini-3.8-flash`: el Flash estable más reciente disponible en la versión `v1` de la API, que es la que usa el SDK `@google/genai` 3.x. Es multimodal (imágenes), tiene function calling, baja latencia y bajo costo. Se verificó con la key del usuario.

El alias `gemini-flash-latest` se descartó porque solo existe en `v1beta`: con el SDK respondió 404. Fijar la versión, además, hace el comportamiento reproducible. Para cambiar de modelo basta editar la variable.

Los modelos Gemini 3 devuelven `thoughtSignature` en las llamadas a funciones. **El historial que se reenvía a Gemini conserva los `parts` del modelo tal como llegaron**, de lo contrario la API rechaza el turno.

### 2.1 Resiliencia (agregado durante la verificación)
- **Reintentos:** 2 reintentos con espera progresiva ante 429, 500 y 503.
- **Modelo de respaldo:** `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`; admite una lista separada por comas.
- **Firmas de pensamiento:** cada turno del modelo guarda qué modelo lo generó. Al reenviarlo a otro modelo, las firmas de las llamadas a función se sustituyen por `skip_thought_signature_validator` (valor documentado por Google) y las demás se omiten.

## 3. Backend: módulo `src/modules/assistant/`

| Archivo | Responsabilidad |
|---|---|
| `llm/llm.types.ts` | Tipos neutrales: `LlmContent`, `LlmPart`, `LlmToolDeclaration` y los eventos del stream (`text`, `functionCall`, `usage`, `done`). |
| `llm/gemini.provider.ts` | Adaptador `GeminiLlmProvider` (RNF-08). Convierte las declaraciones de tools a `functionDeclarations` con `parametersJsonSchema` y hace streaming con `generateContentStream` y `AbortSignal`. |
| `skills/*.skill.ts` | Las 3 skills (RF-06): `id`, nombre visible, instrucciones y tools permitidas. |
| `skills/skill-router.ts` | Selección de skill por mensaje: reglas deterministas y probadas (imagen o verbos de registro → S2; recomendar, diversificar, concentración → S3; si no, S1). Las respuestas cortas heredan la skill anterior. El modelo puede corregir la elección con la tool `cambiar_skill`. |
| `tools/tool-registry.ts` | Registro de tools en **formato MCP** (`name`, `description`, `inputSchema`) (D-03). Cada handler recibe un contexto `{ userId, conversationId, timezone }` tomado del JWT (RF-07). |
| `tools/*.tools.ts` | Tools de lectura (portafolios, cuentas, resumen, operaciones, activo, cotización) y de propuesta (crear, modificar, eliminar, reemplazar). |
| `assistant.orchestrator.ts` | Bucle de tool use con un máximo de iteraciones (`ASSISTANT_MAX_TOOL_ITERATIONS`). Emite eventos SSE y persiste el turno. |
| `proposal.service.ts` | Crea, confirma y descarta propuestas. Ejecuta con los services existentes (`transactionService.create/update/remove`). Controla duplicados y concurrencia y aplica compensación en el reemplazo. |
| `conversation.service.ts` | CRUD de conversaciones y reconstrucción del historial para Gemini. |
| `usage.service.ts` | Límites diarios de mensajes, imágenes y tokens (D-06, RNF-05). |
| `retention.service.ts` + `retention.scheduler.ts` | Retención elegida por el usuario (D-05, RF-04b). Corre al arrancar y cada 24 h. |
| `assistant.prompts.ts` | Instrucciones base: identidad, idioma, fecha y zona del usuario, tema acotado, seguridad e inyección de prompts, avisos. |
| `assistant.routes.ts` | Endpoints REST y SSE. |
| `date.utils.ts` | Conversión de fechas `YYYY-MM-DD` a ISO en la zona del usuario (12:00 local). |

### 3.1 Modelo de datos (migración `assistant`)

- `enum TransactionSource` agrega `AI_ASSISTANT`.
- `user_profiles.assistant_retention_days INT NULL DEFAULT 90`. `NULL` significa "nunca".
- `assistant_conversations`: id, user_id, title, last_activity_at, created_at, updated_at.
- `assistant_messages`: id, conversation_id, role (`USER`, `ASSISTANT`, `EVENT`), content (texto visible), skill, tool_events (JSON visible), llm_contents (JSON con los turnos crudos para reenviar a Gemini), image_count, created_at.
- `assistant_proposals`: id, conversation_id, user_id, kind (`CREATE`, `UPDATE`, `DELETE`, `REPLACE`), status (`PENDING`, `CONFIRMED`, `DISCARDED`, `FAILED`), payload (JSON), result (JSON), created_at, resolved_at.
- `assistant_usage`: user_id, day (DATE), messages, images, tokens. Clave única (user_id, day).
- Borrar una conversación borra en cascada sus mensajes y propuestas. **Las transacciones no se tocan.**

### 3.2 Endpoints (`/api/assistant`, todos con JWT)

| Método | Ruta | Uso |
|---|---|---|
| GET | `/status` | Si está configurado, el modelo, los límites y el uso de hoy (RF-16). |
| GET | `/conversations` | Lista de conversaciones. |
| GET | `/conversations/:id` | Mensajes y propuestas. |
| PATCH | `/conversations/:id` | Renombrar. |
| DELETE | `/conversations/:id` | Borrar. |
| POST | `/chat` | **SSE.** Cuerpo: `{ conversationId?, text, images?[] }`. Eventos: `conversation`, `skill`, `tool`, `delta`, `proposal`, `error` y `done`. |
| POST | `/proposals/:id/confirm` | Cuerpo: `{ items?: [{ index, include, edits }] }`. Ejecuta la propuesta (RF-09 a RF-11). |
| POST | `/proposals/:id/discard` | Descarta la propuesta. |
| GET | `/settings` | Lee la retención. |
| PUT | `/settings` | Cambia la retención. |
| GET | `/settings/retention-preview?days=` | Cuántas conversaciones se borrarían (CA-20). |

Rate limit: 30 peticiones por minuto por usuario en `/chat`. Las imágenes viajan en base64 dentro del JSON: PNG, JPG o WebP, hasta 4 por mensaje y 5 MB cada una. El límite de JSON del backend ya es de 18 MB.

### 3.3 Seguridad

- `GEMINI_API_KEY` solo se lee en `env.ts` y en el adaptador. Nunca se registra en logs.
- `userId` siempre sale de `req.auth`, nunca de los argumentos del LLM.
- Las tools validan sus argumentos con Zod y verifican el acceso (`requireAccountAccess` y `requirePortfolioAccess`).
- Los textos de imágenes y los resultados de las tools se tratan como datos. Ninguna tool escribe en la base de datos: las propuestas solo se ejecutan con el endpoint de confirmación, que llama la UI.
- Auditoría: `assistant.message`, `assistant.proposal.create`, `assistant.proposal.confirm`, `assistant.proposal.discard`, `assistant.image.analyzed` y `assistant.retention.purge`.

## 4. Frontend

| Archivo | Responsabilidad |
|---|---|
| `layout/app-shell.ts` | Ítem "Registro con IA" (`bi bi-stars`) con texto emergente, y título "Registro de inversiones - automatizado con IA" (RF-01). |
| `app.routes.ts` | Ruta `/app/asistente`. |
| `features/assistant/assistant.service.ts` | REST y streaming SSE con `fetch` (POST con JWT). Reintenta una vez tras refrescar el token. |
| `features/assistant/assistant-page.*` | Pantalla completa: lista de conversaciones, estado inicial tipo Claude (saludo según la hora y el nombre), mensajes con markdown, chips de skill y de tools, compositor con "+", arrastrar y pegar imágenes con miniaturas, botón detener y aviso de privacidad (RF-02 a RF-05, RF-14). |
| `features/assistant/proposal-card.*` | Tarjeta de confirmación: filas editables, incluir o excluir, avisos, antes y después, Confirmar y Descartar (RF-09). |
| `features/settings/*` | Sección "Asistente IA" con la retención, vista previa y guardado (RF-04b). |

## 5. Estrategia de pruebas

- **Unitarias (Vitest, sin tokens):** router de skills, utilidades de fecha, registro de tools (permisos por skill, `userId` del contexto), orquestador con un LLM simulado, servicio de propuestas (duplicados, concurrencia, error FIFO, compensación) y retención.
- **Build:** `npm run build` (backend y frontend).
- **Manual en el navegador:** usuario ficticio en la base `ia`, con el guion de §10 de la spec.

## 6. Riesgos

| Riesgo | Mitigación |
|---|---|
| El plan gratuito de Twelve Data (8 créditos por minuto) puede limitar la homologación. | Caché de búsquedas de 1 h. Si el proveedor falla, la fila queda con el aviso "no se pudo validar" y no se bloquea el chat. |
| El modelo inventa datos. | Instrucciones estrictas, cifras solo desde tools y confirmación humana obligatoria. |
| Cambios en la API de Gemini. | Adaptador aislado y modelo configurable. |
