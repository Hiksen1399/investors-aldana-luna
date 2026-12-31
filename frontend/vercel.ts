// SPEC-004 · Configuración de Vercel (Root Directory del proyecto: "frontend").
// BACKEND_URL es una variable del proyecto en Vercel: el dominio público de Railway, sin /api al final.
const backendUrl = (process.env['BACKEND_URL'] ?? '').trim().replace(/\/+$/, '');

if (!/^https:\/\/[^/]+$/.test(backendUrl)) {
  throw new Error('Falta BACKEND_URL en Vercel. Ejemplo: https://mi-api.up.railway.app (con https y sin /api).');
}

export const config = {
  framework: 'angular',
  buildCommand: 'npm run build',
  outputDirectory: 'dist/frontend/browser',
  rewrites: [
    // El navegador solo habla con este dominio; así la cookie de sesión es propia del sitio.
    { source: '/api/:path*', destination: `${backendUrl}/api/:path*` },
    // Rutas de Angular (/app/dashboard, /login...). Vercel sirve antes los archivos que sí existen.
    { source: '/(.*)', destination: '/index.html' },
  ],
  headers: [
    { source: '/(ngsw.json|ngsw-worker.js|index.html)', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    {
      source: '/((?!api/).*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
      ],
    },
  ],
};
