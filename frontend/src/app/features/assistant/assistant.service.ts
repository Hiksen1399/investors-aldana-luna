import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { environment } from '../../../environments/environment';
import type { AssistantStatus, ConversationDetail, ConversationSummary, ProposalEdit, ProposalResolution, StreamEvent } from './assistant.models';

/**
 * Cliente del asistente. El navegador solo habla con NUESTRO backend (con el JWT);
 * nunca con Google ni con la API key de Gemini (SPEC-002 RNF-01, CA-15).
 */
@Injectable({ providedIn: 'root' })
export class AssistantService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.apiUrl}/assistant`;

  status() { return this.http.get<{ data: AssistantStatus }>(`${this.base}/status`); }
  conversations() { return this.http.get<{ data: ConversationSummary[] }>(`${this.base}/conversations`); }
  conversation(id: string) { return this.http.get<{ data: ConversationDetail }>(`${this.base}/conversations/${id}`); }
  rename(id: string, title: string) { return this.http.patch<{ data: ConversationSummary }>(`${this.base}/conversations/${id}`, { title }); }
  remove(id: string) { return this.http.delete(`${this.base}/conversations/${id}`); }
  confirm(id: string, items: ProposalEdit[]) { return this.http.post<{ data: ProposalResolution }>(`${this.base}/proposals/${id}/confirm`, { items }); }
  discard(id: string) { return this.http.post<{ data: ProposalResolution }>(`${this.base}/proposals/${id}/discard`, {}); }
  settings() { return this.http.get<{ data: { retentionDays: number | null } }>(`${this.base}/settings`); }
  saveSettings(retentionDays: number | null) { return this.http.put<{ data: { retentionDays: number | null } }>(`${this.base}/settings`, { retentionDays }); }
  retentionPreview(days: number | null) { return this.http.get<{ data: { toDelete: number } }>(`${this.base}/settings/retention-preview`, { params: { days: days === null ? 'never' : String(days) } }); }

  /**
   * Envía un mensaje y procesa la respuesta en streaming (SSE sobre POST).
   * Si el token venció, lo refresca y reintenta una vez.
   */
  async stream(body: { conversationId?: string; text: string; images: Array<{ mimeType: string; data: string }> }, onEvent: (event: StreamEvent) => void, signal: AbortSignal): Promise<void> {
    let response = await this.post(body, signal);
    if (response.status === 401 && await firstValueFrom(this.auth.refresh())) response = await this.post(body, signal);
    if (!response.ok || !response.body) {
      let message = 'No pudimos enviar el mensaje.';
      try { message = (await response.json())?.error?.message ?? message; } catch { /* respuesta sin JSON */ }
      throw new Error(message);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let index: number;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const name = /^event: (.+)$/m.exec(raw)?.[1];
        const data = /^data: (.+)$/m.exec(raw)?.[1];
        if (!name || !data) continue;
        try { onEvent({ event: name, data: JSON.parse(data) } as StreamEvent); } catch { /* evento malformado */ }
      }
    }
  }

  private post(body: unknown, signal: AbortSignal) {
    const token = this.auth.token();
    return fetch(`${this.base}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal,
    });
  }
}
