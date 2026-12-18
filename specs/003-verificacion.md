# VERIFICACIÓN-003 · Configuración funcional

| Campo | Valor |
|---|---|
| Spec | [SPEC-003](003-configuracion-funcional.md) |
| Fecha | 2026-12-18 |
| Entorno | Repo `ia`, base `mi_portafolio_ia` y usuario de QA ficticio (`qa/spec003-live.mjs` y navegador). |

| CA | Resultado | Evidencia |
|---|---|---|
| CA-01 Navegación | ✅ | Perfil, Seguridad, Sesiones activas, Notificaciones, Integraciones y Asistente IA abren su sección. `?seccion=` también funciona y se actualiza al hacer clic. |
| CA-02 Cambiar contraseña | ✅ | Con la actual incorrecta → 400 "La contraseña actual no es correcta". Con la correcta → 200 y se cerraron las otras 18 sesiones. La sesión B ya no refresca (401) y la A sigue activa (200). Solo funciona la nueva contraseña. Auditoría `auth.password.change`. |
| CA-03 Sesiones | ✅ | Lista con dispositivo y navegador legibles ("Chrome · Computador · Windows"), IP y fechas. La actual se marca como "Este dispositivo"; las demás tienen "Cerrar" y hay un botón para cerrar todas las otras. |
| CA-04 Notificaciones | ✅ | Un activo sin precio (`QZXQ`) generó "QZXQ no tiene precio de mercado", con enlace a `/app/dashboard`. La campana del encabezado y el menú muestran 1. "Marcar todas como leídas" deja ambos en 0. |
| CA-05 Integraciones | ✅ | Muestra el estado real de Outlook (en el repo `ia`: no configurado en el servidor), el asistente (configurado, modelo, uso de hoy), los 3 proveedores (activo, uso hoy/límite) y las contraseñas de XTB (0 de 1). Ningún secreto visible. |
| CA-06 Regresión | ✅ | Backend: 117 pruebas (8 nuevas). Frontend: build de producción OK. |
