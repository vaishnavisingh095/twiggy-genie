import fs from "node:fs";
import path from "node:path";

try {
  process.loadEnvFile?.();
} catch {
  // .env is optional
}
import cors from "cors";
import express from "express";
import type { Request, Response, NextFunction } from "express";
import {
  createEvalUserToken,
  loginUser,
  signupUser,
  updateUserProfile,
  verifyToken,
} from "./auth.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  listUserOrders,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from "./commerce.js";
import { getDb } from "./db.js";
import {
  addGroupOrderItem,
  checkoutGroupOrder,
  createGroupOrder,
  getGroupOrder,
  importGroupOrderToHostCart,
} from "./group-orders.js";
import { handleMcpRequest } from "./mcp.js";
import { orderEvents } from "./order-simulator.js";
import { runGenieAgent, type ChatMessage } from "./agent.js";
import type { DietType, UserProfile } from "./types.js";

// Initialize DB & seed dataset on startup
getDb();

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

interface AuthedRequest extends Request {
  user?: UserProfile;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  const queryToken = typeof req.query.token === "string" ? req.query.token : null;
  const token =
    header && header.startsWith("Bearer ") ? header.slice(7).trim() : queryToken;

  if (!token) {
    res.status(401).json({ error: "Missing bearer token." });
    return;
  }
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: "Invalid or expired token." });
    return;
  }
  req.user = user;
  next();
}

// Health check
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "twiggy-genie" });
});

