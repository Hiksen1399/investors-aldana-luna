import { env } from '../../shared/config/env.js';
import { outlookGraphService } from './outlook-graph.service.js';

let timer: NodeJS.Timeout | undefined;

async function run() {
  try {
    await outlookGraphService.syncAll();
  } catch (error) {
    // Sin este catch, una caída momentánea de la base de datos cerraba todo el servidor.
    console.error('[outlook] No se pudo sincronizar; se reintentará en el próximo ciclo.', error instanceof Error ? error.message : error);
  }
}

export function startOutlookSyncScheduler() {
  if (timer || !outlookGraphService.isConfigured()) return;
  timer = setInterval(() => void run(), env.OUTLOOK_SYNC_INTERVAL_MINUTES * 60_000);
  timer.unref();
}

export function stopOutlookSyncScheduler() {
  if (timer) clearInterval(timer);
  timer = undefined;
}
