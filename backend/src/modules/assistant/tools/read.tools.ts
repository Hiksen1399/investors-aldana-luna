import { z } from 'zod';
import { prisma } from '../../../shared/database/prisma.js';
import { HttpError } from '../../../shared/errors/http-error.js';
import { analyticsService } from '../../analytics/analytics.service.js';
import { accountService } from '../../broker-accounts/account.service.js';
import { marketDataService } from '../../market-data/market-data.service.js';
import { portfolioValuationService } from '../../market-data/services/portfolio-valuation.service.js';
import { portfolioService } from '../../portfolios/portfolio.service.js';
import { transactionService } from '../../transactions/transaction.service.js';
import { toZonedIso } from '../date.utils.js';
import { assetLookupService, nameSimilarity } from './asset-lookup.service.js';
import { ToolInputError, type AssistantTool } from './tool.types.js';

const round = (value: unknown, digits = 4) => typeof value === 'number' && Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
const decimal = (value: unknown) => value == null ? null : String(value);

const TYPE_LABEL: Record<string, string> = { TRADE: 'COMPRA/VENTA', DIVIDEND: 'DIVIDENDO', INTEREST: 'INTERES', FEE: 'COMISION', TAX: 'IMPUESTO', DEPOSIT: 'DEPOSITO', WITHDRAWAL: 'RETIRO' };
const KIND_FILTER: Record<string, string> = { COMPRA: 'TRADE', VENTA: 'TRADE', DIVIDENDO: 'DIVIDEND', INTERES: 'INTEREST', COMISION: 'FEE', IMPUESTO: 'TAX', DEPOSITO: 'DEPOSIT', RETIRO: 'WITHDRAWAL' };

type TransactionRow = Awaited<ReturnType<typeof transactionService.get>> | Awaited<ReturnType<typeof transactionService.list>>['data'][number];

export function describeTransaction(item: TransactionRow) {
  return {
    operacionId: item.id,
    fecha: item.tradeAt.toISOString(),
    tipo: item.type === 'TRADE' ? (item.side === 'SELL' ? 'VENTA' : 'COMPRA') : TYPE_LABEL[item.type] ?? item.type,
    ticker: item.asset?.ticker ?? null,
    activo: item.asset?.name ?? null,
    cantidad: decimal(item.quantity),
    precio: decimal(item.unitPrice),
    montoBruto: decimal(item.grossAmount),
    comision: decimal(item.fees),
    impuestos: decimal(item.taxes),
    moneda: item.currencyCode,
    cuenta: item.account.name,
    broker: item.account.broker.name,
    origen: item.source,
    estado: item.status,
    notas: item.notes,
  };
}

async function resolvePortfolioId(userId: string, portfolioId?: string) {
  if (portfolioId) return portfolioId;
  const portfolios = await portfolioService.list(userId);
  if (portfolios.length === 1) return portfolios[0]!.id;
  if (!portfolios.length) throw new ToolInputError('El usuario no tiene portafolios.');
  throw new ToolInputError('El usuario tiene varios portafolios: indica portafolioId.', { portafolios: portfolios.map((item) => ({ portafolioId: item.id, nombre: item.name })) });
}

const listarCuentas = z.object({ portafolioId: z.string().uuid().optional() });
const resumen = z.object({ portafolioId: z.string().uuid().optional() });
const listarOperaciones = z.object({
  portafolioId: z.string().uuid().optional(),
  cuentaId: z.string().uuid().optional(),
  ticker: z.string().trim().max(30).optional(),
  tipo: z.enum(['COMPRA', 'VENTA', 'DIVIDENDO', 'INTERES', 'COMISION', 'IMPUESTO', 'DEPOSITO', 'RETIRO']).optional(),
  desde: z.string().optional(),
  hasta: z.string().optional(),
  limite: z.coerce.number().int().min(1).max(50).optional(),
});
const obtener = z.object({ operacionId: z.string().uuid() });
const buscar = z.object({ consulta: z.string().trim().min(1).max(80), moneda: z.string().trim().length(3).optional(), bolsa: z.string().trim().max(40).optional() });
const cotizacion = z.object({ ticker: z.string().trim().min(1).max(30).optional(), simboloProveedor: z.string().trim().max(60).optional(), activoId: z.string().uuid().optional() })
  .refine((value) => value.ticker || value.simboloProveedor || value.activoId, 'Indica ticker, simboloProveedor o activoId.');

