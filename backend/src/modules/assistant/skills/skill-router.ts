import type { SkillId } from './skills.js';

/**
 * Selección determinista de la skill para cada mensaje (SPEC-002 RF-06, CA-10).
 * El modelo puede corregir la elección con la tool `cambiar_skill`.
 */

const normalize = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const REGISTRATION = [
  /\b(compre|vendi|adquiri|invirti|deposite|retire|transferi)\b/,
  /\b(registr(a|ame|ar|alo|ala|en|emos)|anot(a|ame|ar|alo)|agreg(a|ame|ar)|apunt(a|ame|ar))\b/,
  /\b(me pagaron|recibi|me depositaron|cobre)\b.*\b(dividend|interes|cupon)/,
  /\bdividendos? de [a-z0-9.]+ (de |por )?(usd|eur|us\$|\$)?\s*\d/,
  /\b(borr(a|ar|ala|alo)|elimin(a|ar|ala|alo)|corrig(e|ir)|modific(a|ar)|edit(a|ar)|actualiz(a|ar)|cambi(a|ar))\b.*\b(operacion|compra|venta|dividendo|registro|movimiento|transaccion|precio|cantidad|fecha|cuenta)/,
  /\b(la|esa|esta) (compra|venta|operacion) .*\b(fue|era|es) (a|de|en)\b/,
];

const RECOMMENDATION = [
  /\b(recomiend|recomendaci|sugier|sugerenci|aconsej|consejo)/,
  /\b(diversific|concentrad|concentracion|rebalance|sobreexpuest|exposicion)/,
  /\b(deberia|conviene|me conviene|vale la pena)\b.*\b(comprar|vender|invertir|mantener)/,
  /\ben que (invierto|deberia invertir|me conviene invertir)\b/,
  /\b(analiza|evalua|revisa)\b.*\bportafolio\b/,
  /\briesgos? de mi (portafolio|cartera)\b/,
  /\b(que|cual(es)?) (accion|acciones|etf|etfs|activo|activos|empresa|empresas) (compro|comprar|vendo|vender|me conviene|deberia)/,
  /\b(que|en que) (compro|vendo|invierto)\b/,
  /\bdame (una )?recomendacion/,
];

export function selectSkill(input: { text: string; hasImages: boolean; previousSkill?: SkillId | null }): SkillId {
  const text = normalize(input.text);
  const isRegistration = REGISTRATION.some((pattern) => pattern.test(text));
  if (isRegistration) return 'registro';
  if (RECOMMENDATION.some((pattern) => pattern.test(text))) return 'recomendaciones';
  if (input.hasImages) return 'registro';
  const words = text.split(/\s+/).filter(Boolean).length;
  // Respuestas cortas ("la de XTB", "sí, la primera", "10 a 180") continúan la skill anterior.
  if (input.previousSkill && words <= 8) return input.previousSkill;
  return 'consultas';
}
