import { CurrencyPipe, DatePipe, DecimalPipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { MarketDataStore } from '../../state/market-data.store';
import type { LivePosition } from '../../models/market-data.models';
import { AssetPriceChart } from '../asset-price-chart/asset-price-chart';
import { SymbolMappingModal } from '../symbol-mapping-modal/symbol-mapping-modal';

const PROVIDER_LABEL: Record<string, string> = { TWELVE_DATA: 'Twelve Data', FINNHUB: 'Finnhub', ALPHA_VANTAGE: 'Alpha Vantage' };

@Component({ selector: 'app-position-live-table', imports: [CurrencyPipe, DatePipe, DecimalPipe, AssetPriceChart, SymbolMappingModal], templateUrl: './position-live-table.html', styleUrl: './position-live-table.scss' })
export class PositionLiveTable {
  readonly store = inject(MarketDataStore);
  readonly selectedAssetId = signal<string | null>(null);
  readonly fixing = signal<{ assetId: string; symbol: string } | null>(null);
  toggle(assetId: string) { this.selectedAssetId.set(this.selectedAssetId() === assetId ? null : assetId); }

  fix(position: LivePosition, event: Event) { event.stopPropagation(); this.fixing.set({ assetId: position.assetId, symbol: position.symbol }); }
  closeFix(changed: boolean) { this.fixing.set(null); if (changed) this.store.refresh(); }

  /** SPEC-001 RF-08: estado del precio legible. */
  status(position: LivePosition) {
    if (position.priceStatus === 'UNSUPPORTED') return { label: 'Sin precio', css: 'off' };
    if (position.priceStatus === 'PENDING') return { label: 'Precio pendiente', css: 'warn' };
    if (position.priceStatus === 'STALE' || position.stale) return { label: 'Desactualizado', css: 'warn' };
    if (position.isDelayed) return { label: position.delayMinutes ? `Retrasado ${position.delayMinutes} min` : 'Retrasado', css: 'delayed' };
    return { label: 'Actual', css: 'ok' };
  }

  provider(position: LivePosition) { return position.provider ? PROVIDER_LABEL[position.provider] ?? position.provider : null; }

  /**
   * Antigüedad del precio. En tiempo real cuenta desde la última consulta (Twelve Data informa la hora de apertura de la vela diaria,
   * no la del último precio); en proveedores retrasados (Alpha Vantage) cuenta desde la fecha del dato.
   */
  age(position: LivePosition) {
    // Proveedor retrasado con fecha de sesión (00:00 UTC): se muestra como "cierre del 17 dic".
    if (position.isDelayed && position.providerTimestamp?.endsWith('T00:00:00.000Z')) {
      return `cierre del ${new Date(position.providerTimestamp).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '')}`;
    }
    const reference = position.isDelayed ? position.providerTimestamp ?? position.fetchedAt : position.fetchedAt;
    const minutes = Math.max(0, Math.round((Date.now() - new Date(reference).getTime()) / 60_000));
    if (minutes < 1) return 'hace segundos';
    if (minutes < 60) return `hace ${minutes} min`;
    if (minutes < 48 * 60) return `hace ${Math.round(minutes / 60)} h`;
    return `hace ${Math.round(minutes / 1440)} d`;
  }

  unpriced(position: LivePosition) { return position.priceStatus === 'UNSUPPORTED' || position.priceStatus === 'PENDING'; }
}
