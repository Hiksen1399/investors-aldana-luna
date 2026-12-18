import { describe, expect, it, vi } from 'vitest';
import { AssistantOrchestrator, type ChatEvent, type OrchestratorDeps } from '../assistant.orchestrator.js';
import type { LlmContent, LlmProvider, LlmStreamEvent, LlmTurnRequest } from '../llm/llm.types.js';
import { DISCLAIMER } from '../skills/skills.js';
import { ToolRegistry } from '../tools/tool-registry.js';
import type { AssistantTool } from '../tools/tool.types.js';

/** LLM simulado: cada turno devuelve el guion indicado. Ninguna prueba consume tokens (RNF-09). */
function fakeLlm(script: Array<(request: LlmTurnRequest) => LlmStreamEvent[]>): LlmProvider & { requests: LlmTurnRequest[] } {
  const requests: LlmTurnRequest[] = [];
  return {
    name: 'fake', model: 'fake-model', requests,
    isConfigured: () => true,
    async *streamTurn(request) {
      requests.push(structuredClone({ ...request, signal: undefined }));
      const step = script[requests.length - 1];
      if (!step) throw new Error('El guion no tiene más turnos');
      for (const event of step(request)) yield event;
    },
  };
}

const say = (text: string): LlmStreamEvent[] => [{ type: 'text', text }, { type: 'usage', totalTokens: 100 }, { type: 'done', model: 'fake-model', content: { role: 'model', parts: [{ text }] } }];
const call = (name: string, args: Record<string, unknown>): LlmStreamEvent[] => [
  { type: 'functionCall', call: { id: `id-${name}`, name, args } },
  { type: 'usage', totalTokens: 50 },
  { type: 'done', model: 'fake-model', content: { role: 'model', parts: [{ functionCall: { id: `id-${name}`, name, args }, thoughtSignature: 'sig' }] } },
];

function setup(llm: LlmProvider, tools?: AssistantTool[]) {
  const saved: Array<{ content: string; skill: string; llmContents: LlmContent[]; toolEvents: unknown[] }> = [];
  const audits: string[] = [];
  const deps: OrchestratorDeps = {
    llm,
    tools: tools ? new ToolRegistry(tools) : new ToolRegistry(),
    conversations: {
      require: vi.fn().mockResolvedValue({ id: 'conv-1', title: 'T' }),
      create: vi.fn().mockResolvedValue({ id: 'conv-1', title: 'T' }),
      lastSkill: vi.fn().mockResolvedValue(null),
      history: vi.fn().mockResolvedValue([]),
      addUserMessage: vi.fn().mockResolvedValue({ id: 'm-user' }),
      addAssistantMessage: vi.fn(async (_id: string, input) => { saved.push(input as never); return { id: 'm-assistant' } as never; }),
    } as never,
    usage: { assertAvailable: vi.fn(), record: vi.fn() } as never,
    loadPrompt: vi.fn().mockResolvedValue({ userName: 'Laura', timeZone: 'America/Bogota', baseCurrency: 'USD', now: new Date('2026-12-14T15:00:00Z'), accounts: [] }),
    audit: vi.fn(async (_u, action) => { audits.push(action); }),
    maxIterations: 4,
  };
  const orchestrator = new AssistantOrchestrator(deps);
  const events: ChatEvent[] = [];
  const run = async (text: string, images: Array<{ mimeType: string; data: string }> = []) => {
    const prepared = await orchestrator.prepare('user-1', { text, images });
    await orchestrator.run(prepared, (event) => events.push(event), new AbortController().signal);
  };
  return { deps, run, events, saved, audits };
}

