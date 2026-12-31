# SPEC-004 · Fase 2: despliegue en internet (Vercel, Railway y Supabase)

| Campo | Valor |
|---|---|
| Estado | **En producción desde el 2026-12-31**: https://investors-aldana-luna.vercel.app. Ver [004-verificacion.md](004-verificacion.md). |
| Fecha | 2026-12-31 |
| Pasos para desplegar | [004-guia-despliegue.md](004-guia-despliegue.md) |
| Depende de | SPEC-001, SPEC-002 y SPEC-003 |

## 1. Objetivo
Que el frontend, el backend y la base de datos funcionen en internet, y que cada cambio en `master` se publique solo, para dedicar lo siguiente a evolutivos.

## 2. Arquitectura

```
Navegador ──► Vercel (Angular) ──/api/*──► Railway (Node, contenedor) ──► Supabase (PostgreSQL)
                                                  └──► Gemini · Twelve Data · Finnhub · Alpha Vantage · Microsoft
```

## 3. Requisitos funcionales

| ID | Requisito |
|---|---|
| RF-01 | El frontend se publica en Vercel; recargar una ruta interna (`/app/dashboard`) funciona. |
| RF-02 | El backend corre en Railway como contenedor, siempre encendido (sincroniza Outlook y aplica la retención). |
| RF-03 | Las tablas y relaciones se crean en Supabase con las migraciones de Prisma, al arrancar el backend. Si una migración falla, la versión nueva no arranca. |
| RF-04 | Los datos de Docker se copian con `scripts/migrar-a-supabase.mjs`: revisa antes de escribir, copia en una transacción, compara conteos y se detiene si el destino ya tiene usuarios. No copia sesiones. |
| RF-05 | El registro se puede limitar a una lista de correos (`SIGNUP_ALLOWED_EMAILS`). |

## 4. Requisitos no funcionales

| ID | Requisito |
|---|---|
| RNF-01 | El backend no arranca en producción con secretos de ejemplo, frontend sin https o base en localhost. El repositorio es público y los valores de ejemplo los conoce cualquiera. |
| RNF-02 | Ninguna tabla es accesible por la Data API de Supabase (RLS activo, sin permisos para `anon` ni `authenticated`). |
| RNF-03 | Las respuestas de `/api` nunca se guardan en caché (`no-store`). |
| RNF-04 | La cookie de sesión es `HttpOnly`, `Secure` y `SameSite=Lax`. |
| RNF-05 | Las claves viven solo en las variables de Railway. Vercel solo conoce `BACKEND_URL`. |
| RNF-06 | Una caída momentánea de la base no cierra el servidor. |
| RNF-07 | Si Gemini no empieza a responder en 12 s, el asistente usa el modelo de respaldo y evita el lento durante 5 minutos. |

## 5. Decisiones

| ID | Decisión | Estado |
|---|---|---|
| D-01 | Vercel, Railway y Supabase. | Definida por el usuario |
| D-02 | El navegador llama a `/api` en su propio dominio y Vercel lo reenvía a Railway. Con dominios distintos la cookie sería de terceros y Safari y el modo incógnito la bloquean. | Técnica |
| D-03 | Dockerfile en lugar de `railway.json`: Railway declaró obsoleta su configuración por archivo. | Técnica |
| D-04 | Session pooler de Supabase (puerto 5432): funciona por IPv4 y sirve para la API y las migraciones. | Técnica |
| D-05 | Migraciones al arrancar el contenedor. Válido con una sola réplica. | Técnica |
| D-06 | Registro cerrado al publicar (`SIGNUP_ALLOWED_EMAILS`), porque todos los usuarios comparten los cupos de Gemini y de precios. El usuario puede cambiarlo. | Por defecto |
| D-07 | Los proyectos están en la cuenta `aldanalunainvestors-pixel`. Vercel se publica con el CLI, porque solo el dueño del repositorio (`Hiksen1399`) puede conectarlo. | Aplicada |
| D-09 | Vercel añade una cabecera secreta (`PROXY_SECRET`) y el backend solo confía en la IP del visitante si coincide. Railway reemplaza `X-Forwarded-For` por la IP de Vercel. | Técnica |
| D-08 | Dominio propio en Cloudflare: ahora o después. Recomendado: publicar primero en `*.vercel.app`. | **Pendiente** |

## 6. Costos (consultados el 2026-12-31)

| Servicio | Para empezar | Límite que importa |
|---|---|---|
| Vercel | Hobby, $0 | Revisar sus condiciones de uso antes de darle un uso comercial. |
| Railway | Hobby, $5/mes con $5 de consumo incluido | El consumo por encima de $5 se cobra aparte. La prueba da $5 una sola vez. |
| Supabase | Free, $0 | 500 MB, sin copias de seguridad automáticas y se pausa si hay poca actividad en 7 días. |
| Dominio | Pago anual en Cloudflare | Opcional. |

## 7. Criterios de aceptación en producción

| ID | Criterio |
|---|---|
| CA-01 | Abrir la URL pública, iniciar sesión y recargar sin perder la sesión, también en Safari o en incógnito. |
| CA-02 | Los datos copiados se ven igual que en local. |
| CA-03 | Registrar, editar y borrar una operación. |
| CA-04 | El asistente responde por partes a través de Vercel, y una respuesta larga no se corta (Vercel limita a 120 s la espera). |
| CA-05 | Adjuntar una imagen grande al asistente e importar un PDF a través de Vercel. |
| CA-06 | Sesiones activas muestra la IP real del visitante, no la de Vercel (`TRUST_PROXY_HOPS`). |
| CA-07 | La Data API de Supabase no devuelve datos. |
| CA-08 | Outlook se conecta y vuelve a la aplicación. |
| CA-09 | El service worker se registra y no guarda respuestas de `/api`. |

## 8. Riesgos y límites conocidos
- **Recuperar contraseña:** en producción no llega ningún correo porque no hay proveedor de email. Es el primer evolutivo recomendado; mientras tanto se cambia desde Configuración → Seguridad.
- **Registro sin verificación de correo:** otra razón para limitar el registro (D-06).
- **Gemini gratuito:** hasta activar la facturación, usar solo datos ficticios en el chat (SPEC-002 D-08).
