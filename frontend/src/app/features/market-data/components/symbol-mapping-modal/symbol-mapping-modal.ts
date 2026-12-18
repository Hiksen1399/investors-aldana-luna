import { Component, inject, input, OnInit, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MarketDataService } from '../../services/market-data.service';
import type { AssetMapping, MappingCandidate } from '../../models/market-data.models';

/** Corrección manual del símbolo de un activo (SPEC-001 RF-09, CA-05). El backend valida cotizando antes de guardar. */
@Component({
  selector: 'app-symbol-mapping-modal',
  imports: [DatePipe],
  templateUrl: './symbol-mapping-modal.html',
  styleUrl: './symbol-mapping-modal.scss',
})
export class SymbolMappingModal implements OnInit {
  private readonly api = inject(MarketDataService);
  readonly assetId = input.required<string>();
  readonly symbol = input.required<string>();
  readonly closed = output<boolean>();
  readonly mapping = signal<AssetMapping | null>(null);
  readonly candidates = signal<MappingCandidate[]>([]);
  readonly searchErrors = signal<string[]>([]);
  readonly query = signal('');
  readonly searching = signal(false);
  readonly saving = signal<string | null>(null);
  readonly error = signal('');
  readonly saved = signal(false);

  ngOnInit() {
    this.query.set(this.symbol());
    this.api.mapping(this.assetId()).subscribe({ next: ({ data }) => this.mapping.set(data), error: (e) => this.error.set(e.error?.error?.message ?? 'No pudimos cargar el activo.') });
    this.search();
  }

  search() {
    const term = this.query().trim();
    if (!term) return;
    this.searching.set(true);
    this.api.candidates(this.assetId(), term).subscribe({
      next: ({ data }) => { this.candidates.set(data.candidates); this.searchErrors.set(data.errors.map((item) => `${item.provider}: ${item.message}`)); this.searching.set(false); },
      error: (e) => { this.error.set(e.error?.error?.message ?? 'No pudimos buscar.'); this.searching.set(false); },
    });
  }

  use(candidate: MappingCandidate) {
    this.saving.set(`${candidate.provider}|${candidate.providerSymbol}`);
    this.error.set('');
    this.api.updateMapping(this.assetId(), { provider: candidate.provider, providerSymbol: candidate.providerSymbol, exchange: candidate.exchange, quoteCurrency: candidate.currency || null }).subscribe({
      next: ({ data }) => { this.mapping.set(data); this.saving.set(null); this.saved.set(true); },
      error: (e) => { this.saving.set(null); this.error.set(e.error?.error?.message ?? 'No pudimos guardar el símbolo.'); },
    });
  }

  isCurrent(candidate: MappingCandidate) {
    return this.mapping()?.mappings.some((item) => item.provider === candidate.provider && item.providerSymbol === candidate.providerSymbol && item.active) ?? false;
  }

  originLabel(origin: string) { return ({ MANUAL: 'Manual', AUTO: 'Automático', LEGACY: 'Heredado sin validar' } as Record<string, string>)[origin] ?? origin; }
  resolutionLabel(value: string | undefined) { return ({ RESOLVED: 'Con precio', UNSUPPORTED: 'Sin cobertura', PENDING: 'Pendiente' } as Record<string, string>)[value ?? ''] ?? '—'; }
}
