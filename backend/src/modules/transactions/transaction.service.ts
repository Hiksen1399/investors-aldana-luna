import { Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { prisma } from '../../shared/database/prisma.js';
import { requireAccountAccess } from '../../shared/authz/membership.js';
import { HttpError } from '../../shared/errors/http-error.js';
import { rebuildLots } from './lot.service.js';
import { schedulePriceResolution } from '../market-data/services/asset-price-resolver.service.js';

type TransactionInput = {
  accountId: string;
  assetId?: string;
  asset?: { ticker: string; name: string; type: 'STOCK' | 'ETF' | 'FUND' | 'BOND' | 'CRYPTO' | 'FOREX' | 'COMMODITY' | 'CASH' | 'OTHER'; exchange?: string; sector?: string; providerSymbol?: string };
  type: 'TRADE' | 'DEPOSIT' | 'WITHDRAWAL' | 'DIVIDEND' | 'INTEREST' | 'FEE' | 'TAX' | 'CURRENCY_CONVERSION' | 'TRANSFER' | 'SPLIT' | 'ADJUSTMENT';
  side?: 'BUY' | 'SELL';
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  tradeAt: string;
  quantity?: string;
  unitPrice?: string;
  grossAmount?: string;
  fees: string;
  taxes: string;
  exchangeRate: string;
  currencyCode: string;
  externalId?: string;
  notes?: string;
  source?: 'MANUAL' | 'HAPI_EMAIL' | 'XTB_DOCUMENT' | 'OUTLOOK' | 'FILE' | 'API' | 'AI_ASSISTANT';
  importRowId?: string;
};

/**
 * SPEC-001 RF-03: un símbolo explícito (importación o asistente) se guarda solo como PISTA sin validar;
 * la resolución validada (asset-price-resolver) lo confirma cotizándolo. Nunca pisa un mapeo manual o ya validado.
 */
async function saveMappingHint(tx: Prisma.TransactionClient, assetId: string, provider: string, providerSymbol: string, exchange?: string) {
  const current = await tx.assetProviderSymbol.findUnique({ where: { assetId_provider: { assetId, provider } } });
  if (current && (current.origin === 'MANUAL' || (current.validatedAt && current.active))) return;
  const owner = await tx.assetProviderSymbol.findUnique({ where: { provider_providerSymbol: { provider, providerSymbol } }, select: { assetId: true } });
  if (owner && owner.assetId !== assetId) return;
  await tx.assetProviderSymbol.upsert({
    where: { assetId_provider: { assetId, provider } },
    update: { providerSymbol, exchangeCode: exchange ?? null, origin: 'AUTO', validatedAt: null, active: true },
    create: { assetId, provider, providerSymbol, exchangeCode: exchange ?? null, origin: 'AUTO' },
  });
}

async function resolveAssetId(tx: Prisma.TransactionClient, input: TransactionInput) {
  if (input.assetId) return input.assetId;
  if (!input.asset) return undefined;
  const { providerSymbol, ...assetData } = input.asset;
  const existing = await tx.asset.findFirst({ where: { ticker: input.asset.ticker, currencyCode: input.currencyCode, exchange: input.asset.exchange ?? null } });
  const assetId = existing?.id ?? (await tx.asset.create({ data: { ...assetData, currencyCode: input.currencyCode } })).id;
  if (providerSymbol) await saveMappingHint(tx, assetId, 'twelve-data', providerSymbol, input.asset.exchange);
  return assetId;
}

export const transactionService = {
  async list(userId: string, filters: { portfolioId?: string; accountId?: string; type?: string; ticker?: string; from?: string; to?: string; page?: number; pageSize?: number }) {
    const page = Math.max(filters.page ?? 1, 1);
    const pageSize = Math.min(Math.max(filters.pageSize ?? 25, 1), 100);
    const where: Prisma.TransactionWhereInput = {
      account: {
        ...(filters.accountId ? { id: filters.accountId } : {}),
        ...(filters.portfolioId ? { portfolioId: filters.portfolioId } : {}),
        portfolio: { workspace: { members: { some: { userId, acceptedAt: { not: null } } } } },
      },
      ...(filters.type ? { type: filters.type as Prisma.EnumTransactionTypeFilter['equals'] } : {}),
      ...(filters.ticker ? { asset: { ticker: { contains: filters.ticker, mode: 'insensitive' } } } : {}),
      ...((filters.from || filters.to) ? { tradeAt: { ...(filters.from ? { gte: new Date(filters.from) } : {}), ...(filters.to ? { lte: new Date(filters.to) } : {}) } } : {}),
    };
    const [data, total] = await prisma.$transaction([
      prisma.transaction.findMany({ where, include: { asset: true, account: { include: { broker: true, portfolio: { select: { id: true, name: true } } } } }, orderBy: [{ tradeAt: 'desc' }, { createdAt: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
      prisma.transaction.count({ where }),
    ]);
    return { data, pagination: { page, pageSize, total, pages: Math.ceil(total / pageSize) } };
  },

  async get(userId: string, id: string) {
    const transaction = await prisma.transaction.findUnique({ where: { id }, include: { asset: true, account: { include: { broker: true, portfolio: true } }, saleAllocations: true, purchaseLot: true } });
    if (!transaction) throw new HttpError(404, 'No encontramos esa operación.', 'TRANSACTION_NOT_FOUND');
    await requireAccountAccess(userId, transaction.accountId);
    return transaction;
  },

  async create(userId: string, input: TransactionInput) {
    await requireAccountAccess(userId, input.accountId, true);
    const result = await prisma.$transaction(async (tx) => {
      const assetId = await resolveAssetId(tx, input);
      const grossAmount = input.grossAmount ?? new Decimal(input.quantity ?? 0).mul(input.unitPrice ?? 0).toString();
      const created = await tx.transaction.create({
        data: {
          accountId: input.accountId,
          assetId,
          type: input.type,
          side: input.side,
          status: input.status,
          source: input.source ?? 'MANUAL',
          importRowId: input.importRowId,
          tradeAt: new Date(input.tradeAt),
          quantity: input.quantity,
          unitPrice: input.unitPrice,
          grossAmount,
          fees: input.fees,
          taxes: input.taxes,
          exchangeRate: input.exchangeRate,
          currencyCode: input.currencyCode,
          externalId: input.externalId,
          notes: input.notes,
        },
        include: { asset: true, account: { include: { broker: true } } },
      });
      if (assetId && input.type === 'TRADE') await rebuildLots(tx, input.accountId, assetId);
      await tx.auditLog.create({ data: { actorUserId: userId, action: 'TRANSACTION_CREATE', entityType: 'transaction', entityId: created.id } });
      return created;
    });
    // SPEC-001 RF-06: precio inmediato del activo, en segundo plano (manual, importación o asistente).
    schedulePriceResolution(result.assetId);
    return result;
  },

  async update(userId: string, id: string, input: { status?: 'PENDING' | 'CONFIRMED' | 'CANCELLED'; tradeAt?: string; quantity?: string; unitPrice?: string; grossAmount?: string; fees?: string; taxes?: string; notes?: string | null }) {
    const current = await prisma.transaction.findUnique({ where: { id } });
    if (!current) throw new HttpError(404, 'No encontramos esa operación.', 'TRANSACTION_NOT_FOUND');
    await requireAccountAccess(userId, current.accountId, true);
    return prisma.$transaction(async (tx) => {
      const updated = await tx.transaction.update({ where: { id }, data: { ...input, tradeAt: input.tradeAt ? new Date(input.tradeAt) : undefined }, include: { asset: true, account: { include: { broker: true } } } });
      if (current.assetId && current.type === 'TRADE') await rebuildLots(tx, current.accountId, current.assetId);
      await tx.auditLog.create({ data: { actorUserId: userId, action: 'TRANSACTION_UPDATE', entityType: 'transaction', entityId: id } });
      return updated;
    });
  },

  async remove(userId: string, id: string) {
    const current = await prisma.transaction.findUnique({ where: { id } });
    if (!current) throw new HttpError(404, 'No encontramos esa operación.', 'TRANSACTION_NOT_FOUND');
    await requireAccountAccess(userId, current.accountId, true);
    await prisma.$transaction(async (tx) => {
      await tx.transaction.delete({ where: { id } });
      if (current.assetId && current.type === 'TRADE') await rebuildLots(tx, current.accountId, current.assetId);
      await tx.auditLog.create({ data: { actorUserId: userId, action: 'TRANSACTION_DELETE', entityType: 'transaction', entityId: id } });
    });
  },
};
