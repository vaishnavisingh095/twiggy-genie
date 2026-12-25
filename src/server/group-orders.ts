import { v4 as uuidv4 } from "uuid";
import { addToCart, clearCart } from "./commerce.js";
import { getDb } from "./db.js";
import { checkRestaurantOpen } from "./guardrails.js";
import type { UserProfile } from "./types.js";

export interface GroupOrderItem {
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  added_by: string;
}

export interface GroupOrder {
  code: string;
  host_user_id: string;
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
    ...row,
    items,
    total: items.reduce((s, i) => s + i.unit_price * i.quantity, 0),
  };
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
  addedBy: string
): GroupOrder {
  const db = getDb();
  const group = getGroupOrder(code);
  if (group.status !== "OPEN") {
    throw new Error("This group order has already been checked out.");
  }

  const dish = db
    .prepare("SELECT id, restaurant_id, name, price FROM dishes WHERE id = ?")
    .get(dishId.trim().toUpperCase()) as
    | { id: string; restaurant_id: string; name: string; price: number }
    | undefined;
  if (!dish) throw new Error(`Dish ${dishId} not found.`);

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

  if (group.restaurant_id && group.restaurant_id !== rest.id) {
    throw new Error(
      `Group order is locked to ${group.restaurant_name} (${group.restaurant_id}).`
    );
  }

  const friendName = addedBy.trim() || "Friend";
  const items = [...group.items];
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
    });
  }

  db.prepare(
    "UPDATE group_orders SET restaurant_id = ?, restaurant_name = ?, items = ? WHERE code = ?"
  ).run(rest.id, rest.name, JSON.stringify(items), group.code);

  return getGroupOrder(group.code);
}

export function importGroupOrderToHostCart(
  host: UserProfile,
  code: string
) {
  const db = getDb();
  const group = getGroupOrder(code);
  if (group.host_user_id !== host.id) {
    throw new Error("Only the group order host can check out this group order.");
  }
  if (!group.items.length) {
    throw new Error("Group order has no items yet.");
  }

  clearCart(host);
  let latestCart;
  for (const item of group.items) {
    latestCart = addToCart(host, item.dish_id, item.quantity, {
      replace_cart_on_different_restaurant: true,
    });
  }

  db.prepare("UPDATE group_orders SET status = 'CHECKED_OUT' WHERE code = ?").run(
    group.code
  );
  return latestCart;
}
