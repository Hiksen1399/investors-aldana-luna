// En producción el navegador usa el mismo dominio y Vercel reenvía /api a Railway (SPEC-004 D-02).
// Así la cookie de sesión es propia del sitio y no la bloquean Safari ni el modo incógnito.
export const environment = {
  production: true,
  apiUrl: '/api',
};
