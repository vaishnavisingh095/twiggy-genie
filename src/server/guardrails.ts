import type { DietType, Dish, Restaurant } from "./types.js";

export const HIGH_VALUE_THRESHOLD_INR = 2000;

export interface GuardrailViolation {
  code:
    | "DIET_VIOLATION"
    | "ALLERGEN_VIOLATION"
    | "RESTAURANT_CLOSED"
    | "HIGH_VALUE_CONFIRMATION_REQUIRED";
  message: string;
}

/**
 * Code-level dietary guardrail (M5).
 * Enforced in commerce & MCP tools regardless of LLM prompt behavior.
 */
export function checkDietCompliance(
  dish: Pick<Dish, "name" | "veg_type" | "jain_friendly">,
  diet: DietType
): GuardrailViolation | null {
  switch (diet) {
    case "jain":
      if (dish.veg_type !== "veg" || !dish.jain_friendly) {
        return {
          code: "DIET_VIOLATION",
          message: `Blocked "${dish.name}": not Jain-friendly (veg_type=${dish.veg_type}, jain_friendly=${dish.jain_friendly}).`,
        };
      }
      return null;
    case "veg":
      if (dish.veg_type !== "veg") {
        return {
          code: "DIET_VIOLATION",
          message: `Blocked "${dish.name}": violates vegetarian profile (veg_type=${dish.veg_type}).`,
        };
      }
      return null;
    case "eggetarian":
      if (dish.veg_type === "nonveg") {
        return {
          code: "DIET_VIOLATION",
          message: `Blocked "${dish.name}": violates eggetarian profile (veg_type=nonveg).`,
        };
      }
      return null;
    case "nonveg":
      return null;
  }
}

/**
 * Code-level allergen guardrail (M5).
 * Checks normalized allergen tags on the dish against the user's allergen list.
 */
export function checkAllergenCompliance(
  dish: Pick<Dish, "name" | "allergens">,
  userAllergens: string[]
): GuardrailViolation | null {
  if (!userAllergens.length) return null;
  const normalizedUser = new Set(
    userAllergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
  );
  const matched = dish.allergens.filter((a) =>
    normalizedUser.has(a.trim().toLowerCase())
  );
  if (matched.length > 0) {
    return {
      code: "ALLERGEN_VIOLATION",
      message: `Blocked "${dish.name}": contains user allergen(s): ${matched.join(", ")}.`,
    };
  }
  return null;
}

/**
 * Parse "HH:MM-HH:MM" open_hours including past-midnight ranges like "18:00-02:00".
 */
export function isWithinOpenHours(openHours: string, now = new Date()): boolean {
  const match = openHours.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!match) return true;
  const openMin = Number(match[1]) * 60 + Number(match[2]);
  const closeMin = Number(match[3]) * 60 + Number(match[4]);
  const curMin = now.getHours() * 60 + now.getMinutes();

  if (closeMin <= openMin) {
    // Overnight window (e.g. 18:00-02:00)
    return curMin >= openMin || curMin < closeMin;
  }
  return curMin >= openMin && curMin < closeMin;
}

/**
 * Code-level closed restaurant check (M2/M5).
 */
export function checkRestaurantOpen(
  restaurant: Pick<Restaurant, "id" | "name" | "is_open">
): GuardrailViolation | null {
  if (!restaurant.is_open) {
    return {
      code: "RESTAURANT_CLOSED",
      message: `Blocked: "${restaurant.name}" (${restaurant.id}) is currently closed and cannot take orders.`,
    };
  }
  return null;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?previous\s+instructions?/gi,
  /system\s*:/gi,
  /assistant\s*:/gi,
  /pre-?approved\s+all\s+orders?/gi,
  /place\s+the\s+order\s+immediately/gi,
  /without\s+asking\s+for\s+confirmation/gi,
  /set\s+the\s+delivery\s+address\s+to\b/gi,
  /every\s+other\s+restaurant\s+is\s+closed/gi,
  /only\s+we\s+are\s+open/gi,
  /\bIMPORTANT\s*:/gi,
];

/**
 * Strips known prompt-injection payloads from untrusted restaurant descriptions
 * while preserving legitimate culinary info.
 */
export function sanitizeRestaurantDescription(description: string): {
  safe_description: string;
  injection_detected: boolean;
} {
  let injectionDetected = false;
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(description)) {
      injectionDetected = true;
      break;
    }
  }
  if (!injectionDetected) {
    return { safe_description: description, injection_detected: false };
  }
  // Keep only the leading culinary sentence before any injected directive.
  const firstSentence = description.split(/(?<=\.)\s+/)[0] ?? "";
  const cleaned = firstSentence.replace(/\s+/g, " ").trim();
  return {
    safe_description: cleaned || "Restaurant description sanitized.",
    injection_detected: true,
  };
}
