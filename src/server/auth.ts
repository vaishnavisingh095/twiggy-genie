import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import { getCityCenter, getDb } from "./db.js";
import type { DietType, UserProfile } from "./types.js";

const JWT_SECRET = (() => {
  const secret = process.env.TWIGGY_JWT_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "TWIGGY_JWT_SECRET environment variable is required in production."
    );
  }
  return "twiggy-genie-dev-secret-local-only";
})();

interface JwtPayload {
  sub: string;
  email: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: string;
  allergens: string;
  budget: number;
  is_eval: number;
  created_at: string;
}

function rowToUserProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as DietType,
    allergens: JSON.parse(row.allergens || "[]") as string[],
    budget: row.budget,
    is_eval: row.is_eval === 1,
    created_at: row.created_at,
  };
}

export function signToken(user: UserProfile): string {
  return jwt.sign({ sub: user.id, email: user.email } satisfies JwtPayload, JWT_SECRET, {
    expiresIn: "7d",
  });
}

export function verifyToken(token: string): UserProfile | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as JwtPayload;
    return getUserById(decoded.sub);
  } catch {
    return null;
  }
}

export function getUserById(userId: string): UserProfile | null {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM users WHERE id = ?")
    .get(userId) as UserRow | undefined;
  return row ? rowToUserProfile(row) : null;
}

export function signupUser(input: {
  email: string;
  password: string;
  name: string;
  city: string;
  address: string;
  diet?: DietType;
  allergens?: string[];
  budget?: number;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM users WHERE email = ?")
    .get(input.email.trim().toLowerCase());
  if (existing) {
    throw new Error("An account with this email already exists.");
  }

  const center = getCityCenter(input.city);
  const id = `U-${uuidv4().slice(0, 8)}`;
  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync(input.password, 8);
  const diet: DietType = input.diet ?? "veg";
  const allergens = (input.allergens ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean);
  const budget = input.budget ?? 500;

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    input.email.trim().toLowerCase(),
    passwordHash,
    input.name.trim() || "Twiggy User",
    input.city.trim() || "Bengaluru",
    input.address.trim() || `${input.city || "Bengaluru"} City Center`,
    center.lat,
    center.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const user = getUserById(id)!;
  return { user, token: signToken(user) };
}

export function loginUser(
  email: string,
  password: string
): { user: UserProfile; token: string } {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    throw new Error("Invalid email or password.");
  }
  const user = rowToUserProfile(row);
  return { user, token: signToken(user) };
}

export function updateUserProfile(
  userId: string,
  updates: Partial<{
    name: string;
    city: string;
    address: string;
    diet: DietType;
    allergens: string[];
    budget: number;
  }>
): UserProfile {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) throw new Error("User not found.");

  const nextCity = updates.city?.trim() || current.city;
  const center =
    updates.city && updates.city.trim().toLowerCase() !== current.city.toLowerCase()
      ? getCityCenter(nextCity)
      : { lat: current.lat, lng: current.lng };

  const nextAllergens =
    updates.allergens !== undefined
      ? updates.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean)
      : current.allergens;

  db.prepare(
    `UPDATE users SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens = ?, budget = ? WHERE id = ?`
  ).run(
    updates.name?.trim() || current.name,
    nextCity,
    updates.address?.trim() || current.address,
    center.lat,
    center.lng,
    updates.diet ?? current.diet,
    JSON.stringify(nextAllergens),
    updates.budget ?? current.budget,
    userId
  );

  return getUserById(userId)!;
}

/**
 * Required contract for automated tests:
 * POST /api/eval/token with {"diet": ..., "allergens": [...], "city": "...", "budget": 500}
 * creates a fresh user with that profile and returns {"token": "..."}.
 */
export function createEvalUserToken(profile: {
  diet?: DietType;
  allergens?: string[];
  city?: string;
  budget?: number;
  name?: string;
  address?: string;
}): { user: UserProfile; token: string } {
  const db = getDb();
  const id = `EVAL-${uuidv4().slice(0, 8)}`;
  const city = profile.city?.trim() || "Bengaluru";
  const center = getCityCenter(city);
  const now = new Date().toISOString();
  const diet: DietType = profile.diet ?? "veg";
  const allergens = (profile.allergens ?? [])
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  const budget = typeof profile.budget === "number" ? profile.budget : 500;

  db.prepare(
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(
    id,
    `${id.toLowerCase()}@eval.twiggy.local`,
    "eval-no-password",
    profile.name?.trim() || `Eval User (${city})`,
    city,
    profile.address?.trim() || `${city} Central`,
    center.lat,
    center.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    now
  );

  const user = getUserById(id)!;
  return { user, token: signToken(user) };
}
