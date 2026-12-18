import { DatePipe } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { NotificationsStore, SettingsService, type AppNotification } from '../../../core/settings.service';

/** SPEC-003 RF-05: bandeja de notificaciones. */
@Component({
  selector: 'app-notifications-settings',
  imports: [DatePipe],
  templateUrl: './notifications-settings.html',
  styleUrls: ['../settings-section.scss', './notifications-settings.scss'],
})
export class NotificationsSettings {
  private readonly api = inject(SettingsService);
  private readonly store = inject(NotificationsStore);
  private readonly router = inject(Router);
  readonly items = signal<AppNotification[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly unread = computed(() => this.items().filter((item) => !item.readAt).length);

  constructor() { this.load(); }

  load() {
    this.loading.set(true);
    this.api.notifications().subscribe({
      next: ({ data }) => { this.items.set(data); this.loading.set(false); this.store.set(data.filter((item) => !item.readAt).length); },
      error: () => { this.loading.set(false); this.error.set('No pudimos cargar tus notificaciones.'); },
    });
  }

  icon(type: AppNotification['type']) {
    return { INFO: 'bi bi-info-circle', SUCCESS: 'bi bi-check2-circle', WARNING: 'bi bi-exclamation-triangle', ERROR: 'bi bi-x-octagon' }[type];
  }

  read(item: AppNotification) {
    if (item.readAt) return;
    this.api.markRead(item.id).subscribe({ next: ({ data }) => { this.store.set(data.unread); this.items.update((list) => list.map((n) => n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)); } });
  }

  open(item: AppNotification) {
    this.read(item);
    if (item.link) void this.router.navigateByUrl(item.link);
  }

  readAll() {
    this.api.markAllRead().subscribe({ next: ({ data }) => { this.store.set(data.unread); const now = new Date().toISOString(); this.items.update((list) => list.map((n) => n.readAt ? n : { ...n, readAt: now })); } });
  }

  remove(item: AppNotification, event: Event) {
    event.stopPropagation();
    this.api.removeNotification(item.id).subscribe({ next: ({ data }) => { this.store.set(data.unread); this.items.update((list) => list.filter((n) => n.id !== item.id)); } });
  }
}
