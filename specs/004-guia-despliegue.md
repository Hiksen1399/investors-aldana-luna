# Guía de despliegue (SPEC-004)

Orden: **Supabase → Railway → Vercel → datos → Outlook → dominio**. Las claves se pegan directamente en cada servicio, nunca en un chat ni en el repositorio.

> Vercel solo permite conectar un repositorio personal a su dueño. Los pasos de Railway y Vercel los hace la cuenta `Hiksen1399`, o se pasa antes el repositorio a la cuenta que vaya a administrar todo.

## 1. Supabase (base de datos)
1. En https://supabase.com crea un proyecto en **East US (North Virginia)**. Usa una contraseña de base de datos larga, solo con letras y números, y guárdala.
2. **Integrations → Data API**: desactiva **Enable Data API**. La aplicación no la usa.
3. **Connect → Session pooler**: copia la cadena (puerto **5432**) y reemplaza `[YOUR-PASSWORD]`. Es tu `DATABASE_URL`.

## 2. Railway (backend)
1. En https://railway.com: **New Project → Deploy from GitHub repo** y elige el repositorio. Si crea un servicio `frontend`, bórralo. En el del backend deja vacíos **Root Directory**, **Custom Build Command** y **Custom Start Command**.
2. En **Variables** agrega:

| Variable | Valor |
|---|---|
| `RAILWAY_DOCKERFILE_PATH` | `backend/Dockerfile` |
| `DATABASE_URL` | la cadena de Supabase, con `?sslmode=require` al final |
| `FRONTEND_URL` | `https://pendiente.vercel.app` (se corrige en el paso 3) |
| `PORT` | `3000` |
| `TRUST_PROXY_HOPS` | `2` |
| `PROXY_SECRET` | un secreto nuevo; el mismo valor va en Vercel |
| `SIGNUP_ALLOWED_EMAILS` | los correos que pueden registrarse, separados por coma (vacía = cualquiera) |
| `JWT_ACCESS_SECRET` | un secreto nuevo |
| `INBOUND_EMAIL_SECRET` | otro secreto nuevo |
| `TOKEN_ENCRYPTION_KEY` | otro secreto nuevo. Si ya conectaste Outlook o guardaste contraseñas de PDF en local y vas a copiar los datos, usa la misma de tu `.env` |
| `GEMINI_API_KEY`, `TWELVE_DATA_API_KEY`, `FINNHUB_API_KEY`, `ALPHAVANTAGE_API_KEY` | las de tu `backend/.env` |
| `MARKET_DATA_PROVIDERS` | `twelve-data,finnhub,alpha-vantage` |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | las de tu `backend/.env` |
| `MICROSOFT_REDIRECT_URI` | `https://pendiente.vercel.app/api/imports/outlook/callback` (se corrige en el paso 3) |

   No agregues `NODE_ENV`. Genera cada secreto con este comando, una vez por secreto:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
3. En **Settings**: región **US East**, **Healthcheck Path** `/api/health`, **una** réplica y **Serverless** desactivado.
4. **Settings → Networking → Generate Domain**. Abre `https://TU-DOMINIO.up.railway.app/api/health`: debe responder `"status":"ok"`.

El primer arranque crea las tablas y relaciones en Supabase.

## 3. Vercel (frontend)
1. En https://vercel.com: **Add New → Project**, importa el repositorio y elige **Root Directory** = `frontend`.
2. Agrega la variable `BACKEND_URL` = `https://TU-DOMINIO.up.railway.app` (sin `/api`), y `PROXY_SECRET` con el mismo valor que en Railway.
3. **Deploy**. Copia la URL final, por ejemplo `https://mi-portafolio.vercel.app`.
4. Vuelve a Railway y corrige `FRONTEND_URL` y `MICROSOFT_REDIRECT_URI` con esa URL.

Si cambias `BACKEND_URL`, vuelve a desplegar en Vercel: el valor se lee al construir.

**Sin acceso a la cuenta dueña del repositorio** se publica con el CLI desde un clon limpio (nunca desde la carpeta de trabajo, que tiene archivos `.env`): `vercel link` y `BACKEND_URL=... vercel deploy --prod` en la raíz. En ese caso cada cambio se publica a mano.

## 4. Copiar los datos de Docker a Supabase
Hazlo **antes** de crear una cuenta en la web nueva: el script se detiene si ya hay usuarios.
1. Con Docker encendido y el repositorio actualizado, aplica las migraciones en local:

   ```powershell
   npm run db:migrate -w backend
   ```
2. Crea `backend/.env.supabase` (git lo ignora) con una línea: `SUPABASE_DB_URL=` y la cadena del paso 1.
3. Revisa sin escribir nada:

   ```powershell
   node scripts/migrar-a-supabase.mjs
   ```
4. Copia:

   ```powershell
   node scripts/migrar-a-supabase.mjs --ejecutar
   ```
5. Borra `backend/.env.supabase` y entra a la web con tu cuenta de siempre.

## 5. Outlook
En https://portal.azure.com, en el registro de la aplicación → **Authentication**, agrega como URI de redirección el mismo valor de `MICROSOFT_REDIRECT_URI`.

## 6. Dominio propio (opcional)
1. Compra el dominio en Cloudflare → **Domain Registration**. La compra la haces tú.
2. En Vercel → **Settings → Domains**, agrégalo y copia los registros que te muestre.
3. Créalos en Cloudflare → **DNS** con la nube en gris (**DNS only**), para que Vercel gestione el certificado.
4. Cambia `FRONTEND_URL` y `MICROSOFT_REDIRECT_URI` en Railway, y la URI en Azure.

## 7. Después de publicar
- **Cambios nuevos:** cada push a `master` publica el frontend y el backend.
- **Volver atrás:** en Vercel y en Railway, elige un despliegue anterior y vuelve a activarlo. Las migraciones de la base no se deshacen.
- **Copias de seguridad:** el plan gratuito de Supabase no las hace; exporta la base con frecuencia o pasa al plan Pro cuando haya datos reales.
