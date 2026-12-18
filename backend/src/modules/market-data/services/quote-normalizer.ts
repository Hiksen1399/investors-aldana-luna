import { Decimal } from 'decimal.js';
import type { HistoricalMarketPrice, MarketQuote } from '../market-data.types.js';

/**
 * Normalización de moneda de cotización (SPEC-001 RNF-09).
 * La Bolsa de Londres cotiza en peniques (GBX o GBp): se convierte a libras (÷100) para valorar correctamente.
 */

const SUBUNITS: Record<string, { currency: string; divisor: number }> = { GBX: { currency: 'GBP', divisor: 100 }, GBP_PENCE: { currency: 'GBP', divisor: 100 }, ZAC: { currency: 'ZAR', divisor: 100 }, ILA: { currency: 'ILS', divisor: 100 } };

export function subunitOf(currency: string | null | undefined) {
  if (!currency) return undefined;
  if (currency === 'GBp') return SUBUNITS['GBX'];
  return SUBUNITS[currency.toUpperCase()];
}

const div = (value: string | null, divisor: number) => value == null ? null : new Decimal(value).div(divisor).toString();

/** Devuelve la cotización en la unidad principal de su moneda. `quoteCurrency` (del mapeo) completa la moneda si el proveedor no la informa. */
export function normalizeProviderQuote(quote: MarketQuote, quoteCurrency: string | null | undefined, fallbackCurrency: string): MarketQuote {
  const raw = quote.currency || quoteCurrency || fallbackCurrency;
  const subunit = subunitOf(raw);
  if (!subunit) return { ...quote, currency: raw.toUpperCase() };
  return {
    ...quote,
    currency: subunit.currency,
    price: div(quote.price, subunit.divisor)!,
    openPrice: div(quote.openPrice, subunit.divisor),
    highPrice: div(quote.highPrice, subunit.divisor),
    lowPrice: div(quote.lowPrice, subunit.divisor),
    previousClose: div(quote.previousClose, subunit.divisor),
    change: div(quote.change, subunit.divisor),
  };
}

export function normalizeHistory(values: HistoricalMarketPrice[], quoteCurrency: string | null | undefined, fallbackCurrency: string): HistoricalMarketPrice[] {
  return values.map((value) => {
    const raw = value.currency || quoteCurrency || fallbackCurrency;
    const subunit = subunitOf(raw);
    if (!subunit) return { ...value, currency: raw.toUpperCase() };
    return {
      ...value, currency: subunit.currency,
      openPrice: div(value.openPrice, subunit.divisor)!, highPrice: div(value.highPrice, subunit.divisor)!,
      lowPrice: div(value.lowPrice, subunit.divisor)!, closePrice: div(value.closePrice, subunit.divisor)!,
    };
  });
}
