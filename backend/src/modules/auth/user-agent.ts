/** Descripción legible de un user-agent para la lista de sesiones (SPEC-003 RF-04). Sin dependencias externas. */
export function describeUserAgent(userAgent: string | null | undefined): { device: string; browser: string; os: string } {
  const ua = userAgent ?? '';
  if (!ua) return { device: 'Dispositivo desconocido', browser: 'Desconocido', os: 'Desconocido' };
  const browser =
    /Edg\//.test(ua) ? 'Edge'
      : /OPR\/|Opera/.test(ua) ? 'Opera'
        : /Firefox\//.test(ua) ? 'Firefox'
          : /Chrome\//.test(ua) ? 'Chrome'
            : /Safari\//.test(ua) ? 'Safari'
              : /node|undici|axios|curl|PostmanRuntime/i.test(ua) ? 'Cliente de API'
                : 'Navegador';
  const os =
    /Windows NT/.test(ua) ? 'Windows'
      : /Android/.test(ua) ? 'Android'
        : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
          : /Mac OS X/.test(ua) ? 'macOS'
            : /Linux/.test(ua) ? 'Linux'
              : 'Otro sistema';
  const mobile = /Mobile|Android|iPhone|iPod/.test(ua);
  const device = browser === 'Cliente de API' ? 'Cliente de API' : `${mobile ? 'Móvil' : 'Computador'} · ${os}`;
  return { device, browser, os };
}
