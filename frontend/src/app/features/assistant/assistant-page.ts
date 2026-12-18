import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, ElementRef, inject, OnDestroy, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { MarketDataStore } from '../market-data/state/market-data.store';
import { AssistantService } from './assistant.service';
import { MarkdownPipe } from './markdown.pipe';
import { ProposalCard } from './proposal-card/proposal-card';
import { SKILL_LABELS, type AssistantStatus, type ChatImage, type ChatMessage, type ConversationDetail, type ConversationSummary, type Proposal, type ProposalResolution, type SkillId, type StreamEvent } from './assistant.models';

const SUGGESTIONS = [
  { icon: 'bi bi-journal-plus', label: 'Registrar una compra', text: 'Compré 10 acciones de NVDA a 180 USD ayer en mi cuenta XTB' },
  { icon: 'bi bi-cash-coin', label: 'Registrar un dividendo', text: 'Me pagaron 3,20 USD de dividendos de KO el 15/11 con 0,48 de retención' },
  { icon: 'bi bi-graph-up-arrow', label: '¿Cómo va mi portafolio?', text: '¿Cómo va mi portafolio? Dame un resumen.' },
  { icon: 'bi bi-pie-chart', label: 'Analizar diversificación', text: '¿Estoy muy concentrado? Analiza la diversificación de mi portafolio.' },
  { icon: 'bi bi-lightbulb', label: 'Pedir una recomendación', text: '¿Qué me recomiendas comprar o vender para mejorar mi portafolio?' },
];

/**
 * "Registro de inversiones - automatizado con IA" (SPEC-002 RF-01 a RF-05, RF-14).
 * Chat a pantalla completa estilo Claude/ChatGPT conectado a Gemini a través del backend.
 */
@Component({
  selector: 'app-assistant-page',
  imports: [DatePipe, NgTemplateOutlet, RouterLink, MarkdownPipe, ProposalCard],
  templateUrl: './assistant-page.html',
  styleUrl: './assistant-page.scss',
})
export class AssistantPage implements OnDestroy {
  private readonly api = inject(AssistantService);
  private readonly auth = inject(AuthService);
  private readonly market = inject(MarketDataStore);
  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');
  private controller?: AbortController;

  readonly suggestions = SUGGESTIONS;
  readonly skills = SKILL_LABELS;
  readonly status = signal<AssistantStatus | null>(null);
  readonly statusError = signal('');
  readonly conversations = signal<ConversationSummary[]>([]);
  readonly activeId = signal<string | null>(null);
  readonly messages = signal<ChatMessage[]>([]);
  readonly proposals = signal<Record<string, Proposal>>({});
  readonly draft = signal('');
  readonly images = signal<ChatImage[]>([]);
  readonly streaming = signal(false);
  readonly loadingConversation = signal(false);
  readonly error = signal('');
  readonly dragging = signal(false);
  readonly listOpen = signal(false);
  readonly renamingId = signal<string | null>(null);

  readonly firstName = computed(() => (this.auth.user()?.profile?.fullName ?? '').split(' ')[0] || '');
  readonly greeting = computed(() => {
    const hour = new Date().getHours();
    return hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches';
  });
  readonly canSend = computed(() => !this.streaming() && (this.draft().trim().length > 0 || this.images().length > 0) && this.status()?.configured !== false);
  readonly usageText = computed(() => {
    const status = this.status();
    return status ? `${status.usage.messages}/${status.limits.messages} mensajes · ${status.usage.images}/${status.limits.images} imágenes hoy` : '';
  });
  readonly modelLabel = computed(() => this.status()?.model.replace(/^gemini-/, 'Gemini ').replace(/-/g, ' ') ?? 'Gemini');

  constructor() {
    this.loadStatus();
    this.loadConversations();
    if (!this.auth.user()) this.auth.loadMe().subscribe();
  }

  ngOnDestroy() {
    this.controller?.abort();
    this.images().forEach((image) => URL.revokeObjectURL(image.previewUrl));
  }

  // ───────── Conversaciones ─────────

  loadStatus() {
    this.api.status().subscribe({ next: ({ data }) => this.status.set(data), error: () => this.statusError.set('No pudimos consultar el estado del asistente.') });
  }

  loadConversations() {
    this.api.conversations().subscribe({ next: ({ data }) => this.conversations.set(data) });
  }

  newConversation() {
    if (this.streaming()) this.stop();
    this.activeId.set(null);
    this.messages.set([]);
    this.proposals.set({});
    this.error.set('');
    this.listOpen.set(false);
    queueMicrotask(() => this.composer()?.nativeElement.focus());
  }

