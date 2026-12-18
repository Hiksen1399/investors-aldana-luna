import { Router } from 'express';
import { authenticate } from '../../shared/middleware/authenticate.js';
import { z } from 'zod';
import { marketDataController } from './market-data.controller.js';
import { providerStatus } from './providers/provider-registry.js';
import { symbolMappingService } from './services/symbol-mapping.service.js';

export const marketDataRouter = Router();
marketDataRouter.use(authenticate);
marketDataRouter.get('/assets/:assetId/quote', marketDataController.quote);
marketDataRouter.get('/quotes', marketDataController.quotes);
marketDataRouter.get('/assets/:assetId/history', marketDataController.history);
// SPEC-001 RF-09: corrección manual del símbolo.
const assetId = (value: unknown) => z.string().uuid().parse(value);
marketDataRouter.get('/assets/:assetId/mapping', async (req, res) => res.json({ data: await symbolMappingService.get(req.auth!.userId, assetId(req.params.assetId)) }));
marketDataRouter.get('/assets/:assetId/candidates', async (req, res) => res.json({ data: await symbolMappingService.candidates(req.auth!.userId, assetId(req.params.assetId), typeof req.query.q === 'string' ? req.query.q : undefined) }));
marketDataRouter.put('/assets/:assetId/mapping', async (req, res) => res.json({ data: await symbolMappingService.update(req.auth!.userId, assetId(req.params.assetId), req.body) }));
// Estado de la cadena de proveedores y su cupo (sin exponer keys).
marketDataRouter.get('/providers', (_req, res) => res.json({ data: providerStatus() }));

export const livePortfolioRouter = Router();
livePortfolioRouter.use(authenticate);
livePortfolioRouter.get('/:portfolioId/live-summary', marketDataController.liveSummary);
livePortfolioRouter.get('/:portfolioId/positions/live', marketDataController.livePositions);

