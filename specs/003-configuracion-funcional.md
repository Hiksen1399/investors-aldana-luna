# SPEC-003 · Configuración funcional: seguridad, sesiones, notificaciones e integraciones

| Campo | Valor |
|---|---|
| Estado | **Implementada y verificada (2026-12-18)**, ver [003-verificacion.md](003-verificacion.md). Aprobada por delegación del usuario (reporte: "no funcionan estos botones en configuración"). |
| Fecha | 2026-12-18 |
| Depende de | SPEC-001 (estado de proveedores) y SPEC-002 (estado del asistente) |

## 1. Contexto
En Configuración, las opciones **Seguridad**, **Sesiones activas**, **Notificaciones** e **Integraciones** eran enlaces estáticos del diseño original, sin funcionalidad. Hallazgos en el código:
- **Sesiones:** el backend ya tiene `GET /auth/sessions`, `DELETE /auth/sessions/:id` y `POST /auth/logout-all`, pero la UI no los usa.
- **Seguridad:** no existe un cambio de contraseña con la sesión iniciada; solo la recuperación por enlace.
- **Notificaciones:** la tabla `notifications` existe, pero nada la llena ni la muestra.
- **Integraciones:** Outlook, Gemini y los proveedores de precios exponen su estado por API, pero no hay una vista que lo reúna.

## 2. Objetivo
Que las cuatro opciones funcionen y sean útiles, reutilizando lo que ya existe.

## 3. Requisitos funcionales

| ID | Requisito |
|---|---|
| RF-01 | **Navegación.** Cada opción del menú de Configuración muestra su sección. Se puede abrir directamente con `?seccion=perfil|seguridad|sesiones|notificaciones|integraciones|asistente`. |
| RF-02 | **Cambiar contraseña** (Seguridad): contraseña actual, nueva y confirmación. Reglas: mínimo 10 caracteres, distinta de la actual, y la actual se valida con argon2. Al cambiarla se cierran las **demás** sesiones y la actual sigue activa. Se registra en auditoría (`auth.password.change`). |
| RF-03 | **Cerrar sesión en los demás dispositivos** (Seguridad y Sesiones). |
| RF-04 | **Sesiones activas:** lista con dispositivo y navegador (legibles a partir del user-agent), IP, último uso, inicio y vencimiento. La sesión actual se marca como "Este dispositivo". Se puede cerrar cualquier otra sesión. |
| RF-05 | **Notificaciones:** bandeja con no leídas destacadas, marcar como leída, marcar todas como leídas y eliminar. Cada notificación puede llevar un enlace a la pantalla correspondiente. |
| RF-06 | **Campana en el encabezado** con el número de notificaciones no leídas; lleva a la sección Notificaciones. Se actualiza al navegar y cada 60 s. |
| RF-07 | **Eventos que generan notificaciones** (sin duplicar avisos iguales no leídos en 24 h): (a) un activo queda **sin precio** (`UNSUPPORTED`), avisando a los usuarios que lo tienen; (b) una importación **automática** desde Outlook necesita revisión; (c) la retención borró conversaciones del asistente. |
| RF-08 | **Integraciones:** tarjetas de estado para Outlook (conexión, cuenta, última sincronización, conectar, sincronizar ahora y desconectar), el asistente de IA (configurado, modelo, uso de hoy), los proveedores de precios (configurado y cupo usado hoy) y las contraseñas de PDF de XTB (cuántas cuentas las tienen; se gestionan en Importaciones). |

## 4. Requisitos no funcionales

| ID | Requisito |
|---|---|
| RNF-01 | Las contraseñas y los tokens nunca se devuelven ni se registran en los logs. Las keys de los proveedores no se muestran, solo si están configuradas. |
| RNF-02 | El cambio de contraseña tiene rate limit (el mismo de autenticación). |
| RNF-03 | Cada usuario solo ve y modifica sus propias sesiones y notificaciones. |
| RNF-04 | Pruebas unitarias del cambio de contraseña, del parser de user-agent y de la deduplicación de notificaciones. |

## 5. Criterios de aceptación

**CA-01 · Navegación**
- *Dado* Configuración,
- *cuando* el usuario pulsa cada opción,
- *entonces* ve su sección. `?seccion=` abre la sección indicada.

**CA-02 · Cambiar contraseña**
- *Dado* un usuario con dos sesiones,
- *cuando* cambia la contraseña con la actual correcta,
- *entonces* puede entrar con la nueva y no con la anterior, la otra sesión queda cerrada y la actual sigue activa.
- Con la contraseña actual incorrecta → error y nada cambia.

**CA-03 · Sesiones**
- *Dado* dos sesiones,
- *entonces* la lista las muestra con la actual marcada.
- Cerrar la otra la quita de la lista.

**CA-04 · Notificaciones**
- *Dado* un activo que queda `UNSUPPORTED`,
- *entonces* el usuario recibe una notificación con un enlace al resumen, la campana muestra el contador y marcarla como leída lo reduce.

**CA-05 · Integraciones**
- La sección muestra el estado real de Outlook, el asistente (modelo, uso), los proveedores (configurados y cupo) y las contraseñas de XTB, sin exponer secretos.

**CA-06 · Regresión**
- Las pruebas existentes y `npm run build` pasan.

## 6. Fuera de alcance
- Doble factor (2FA), cambio de correo y preferencias de qué notificaciones recibir.
- Notificaciones por correo o push.
