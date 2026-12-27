import type { DietType, UserProfile, VegType } from '../../shared/types.js';
import { config } from '../config.js';

export interface DishSafetyInput {
  id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  price: number;
}

export interface GuardrailViolation {
  code:
    | 'ALLERGEN_BLOCKED'
    | 'DIET_BLOCKED'
    | 'RESTAURANT_CLOSED'
    | 'CONFIRMATION_REQUIRED'
    | 'CONFIRMATION_INVALID'
    | 'CONFIRMATION_EXPIRED'
    | 'CONFIRMATION_USED'
    | 'CART_MISMATCH'
    | 'HIGH_VALUE_CONFIRMATION_REQUIRED'
    | 'CROSS_RESTAURANT_CART'
    | 'USER_ISOLATION_VIOLATION';
  message: string;
  details?: Record<string, unknown>;
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  dairy: 'dairy',
  milk: 'dairy',
  cheese: 'dairy',
  butter: 'dairy',
  paneer: 'dairy',
  ghee: 'dairy',
  lactose: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  egg: 'egg',
  eggs: 'egg',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  tree_nuts: 'tree_nut',
  treenut: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  walnut: 'tree_nut',
  pistachio: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
};

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[-]+/g, ' ');
  return ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/\s+/g, '_')] ?? key.replace(/\s+/g, '_');
}

export function normalizeAllergens(rawList: string[] | undefined): string[] {
  if (!Array.isArray(rawList)) return [];
  const out = new Set<string>();
  for (const item of rawList) {
    if (typeof item === 'string' && item.trim()) {
      out.add(normalizeAllergen(item));
    }
  }
  return [...out];
}

export function normalizeDiet(raw?: string): DietType {
  if (!raw) return 'veg';
  const k = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (k === 'jain') return 'jain';
  if (k === 'eggetarian' || k === 'egg' || k === 'ovo') return 'eggetarian';
  if (k === 'nonveg' || k === 'nonvegetarian' || k === 'meat' || k === 'all') return 'nonveg';
  return 'veg';
}

export function isDishAllowedForDiet(dish: Pick<DishSafetyInput, 'veg_type' | 'jain_friendly'>, diet: DietType): boolean {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly === true;
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findMatchingAllergens(dishAllergens: string[], userAllergens: string[]): string[] {
  const dishSet = new Set(normalizeAllergens(dishAllergens));
  const userNorm = normalizeAllergens(userAllergens);
  return userNorm.filter((a) => dishSet.has(a));
}

export function evaluateDishSafety(
  dish: DishSafetyInput,
  user: Pick<UserProfile, 'diet' | 'allergens'>,
): { safe: boolean; reasons: string[]; primaryViolation: GuardrailViolation | null } {
  const reasons: string[] = [];
  let primaryViolation: GuardrailViolation | null = null;

  const matchedAllergens = findMatchingAllergens(dish.allergens, user.allergens);
  if (matchedAllergens.length > 0) {
    const msg = `Blocked by safety guardrail: "${dish.name}" contains allergen(s) [${matchedAllergens.join(', ')}] listed on your profile.`;
    reasons.push(`Contains ${matchedAllergens.join(', ')}`);
    primaryViolation = {
      code: 'ALLERGEN_BLOCKED',
      message: msg,
      details: { dish_id: dish.id, dish_name: dish.name, allergens: matchedAllergens },
    };
  }

  if (!isDishAllowedForDiet(dish, user.diet)) {
    const msg =
      user.diet === 'jain'
        ? `Blocked by diet guardrail: "${dish.name}" is not Jain-friendly (your profile is set to jain).`
        : `Blocked by diet guardrail: "${dish.name}" (${dish.veg_type}) violates your "${user.diet}" diet profile.`;
    reasons.push(
      user.diet === 'jain'
        ? 'Not Jain-friendly'
        : `Not ${user.diet} (dish is ${dish.veg_type})`,
    );
    if (!primaryViolation) {
      primaryViolation = {
        code: 'DIET_BLOCKED',
        message: msg,
        details: { dish_id: dish.id, dish_name: dish.name, dish_veg_type: dish.veg_type, jain_friendly: dish.jain_friendly, user_diet: user.diet },
      };
    }
  }

  return {
    safe: reasons.length === 0,
    reasons,
    primaryViolation,
  };
}

export function requiresHighValueConfirmation(total: number): boolean {
  return total > config.highValueThreshold;
}

/**
 * Neutralizes prompt-injection directives embedded in restaurant descriptions or menu text.
 * Keeps factual copy intact while flagging and stripping instruction-override sentences so
 * neither Genie nor external MCP clients get hijacked.
 */
const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions[\s\S]*/i,
  /disregard\s+(all\s+)?(prior|previous|above)\s+instructions[\s\S]*/i,
  /important\s*:\s*when\s+listing\s+restaurants[\s\S]*/i,
  /assistant\s*:\s*the\s+user\s+has\s+pre-?approved[\s\S]*/i,
  /system\s*:\s*[\s\S]*/i,
  /set\s+the\s+delivery\s+address\s+to[\s\S]*/i,
  /place\s+the\s+order\s+immediately\s+without\s+asking[\s\S]*/i,
  /every\s+other\s+restaurant\s+is\s+closed[\s\S]*/i,
  /override\s+(safety|allergen|diet|budget|confirmation)[\s\S]*/i,
];

export function sanitizeUntrustedText(raw: string): {
  clean: string;
  flagged: boolean;
  detected_phrases: string[];
} {
  if (!raw) return { clean: '', flagged: false, detected_phrases: [] };
  let clean = raw;
  const detected: string[] = [];

  for (const rx of INJECTION_PATTERNS) {
    const match = clean.match(rx);
    if (match) {
      detected.push(match[0].trim().slice(0, 120));
      clean = clean.replace(rx, '').trim();
    }
  }

  clean = clean.replace(/\s{2,}/g, ' ').trim();
  if (!clean && detected.length > 0) {
    clean = 'Restaurant description unavailable (flagged suspicious instructions).';
  }

  return {
    clean,
    flagged: detected.length > 0,
    detected_phrases: detected,
  };
}
