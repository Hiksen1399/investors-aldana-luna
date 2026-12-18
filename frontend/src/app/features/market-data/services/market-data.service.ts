import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { environment } from '../../../../environments/environment';
import type { AssetMapping, HistoricalMarketPrice, LivePortfolioSummary, MappingCandidate, MarketQuote } from '../models/market-data.models';

@Injectable({ providedIn: 'root' })
export class MarketDataService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiUrl;

  quote(assetId: string) {
    return this.http.get<{ data: MarketQuote }>(`${this.base}/market-data/assets/${assetId}/quote`);
  }

  quotes(assetIds: string[]) {
    return this.http.get<{ data: MarketQuote[] }>(`${this.base}/market-data/quotes`, { params: { assetIds: assetIds.join(',') } });
  }

  history(assetId: string, interval: string, from: string, to: string) {
    const params = new HttpParams().set('interval', interval).set('from', from).set('to', to);
    return this.http.get<{ data: HistoricalMarketPrice[] }>(`${this.base}/market-data/assets/${assetId}/history`, { params });
  }

  mapping(assetId: string) {
    return this.http.get<{ data: AssetMapping }>(`${this.base}/market-data/assets/${assetId}/mapping`);
  }

  candidates(assetId: string, query: string) {
    return this.http.get<{ data: { query: string; candidates: MappingCandidate[]; errors: Array<{ provider: string; message: string }> } }>(`${this.base}/market-data/assets/${assetId}/candidates`, { params: { q: query } });
  }

  updateMapping(assetId: string, body: { provider: string; providerSymbol: string; exchange?: string | null; quoteCurrency?: string | null }) {
    return this.http.put<{ data: AssetMapping }>(`${this.base}/market-data/assets/${assetId}/mapping`, body);
  }

  /** SPEC-003: estado y cupo de la cadena de proveedores (sin keys). */
  providers() {
    return this.http.get<{ data: Array<{ key: string; name: string; configured: boolean; perMinute: number; usedThisMinute: number; perDay: number; usedToday: number }> }>(`${this.base}/market-data/providers`);
  }

  liveSummary(portfolioId: string) {
    return this.http.get<{ data: LivePortfolioSummary }>(`${this.base}/portfolios/${portfolioId}/live-summary`);
  }
}

