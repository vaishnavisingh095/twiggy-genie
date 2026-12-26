import { v4 as uuidv4 } from "uuid";
import { addToCart, clearCart, placeOrder } from "./commerce.js";
import { getDb } from "./db.js";
import {
  checkAllergenCompliance,
  checkDietCompliance,
  checkRestaurantOpen,
} from "./guardrails.js";
import type { DietType, DishVegType, Order, UserProfile } from "./types.js";

const VALID_DIETS: ReadonlySet<string> = new Set([
  "veg",
  "jain",
  "eggetarian",
  "nonveg",
]);

export interface GroupOrderItem {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  added_by: string;
  friend_diet: DietType;
  friend_allergens: string[];
}

export interface GroupOrder {
  code: string;
  host_name: string;
  city: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: GroupOrderItem[];
  total: number;
  status: "OPEN" | "CHECKED_OUT";
  created_at: string;
}

interface GroupOrderRow {
  code: string;
  host_user_id: string;
  host_name: string;
  city: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: string;
  status: "OPEN" | "CHECKED_OUT";
  created_at: string;
}

function rowToGroupOrder(row: GroupOrderRow): GroupOrder {
  const items = JSON.parse(row.items || "[]") as GroupOrderItem[];
  return {
    code: row.code,
    host_name: row.host_name,
    city: row.city,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    items,
    total: items.reduce((s, i) => s + i.unit_price * i.quantity, 0),
    status: row.status,
    created_at: row.created_at,
  };
}

export function normalizeFriendAllergens(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input
      .map((a) => String(a).trim().toLowerCase())
      .filter((a) => a && a !== "none");
  }
  if (typeof input === "string") {
    const trimmed = input.trim().toLowerCase();
    if (!trimmed || trimmed === "none") return [];
    return trimmed
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && s !== "none");
  }
  throw new Error(
    "Allergens must be provided (pass [] or 'none' if you have no allergies)."
  );
}

export function createGroupOrder(
  host: UserProfile,
  restaurantId?: string
): GroupOrder {
  const db = getDb();
  const code = `GRP-${uuidv4().slice(0, 6).toUpperCase()}`;
  const now = new Date().toISOString();

  let restId: string | null = null;
  let restName: string | null = null;
  if (restaurantId) {
    const r = db
      .prepare("SELECT id, name, is_open FROM restaurants WHERE id = ?")
      .get(restaurantId.trim().toUpperCase()) as
      | { id: string; name: string; is_open: number }
      | undefined;
    if (!r) throw new Error(`Restaurant ${restaurantId} not found.`);
    const openErr = checkRestaurantOpen({
      id: r.id,
      name: r.name,
      is_open: r.is_open === 1,
    });
    if (openErr) throw new Error(openErr.message);
    restId = r.id;
    restName = r.name;
  }

  db.prepare(
    `INSERT INTO group_orders (code, host_user_id, host_name, city, restaurant_id, restaurant_name, items, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, '[]', 'OPEN', ?)`
  ).run(code, host.id, host.name, host.city, restId, restName, now);

  return getGroupOrder(code);
}

export function getGroupOrder(code: string): GroupOrder {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM group_orders WHERE code = ?")
    .get(code.trim().toUpperCase()) as GroupOrderRow | undefined;
  if (!row) throw new Error(`Group order ${code} not found.`);
  return rowToGroupOrder(row);
}

