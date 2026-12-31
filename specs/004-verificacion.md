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

## Sin verificar todavía
- CA-01 a CA-09 en los servicios reales.
- El service worker no se registró en el navegador integrado de pruebas, aunque el archivo se sirve bien. Se revisa en Vercel (CA-09).
- El Session pooler real de Supabase y las cabeceras reales de Vercel y Railway.
