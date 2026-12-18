import { z } from 'zod';
import { HttpError } from '../../../shared/errors/http-error.js';
import type { LlmToolDeclaration } from '../llm/llm.types.js';
import { SKILLS, type SkillDefinition, type SkillId } from '../skills/skills.js';
import { proposalTools } from './proposal.tools.js';
import { readTools } from './read.tools.js';
import { ToolInputError, type AssistantTool, type ToolContext, type ToolResult } from './tool.types.js';

/** Tool especial: el modelo corrige la skill elegida por el router (RF-06). La ejecuta el orquestador. */
export const SWITCH_SKILL_TOOL: AssistantTool = {
  name: 'cambiar_skill',
  label: 'Cambiando de skill…',
  description: 'Cambia la skill activa cuando la intención del usuario corresponde a otra: "consultas" (preguntas), "registro" (registrar, corregir o borrar operaciones) o "recomendaciones" (análisis y recomendaciones del portafolio).',
  inputSchema: { type: 'object', properties: { skill: { type: 'string', enum: ['consultas', 'registro', 'recomendaciones'] } }, required: ['skill'] },
  async handler(args) {
    const { skill } = z.object({ skill: z.enum(['consultas', 'registro', 'recomendaciones']) }).parse(args);
    return { data: { ok: true, skill } };
  },
};

/** Registro de tools en formato MCP (D-03). Exponerlo como servidor MCP solo requiere un adaptador. */
export class ToolRegistry {
  private readonly tools = new Map<string, AssistantTool>();

  constructor(tools: AssistantTool[] = [...readTools, ...proposalTools, SWITCH_SKILL_TOOL]) {
    for (const tool of tools) this.tools.set(tool.name, tool);
  }

  /** Listado en formato MCP (tools/list). */
  list(): Array<Pick<AssistantTool, 'name' | 'description' | 'inputSchema'>> {
    return [...this.tools.values()].map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
  }

  get(name: string) { return this.tools.get(name); }

  declarationsFor(skill: SkillDefinition): LlmToolDeclaration[] {
    return skill.tools.flatMap((name) => {
      const tool = this.tools.get(name);
      return tool ? [{ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }] : [];
    });
  }

  label(name: string) { return this.tools.get(name)?.label ?? 'Consultando…'; }

  /**
   * Ejecuta una tool en nombre del usuario autenticado. Nunca lanza: devuelve un error legible al modelo.
   * Una tool que no pertenece a la skill activa se rechaza (CA-11: S3 no puede escribir).
   */
  async execute(skillId: SkillId, name: string, args: Record<string, unknown>, context: ToolContext): Promise<ToolResult & { ok: boolean }> {
    const skill = SKILLS[skillId];
    const tool = this.tools.get(name);
    if (!tool || !skill.tools.includes(name)) {
      return { ok: false, data: { error: `La tool "${name}" no está disponible en la skill "${skill.label}".` } };
    }
    try {
      const result = await tool.handler(args ?? {}, context);
      return { ok: !('error' in result.data), ...result };
    } catch (error) {
      if (error instanceof ToolInputError) return { ok: false, data: { error: error.message, ...(error.details ?? {}) } };
      if (error instanceof z.ZodError) return { ok: false, data: { error: 'Argumentos inválidos.', detalles: error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`) } };
      if (error instanceof HttpError) return { ok: false, data: { error: error.statusCode === 404 || error.statusCode === 403 ? 'No encontrado o sin acceso.' : error.message } };
      console.error(`[assistant] tool ${name} falló`, error instanceof Error ? error.message : error);
      return { ok: false, data: { error: 'La herramienta falló de forma inesperada.' } };
    }
  }
}

export const toolRegistry = new ToolRegistry();
