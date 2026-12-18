import { retentionService } from './retention.service.js';

let timer: NodeJS.Timeout | undefined;

async function run() {
  try {
    const deleted = await retentionService.purge();
    if (deleted) console.log(`[assistant] Retención: ${deleted} conversación(es) vencida(s) eliminada(s).`);
  } catch (error) {
    console.error('[assistant] No se pudo aplicar la retención de conversaciones.', error instanceof Error ? error.message : error);
  }
}

/** Corre al arrancar y cada 24 h (SPEC-002 RF-04b). */
export function startAssistantRetentionScheduler() {
  if (timer) return;
  void run();
  timer = setInterval(() => void run(), 24 * 60 * 60_000);
  timer.unref();
}

export function stopAssistantRetentionScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