export const readTools: AssistantTool[] = [
  {
    name: 'listar_portafolios',
    label: 'Consultando tus portafolios…',
    description: 'Lista los portafolios del usuario con su moneda base y número de cuentas.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async handler(_args, context) {
      const portfolios = await portfolioService.list(context.userId);
      return { data: { portafolios: portfolios.map((item) => ({ portafolioId: item.id, nombre: item.name, monedaBase: item.baseCurrencyCode, cuentas: item._count.accounts, objetivo: item.objective })) } };
    },
  },
  {
    name: 'listar_cuentas',
    label: 'Consultando tus cuentas…',
    description: 'Lista las cuentas de broker (Hapi, XTB) del usuario, opcionalmente filtradas por portafolio.',
    inputSchema: { type: 'object', properties: { portafolioId: { type: 'string', description: 'UUID del portafolio (opcional).' } }, additionalProperties: false },
    async handler(args, context) {
      const input = listarCuentas.parse(args);
      const accounts = await accountService.list(context.userId, input.portafolioId);
      return { data: { cuentas: accounts.map((item) => ({ cuentaId: item.id, nombre: item.name, broker: item.broker.name, moneda: item.currencyCode, portafolio: item.portfolio.name, portafolioId: item.portfolio.id, operaciones: item._count.transactions })) } };
    },
  },
  {
    name: 'resumen_portafolio',
    label: 'Calculando el resumen de tu portafolio…',
    description: 'Resumen financiero FIFO del portafolio (aportes, valor, ganancia realizada y no realizada, dividendos, posiciones con peso %, cuentas) y valoración con precios de mercado cuando está disponible.',
    inputSchema: { type: 'object', properties: { portafolioId: { type: 'string', description: 'UUID del portafolio. Si el usuario tiene uno solo, puede omitirse.' } }, additionalProperties: false },
    async handler(args, context) {
      const input = resumen.parse(args);
      const portfolioId = await resolvePortfolioId(context.userId, input.portafolioId);
      const summary = await analyticsService.summary(context.userId, portfolioId);
      let live: Record<string, unknown> | null = null;
      try {
        const valuation = await portfolioValuationService.valuePortfolio(context.userId, portfolioId);
        live = {
          monedaBase: valuation.baseCurrency, valorMercado: round(valuation.marketValue, 2), gananciaNoRealizada: round(valuation.unrealizedGain, 2), retornoTotalPct: round(valuation.totalReturnPercentage, 2),
          actualizado: valuation.updatedAt, desactualizado: valuation.stale,
          posiciones: valuation.positions.map((position) => ({ ticker: position.symbol, precioActual: round(position.currentPrice), valorMercado: round(position.marketValue, 2), gananciaNoRealizada: round(position.unrealizedGain, 2), retornoPct: round(position.unrealizedReturnPercentage, 2), datoDe: position.providerTimestamp ?? position.fetchedAt, desactualizado: position.stale })),
        };
      } catch {
        live = { aviso: 'No fue posible obtener precios en vivo en este momento; usa las cifras FIFO.' };
      }
      return {
        data: {
          portafolio: summary.portfolio,
          metricas: Object.fromEntries(Object.entries(summary.metrics).map(([key, value]) => [key, round(value, 2)])),
          posiciones: summary.positions.map((position) => Object.fromEntries(Object.entries(position).map(([key, value]) => [key, round(value)]))),
          cuentas: summary.accounts.map((account) => ({ ...account, value: round(account.value, 2), gain: round(account.gain, 2), returnPercent: round(account.returnPercent, 2) })),
          distribucionPorBroker: summary.allocationByBroker.map((item) => ({ ...item, value: round(item.value, 2) })),
          enVivo: live,
        },
      };
    },
  },
  {
    name: 'listar_operaciones',
    label: 'Buscando tus operaciones…',
    description: 'Lista las operaciones registradas del usuario (más recientes primero) con filtros opcionales. Devuelve operacionId para modificar o eliminar.',
    inputSchema: {
      type: 'object',
      properties: {
        portafolioId: { type: 'string' },
        cuentaId: { type: 'string' },
        ticker: { type: 'string', description: 'Ticker del activo, por ejemplo NVDA.' },
        tipo: { type: 'string', enum: ['COMPRA', 'VENTA', 'DIVIDENDO', 'INTERES', 'COMISION', 'IMPUESTO', 'DEPOSITO', 'RETIRO'] },
        desde: { type: 'string', description: 'Fecha inicial YYYY-MM-DD.' },
        hasta: { type: 'string', description: 'Fecha final YYYY-MM-DD.' },
        limite: { type: 'integer', minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
    async handler(args, context) {
      const input = listarOperaciones.parse(args);
      const from = input.desde ? toZonedIso(input.desde.length === 10 ? `${input.desde}T00:00` : input.desde, context.timeZone) ?? undefined : undefined;
      const to = input.hasta ? toZonedIso(input.hasta.length === 10 ? `${input.hasta}T23:59:59` : input.hasta, context.timeZone) ?? undefined : undefined;
      const result = await transactionService.list(context.userId, {
        portfolioId: input.portafolioId, accountId: input.cuentaId, ticker: input.ticker, type: input.tipo ? KIND_FILTER[input.tipo] : undefined,
        from, to, page: 1, pageSize: input.limite ?? 20,
      });
      let rows = result.data;
      if (input.tipo === 'COMPRA') rows = rows.filter((row) => row.side === 'BUY');
      if (input.tipo === 'VENTA') rows = rows.filter((row) => row.side === 'SELL');
      return { data: { total: result.pagination.total, operaciones: rows.map(describeTransaction) } };
    },
  },
  {
    name: 'obtener_operacion',
    label: 'Consultando la operación…',
    description: 'Detalle de una operación registrada por su operacionId.',
    inputSchema: { type: 'object', properties: { operacionId: { type: 'string' } }, required: ['operacionId'], additionalProperties: false },
    async handler(args, context) {
      const input = obtener.parse(args);
      try {
        return { data: { operacion: describeTransaction(await transactionService.get(context.userId, input.operacionId)) } };
      } catch (error) {
        if (error instanceof HttpError && error.statusCode === 404) throw new ToolInputError('No encontrada o sin acceso.');
        throw error;
      }
    },
  },
  {
    name: 'buscar_activo',
    label: 'Buscando el activo en Twelve Data…',
    description: 'Busca una empresa, ETF o activo en Twelve Data (homologación) y en el catálogo de la plataforma. Úsala SIEMPRE antes de proponer una operación con activo. Acepta ticker o nombre (por ejemplo "NVDA" o "Apple").',
    inputSchema: {
      type: 'object',
      properties: {
        consulta: { type: 'string', description: 'Ticker o nombre de la empresa.' },
        moneda: { type: 'string', description: 'Moneda esperada, ISO de 3 letras (opcional).' },
        bolsa: { type: 'string', description: 'Bolsa esperada, por ejemplo NASDAQ o XETR (opcional).' },
      },
      required: ['consulta'],
      additionalProperties: false,
    },
    async handler(args) {
      const input = buscar.parse(args);
      const catalog = await prisma.asset.findMany({
        where: { OR: [{ ticker: { equals: input.consulta.toUpperCase() } }, { name: { contains: input.consulta, mode: 'insensitive' } }] },
        take: 5,
        select: { id: true, ticker: true, name: true, exchange: true, currencyCode: true, type: true },
      });
      try {
        const candidates = await assetLookupService.candidates(input.consulta, { moneda: input.moneda, bolsa: input.bolsa });
        const top = candidates[0];
        // Ambigüedad real = empresas DISTINTAS con puntaje parecido. La misma empresa en varias bolsas no es ambigua:
        // se usa la cotización principal y la tarjeta muestra la bolsa para que el usuario la corrija (CA-03).
        const ambiguous = Boolean(top) && candidates.slice(1).some((item) => item.puntaje >= top!.puntaje - 15 && nameSimilarity(item.nombre, top!.nombre) < 0.6);
        const otherListings = top ? candidates.filter((item) => item !== top && nameSimilarity(item.nombre, top.nombre) >= 0.6).map((item) => `${item.ticker} (${item.bolsa}, ${item.moneda})`) : [];
        return {
          data: {
            fuente: 'Twelve Data',
            candidatos: candidates,
            sugerencia: !candidates.length
              ? 'Twelve Data no encontró coincidencias. Dilo al usuario; solo con su confirmación explícita registra con sinHomologar: true.'
              : ambiguous ? 'Hay empresas DISTINTAS con nombre parecido: pregunta al usuario cuál es antes de proponer.'
                : `Candidato claro: ${top!.ticker} (${top!.bolsa}, ${top!.moneda}).${otherListings.length ? ` La misma empresa también cotiza en: ${otherListings.join(', ')}. Usa la principal salvo que el usuario indique otra bolsa o moneda, y menciona la bolsa elegida.` : ''}`,
            catalogoPlataforma: catalog.map((item) => ({ activoId: item.id, ticker: item.ticker, nombre: item.name, bolsa: item.exchange, moneda: item.currencyCode })),
          },
        };
      } catch {
        return { data: { error: 'No fue posible consultar Twelve Data en este momento.', catalogoPlataforma: catalog.map((item) => ({ activoId: item.id, ticker: item.ticker, nombre: item.name, bolsa: item.exchange, moneda: item.currencyCode })) } };
      }
    },
  },
  {
    name: 'cotizacion_activo',
    label: 'Consultando el precio en Twelve Data…',
    description: 'Precio actual de un activo desde Twelve Data, con variación diaria, estado del mercado y hora del dato. Usa activoId si el activo está en el catálogo; si no, simboloProveedor (de buscar_activo) o ticker.',
    inputSchema: {
      type: 'object',
      properties: { activoId: { type: 'string' }, simboloProveedor: { type: 'string', description: 'Por ejemplo NVDA:NASDAQ.' }, ticker: { type: 'string' } },
      additionalProperties: false,
    },
    async handler(args, context) {
      const input = cotizacion.parse(args);
      try {
        if (input.activoId) {
          const quote = await marketDataService.getQuote(context.userId, input.activoId);
          return { data: { fuente: 'Twelve Data', ticker: quote.symbol, nombre: quote.name, precio: quote.price, moneda: quote.currency, variacionPct: quote.percentChange, cierreAnterior: quote.previousClose, mercado: quote.marketStatus, horaDelDato: quote.providerTimestamp ?? quote.fetchedAt, retrasado: quote.isDelayed, minutosDeRetraso: quote.delayMinutes, desactualizado: quote.stale } };
        }
        const quote = await assetLookupService.quote(input.simboloProveedor ?? input.ticker!);
        return { data: { fuente: 'Twelve Data', ticker: quote.symbol, nombre: quote.name, bolsa: quote.exchange, precio: Number(quote.price), moneda: quote.currency, variacionPct: quote.percentChange == null ? null : Number(quote.percentChange), cierreAnterior: quote.previousClose == null ? null : Number(quote.previousClose), mercado: quote.marketStatus, horaDelDato: (quote.providerTimestamp ?? quote.fetchedAt).toISOString(), retrasado: quote.isDelayed, minutosDeRetraso: quote.delayMinutes } };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Error desconocido';
        return { data: { error: `No fue posible obtener el precio: ${message}` } };
      }
    },
  },
];
