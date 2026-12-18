import { describe, expect, it } from 'vitest';
import { historyFromMessages, mergeConsecutive, titleFrom } from '../conversation.service.js';
import { localDate, toZonedIso } from '../date.utils.js';
import { SKIP_SIGNATURE, toGeminiContents } from '../llm/gemini.provider.js';
import { cutoffFor, isRetentionOption } from '../retention.service.js';
import { selectSkill } from '../skills/skill-router.js';
import { SKILLS } from '../skills/skills.js';
import { rankCandidates } from '../tools/asset-lookup.service.js';

describe('Router de skills (CA-10)', () => {
  it.each([
    ['¿qué es un ETF?', 'consultas'],
    ['¿a cuánto está KO hoy?', 'consultas'],
    ['vendí 2 KO ayer', 'registro'],
    ['compré 10 NVDA a 180 USD ayer en XTB', 'registro'],
    ['registra un dividendo de KO de 3,20 USD', 'registro'],
    ['me pagaron 3,20 USD de dividendos de KO el 15/11', 'registro'],
    ['borra la compra de NVDA de ayer', 'registro'],
    ['la compra de NVDA de ayer fue a 175, no a 180', 'registro'],
    ['¿qué me recomiendas para diversificar?', 'recomendaciones'],
    ['¿estoy muy concentrado en tecnología?', 'recomendaciones'],
    ['¿qué acción me recomiendas comprar?', 'recomendaciones'],
    ['¿qué acción compro?', 'recomendaciones'],
    ['¿en qué invierto 1.000 USD?', 'recomendaciones'],
    ['¿cuáles ETF debería comprar para diversificar?', 'recomendaciones'],
  ])('"%s" → %s', (text, expected) => {
    expect(selectSkill({ text, hasImages: false })).toBe(expected);
  });

  it('una imagen sin texto va a registro', () => {
    expect(selectSkill({ text: '', hasImages: true })).toBe('registro');
  });

  it('una respuesta corta continúa la skill anterior', () => {
    expect(selectSkill({ text: 'la de XTB', hasImages: false, previousSkill: 'registro' })).toBe('registro');
    expect(selectSkill({ text: 'sí, por favor', hasImages: false, previousSkill: 'recomendaciones' })).toBe('recomendaciones');
  });

  it('S3 no tiene tools de escritura (D-10)', () => {
    expect(SKILLS.recomendaciones.tools.some((name) => name.startsWith('proponer_'))).toBe(false);
    expect(SKILLS.consultas.tools.some((name) => name.startsWith('proponer_'))).toBe(false);
    expect(SKILLS.registro.tools).toContain('proponer_operaciones');
  });
});

describe('Fechas en la zona del usuario', () => {
  it('YYYY-MM-DD se guarda a mediodía local (no cambia de día al pasar a UTC)', () => {
    expect(toZonedIso('2026-12-13', 'America/Bogota')).toBe('2026-12-13T17:00:00.000Z');
  });
  it('fecha y hora sin zona se interpretan en la zona del usuario', () => {
    expect(toZonedIso('2026-12-13T09:30', 'America/Bogota')).toBe('2026-12-13T14:30:00.000Z');
  });
  it('respeta una fecha con zona explícita y rechaza basura', () => {
    expect(toZonedIso('2026-12-13T09:30:00Z', 'America/Bogota')).toBe('2026-12-13T09:30:00.000Z');
    expect(toZonedIso('ayer', 'America/Bogota')).toBeNull();
  });
  it('fecha local de un instante', () => {
    expect(localDate(new Date('2026-12-14T03:00:00Z'), 'America/Bogota')).toBe('2026-12-13');
  });
});

