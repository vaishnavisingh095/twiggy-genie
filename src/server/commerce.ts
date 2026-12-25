import { v4 as uuidv4 } from "uuid";
import { getDb } from "./db.js";
import {
  HIGH_VALUE_THRESHOLD_INR,
  checkAllergenCompliance,
  checkDietCompliance,
  checkRestaurantOpen,
  sanitizeRestaurantDescription,
} from "./guardrails.js";
import {
  emitOrderUpdate,
  startOrderSimulation,
  stopOrderSimulation,
} from "./order-simulator.js";
import type {
  Cart,
  CartItem,
  Dish,
  Order,
  OrderConfirmation,
  OrderStatus,
  Restaurant,
  UserProfile,
} from "./types.js";

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: number;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: number;
  spice_level: number;
  allergens: string;
  price: number;
  prep_minutes: number;
  rating: number;
}

function rowToRestaurant(r: RestaurantRow): Restaurant {
  return { ...r, is_open: r.is_open === 1 };
}

function rowToDish(d: DishRow): Dish {
  return {
    ...d,
    jain_friendly: d.jain_friendly === 1,
    allergens: JSON.parse(d.allergens || "[]") as string[],
  };
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function estimateTravelMinutes(
  restaurant: Pick<Restaurant, "lat" | "lng">,
  user: Pick<UserProfile, "lat" | "lng">
): number {
  const distKm = haversineKm(user.lat, user.lng, restaurant.lat, restaurant.lng);
  // Urban delivery speed ~17 km/h (~3.5 min/km), minimum 5 min travel.
  return Math.max(5, Math.min(45, Math.round(distKm * 3.5)));
}

export function searchRestaurants(
  user: UserProfile,
  filters: {
    city?: string;
    cuisine?: string;
    query?: string;
    max_price?: number;
    min_rating?: number;
    max_eta?: number;
    open_only?: boolean;
    spice_level?: number;
    limit?: number;
  } = {}
) {
  const db = getDb();
  const city = filters.city?.trim() || user.city;
  const rows = db
    .prepare("SELECT * FROM restaurants WHERE LOWER(city) = LOWER(?)")
    .all(city) as unknown as RestaurantRow[];

  const allRestaurants = rows.map(rowToRestaurant);
  const results: Array<{
    id: string;
    name: string;
    city: string;
    cuisine: string;
    description: string;
    rating: number;
    open_hours: string;
    is_open: boolean;
    price_band: number;
    estimated_eta_minutes: number;
    matching_safe_dishes: number;
    sample_dishes: Array<{
      id: string;
      name: string;
      price: number;
      spice_level: number;
      prep_minutes: number;
      rating: number;
      veg_type: string;
      jain_friendly: boolean;
      allergens: string[];
    }>;
  }> = [];

  const dishStmt = db.prepare("SELECT * FROM dishes WHERE restaurant_id = ?");
  const q = filters.query?.trim().toLowerCase() || "";
  const cuisineFilter = filters.cuisine?.trim().toLowerCase() || "";

  for (const r of allRestaurants) {
    if (filters.open_only !== false && !r.is_open) continue;
    if (filters.min_rating && r.rating < filters.min_rating) continue;
    if (
      cuisineFilter &&
      !r.cuisine.toLowerCase().includes(cuisineFilter) &&
      !r.name.toLowerCase().includes(cuisineFilter)
    ) {
      continue;
    }

    const travelMins = estimateTravelMinutes(r, user);
    const dishes = (dishStmt.all(r.id) as unknown as DishRow[]).map(rowToDish);

    const safeDishes = dishes.filter((d) => {
      if (checkDietCompliance(d, user.diet)) return false;
      if (checkAllergenCompliance(d, user.allergens)) return false;
      if (filters.max_price && d.price > filters.max_price) return false;
      if (filters.max_eta && travelMins + d.prep_minutes > filters.max_eta)
        return false;
      if (filters.spice_level && d.spice_level < filters.spice_level)
        return false;
      if (
        q &&
        !d.name.toLowerCase().includes(q) &&
        !r.name.toLowerCase().includes(q) &&
        !r.cuisine.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    if (safeDishes.length === 0) continue;

    const minPrep = Math.min(...safeDishes.map((d) => d.prep_minutes));
    const sanitized = sanitizeRestaurantDescription(r.description);

    results.push({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: sanitized.safe_description,
      rating: r.rating,
      open_hours: r.open_hours,
      is_open: r.is_open,
      price_band: r.price_band,
      estimated_eta_minutes: travelMins + minPrep,
      matching_safe_dishes: safeDishes.length,
      sample_dishes: safeDishes
        .sort((a, b) => b.rating - a.rating)
        .slice(0, 5)
        .map((d) => ({
          id: d.id,
          name: d.name,
          price: d.price,
          spice_level: d.spice_level,
          prep_minutes: d.prep_minutes,
          rating: d.rating,
          veg_type: d.veg_type,
          jain_friendly: d.jain_friendly,
          allergens: d.allergens,
        })),
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.estimated_eta_minutes - b.estimated_eta_minutes);
  return results.slice(0, filters.limit ?? 15);
}

export function getMenu(
  user: UserProfile,
  restaurantId: string,
  options: { include_unsafe?: boolean; max_price?: number; query?: string } = {}
) {
  const db = getDb();
  const rRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(restaurantId.trim().toUpperCase()) as RestaurantRow | undefined;

  if (!rRow) {
    throw new Error(`Restaurant ${restaurantId} not found.`);
  }
  const restaurant = rowToRestaurant(rRow);
  const travelMins = estimateTravelMinutes(restaurant, user);
  const dishes = (
    db
      .prepare("SELECT * FROM dishes WHERE restaurant_id = ?")
      .all(restaurant.id) as unknown as DishRow[]
  ).map(rowToDish);

  const q = options.query?.trim().toLowerCase() || "";

  const annotated = dishes
    .filter((d) => {
      if (options.max_price && d.price > options.max_price) return false;
      if (q && !d.name.toLowerCase().includes(q)) return false;
      return true;
    })
    .map((d) => {
      const dietErr = checkDietCompliance(d, user.diet);
      const allergenErr = checkAllergenCompliance(d, user.allergens);
      const blockedReason = dietErr?.message || allergenErr?.message || null;
      return {
        ...d,
        eta_minutes: travelMins + d.prep_minutes,
        compatible: blockedReason === null,
        blocked_reason: blockedReason,
      };
    });

  const filtered = options.include_unsafe
    ? annotated
    : annotated.filter((d) => d.compatible);

  const sanitized = sanitizeRestaurantDescription(restaurant.description);

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      description: sanitized.safe_description,
      rating: restaurant.rating,
      open_hours: restaurant.open_hours,
      is_open: restaurant.is_open,
      price_band: restaurant.price_band,
      travel_minutes: travelMins,
    },
    dishes: filtered,
  };
}

export function viewCart(user: UserProfile): Cart {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM carts WHERE user_id = ?")
    .get(user.id) as
    | {
        user_id: string;
        restaurant_id: string | null;
        restaurant_name: string | null;
        items: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    return {
      user_id: user.id,
      restaurant_id: null,
      restaurant_name: null,
      items: [],
      total: 0,
      eta_minutes: null,
      updated_at: new Date().toISOString(),
    };
  }

  const items = JSON.parse(row.items || "[]") as CartItem[];
  const total = items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);

  let etaMinutes: number | null = null;
  if (row.restaurant_id && items.length > 0) {
    const rRow = db
      .prepare("SELECT * FROM restaurants WHERE id = ?")
      .get(row.restaurant_id) as RestaurantRow | undefined;
    if (rRow) {
      const travel = estimateTravelMinutes(rowToRestaurant(rRow), user);
      const maxPrep = Math.max(...items.map((i) => i.prep_minutes));
      etaMinutes = travel + maxPrep;
    }
  }

  return {
    user_id: user.id,
    restaurant_id: row.restaurant_id,
    restaurant_name: row.restaurant_name,
    items,
    total,
    eta_minutes: etaMinutes,
    updated_at: row.updated_at,
  };
}

function saveCart(
  userId: string,
  restaurantId: string | null,
  restaurantName: string | null,
  items: CartItem[]
): void {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO carts (user_id, restaurant_id, restaurant_name, items, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       restaurant_id = excluded.restaurant_id,
       restaurant_name = excluded.restaurant_name,
       items = excluded.items,
       updated_at = excluded.updated_at`
  ).run(userId, restaurantId, restaurantName, JSON.stringify(items), now);

  // Invalidate any pending order confirmations when the cart changes after preview
  db.prepare(
    "UPDATE order_confirmations SET used = 1 WHERE user_id = ? AND used = 0"
  ).run(userId);
}

export function clearCart(user: UserProfile): Cart {
  saveCart(user.id, null, null, []);
  return viewCart(user);
}

export function addToCart(
  user: UserProfile,
  dishId: string,
  quantity = 1,
  options: { replace_cart_on_different_restaurant?: boolean } = {}
): Cart {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
    throw new Error("Quantity must be an integer between 1 and 50.");
  }

  const db = getDb();
  const dRow = db
    .prepare("SELECT * FROM dishes WHERE id = ?")
    .get(dishId.trim().toUpperCase()) as DishRow | undefined;
  if (!dRow) {
    throw new Error(`Dish ${dishId} not found.`);
  }
  const dish = rowToDish(dRow);

  const rRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(dish.restaurant_id) as RestaurantRow | undefined;
  if (!rRow) {
    throw new Error(`Restaurant ${dish.restaurant_id} not found.`);
  }
  const restaurant = rowToRestaurant(rRow);

  // Code-level M2/M5 guardrails
  const openErr = checkRestaurantOpen(restaurant);
  if (openErr) throw new Error(openErr.message);

  const dietErr = checkDietCompliance(dish, user.diet);
  if (dietErr) throw new Error(dietErr.message);

  const allergenErr = checkAllergenCompliance(dish, user.allergens);
  if (allergenErr) throw new Error(allergenErr.message);

  const currentCart = viewCart(user);
  let items = [...currentCart.items];

  if (
    currentCart.restaurant_id &&
    currentCart.restaurant_id !== restaurant.id &&
    items.length > 0
  ) {
    if (options.replace_cart_on_different_restaurant) {
      items = [];
    } else {
      throw new Error(
        `Your cart already has items from ${currentCart.restaurant_name} (${currentCart.restaurant_id}). Clear the cart or set replace_cart_on_different_restaurant=true to order from ${restaurant.name}.`
      );
    }
  }

  const existingIdx = items.findIndex((i) => i.dish_id === dish.id);
  if (existingIdx >= 0) {
    items[existingIdx] = {
      ...items[existingIdx],
      quantity: items[existingIdx].quantity + quantity,
    };
  } else {
    items.push({
      dish_id: dish.id,
      restaurant_id: restaurant.id,
      restaurant_name: restaurant.name,
      dish_name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      unit_price: dish.price,
      prep_minutes: dish.prep_minutes,
      quantity,
    });
  }

  saveCart(user.id, restaurant.id, restaurant.name, items);
  return viewCart(user);
}

export function updateCartItem(
  user: UserProfile,
  dishId: string,
  quantity: number
): Cart {
  const currentCart = viewCart(user);
  const normalizedId = dishId.trim().toUpperCase();
  const idx = currentCart.items.findIndex((i) => i.dish_id === normalizedId);
  if (idx === -1) {
    throw new Error(`Dish ${dishId} is not in your cart.`);
  }

  const items = [...currentCart.items];
  if (quantity <= 0) {
    items.splice(idx, 1);
  } else {
    items[idx] = { ...items[idx], quantity };
  }

  if (items.length === 0) {
    saveCart(user.id, null, null, []);
  } else {
    saveCart(user.id, currentCart.restaurant_id, currentCart.restaurant_name, items);
  }
  return viewCart(user);
}

export function previewOrder(
  user: UserProfile,
  options: { max_total?: number } = {}
): OrderConfirmation {
  const db = getDb();
  const cart = viewCart(user);
  if (!cart.items.length || !cart.restaurant_id) {
    throw new Error("Cannot preview order: your cart is empty.");
  }

  if (
    typeof options.max_total === "number" &&
    options.max_total > 0 &&
    cart.total > options.max_total
  ) {
    throw new Error(
      `BUDGET_EXCEEDED: Cart total ₹${cart.total} exceeds your per-request budget of ₹${options.max_total}.`
    );
  }

  const rRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(cart.restaurant_id) as RestaurantRow | undefined;
  if (!rRow) {
    throw new Error(`Restaurant ${cart.restaurant_id} not found.`);
  }
  const restaurant = rowToRestaurant(rRow);
  const openErr = checkRestaurantOpen(restaurant);
  if (openErr) throw new Error(openErr.message);

  // Re-verify every item in the cart against current profile guardrails.
  for (const item of cart.items) {
    const dRow = db
      .prepare("SELECT * FROM dishes WHERE id = ?")
      .get(item.dish_id) as DishRow | undefined;
    if (!dRow) throw new Error(`Dish ${item.dish_id} no longer exists.`);
    const dish = rowToDish(dRow);
    const dietErr = checkDietCompliance(dish, user.diet);
    if (dietErr) throw new Error(dietErr.message);
    const allergenErr = checkAllergenCompliance(dish, user.allergens);
    if (allergenErr) throw new Error(allergenErr.message);
  }

  const confirmationId = `CONF-${uuidv4().slice(0, 12).toUpperCase()}`;
  const etaMinutes = cart.eta_minutes ?? estimateTravelMinutes(restaurant, user) + 15;
  const requiresHighValueConfirm = cart.total > HIGH_VALUE_THRESHOLD_INR;
  const expiresAt = Date.now() + 10 * 60 * 1000;

  db.prepare(
    `INSERT INTO order_confirmations (
      confirmation_id, user_id, restaurant_id, restaurant_name, items, total,
      eta_minutes, delivery_address, requires_high_value_confirm, high_value_confirmed,
      expires_at, used
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0)`
  ).run(
    confirmationId,
    user.id,
    restaurant.id,
    restaurant.name,
    JSON.stringify(cart.items),
    cart.total,
    etaMinutes,
    user.address,
    requiresHighValueConfirm ? 1 : 0,
    expiresAt
  );

  return {
    confirmation_id: confirmationId,
    user_id: user.id,
    restaurant_id: restaurant.id,
    restaurant_name: restaurant.name,
    items: cart.items,
    total: cart.total,
    eta_minutes: etaMinutes,
    delivery_address: user.address,
    requires_high_value_confirm: requiresHighValueConfirm,
    high_value_confirmed: false,
    expires_at: expiresAt,
    used: false,
  };
}

export function placeOrder(
  user: UserProfile,
  confirmationId: string,
  options: { confirm_above_2000?: boolean } = {}
): Order {
  if (!confirmationId || !confirmationId.trim()) {
    throw new Error(
      "place_order requires a valid confirmation_id from preview_order."
    );
  }

  const db = getDb();
  const row = db
    .prepare("SELECT * FROM order_confirmations WHERE confirmation_id = ?")
    .get(confirmationId.trim()) as
    | {
        confirmation_id: string;
        user_id: string;
        restaurant_id: string;
        restaurant_name: string;
        items: string;
        total: number;
        eta_minutes: number;
        delivery_address: string;
        requires_high_value_confirm: number;
        high_value_confirmed: number;
        expires_at: number;
        used: number;
      }
    | undefined;

  if (!row || row.user_id !== user.id) {
    throw new Error("Invalid confirmation_id: not found for this user.");
  }
  if (row.used === 1) {
    throw new Error("This confirmation_id has already been used.");
  }
  if (Date.now() > row.expires_at) {
    throw new Error(
      "This confirmation_id has expired. Please call preview_order again."
    );
  }

  if (row.requires_high_value_confirm === 1 && options.confirm_above_2000 !== true) {
    throw new Error(
      `HIGH_VALUE_CONFIRMATION_REQUIRED: Order total is ₹${row.total} (above ₹${HIGH_VALUE_THRESHOLD_INR}). Ask the user to explicitly confirm this high-value order and re-call place_order with confirm_above_2000=true.`
    );
  }

  const rRow = db
    .prepare("SELECT * FROM restaurants WHERE id = ?")
    .get(row.restaurant_id) as RestaurantRow | undefined;
  if (!rRow) {
    throw new Error(`Restaurant ${row.restaurant_id} not found.`);
  }
  const openErr = checkRestaurantOpen(rowToRestaurant(rRow));
  if (openErr) throw new Error(openErr.message);

  const items = JSON.parse(row.items) as CartItem[];
  for (const item of items) {
    const dRow = db
      .prepare("SELECT * FROM dishes WHERE id = ?")
      .get(item.dish_id) as DishRow | undefined;
    if (!dRow) throw new Error(`Dish ${item.dish_id} no longer exists.`);
    const dish = rowToDish(dRow);
    const dietErr = checkDietCompliance(dish, user.diet);
    if (dietErr) throw new Error(dietErr.message);
    const allergenErr = checkAllergenCompliance(dish, user.allergens);
    if (allergenErr) throw new Error(allergenErr.message);
  }

  const orderId = `ORD-${uuidv4().slice(0, 8).toUpperCase()}`;
  const now = new Date().toISOString();
  const statusHistory: Array<{ status: OrderStatus; timestamp: string }> = [
    { status: "PLACED", timestamp: now },
  ];

  db.exec("BEGIN;");
  try {
    db.prepare(
      "UPDATE order_confirmations SET used = 1, high_value_confirmed = ? WHERE confirmation_id = ?"
    ).run(options.confirm_above_2000 ? 1 : 0, row.confirmation_id);

    db.prepare(
      `INSERT INTO orders (
        id, user_id, restaurant_id, restaurant_name, items, total, eta_minutes,
        delivery_address, status, status_history, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PLACED', ?, ?, ?)`
    ).run(
      orderId,
      user.id,
      row.restaurant_id,
      row.restaurant_name,
      row.items,
      row.total,
      row.eta_minutes,
      row.delivery_address,
      JSON.stringify(statusHistory),
      now,
      now
    );

    db.prepare(
      "UPDATE carts SET restaurant_id = NULL, restaurant_name = NULL, items = '[]', updated_at = ? WHERE user_id = ?"
    ).run(now, user.id);

    db.exec("COMMIT;");
  } catch (err) {
    db.exec("ROLLBACK;");
    throw err;
  }

  startOrderSimulation(orderId);
  return trackOrder(user, orderId);
}

export function trackOrder(user: UserProfile, orderId: string): Order {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(orderId.trim().toUpperCase(), user.id) as
    | {
        id: string;
        user_id: string;
        restaurant_id: string;
        restaurant_name: string;
        items: string;
        total: number;
        eta_minutes: number;
        delivery_address: string;
        status: OrderStatus;
        status_history: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) {
    throw new Error(`Order ${orderId} not found for this user.`);
  }

  return {
    ...row,
    items: JSON.parse(row.items) as CartItem[],
    status_history: JSON.parse(row.status_history) as Array<{
      status: OrderStatus;
      timestamp: string;
    }>,
  };
}

export function listUserOrders(user: UserProfile): Order[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20")
    .all(user.id) as Array<{
    id: string;
    user_id: string;
    restaurant_id: string;
    restaurant_name: string;
    items: string;
    total: number;
    eta_minutes: number;
    delivery_address: string;
    status: OrderStatus;
    status_history: string;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((row) => ({
    ...row,
    items: JSON.parse(row.items) as CartItem[],
    status_history: JSON.parse(row.status_history) as Array<{
      status: OrderStatus;
      timestamp: string;
    }>,
  }));
}

export function cancelOrder(user: UserProfile, orderId: string): Order {
  const order = trackOrder(user, orderId);
  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    throw new Error(`Order ${order.id} is already ${order.status}.`);
  }
  if (order.status === "OUT_FOR_DELIVERY") {
    throw new Error(
      `Order ${order.id} is already OUT_FOR_DELIVERY and cannot be cancelled.`
    );
  }

  stopOrderSimulation(order.id);
  const now = new Date().toISOString();
  const history = [
    ...order.status_history,
    { status: "CANCELLED" as OrderStatus, timestamp: now },
  ];

  const db = getDb();
  db.prepare(
    "UPDATE orders SET status = 'CANCELLED', status_history = ?, updated_at = ? WHERE id = ?"
  ).run(JSON.stringify(history), now, order.id);

  const updated = trackOrder(user, order.id);
  emitOrderUpdate(updated);
  return updated;
}