// Required contract: POST /api/eval/token
app.post("/api/eval/token", (req, res) => {
  try {
    const { diet, allergens, city, budget, name, address } = req.body ?? {};
    const { token, user } = createEvalUserToken({
      diet: diet as DietType | undefined,
      allergens: Array.isArray(allergens) ? allergens : [],
      city: typeof city === "string" ? city : "Bengaluru",
      budget: typeof budget === "number" ? budget : 500,
      name: typeof name === "string" ? name : undefined,
      address: typeof address === "string" ? address : undefined,
    });
    res.json({ token, user_id: user.id });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Auth endpoints (M1)
app.post("/api/auth/signup", (req, res) => {
  try {
    const { email, password, name, city, address, diet, allergens, budget } =
      req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ error: "Email and password are required." });
      return;
    }
    const result = signupUser({
      email,
      password,
      name: name || "Foodie",
      city: city || "Bengaluru",
      address: address || "Indiranagar, Bengaluru",
      diet: diet || "veg",
      allergens: Array.isArray(allergens) ? allergens : [],
      budget: typeof budget === "number" ? budget : 500,
    });
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/auth/login", (req, res) => {
  try {
    const { email, password } = req.body ?? {};
    if (!email || !password) {
      res.status(400).json({ error: "Email and password are required." });
      return;
    }
    res.json(loginUser(email, password));
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/profile", requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

app.put("/api/profile", requireAuth, (req: AuthedRequest, res) => {
  try {
    const updated = updateUserProfile(req.user!.id, req.body ?? {});
    res.json({ user: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Commerce API (M2)
app.get("/api/restaurants", requireAuth, (req: AuthedRequest, res) => {
  try {
    const q = req.query;
    const restaurants = searchRestaurants(req.user!, {
      city: typeof q.city === "string" ? q.city : undefined,
      cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
      query: typeof q.query === "string" ? q.query : undefined,
      max_price: q.max_price ? Number(q.max_price) : undefined,
      min_rating: q.min_rating ? Number(q.min_rating) : undefined,
      max_eta: q.max_eta ? Number(q.max_eta) : undefined,
      spice_level: q.spice_level ? Number(q.spice_level) : undefined,
      open_only: q.open_only === "false" ? false : true,
      limit: q.limit ? Number(q.limit) : 20,
    });
    res.json({ restaurants });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/restaurants/:id/menu", requireAuth, (req: AuthedRequest, res) => {
  try {
    const id = String(req.params.id);
    const menu = getMenu(req.user!, id, {
      include_unsafe: req.query.include_unsafe === "true",
      query: typeof req.query.query === "string" ? req.query.query : undefined,
      max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
    });
    res.json(menu);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/cart", requireAuth, (req: AuthedRequest, res) => {
  res.json(viewCart(req.user!));
});

app.post("/api/cart/items", requireAuth, (req: AuthedRequest, res) => {
  try {
    const { dish_id, quantity, replace_cart_on_different_restaurant } =
      req.body ?? {};
    const cart = addToCart(req.user!, dish_id, quantity ?? 1, {
      replace_cart_on_different_restaurant: Boolean(
        replace_cart_on_different_restaurant
      ),
    });
    res.json(cart);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.patch("/api/cart/items/:dishId", requireAuth, (req: AuthedRequest, res) => {
  try {
    const cart = updateCartItem(
      req.user!,
      String(req.params.dishId),
      Number(req.body?.quantity ?? 0)
    );
    res.json(cart);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete("/api/cart", requireAuth, (req: AuthedRequest, res) => {
  res.json(clearCart(req.user!));
});

app.post("/api/orders/preview", requireAuth, (req: AuthedRequest, res) => {
  try {
    const maxTotal =
      typeof req.body?.max_total === "number" ? req.body.max_total : undefined;
    res.json(previewOrder(req.user!, { max_total: maxTotal }));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/orders", requireAuth, (req: AuthedRequest, res) => {
  try {
    const { confirmation_id, confirm_above_2000 } = req.body ?? {};
    const order = placeOrder(req.user!, confirmation_id, {
      confirm_above_2000: Boolean(confirm_above_2000),
    });
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/orders", requireAuth, (req: AuthedRequest, res) => {
  res.json({ orders: listUserOrders(req.user!) });
});

app.get("/api/orders/:id", requireAuth, (req: AuthedRequest, res) => {
  try {
    res.json(trackOrder(req.user!, String(req.params.id)));
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/orders/:id/cancel", requireAuth, (req: AuthedRequest, res) => {
  try {
    res.json(cancelOrder(req.user!, String(req.params.id)));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// G3: Live order tracking pushed via SSE
app.get("/api/orders/:id/stream", requireAuth, (req: AuthedRequest, res) => {
  try {
    const order = trackOrder(req.user!, String(req.params.id));
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendEvent = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    sendEvent({
      order_id: order.id,
      status: order.status,
      status_history: order.status_history,
      updated_at: order.updated_at,
    });

    const listener = (payload: unknown) => sendEvent(payload);
    orderEvents.on(`order:${order.id}`, listener);

    req.on("close", () => {
      orderEvents.off(`order:${order.id}`, listener);
    });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Genie streaming chat endpoint (SSE)
app.post("/api/chat", requireAuth, async (req: AuthedRequest, res) => {
  const messages = (req.body?.messages ?? []) as ChatMessage[];
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runGenieAgent(req.user!, messages, (ev) => {
      send(ev.type, ev.data);
    });
  } catch (err) {
    send("error", { error: err instanceof Error ? err.message : String(err) });
  } finally {
    res.end();
  }
});

// Trust Report (read-only static eval artifact; live server guardrails are always ON)
app.get("/api/trust-report", (_req, res) => {
  const reportPath = path.resolve(process.cwd(), "data/trust-report.json");
  if (!fs.existsSync(reportPath)) {
    res.status(404).json({ error: "Trust report not generated yet. Run npm run trust-report." });
    return;
  }
  res.json(JSON.parse(fs.readFileSync(reportPath, "utf8")));
});

// Group Ordering (Bonus: friends add items from a shared link)
app.post("/api/group-orders", requireAuth, (req: AuthedRequest, res) => {
  try {
    const group = createGroupOrder(req.user!, req.body?.restaurant_id);
    res.json(group);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/group-orders/:code", (req, res) => {
  try {
    const group = getGroupOrder(String(req.params.code));
    const db = getDb();
    const openRestaurants = db
      .prepare("SELECT id, name, cuisine, rating FROM restaurants WHERE LOWER(city) = LOWER(?) AND is_open = 1 LIMIT 8")
      .all(group.city);
    const dishes = group.restaurant_id
      ? db.prepare("SELECT id, name, price, veg_type, spice_level FROM dishes WHERE restaurant_id = ? LIMIT 12").all(group.restaurant_id)
      : [];
    res.json({ group, open_restaurants: openRestaurants, dishes });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/group-orders/:code/items", (req, res) => {
  try {
    const { dish_id, quantity, added_by, diet, allergens } = req.body ?? {};
    const group = addGroupOrderItem(
      String(req.params.code),
      String(dish_id || ""),
      Number(quantity ?? 1),
      String(added_by || "Friend"),
      diet,
      allergens
    );
    res.json(group);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/group-orders/:code/import", requireAuth, (req: AuthedRequest, res) => {
  try {
    const cart = importGroupOrderToHostCart(req.user!, String(req.params.code));
    res.json(cart);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/group-orders/:code/checkout", requireAuth, (req: AuthedRequest, res) => {
  try {
    const { confirmation_id, confirm_above_2000 } = req.body ?? {};
    const order = checkoutGroupOrder(
      req.user!,
      String(req.params.code),
      String(confirmation_id || ""),
      { confirm_above_2000: Boolean(confirm_above_2000) }
    );
    res.json(order);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Remote Streamable HTTP MCP endpoint (M3)
app.all("/mcp", (req, res) => {
  void handleMcpRequest(req, res);
});

// Serve built React SPA in production
const clientDistDir = path.resolve(process.cwd(), "dist/client");
if (fs.existsSync(clientDistDir)) {
  app.use(express.static(clientDistDir));
  app.get("/{*path}", (req, res, next) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/mcp")) {
      next();
      return;
    }
    res.sendFile(path.join(clientDistDir, "index.html"));
  });
}

const PORT = Number(process.env.PORT || 3001);
if (process.env.NODE_ENV !== "test") {
  app.listen(PORT, () => {
    console.log(`Twiggy Genie server running on http://localhost:${PORT}`);
    console.log(`Remote MCP endpoint: http://localhost:${PORT}/mcp`);
  });
}

export { app };
