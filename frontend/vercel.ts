// SPEC-004 · Configuración de Vercel (Root Directory del proyecto: "frontend").
// BACKEND_URL es una variable del proyecto en Vercel: el dominio público de Railway, sin /api al final.
// PROXY_SECRET es la misma en Vercel y en Railway: demuestra al backend que la petición pasó por aquí.
const backendUrl = (process.env['BACKEND_URL'] ?? '').trim().replace(/\/+$/, '');

if (!/^https:\/\/[^/]+$/.test(backendUrl)) {
  throw new Error('Falta BACKEND_URL en Vercel. Ejemplo: https://mi-api.up.railway.app (con https y sin /api).');
}

export const config = {
  framework: 'angular',
  buildCommand: 'npm run build',
  outputDirectory: 'dist/frontend/browser',
  // Se usa "routes" (y no "rewrites") porque es lo que permite añadir la cabecera secreta.
  routes: [
    { src: '/(ngsw\\.json|ngsw-worker\\.js|index\\.html)', headers: { 'Cache-Control': 'no-cache' }, continue: true },
    {
      src: '/(?!api/).*',
      headers: {
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Strict-Transport-Security': 'max-age=31536000',
      },
      continue: true,
    },
    // El navegador solo habla con este dominio; así la cookie de sesión es propia del sitio.
    {
      src: '/api/(.*)',
      dest: `${backendUrl}/api/$1`,
      transforms: [{ type: 'request.headers', op: 'set', target: { key: 'x-proxy-secret' }, args: '$PROXY_SECRET', env: ['PROXY_SECRET'] }],
    },
    { handle: 'filesystem' },
    // Rutas de Angular (/app/dashboard, /login...).
    { src: '/(.*)', dest: '/index.html' },
  ],
};
