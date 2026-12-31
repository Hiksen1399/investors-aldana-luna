# Verificación de SPEC-004

## Ensayo local (2026-12-31)
Se usó la imagen de producción, un PostgreSQL 17 temporal que imita a Supabase (roles `anon` y `authenticated`, usuario sin superpoderes) y un proxy local que hace lo mismo que Vercel.

| Comprobación | Resultado |
|---|---|
| Pruebas del backend | 129 de 129 |
| Build de producción del frontend | Correcto; no contiene `localhost:3000` |
| Arranque con secretos de ejemplo | Rechazado, indicando cada variable |
| Arranque de producción | Aplica las 9 migraciones y responde `/api/health` |
| Copia de datos (base de pruebas) | 254 filas; coinciden las 33 tablas y las 48 relaciones; 0 relaciones rotas |
| Repetir la copia | Rechazada: el destino ya tiene usuarios |
| Acceso del rol `anon` | `permission denied`; 0 tablas sin RLS |
| Inicio de sesión con un usuario copiado | Correcto; cookie `HttpOnly; Secure; SameSite=Lax` |
| Registro fuera de la lista | 403 `SIGNUP_NOT_ALLOWED` |
| Navegador: iniciar sesión y recargar | La sesión se conserva; la API se llama en el mismo dominio |

## Producción (2026-12-31)

| Criterio | Resultado |
|---|---|
| CA-01 | Inicio de sesión y recarga correctos en Chrome. Falta Safari e incógnito. |
| CA-02 | 23 filas copiadas; conteos iguales en las 33 tablas; usuario y mensajes idénticos |
| CA-04 | El asistente respondió a través de Vercel, pero tardó más de un minuto: Gemini 3.8 Flash estaba lento y no había tiempo máximo. Corregido (RNF-07). |
| CA-05 | Un envío de 17 MB llega al backend a través de Vercel. Falta probar una imagen y un PDF reales. |
| CA-06 | Fallaba: se veía la IP de Vercel. Corregido con D-09. |
| CA-07 | La Data API no devuelve datos; 0 tablas sin RLS y 0 permisos públicos |

## Sin verificar todavía
- CA-03 (operaciones) y CA-08 (Outlook).
- CA-09: el service worker no se registra en el navegador integrado de pruebas, aunque el archivo se sirve bien. Falta comprobarlo en Chrome.
