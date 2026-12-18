import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../../core/api.service';
import type { OutlookConnectionStatus, XtbPasswordStatus } from '../../../core/models';
import { AssistantService } from '../../assistant/assistant.service';
import type { AssistantStatus } from '../../assistant/assistant.models';
import { MarketDataService } from '../../market-data/services/market-data.service';

type ProviderStatus = { key: string; name: string; configured: boolean; perMinute: number; usedThisMinute: number; perDay: number; usedToday: number };
const PROVIDER_INFO: Record<string, { label: string; role: string }> = {
  'twelve-data': { label: 'Twelve Data', role: 'Principal · EE. UU. en tiempo real y tipos de cambio' },
  finnhub: { label: 'Finnhub', role: 'Respaldo de EE. UU.' },
  'alpha-vantage': { label: 'Alpha Vantage', role: 'Activos europeos (precio de cierre)' },
};

/** SPEC-003 RF-08: estado de las integraciones, sin exponer secretos. */
@Component({
  selector: 'app-integrations-settings',
  imports: [DatePipe, RouterLink],
  templateUrl: './integrations-settings.html',
  styleUrls: ['../settings-section.scss', './integrations-settings.scss'],
})
export class IntegrationsSettings {
  private readonly api = inject(ApiService);
  private readonly assistantApi = inject(AssistantService);
  private readonly marketApi = inject(MarketDataService);
  readonly outlook = signal<OutlookConnectionStatus | null>(null);
  readonly assistant = signal<AssistantStatus | null>(null);
  readonly providers = signal<ProviderStatus[]>([]);
  readonly xtb = signal<XtbPasswordStatus[]>([]);
  readonly busy = signal<string | null>(null);
  readonly message = signal('');
  readonly error = signal('');
  readonly xtbConfigured = computed(() => this.xtb().filter((item) => item.configured).length);

  constructor() { this.load(); }

  load() {
    this.api.outlookStatus().subscribe({ next: ({ data }) => this.outlook.set(data), error: () => this.outlook.set(null) });
    this.assistantApi.status().subscribe({ next: ({ data }) => this.assistant.set(data) });
    this.marketApi.providers().subscribe({ next: ({ data }) => this.providers.set(data) });
    this.api.xtbPasswordStatus().subscribe({ next: ({ data }) => this.xtb.set(data) });
  }

  info(key: string) { return PROVIDER_INFO[key] ?? { label: key, role: '' }; }

  connectOutlook() {
    this.busy.set('connect');
    this.api.connectOutlook().subscribe({
      next: ({ data }) => { window.location.href = data.url; },
      error: (error) => { this.busy.set(null); this.error.set(error.error?.error?.message ?? 'No pudimos iniciar la conexión con Outlook.'); },
    });
  }

  syncOutlook() {
    this.busy.set('sync');
    this.message.set('');
    this.api.syncOutlook().subscribe({
      next: ({ data }) => { this.busy.set(null); this.message.set(`Sincronización lista: ${data.matched} correo(s) de brokers, ${data.batches} importación(es) nueva(s).`); this.load(); },
      error: (error) => { this.busy.set(null); this.error.set(error.error?.error?.message ?? 'No pudimos sincronizar Outlook.'); },
    });
  }

  disconnectOutlook() {
    if (!confirm('¿Desconectar Outlook? Las operaciones ya importadas no se borran.')) return;
    this.busy.set('disconnect');
    this.api.disconnectOutlook().subscribe({
      next: () => { this.busy.set(null); this.message.set('Outlook desconectado.'); this.load(); },
      error: () => { this.busy.set(null); this.error.set('No pudimos desconectar Outlook.'); },
    });
  }
}