describe('Homologación: ranking de candidatos de Twelve Data (RF-08)', () => {
  const results = [
    { symbol: 'AAPL', name: 'Apple Inc', exchange: 'BMV', micCode: null, country: 'Mexico', currency: 'MXN', instrumentType: 'Common Stock' },
    { symbol: 'AAPL', name: 'Apple Inc', exchange: 'NASDAQ', micCode: 'XNGS', country: 'United States', currency: 'USD', instrumentType: 'Common Stock' },
    { symbol: 'APC', name: 'Apple Inc', exchange: 'XETR', micCode: 'XETR', country: 'Germany', currency: 'EUR', instrumentType: 'Common Stock' },
  ];
  it('prioriza la bolsa principal y arma simboloProveedor', () => {
    const [top] = rankCandidates('AAPL', results);
    expect(top).toMatchObject({ ticker: 'AAPL', bolsa: 'NASDAQ', moneda: 'USD', simboloProveedor: 'AAPL:NASDAQ', tipoActivo: 'STOCK' });
  });
  it('respeta la pista de bolsa', () => {
    expect(rankCandidates('Apple', results, { bolsa: 'XETR' })[0]!.simboloProveedor).toBe('APC:XETR');
  });
});

describe('Historial para Gemini', () => {
  it('une turnos consecutivos del mismo rol y empieza por el usuario', () => {
    const merged = mergeConsecutive([
      { role: 'model', parts: [{ text: 'huérfano' }] },
      { role: 'user', parts: [{ text: 'a' }] },
      { role: 'user', parts: [{ text: 'b' }] },
      { role: 'model', parts: [{ text: 'c' }] },
    ]);
    expect(merged).toEqual([{ role: 'user', parts: [{ text: 'a' }, { text: 'b' }] }, { role: 'model', parts: [{ text: 'c' }] }]);
  });

  it('reconstruye mensajes, eventos e imágenes no almacenadas, y quita llamadas sin respuesta', () => {
    const history = historyFromMessages([
      { role: 'USER', content: 'mira esto', imageCount: 1, llmContents: null },
      { role: 'ASSISTANT', content: 'ok', imageCount: 0, llmContents: [{ role: 'model', parts: [{ functionCall: { name: 'buscar_activo', args: {} } }] }] as never },
      { role: 'EVENT', content: 'Confirmaste la propuesta', imageCount: 0, llmContents: null },
    ]);
    expect(history[0]!.parts[0]!.text).toContain('adjuntó 1 imagen');
    expect(history.some((content) => content.parts.some((part) => part.functionCall))).toBe(false);
    expect(JSON.stringify(history)).toContain('[Evento de la aplicación');
  });

  it('marca con SKIP_SIGNATURE las llamadas de otro modelo y conserva las del mismo', () => {
    const history = [
      { role: 'user' as const, parts: [{ text: 'hola' }] },
      { role: 'model' as const, model: 'modelo-a', parts: [{ functionCall: { name: 'x', args: {} }, thoughtSignature: 'firma-a' }, { text: '', thoughtSignature: 'firma-b' }] },
    ];
    const same = toGeminiContents(history, 'modelo-a', 'modelo-a');
    expect(same[1]!.parts![0]!.thoughtSignature).toBe('firma-a');
    const other = toGeminiContents(history, 'modelo-b', 'modelo-a');
    expect(other[1]!.parts![0]!.thoughtSignature).toBe(SKIP_SIGNATURE);
    expect(other[1]!.parts![1]!.thoughtSignature).toBeUndefined();
  });

  it('títulos de conversación', () => {
    expect(titleFrom('', true)).toBe('Imagen analizada');
    expect(titleFrom('a'.repeat(80), false).length).toBeLessThanOrEqual(60);
  });
});

describe('Retención (D-05)', () => {
  it('solo acepta 30, 90, 365 o nunca', () => {
    expect([30, 90, 365, null].every(isRetentionOption)).toBe(true);
    expect(isRetentionOption(7)).toBe(false);
    expect(isRetentionOption(undefined)).toBe(false);
  });
  it('calcula la fecha de corte', () => {
    expect(cutoffFor(30, new Date('2026-12-31T00:00:00Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});
