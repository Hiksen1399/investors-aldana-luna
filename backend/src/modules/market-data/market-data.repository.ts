import type { MappingOrigin, PriceResolution, Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma.js';
import type { HistoricalMarketPrice, MarketQuote } from './market-data.types.js';

export class MarketDataRepository {
  /** Activo visible para el usuario con TODOS sus mapeos activos (SPEC-001: la cadena decide el orden). */
  async findAccessibleAsset(userId: string, assetId: string, _provider?: string) {
    return prisma.asset.findFirst({
      where: {
        id: assetId,
        isActive: true,
        transactions: { some: { status: 'CONFIRMED', account: { archivedAt: null, portfolio: { archivedAt: null, workspace: { members: { some: { userId, acceptedAt: { not: null } } } } } } } },
      },
      include: { providerSymbols: { where: { active: true }, orderBy: { createdAt: 'asc' } } },
    });
  }

  /** Recarga interna tras una resolución (el acceso ya se verificó). */
  findAccessibleAssetById(assetId: string) {
    return prisma.asset.findUnique({ where: { id: assetId }, include: { providerSymbols: { where: { active: true }, orderBy: { createdAt: 'asc' } } } });
  }

  findAssetForResolution(assetId: string) {
    return prisma.asset.findUnique({ where: { id: assetId }, include: { providerSymbols: { orderBy: { createdAt: 'asc' } } } });
  }

  /** ¿Puede el usuario corregir el mapeo? OWNER, ADMIN o EDITOR de un portafolio con ese activo (SPEC-001 D-05). */
  async canEditAsset(userId: string, assetId: string) {
    const membership = await prisma.workspaceMember.findFirst({
      where: { userId, acceptedAt: { not: null }, role: { in: ['OWNER', 'ADMIN', 'EDITOR'] }, workspace: { portfolios: { some: { accounts: { some: { transactions: { some: { assetId } } } } } } } },
      select: { id: true },
    });
    return Boolean(membership);
  }

  /**
   * Crea o actualiza el mapeo de un proveedor para el activo (uno por proveedor).
   * Si el símbolo ya pertenece a otro activo, no se toca y devuelve null.
   */
  async saveMapping(assetId: string, provider: string, data: { providerSymbol: string; exchangeCode?: string | null; origin: MappingOrigin; validatedAt: Date | null; quoteCurrency?: string | null; active?: boolean }) {
    const owner = await prisma.assetProviderSymbol.findUnique({ where: { provider_providerSymbol: { provider, providerSymbol: data.providerSymbol } }, select: { assetId: true } });
    if (owner && owner.assetId !== assetId) return null;
    const values = { providerSymbol: data.providerSymbol, exchangeCode: data.exchangeCode ?? null, origin: data.origin, validatedAt: data.validatedAt, quoteCurrency: data.quoteCurrency ?? null, active: data.active ?? true };
    return prisma.assetProviderSymbol.upsert({ where: { assetId_provider: { assetId, provider } }, update: values, create: { assetId, provider, ...values } });
  }

  deactivateMapping(id: string) {
    return prisma.assetProviderSymbol.update({ where: { id }, data: { active: false } });
  }

  setResolution(assetId: string, status: PriceResolution) {
    return prisma.asset.update({ where: { id: assetId }, data: { priceResolution: status, priceResolvedAt: new Date() } });
  }

  audit(userId: string | null, action: string, entityId: string, metadata: Record<string, unknown>) {
    return prisma.auditLog.create({ data: { actorUserId: userId, action, entityType: 'asset', entityId, metadata: metadata as Prisma.InputJsonValue } });
  }

  /** Activos con operaciones cuya resolución está pendiente o con mapeos heredados sin validar (RF-13). */
  findAssetsToRevalidate() {
    return prisma.asset.findMany({
      where: { isActive: true, transactions: { some: {} }, OR: [{ priceResolution: { not: 'RESOLVED' } }, { providerSymbols: { some: { origin: 'LEGACY' } } }] },
      select: { id: true, ticker: true, name: true },
      orderBy: { ticker: 'asc' },
    });
  }

  async findMappingBySource(provider: string, providerSymbol: string, targetProvider: string) {
    return prisma.assetProviderSymbol.findUnique({
      where: { provider_providerSymbol: { provider, providerSymbol } },
      include: { asset: { include: { providerSymbols: { where: { provider: targetProvider, active: true }, take: 1 } } } },
    });
  }

  getLatestQuote(assetId: string) {
    return prisma.latestMarketQuote.findUnique({ where: { assetId } });
  }

  upsertLatestQuote(assetId: string, currencyCode: string, quote: MarketQuote) {
    const data: Prisma.LatestMarketQuoteUncheckedCreateInput = {
      assetId,
      price: quote.price,
      currencyCode,
      openPrice: quote.openPrice,
      highPrice: quote.highPrice,
      lowPrice: quote.lowPrice,
      previousClose: quote.previousClose,
      change: quote.change,
      percentChange: quote.percentChange,
      marketStatus: quote.marketStatus,
      provider: quote.provider,
      providerTimestamp: quote.providerTimestamp,
      fetchedAt: quote.fetchedAt,
      isDelayed: quote.isDelayed,
      delayMinutes: quote.delayMinutes,
      rawResponse: quote.rawResponse as Prisma.InputJsonValue | undefined,
    };
    return prisma.latestMarketQuote.upsert({ where: { assetId }, update: data, create: data });
  }

  getHistoricalPrices(assetId: string, interval: string, from: Date, to: Date) {
    return prisma.marketPrice.findMany({
      where: { assetId, interval, priceDatetime: { gte: from, lte: to } },
      orderBy: { priceDatetime: 'asc' },
    });
  }

  async saveHistoricalPrices(assetId: string, currencyCode: string, values: HistoricalMarketPrice[]) {
    if (!values.length) return;
    await prisma.marketPrice.createMany({
      data: values.map((value) => ({
        assetId,
        priceDatetime: value.priceDatetime,
        interval: value.interval,
        provider: value.provider,
        openPrice: value.openPrice,
        highPrice: value.highPrice,
        lowPrice: value.lowPrice,
        closePrice: value.closePrice,
        volume: value.volume,
        currencyCode,
        fetchedAt: value.fetchedAt,
      })),
      skipDuplicates: true,
    });
  }

  getPortfolio(userId: string, portfolioId: string) {
    return prisma.portfolio.findFirst({
      where: { id: portfolioId, archivedAt: null, workspace: { members: { some: { userId, acceptedAt: { not: null } } } } },
    });
  }

  getPortfolioTransactions(portfolioId: string) {
    return prisma.transaction.findMany({
      where: { status: 'CONFIRMED', account: { portfolioId, archivedAt: null } },
      include: { asset: true },
      orderBy: [{ tradeAt: 'asc' }, { createdAt: 'asc' }],
    });
  }

  getPortfolioLots(portfolioId: string) {
    return prisma.transactionLot.findMany({
      where: { remainingQuantity: { gt: 0 }, account: { portfolioId, archivedAt: null } },
      include: { asset: true, account: true, purchaseTransaction: true },
      orderBy: { acquiredAt: 'asc' },
    });
  }

  getPortfolioAllocations(portfolioId: string) {
    return prisma.lotAllocation.findMany({
      where: { saleTransaction: { account: { portfolioId } } },
      include: { lot: true, saleTransaction: true },
    });
  }

  getLatestExchangeRate(baseCurrencyCode: string, quoteCurrencyCode: string) {
    return prisma.exchangeRate.findFirst({ where: { baseCurrencyCode, quoteCurrencyCode }, orderBy: { fetchedAt: 'desc' } });
  }

  saveExchangeRate(input: { baseCurrencyCode: string; quoteCurrencyCode: string; rate: string; rateAt: Date; fetchedAt: Date; source: string }) {
    return prisma.exchangeRate.upsert({
      where: { baseCurrencyCode_quoteCurrencyCode_rateAt_source: { baseCurrencyCode: input.baseCurrencyCode, quoteCurrencyCode: input.quoteCurrencyCode, rateAt: input.rateAt, source: input.source } },
      update: { rate: input.rate, fetchedAt: input.fetchedAt },
      create: input,
    });
  }
}

export const marketDataRepository = new MarketDataRepository();
