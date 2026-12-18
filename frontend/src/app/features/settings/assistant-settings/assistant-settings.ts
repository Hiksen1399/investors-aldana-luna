import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AssistantService } from '../../assistant/assistant.service';
import type { AssistantStatus } from '../../assistant/assistant.models';

type Retention = 30 | 90 | 365 | null;

/** Configuración del asistente: retención de conversaciones elegida por el usuario (SPEC-002 D-05, RF-04b, CA-20). */
@Component({
  selector: 'app-assistant-settings',
  imports: [RouterLink],
  templateUrl: './assistant-settings.html',
  styleUrl: './assistant-settings.scss',
})
export class AssistantSettings {
  private readonly api = inject(AssistantService);
  readonly options: Array<{ value: Retention; label: string; hint: string }> = [
    { value: 30, label: '30 días', hint: 'Lo mínimo necesario' },
    { value: 90, label: '90 días', hint: 'Recomendado (por defecto)' },
    { value: 365, label: '1 año', hint: 'Historial amplio' },
    { value: null, label: 'Nunca', hint: 'Solo borrado manual' },
  ];
  readonly saved = signal<Retention | undefined>(undefined);
  readonly selected = signal<Retention | undefined>(undefined);
  readonly preview = signal<number | null>(null);
  readonly saving = signal(false);
  readonly message = signal('');
  readonly error = signal('');
  readonly status = signal<AssistantStatus | null>(null);
  readonly dirty = computed(() => this.selected() !== undefined && this.selected() !== this.saved());

  constructor() {
    this.api.settings().subscribe({ next: ({ data }) => { this.saved.set(data.retentionDays as Retention); this.selected.set(data.retentionDays as Retention); }, error: () => this.error.set('No pudimos cargar la configuración del asistente.') });
    this.api.status().subscribe({ next: ({ data }) => this.status.set(data) });
  }

  choose(value: Retention) {
    this.selected.set(value);
    this.message.set('');
    this.preview.set(null);
    if (value === this.saved()) return;
    // CA-20: antes de guardar se muestra cuántas conversaciones se borrarían.
    this.api.retentionPreview(value).subscribe({ next: ({ data }) => { if (this.selected() === value) this.preview.set(data.toDelete); } });
  }

  save() {
    const value = this.selected();
    if (value === undefined || !this.dirty()) return;
    this.saving.set(true);
    this.error.set('');
    this.api.saveSettings(value).subscribe({
      next: ({ data }) => { this.saved.set(data.retentionDays as Retention); this.saving.set(false); this.preview.set(null); this.message.set('Preferencia guardada.'); },
      error: (error) => { this.saving.set(false); this.error.set(error.error?.error?.message ?? 'No pudimos guardar la preferencia.'); },
    });
  }
}
