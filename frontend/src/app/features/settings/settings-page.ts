import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { NotificationsStore } from '../../core/settings.service';
import { AssistantSettings } from './assistant-settings/assistant-settings';
import { IntegrationsSettings } from './integrations-settings/integrations-settings';
import { NotificationsSettings } from './notifications-settings/notifications-settings';
import { SecuritySettings } from './security-settings/security-settings';
import { SessionsSettings } from './sessions-settings/sessions-settings';

type Section = 'perfil' | 'seguridad' | 'sesiones' | 'notificaciones' | 'integraciones' | 'asistente';
const SECTIONS: Section[] = ['perfil', 'seguridad', 'sesiones', 'notificaciones', 'integraciones', 'asistente'];

/** Configuración (SPEC-003 RF-01): cada opción abre su sección; `?seccion=` la abre directamente. */
@Component({
  selector: 'app-settings-page',
  imports: [AssistantSettings, SecuritySettings, SessionsSettings, NotificationsSettings, IntegrationsSettings],
  templateUrl: './settings-page.html',
  styleUrl: './settings-page.scss',
})
export class SettingsPage {
  readonly auth = inject(AuthService);
  readonly notifications = inject(NotificationsStore);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly menu: Array<{ id: Section; icon: string; label: string }> = [
    { id: 'perfil', icon: 'bi bi-person', label: 'Perfil' },
    { id: 'seguridad', icon: 'bi bi-shield-lock', label: 'Seguridad' },
    { id: 'sesiones', icon: 'bi bi-display', label: 'Sesiones activas' },
    { id: 'notificaciones', icon: 'bi bi-bell', label: 'Notificaciones' },
    { id: 'integraciones', icon: 'bi bi-plug', label: 'Integraciones' },
    { id: 'asistente', icon: 'bi bi-stars', label: 'Asistente IA' },
  ];
  readonly section = signal<Section>('perfil');

  constructor() {
    // Responde también a cambios de ?seccion= estando ya en la página (por ejemplo, desde la campana).
    this.route.queryParamMap.subscribe((params) => {
      const value = params.get('seccion') as Section | null;
      this.section.set(value && SECTIONS.includes(value) ? value : 'perfil');
    });
  }

  go(section: Section) {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { seccion: section === 'perfil' ? null : section }, queryParamsHandling: 'merge', replaceUrl: true });
  }
}
