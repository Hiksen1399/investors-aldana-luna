import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../../shared/middleware/authenticate.js';
import { notificationService } from './notification.service.js';

/** API de notificaciones (SPEC-003 RF-05, RF-06). */
const router = Router();
router.use(authenticate);
const id = (value: unknown) => z.string().uuid().parse(value);

router.get('/', async (req, res) => res.json({ data: await notificationService.list(req.auth!.userId, req.query.unread === 'true') }));
router.get('/unread-count', async (req, res) => res.json({ data: await notificationService.unreadCount(req.auth!.userId) }));
router.post('/read-all', async (req, res) => res.json({ data: await notificationService.markAllRead(req.auth!.userId) }));
router.post('/:id/read', async (req, res) => res.json({ data: await notificationService.markRead(req.auth!.userId, id(req.params.id)) }));
router.delete('/:id', async (req, res) => res.json({ data: await notificationService.remove(req.auth!.userId, id(req.params.id)) }));

export { router as notificationRouter };
