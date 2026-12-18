import { Component, computed, inject, signal } from '@angular/core';
import { AuthService } from '../../../core/auth.service';
import { SettingsService } from '../../../core/settings.service';

/** SPEC-003 RF-02 y RF-03: cambio de contraseña y cierre de las demás sesiones. */
@Component({
  selector: 'app-security-settings',
  templateUrl: './security-settings.html',
  styleUrls: ['../settings-section.scss', './security-settings.scss'],
})
export class SecuritySettings {
  private readonly api = inject(SettingsService);
  readonly auth = inject(AuthService);
  readonly current = signal('');
  readonly next = signal('');
  readonly confirm = signal('');
  readonly show = signal(false);
  readonly saving = signal(false);
  readonly revoking = signal(false);
  readonly message = signal('');
  readonly error = signal('');

  readonly strength = computed(() => {
    const value = this.next();
    let score = 0;
    if (value.length >= 10) score++;
    if (value.length >= 14) score++;
    if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score++;
    if (/\d/.test(value)) score++;
    if (/[^A-Za-z0-9]/.test(value)) score++;
    return { score, label: ['Muy débil', 'Débil', 'Aceptable', 'Buena', 'Fuerte', 'Muy fuerte'][score] };
  });
  readonly problem = computed(() => {
    if (!this.next()) return '';
    if (this.next().length < 10) return 'Usa al menos 10 caracteres.';
    if (this.next() === this.current()) return 'La nueva contraseña debe ser distinta de la actual.';
    if (this.confirm() && this.confirm() !== this.next()) return 'La confirmación no coincide.';
    return '';
  });
  readonly canSave = computed(() => Boolean(this.current() && this.next() && this.confirm() === this.next() && !this.problem() && !this.saving()));

  save() {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    this.api.changePassword(this.current(), this.next()).subscribe({
      next: ({ data }) => {
        this.saving.set(false);
        this.current.set(''); this.next.set(''); this.confirm.set('');
        this.message.set(`${data.message}${data.revokedSessions ? ` (${data.revokedSessions} sesión(es) cerrada(s))` : ''}`);
      },
      error: (error) => { this.saving.set(false); this.error.set(error.error?.error?.message ?? error.error?.error?.details?.[0]?.message ?? 'No pudimos cambiar la contraseña.'); },
    });
  }

  revokeOthers() {
    if (!confirm('¿Cerrar la sesión en todos tus otros dispositivos? Este seguirá abierto.')) return;
    this.revoking.set(true);
    this.api.revokeOthers().subscribe({
      next: ({ data }) => { this.revoking.set(false); this.message.set(data.revoked ? `Cerramos ${data.revoked} sesión(es) en otros dispositivos.` : 'No había otras sesiones abiertas.'); },
      error: () => { this.revoking.set(false); this.error.set('No pudimos cerrar las otras sesiones.'); },
    });
  }
}
