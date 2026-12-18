import { Component, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { AuthService } from '../core/auth.service';
import { NotificationsStore } from '../core/settings.service';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, DatePipe],
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.scss',
})
export class AppShell {
  readonly auth = inject(AuthService);
  /** SPEC-003 RF-06: contador de notificaciones no leídas. */
  readonly notifications = inject(NotificationsStore);
  private readonly router = inject(Router);
  readonly menuOpen = signal(false);
  readonly today = new Date();
  readonly currentTitle = signal('Resumen');
  readonly nav: Array<{ path: string; icon: string; label: string; tooltip?: string }> = [
    { path: '/app/dashboard', icon: 'bi bi-grid-1x2', label: 'Resumen' },
    { path: '/app/portafolios', icon: 'bi bi-pie-chart', label: 'Inversiones' },
    { path: '/app/cuentas', icon: 'bi bi-wallet2', label: 'Cuentas' },
    { path: '/app/operaciones', icon: 'bi bi-arrow-down-up', label: 'Movimientos' },
    { path: '/app/importaciones', icon: 'bi bi-cloud-arrow-down', label: 'Importaciones' },
    { path: '/app/bitacora', icon: 'bi bi-bar-chart-line', label: 'Análisis' },
    // SPEC-002 RF-01 / D-16: etiqueta corta en el menú y nombre completo como título y texto emergente.
    { path: '/app/asistente', icon: 'bi bi-stars', label: 'Registro con IA', tooltip: 'Registro de inversiones - automatizado con IA' },
  ];
  constructor() {
    const titles: Record<string, string> = { dashboard: 'Resumen', portafolios: 'Inversiones', cuentas: 'Cuentas', operaciones: 'Movimientos', importaciones: 'Importaciones', bitacora: 'Análisis', configuracion: 'Configuración', asistente: 'Registro de inversiones - automatizado con IA' };
    this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd)).subscribe((event) => {
      const segment = event.urlAfterRedirects.split('?')[0].split('/').filter(Boolean).at(-1) ?? 'dashboard';
      this.currentTitle.set(titles[segment] ?? 'Mi Portafolio');
      this.notifications.refresh();
    });
    this.notifications.start();
  }
  reload() { location.reload(); }
}