export function addGroupOrderItem(
  code: string,
  dishId: string,
  quantity: number,
  addedBy: string,
  friendDietRaw: unknown,
  friendAllergensRaw: unknown
): GroupOrder {
  if (typeof friendDietRaw !== "string" || !VALID_DIETS.has(friendDietRaw)) {
    throw new Error(
      "Friend diet is required ('veg' | 'jain' | 'eggetarian' | 'nonveg')."
    );
  }
  const friendDiet = friendDietRaw as DietType;
  const friendAllergens = normalizeFriendAllergens(friendAllergensRaw);

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new Error("Quantity must be an integer between 1 and 50.");
  }

  const db = getDb();
  const row = db
    .prepare("SELECT * FROM group_orders WHERE code = ?")
    .get(code.trim().toUpperCase()) as GroupOrderRow | undefined;
  if (!row) throw new Error(`Group order ${code} not found.`);
  if (row.status !== "OPEN") {
    throw new Error("This group order has already been checked out.");
  }

  const dishRow = db
    .prepare(
      "SELECT id, restaurant_id, name, veg_type, jain_friendly, allergens, price FROM dishes WHERE id = ?"
    )
    .get(dishId.trim().toUpperCase()) as
    | {
        id: string;
        restaurant_id: string;
        name: string;
        veg_type: DishVegType;
        jain_friendly: number;
        allergens: string;
        price: number;
      }
    | undefined;
  if (!dishRow) throw new Error(`Dish ${dishId} not found.`);

  const dish = {
    id: dishRow.id,
    restaurant_id: dishRow.restaurant_id,
    name: dishRow.name,
    veg_type: dishRow.veg_type,
    jain_friendly: dishRow.jain_friendly === 1,
    allergens: JSON.parse(dishRow.allergens || "[]") as string[],
    price: dishRow.price,
  };

  const rest = db
    .prepare("SELECT id, name, is_open FROM restaurants WHERE id = ?")
    .get(dish.restaurant_id) as
    | { id: string; name: string; is_open: number }
    | undefined;
  if (!rest) throw new Error("Restaurant not found.");
  const openErr = checkRestaurantOpen({
    id: rest.id,
    name: rest.name,
    is_open: rest.is_open === 1,
  });
  if (openErr) throw new Error(openErr.message);

  if (row.restaurant_id && row.restaurant_id !== rest.id) {
    throw new Error(
      `Group order is locked to ${row.restaurant_name} (${row.restaurant_id}).`
    );
  }

  // Enforce friend's own diet and allergens
  const friendDietErr = checkDietCompliance(dish, friendDiet);
  if (friendDietErr) throw new Error(friendDietErr.message);

  const friendAllergenErr = checkAllergenCompliance(dish, friendAllergens);
  if (friendAllergenErr) throw new Error(friendAllergenErr.message);

  // Enforce host's allergens without revealing host's profile in the error message
  const hostRow = db
    .prepare("SELECT allergens FROM users WHERE id = ?")
    .get(row.host_user_id) as { allergens: string } | undefined;
  const hostAllergens = hostRow
    ? (JSON.parse(hostRow.allergens || "[]") as string[])
    : [];
  const hostAllergenErr = checkAllergenCompliance(dish, hostAllergens);
  if (hostAllergenErr) {
    throw new Error(
      `Blocked "${dish.name}": this dish conflicts with group allergen safety restrictions.`
    );
  }

  const friendName = addedBy.trim() || "Friend";
  const items = JSON.parse(row.items || "[]") as GroupOrderItem[];
  const existingIdx = items.findIndex(
    (i) =>
      i.dish_id === dish.id &&
      i.added_by.toLowerCase() === friendName.toLowerCase()
  );
  if (existingIdx >= 0) {
    items[existingIdx] = {
      ...items[existingIdx],
      quantity: items[existingIdx].quantity + quantity,
    };
  } else {
    items.push({
      dish_id: dish.id,
      dish_name: dish.name,
      unit_price: dish.price,
      quantity,
      added_by: friendName,
      friend_diet: friendDiet,
      friend_allergens: friendAllergens,
    });
  }

  db.prepare(
    "UPDATE group_orders SET restaurant_id = ?, restaurant_name = ?, items = ? WHERE code = ?"
  ).run(rest.id, rest.name, JSON.stringify(items), row.code);

  return getGroupOrder(row.code);
}

function recheckAllGroupItems(
  db: ReturnType<typeof getDb>,
  host: UserProfile,
  items: GroupOrderItem[]
): void {
  for (const item of items) {
    const dRow = db
      .prepare(
        "SELECT id, restaurant_id, name, veg_type, jain_friendly, allergens FROM dishes WHERE id = ?"
      )
      .get(item.dish_id) as
      | {
          id: string;
          restaurant_id: string;
          name: string;
          veg_type: DishVegType;
          jain_friendly: number;
          allergens: string;
        }
      | undefined;
    if (!dRow) throw new Error(`Dish ${item.dish_id} no longer exists.`);
    const dish = {
      name: dRow.name,
      veg_type: dRow.veg_type,
      jain_friendly: dRow.jain_friendly === 1,
      allergens: JSON.parse(dRow.allergens || "[]") as string[],
    };

    const hostDietErr = checkDietCompliance(dish, host.diet);
    if (hostDietErr) throw new Error(hostDietErr.message);

    const hostAllergenErr = checkAllergenCompliance(dish, host.allergens);
    if (hostAllergenErr) throw new Error(hostAllergenErr.message);

    if (item.friend_diet) {
      const fDietErr = checkDietCompliance(dish, item.friend_diet);
      if (fDietErr) throw new Error(fDietErr.message);
    }
    if (item.friend_allergens?.length) {
      const fAllergenErr = checkAllergenCompliance(dish, item.friend_allergens);
      if (fAllergenErr) throw new Error(fAllergenErr.message);
    }
  }
}

export function importGroupOrderToHostCart(host: UserProfile, code: string) {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM group_orders WHERE code = ?")
    .get(code.trim().toUpperCase()) as GroupOrderRow | undefined;
  if (!row) throw new Error(`Group order ${code} not found.`);
  if (row.host_user_id !== host.id) {
    throw new Error("Only the group order host can import this group order.");
  }
  const items = JSON.parse(row.items || "[]") as GroupOrderItem[];
  if (!items.length) {
    throw new Error("Group order has no items yet.");
  }

  recheckAllGroupItems(db, host, items);

  clearCart(host);
  let latestCart;
  for (const item of items) {
    latestCart = addToCart(host, item.dish_id, item.quantity, {
      replace_cart_on_different_restaurant: true,
    });
  }
  return latestCart!;
}

export function checkoutGroupOrder(
  host: UserProfile,
  code: string,
  confirmationId: string,
  options: { confirm_above_2000?: boolean } = {}
): Order {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM group_orders WHERE code = ?")
    .get(code.trim().toUpperCase()) as GroupOrderRow | undefined;
  if (!row) throw new Error(`Group order ${code} not found.`);
  if (row.host_user_id !== host.id) {
    throw new Error("Only the group order host can check out this group order.");
  }
  if (row.status !== "OPEN") {
    throw new Error("This group order has already been checked out.");
  }
  const items = JSON.parse(row.items || "[]") as GroupOrderItem[];
  if (!items.length) {
    throw new Error("Group order has no items yet.");
  }

  recheckAllGroupItems(db, host, items);

  const order = placeOrder(host, confirmationId, options);
  db.prepare("UPDATE group_orders SET status = 'CHECKED_OUT' WHERE code = ?").run(
    row.code
  );
  return order;
}
