import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { SettingsService, type UserSession } from '../../../core/settings.service';

/** SPEC-003 RF-04: sesiones activas con la actual marcada. */
@Component({
  selector: 'app-sessions-settings',
  imports: [DatePipe],
  templateUrl: './sessions-settings.html',
  styleUrls: ['../settings-section.scss', './sessions-settings.scss'],
})
export class SessionsSettings {
  private readonly api = inject(SettingsService);
  readonly sessions = signal<UserSession[]>([]);
  readonly loading = signal(true);
  readonly busy = signal<string | null>(null);
  readonly error = signal('');
  readonly message = signal('');
  readonly others = computed(() => this.sessions().filter((session) => !session.current).length);

  constructor() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.sessions().subscribe({
      next: ({ data }) => { this.sessions.set(data); this.loading.set(false); },
      error: () => { this.loading.set(false); this.error.set('No pudimos cargar tus sesiones.'); },
    });
  }

  icon(session: UserSession) {
    if (session.device.startsWith('Móvil')) return 'bi bi-phone';
    if (session.device === 'Cliente de API') return 'bi bi-terminal';
    return 'bi bi-laptop';
  }

  revoke(session: UserSession) {
    if (!confirm(`¿Cerrar la sesión de ${session.browser} en ${session.os}?`)) return;
    this.busy.set(session.id);
    this.api.revokeSession(session.id).subscribe({
      next: () => { this.busy.set(null); this.message.set('Sesión cerrada.'); this.sessions.update((list) => list.filter((item) => item.id !== session.id)); },
      error: () => { this.busy.set(null); this.error.set('No pudimos cerrar esa sesión.'); },
    });
  }

  revokeOthers() {
    if (!confirm('¿Cerrar todas las demás sesiones? Este dispositivo seguirá abierto.')) return;
    this.busy.set('others');
    this.api.revokeOthers().subscribe({
      next: ({ data }) => { this.busy.set(null); this.message.set(`Cerramos ${data.revoked} sesión(es).`); this.load(); },
      error: () => { this.busy.set(null); this.error.set('No pudimos cerrar las otras sesiones.'); },
    });
  }
}