  open(id: string) {
    if (this.streaming() || id === this.activeId()) { this.listOpen.set(false); return; }
    this.activeId.set(id);
    this.loadingConversation.set(true);
    this.error.set('');
    this.listOpen.set(false);
    this.api.conversation(id).subscribe({
      next: ({ data }) => { this.applyDetail(data); this.loadingConversation.set(false); this.scrollToEnd(); },
      error: () => { this.loadingConversation.set(false); this.error.set('No pudimos abrir la conversación.'); },
    });
  }

  startRename(id: string, event: Event) { event.stopPropagation(); this.renamingId.set(id); }

  rename(item: ConversationSummary, value: string) {
    this.renamingId.set(null);
    const title = value.trim();
    if (!title || title === item.title) return;
    this.api.rename(item.id, title).subscribe({ next: () => this.conversations.update((list) => list.map((conversation) => conversation.id === item.id ? { ...conversation, title } : conversation)) });
  }

  remove(item: ConversationSummary, event: Event) {
    event.stopPropagation();
    if (!confirm(`¿Eliminar la conversación "${item.title}"? Las operaciones que hayas confirmado NO se borran.`)) return;
    this.api.remove(item.id).subscribe({
      next: () => {
        this.conversations.update((list) => list.filter((conversation) => conversation.id !== item.id));
        if (this.activeId() === item.id) this.newConversation();
      },
    });
  }

  private applyDetail(detail: ConversationDetail) {
    this.proposals.set(Object.fromEntries(detail.proposals.map((proposal) => [proposal.id, proposal])));
    this.messages.set(detail.messages.map((message) => ({
      id: message.id, role: message.role, content: message.content, skill: message.skill,
      skillLabel: message.skill ? SKILL_LABELS[message.skill]?.label : undefined,
      tools: (message.toolEvents ?? []).filter((tool) => tool.name !== 'cambiar_skill'),
      proposalIds: (message.toolEvents ?? []).flatMap((tool) => tool.proposalId ? [tool.proposalId] : []),
      imageCount: message.imageCount, createdAt: message.createdAt,
    })));
  }

  // ───────── Envío y streaming ─────────

  useSuggestion(text: string) {
    this.draft.set(text);
    queueMicrotask(() => { const element = this.composer()?.nativeElement; if (element) { element.focus(); this.autosize(element); } });
  }

  onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.send();
    }
  }

  autosize(element: HTMLTextAreaElement) {
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 220)}px`;
  }

  async send() {
    if (!this.canSend()) return;
    const text = this.draft().trim();
    const images = this.images();
    this.error.set('');
    this.draft.set('');
    this.images.set([]);
    const element = this.composer()?.nativeElement;
    if (element) element.style.height = 'auto';

    const now = new Date().toISOString();
    const userMessage: ChatMessage = { id: `local-user-${Date.now()}`, role: 'USER', content: text, skill: null, tools: [], proposalIds: [], imageCount: images.length, previews: images.map((image) => image.previewUrl), createdAt: now };
    const reply: ChatMessage = { id: `local-reply-${Date.now()}`, role: 'ASSISTANT', content: '', skill: null, tools: [], proposalIds: [], imageCount: 0, streaming: true, createdAt: now };
    this.messages.update((list) => [...list, userMessage, reply]);
    this.streaming.set(true);
    this.scrollToEnd(true);

    this.controller = new AbortController();
    try {
      await this.api.stream({ conversationId: this.activeId() ?? undefined, text, images: images.map(({ mimeType, data }) => ({ mimeType, data })) }, (event) => this.handle(event, reply.id), this.controller.signal);
    } catch (error) {
      if (!this.controller.signal.aborted) {
        const message = error instanceof Error ? error.message : 'No pudimos enviar el mensaje.';
        this.patch(reply.id, (item) => ({ ...item, error: message }));
      } else {
        this.patch(reply.id, (item) => ({ ...item, content: `${item.content}${item.content ? '\n\n' : ''}_(Respuesta detenida)_` }));
      }
    } finally {
      this.patch(reply.id, (item) => ({ ...item, streaming: false, tools: item.tools.map((tool) => ({ ...tool, running: false })) }));
      this.streaming.set(false);
      this.controller = undefined;
      this.loadStatus();
      this.loadConversations();
    }
  }

  stop() { this.controller?.abort(); }

  private handle(event: StreamEvent, replyId: string) {
    switch (event.event) {
      case 'conversation':
        this.activeId.set(event.data.id);
        if (event.data.isNew) this.conversations.update((list) => [{ id: event.data.id, title: event.data.title, lastActivityAt: new Date().toISOString(), createdAt: new Date().toISOString() }, ...list]);
        break;
      case 'skill':
        this.patch(replyId, (item) => ({ ...item, skill: event.data.skill as SkillId, skillLabel: event.data.label }));
        break;
      case 'tool':
        if (event.data.name === 'cambiar_skill') break;
        this.patch(replyId, (item) => event.data.status === 'start'
          ? { ...item, tools: [...item.tools, { name: event.data.name, label: event.data.label, ok: true, running: true }] }
          : { ...item, tools: item.tools.map((tool, index, list) => tool.name === event.data.name && tool.running && list.findIndex((other) => other.name === tool.name && other.running) === index ? { ...tool, running: false, ok: event.data.ok ?? true } : tool) });
        break;
      case 'delta':
        this.patch(replyId, (item) => ({ ...item, content: item.content + event.data.text }));
        this.scrollToEnd();
        break;
      case 'proposal':
        this.proposals.update((map) => ({ ...map, [event.data.id]: event.data }));
        this.patch(replyId, (item) => ({ ...item, proposalIds: [...item.proposalIds, event.data.id] }));
        this.scrollToEnd();
        break;
      case 'error':
        this.patch(replyId, (item) => ({ ...item, error: event.data.message }));
        break;
      case 'done':
        this.patch(replyId, (item) => ({ ...item, streaming: false }));
        break;
    }
  }

  private patch(id: string, update: (message: ChatMessage) => ChatMessage) {
    this.messages.update((list) => list.map((item) => item.id === id ? update(item) : item));
  }

  onResolved(resolution: ProposalResolution) {
    this.proposals.update((map) => ({ ...map, [resolution.proposal.id]: resolution.proposal }));
    this.messages.update((list) => [...list, { id: resolution.event.id, role: 'EVENT', content: resolution.event.content, skill: null, tools: [], proposalIds: [], imageCount: 0, createdAt: resolution.event.createdAt }]);
    if (resolution.proposal.status === 'CONFIRMED') this.market.refresh();
    this.scrollToEnd();
  }

  // ───────── Imágenes (RF-05) ─────────

  pickImages() { this.fileInput()?.nativeElement.click(); }

  onFiles(event: Event) {
    const input = event.target as HTMLInputElement;
    void this.addFiles(Array.from(input.files ?? []));
    input.value = '';
  }

  onPaste(event: ClipboardEvent) {
    const files = Array.from(event.clipboardData?.items ?? []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => Boolean(file));
    if (files.length) { event.preventDefault(); void this.addFiles(files); }
  }

  onDragOver(event: DragEvent) { if (event.dataTransfer?.types.includes('Files')) { event.preventDefault(); this.dragging.set(true); } }
  onDragLeave(event: DragEvent) { if (event.currentTarget === event.target) this.dragging.set(false); }
  onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    void this.addFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  removeImage(index: number) {
    this.images.update((list) => { URL.revokeObjectURL(list[index]!.previewUrl); return list.filter((_, i) => i !== index); });
  }

  private async addFiles(files: File[]) {
    const limits = this.status()?.images ?? { maxPerMessage: 4, maxBytes: 5 * 1024 * 1024, types: ['image/png', 'image/jpeg', 'image/webp'] };
    const accepted: ChatImage[] = [];
    for (const file of files) {
      if (!limits.types.includes(file.type)) { this.error.set('Solo puedes adjuntar imágenes PNG, JPG o WebP.'); continue; }
      if (file.size > limits.maxBytes) { this.error.set(`"${file.name}" supera los 5 MB.`); continue; }
      if (this.images().length + accepted.length >= limits.maxPerMessage) { this.error.set(`Máximo ${limits.maxPerMessage} imágenes por mensaje.`); break; }
      accepted.push({ mimeType: file.type, data: await this.toBase64(file), previewUrl: URL.createObjectURL(file), name: file.name, size: file.size });
    }
    if (accepted.length) this.images.update((list) => [...list, ...accepted]);
  }

  private toBase64(file: File) {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  // ───────── Utilidades de vista ─────────

  private scrollToEnd(force = false) {
    queueMicrotask(() => requestAnimationFrame(() => {
      const element = this.scroller()?.nativeElement;
      if (!element) return;
      const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 160;
      if (force || nearBottom) element.scrollTo({ top: element.scrollHeight, behavior: force ? 'smooth' : 'auto' });
    }));
  }

  trackMessage(_: number, message: ChatMessage) { return message.id; }
}
