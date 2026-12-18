import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../../shared/database/prisma.js';
import { authenticate } from '../../shared/middleware/authenticate.js';
import { assistantOrchestrator, ALLOWED_IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES, type ChatEvent } from './assistant.orchestrator.js';
import { conversationService } from './conversation.service.js';
import { proposalService } from './proposal.service.js';
import { retentionService } from './retention.service.js';
import { DISCLAIMER, SKILLS } from './skills/skills.js';
import { toolRegistry } from './tools/tool-registry.js';
import { usageService } from './usage.service.js';

/** API del asistente (SPEC-002, PLAN-002 §3.2). Todas las rutas requieren JWT. */

const router = Router();
router.use(authenticate);

const chatLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.auth!.userId,
  message: { error: { code: 'RATE_LIMITED', message: 'Demasiados mensajes seguidos. Espera un momento.' } },
});

async function timeZoneOf(userId: string) {
  const profile = await prisma.userProfile.findUnique({ where: { userId }, select: { timezone: true } });
  return profile?.timezone ?? 'America/Bogota';
}

router.get('/status', async (req, res) => {
  const userId = req.auth!.userId;
  res.json({
    data: {
      configured: assistantOrchestrator.configured,
      provider: 'Google Gemini (AI Studio)',
      model: assistantOrchestrator.model,
      limits: usageService.limits(),
      usage: await usageService.today(userId, await timeZoneOf(userId)),
      images: { maxPerMessage: MAX_IMAGES, maxBytes: MAX_IMAGE_BYTES, types: ALLOWED_IMAGE_TYPES },
      skills: Object.values(SKILLS).map((skill) => ({ id: skill.id, code: skill.code, label: skill.label })),
      disclaimer: DISCLAIMER,
    },
  });
});

/** Tools en formato MCP (tools/list), útil para documentar y para un futuro servidor MCP (D-03). */
router.get('/tools', (_req, res) => res.json({ data: toolRegistry.list() }));

router.get('/conversations', async (req, res) => res.json({ data: await conversationService.list(req.auth!.userId) }));
router.get('/conversations/:id', async (req, res) => res.json({ data: await conversationService.get(req.auth!.userId, z.string().uuid().parse(req.params.id)) }));
router.patch('/conversations/:id', async (req, res) => {
  const { title } = z.object({ title: z.string().trim().min(1).max(120) }).parse(req.body);
  res.json({ data: await conversationService.rename(req.auth!.userId, z.string().uuid().parse(req.params.id), title) });
});
router.delete('/conversations/:id', async (req, res) => {
  await conversationService.remove(req.auth!.userId, z.string().uuid().parse(req.params.id));
  res.status(204).send();
});

function send(res: Response, event: ChatEvent) {
  if (res.writableEnded) return;
  res.write(`event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`);
}

/** Chat en streaming por SSE (RF-02). Los errores previos (validación, límites, configuración) responden JSON normal. */
router.post('/chat', chatLimiter, async (req, res) => {
  const prepared = await assistantOrchestrator.prepare(req.auth!.userId, req.body);
  const controller = new AbortController();
  // `res.on('close')` detecta que el cliente cerró la conexión (botón Detener o navegación).
  res.on('close', () => { if (!res.writableFinished) controller.abort(); });
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const heartbeat = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15_000);
  try {
    await assistantOrchestrator.run(prepared, (event) => send(res, event), controller.signal);
  } catch (error) {
    console.error('[assistant] fallo no controlado en /chat', error instanceof Error ? error.message : error);
    send(res, { event: 'error', data: { message: 'Ocurrió un error inesperado en el asistente.', code: 'ASSISTANT_ERROR' } });
  } finally {
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  }
});

router.post('/proposals/:id/confirm', async (req, res) => {
  const userId = req.auth!.userId;
  res.json({ data: await proposalService.confirm(userId, z.string().uuid().parse(req.params.id), req.body ?? {}, await timeZoneOf(userId)) });
});
router.post('/proposals/:id/discard', async (req, res) => {
  res.json({ data: await proposalService.discard(req.auth!.userId, z.string().uuid().parse(req.params.id)) });
});

router.get('/settings', async (req, res) => res.json({ data: await retentionService.get(req.auth!.userId) }));
router.put('/settings', async (req, res) => {
  const { retentionDays } = z.object({ retentionDays: z.union([z.number().int(), z.null()]) }).parse(req.body);
  res.json({ data: await retentionService.set(req.auth!.userId, retentionDays) });
});
router.get('/settings/retention-preview', async (req, res) => {
  const raw = String(req.query.days ?? '');
  const days = raw === 'never' || raw === 'null' ? null : Number(raw);
  res.json({ data: await retentionService.preview(req.auth!.userId, days) });
});

export { router as assistantRouter };
