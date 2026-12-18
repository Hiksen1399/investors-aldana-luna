import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';

/** SPEC-003: seguridad, sesiones y notificaciones. */

export interface UserSession {
  id: string; ipAddress: string | null; userAgent: string | null; lastUsedAt: string; expiresAt: string; createdAt: string;
  device: string; browser: string; os: string; current: boolean;
}

export interface AppNotification {
  id: string; type: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR'; title: string; message: string; link: string | null; readAt: string | null; createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiUrl;
  /** La cookie de refresco (ruta /api/auth) identifica la sesión actual: estas llamadas la envían. */
  private readonly withCookie = { withCredentials: true };

  sessions() { return this.http.get<{ data: UserSession[] }>(`${this.base}/auth/sessions`, this.withCookie); }
  revokeSession(id: string) { return this.http.delete(`${this.base}/auth/sessions/${id}`, this.withCookie); }
  revokeOthers() { return this.http.post<{ data: { revoked: number } }>(`${this.base}/auth/sessions/revoke-others`, {}, this.withCookie); }
  changePassword(currentPassword: string, newPassword: string) {
    return this.http.post<{ data: { message: string; revokedSessions: number } }>(`${this.base}/auth/change-password`, { currentPassword, newPassword }, this.withCookie);
  }

  notifications() { return this.http.get<{ data: AppNotification[] }>(`${this.base}/notifications`); }
  unreadCount() { return this.http.get<{ data: { unread: number } }>(`${this.base}/notifications/unread-count`); }
  markRead(id: string) { return this.http.post<{ data: { unread: number } }>(`${this.base}/notifications/${id}/read`, {}); }
  markAllRead() { return this.http.post<{ data: { unread: number } }>(`${this.base}/notifications/read-all`, {}); }
  removeNotification(id: string) { return this.http.delete<{ data: { unread: number } }>(`${this.base}/notifications/${id}`); }
}

/** Contador de no leídas compartido entre la campana del encabezado y la bandeja (SPEC-003 RF-06). */
@Injectable({ providedIn: 'root' })
export class NotificationsStore {
  private readonly api = inject(SettingsService);
  readonly unread = signal(0);
  private timer?: ReturnType<typeof setInterval>;

  start() {
    this.refresh();
    this.timer ??= setInterval(() => this.refresh(), 60_000);
  }

  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }

  refresh() { this.api.unreadCount().subscribe({ next: ({ data }) => this.unread.set(data.unread), error: () => undefined }); }
  set(value: number) { this.unread.set(value); }
}