describe('Orquestador del asistente', () => {
  it('responde texto con la skill elegida por el router y guarda el turno', async () => {
    const llm = fakeLlm([() => say('Un ETF es un fondo cotizado.')]);
    const { run, events, saved } = setup(llm);
    await run('¿qué es un ETF?');
    expect(events.find((event) => event.event === 'skill')?.data).toMatchObject({ skill: 'consultas' });
    expect(saved[0]).toMatchObject({ content: 'Un ETF es un fondo cotizado.', skill: 'consultas' });
    expect(events.at(-1)?.event).toBe('done');
  });

  it('ejecuta tools con el userId de la sesión, nunca con el del LLM (RF-07, CA-12)', async () => {
    const handler = vi.fn().mockResolvedValue({ data: { ok: true } });
    const tool: AssistantTool = { name: 'listar_portafolios', label: 'Consultando…', description: 'd', inputSchema: { type: 'object' }, handler };
    const llm = fakeLlm([() => call('listar_portafolios', { userId: 'usuario-ajeno' }), () => say('Tienes 1 portafolio.')]);
    const { run } = setup(llm, [tool]);
    await run('¿cuántos portafolios tengo?');
    expect(handler).toHaveBeenCalledWith({ userId: 'usuario-ajeno' }, expect.objectContaining({ userId: 'user-1', conversationId: 'conv-1' }));
    // La respuesta de la tool vuelve al modelo como functionResponse.
    expect(llm.requests[1]!.history.at(-1)!.parts[0]!.functionResponse).toMatchObject({ name: 'listar_portafolios', response: { ok: true } });
  });

  it('rechaza una tool de escritura fuera de la skill de registro (CA-11)', async () => {
    const handler = vi.fn();
    const tool: AssistantTool = { name: 'proponer_operaciones', label: 'P', description: 'd', inputSchema: { type: 'object' }, handler };
    const llm = fakeLlm([() => call('proponer_operaciones', { operaciones: [] }), () => say('Entendido.')]);
    const { run } = setup(llm, [tool]);
    await run('¿qué me recomiendas para diversificar?');
    expect(handler).not.toHaveBeenCalled();
    expect(llm.requests[1]!.history.at(-1)!.parts[0]!.functionResponse!.response).toHaveProperty('error');
  });

  it('cambiar_skill cambia las tools disponibles en el mismo turno', async () => {
    const llm = fakeLlm([() => call('cambiar_skill', { skill: 'registro' }), () => say('Listo, vamos a registrarla.')]);
    const { run, events } = setup(llm);
    await run('necesito ayuda con algo que hice en mi cuenta de XTB la semana pasada');
    expect(events.filter((event) => event.event === 'skill').map((event) => (event.data as { skill: string }).skill)).toEqual(['consultas', 'registro']);
    expect(llm.requests[1]!.tools.map((tool) => tool.name)).toContain('proponer_operaciones');
  });

  it('agrega el aviso de S3 si el modelo lo omite (RF-17)', async () => {
    const llm = fakeLlm([() => say('Tu portafolio está concentrado en NVDA.')]);
    const { run, saved } = setup(llm);
    await run('¿estoy muy concentrado?');
    expect(saved[0]!.content).toContain(DISCLAIMER);
  });

  it('emite la propuesta y la deja visible en el chat sin escribir nada', async () => {
    const proposal = { id: 'prop-1', conversationId: 'conv-1', kind: 'CREATE', status: 'PENDING', payload: { kind: 'CREATE', operaciones: [] }, result: null, createdAt: '', resolvedAt: null };
    const tool: AssistantTool = { name: 'proponer_operaciones', label: 'P', description: 'd', inputSchema: { type: 'object' }, handler: vi.fn().mockResolvedValue({ data: { propuestaId: 'prop-1' }, proposal }) };
    const llm = fakeLlm([() => call('proponer_operaciones', {}), () => say('Revisa la tarjeta y pulsa Confirmar.')]);
    const { run, events, saved } = setup(llm, [tool]);
    await run('compré 10 NVDA a 180 ayer en XTB');
    expect(events.find((event) => event.event === 'proposal')?.data).toMatchObject({ id: 'prop-1', status: 'PENDING' });
    expect(saved[0]!.toolEvents).toEqual([expect.objectContaining({ name: 'proponer_operaciones', proposalId: 'prop-1' })]);
  });

  it('corta en el máximo de iteraciones', async () => {
    const tool: AssistantTool = { name: 'listar_cuentas', label: 'C', description: 'd', inputSchema: { type: 'object' }, handler: vi.fn().mockResolvedValue({ data: {} }) };
    const llm = fakeLlm(Array.from({ length: 4 }, () => () => call('listar_cuentas', {})));
    const { run, saved } = setup(llm, [tool]);
    await run('lista mis cuentas una y otra vez');
    expect(llm.requests).toHaveLength(4);
    expect(saved[0]!.content).toContain('máximo de pasos');
  });

  it('valida imágenes y rechaza tipos no permitidos (RF-05)', async () => {
    const { run } = setup(fakeLlm([]));
    await expect(run('mira', [{ mimeType: 'application/pdf', data: 'AAAA' }])).rejects.toThrow();
  });

  it('sin GEMINI_API_KEY responde "no configurado" (CA-16)', async () => {
    const llm = { ...fakeLlm([]), isConfigured: () => false };
    const { deps } = setup(llm);
    await expect(new AssistantOrchestrator(deps).prepare('user-1', { text: 'hola' })).rejects.toMatchObject({ statusCode: 503, code: 'ASSISTANT_NOT_CONFIGURED' });
  });
});
