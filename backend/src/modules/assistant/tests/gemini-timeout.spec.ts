import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiLlmProvider, type GeminiClient } from '../llm/gemini.provider.js';
import type { LlmStreamEvent, LlmTurnRequest } from '../llm/llm.types.js';

type Behavior = 'ok' | 'busy' | 'hang-connect' | 'hang-first-chunk' | 'hang-middle';
const chunk = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }] });
const never = (signal?: AbortSignal) => new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));

function setup(behaviors: Record<string, Behavior>) {
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  const client = { models: { generateContentStream: async (params: { model: string; config?: { abortSignal?: AbortSignal } }) => {
    calls.push(params.model);
    const signal = params.config!.abortSignal!;
    signals.push(signal);
    const behavior = behaviors[params.model];
    if (behavior === 'busy') throw Object.assign(new Error('UNAVAILABLE'), { status: 503 });
    if (behavior === 'hang-connect') await never(signal);
    return (async function* () {
      if (behavior === 'hang-first-chunk') await never(signal);
      yield chunk(`hola desde ${params.model}`);
      if (behavior === 'hang-middle') await never(signal);
      yield chunk('.');
    })();
  } } } as unknown as GeminiClient;
  return { provider: new GeminiLlmProvider('key', 'lento', ['respaldo'], [], 12_000, client, 45_000), calls, signals };
}

const request = (signal?: AbortSignal) => ({ systemInstruction: '', history: [], tools: [], signal }) as unknown as LlmTurnRequest;
async function collect(provider: GeminiLlmProvider, signal?: AbortSignal) {
  const events: LlmStreamEvent[] = [];
  for await (const event of provider.streamTurn(request(signal))) events.push(event);
  return events;
}

describe('Gemini lento (SPEC-004)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => undefined); vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it.each(['hang-connect', 'hang-first-chunk'] as const)('pasa al modelo de respaldo si el principal no empieza (%s)', async (behavior) => {
    const { provider, calls, signals } = setup({ lento: behavior, respaldo: 'ok' });
    const result = collect(provider);
    await vi.advanceTimersByTimeAsync(12_000);
    const events = await result;
    expect(calls).toEqual(['lento', 'respaldo']);
    expect(signals[0]!.aborted).toBe(true);
    expect(events.filter((event) => event.type === 'text').map((event) => event.text).join('')).toBe('hola desde respaldo.');
    expect(events.at(-1)).toMatchObject({ type: 'done', model: 'respaldo' });
  });

  it('evita el modelo lento durante unos minutos y luego lo vuelve a intentar', async () => {
    const { provider, calls } = setup({ lento: 'hang-first-chunk', respaldo: 'ok' });
    const first = collect(provider);
    await vi.advanceTimersByTimeAsync(12_000);
    await first;
    await collect(provider);
    expect(calls).toEqual(['lento', 'respaldo', 'respaldo']);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const later = collect(provider);
    await vi.advanceTimersByTimeAsync(12_000);
    await later;
    expect(calls.slice(3)).toEqual(['lento', 'respaldo']);
  });

  it('también evita un modelo saturado (503)', async () => {
    const { provider, calls } = setup({ lento: 'busy', respaldo: 'ok' });
    await collect(provider);
    await collect(provider);
    expect(calls).toEqual(['lento', 'respaldo', 'respaldo']);
  });

  it('no cambia nada si el principal responde', async () => {
    const { provider, calls } = setup({ lento: 'ok', respaldo: 'ok' });
    expect((await collect(provider)).at(-1)).toMatchObject({ model: 'lento' });
    expect(calls).toEqual(['lento']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('avisa si ningún modelo responde, antes del corte de 120 s de Vercel', async () => {
    const { provider } = setup({ lento: 'hang-first-chunk', respaldo: 'hang-first-chunk' });
    const result = expect(collect(provider)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', message: expect.stringContaining('tardando') });
    await vi.advanceTimersByTimeAsync(57_000);
    await result;
  });

  it('avisa si la respuesta se queda a medias', async () => {
    const { provider } = setup({ lento: 'hang-middle', respaldo: 'ok' });
    const result = expect(collect(provider)).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    await vi.advanceTimersByTimeAsync(45_000);
    await result;
  });

  it('el botón Detener no activa el modelo de respaldo', async () => {
    const { provider, calls } = setup({ lento: 'hang-first-chunk', respaldo: 'ok' });
    const controller = new AbortController();
    const result = expect(collect(provider, controller.signal)).rejects.toMatchObject({ code: 'ABORTED' });
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await result;
    expect(calls).toEqual(['lento']);
  });
});
