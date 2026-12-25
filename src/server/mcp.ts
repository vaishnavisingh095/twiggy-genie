import { randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { verifyToken } from "./auth.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  updateCartItem,
  viewCart,
} from "./commerce.js";
import type { UserProfile } from "./types.js";

function okResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
  };
}

export function createTwiggyMcpServer(user: UserProfile): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants in the user's city (or specified city) with dietary, allergen, price, rating, spice, and ETA filters. Automatically respects the authenticated user's diet and allergen profile.",
      inputSchema: {
        city: z.string().optional().describe("City name (defaults to user's city)"),
        cuisine: z.string().optional().describe("Cuisine filter, e.g. South Indian, Biryani, Chinese"),
        query: z.string().optional().describe("Keyword matching dish name, restaurant name, or cuisine"),
        max_price: z.number().positive().optional().describe("Maximum dish price in INR"),
        min_rating: z.number().min(1).max(5).optional().describe("Minimum restaurant rating"),
        max_eta: z.number().positive().optional().describe("Maximum delivery ETA in minutes"),
        spice_level: z.number().int().min(1).max(5).optional().describe("Minimum spice level (1-5)"),
        open_only: z.boolean().optional().describe("Only return currently open restaurants (default true)"),
        limit: z.number().int().min(1).max(30).optional().describe("Max results to return (default 15)"),
      },
    },
    async (args) => {
      try {
        const results = searchRestaurants(user, args);
        const closedMatches =
          results.length === 0 && args.query && args.open_only !== false
            ? searchRestaurants(user, { ...args, open_only: false })
                .filter((r) => !r.is_open)
                .map((r) => ({
                  id: r.id,
                  name: r.name,
                  city: r.city,
                  open_hours: r.open_hours,
                  is_open: r.is_open,
                }))
            : [];
        return okResult({
          user_profile: {
            city: user.city,
            diet: user.diet,
            allergens: user.allergens,
            budget: user.budget,
          },
          count: results.length,
          restaurants: results,
          ...(closedMatches.length > 0 ? { closed_matches: closedMatches } : {}),
        });
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Get a restaurant's details and menu items with ETA, filtered for the authenticated user's diet and allergens.",
      inputSchema: {
        restaurant_id: z.string().describe("Restaurant ID, e.g. R001"),
        query: z.string().optional().describe("Optional dish name search filter"),
        max_price: z.number().positive().optional().describe("Optional max dish price in INR"),
        include_unsafe: z
          .boolean()
          .optional()
          .describe("Include dishes blocked by diet/allergens with blocked_reason (default false)"),
      },
    },
    async (args) => {
      try {
        const menu = getMenu(user, args.restaurant_id, {
          query: args.query,
          max_price: args.max_price,
          include_unsafe: args.include_unsafe,
        });
        return okResult(menu);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "add_to_cart",
    {
      title: "Add Dish to Cart",
      description:
        "Add a dish to the user's cart. Enforces open-restaurant, dietary, and allergen guardrails in code.",
      inputSchema: {
        dish_id: z.string().describe("Dish ID, e.g. D0001"),
        quantity: z.number().int().min(1).max(50).default(1).describe("Quantity to add"),
        replace_cart_on_different_restaurant: z
          .boolean()
          .optional()
          .describe("If true, clears existing cart when adding from a different restaurant"),
      },
    },
    async (args) => {
      try {
        const cart = addToCart(user, args.dish_id, args.quantity ?? 1, {
          replace_cart_on_different_restaurant: args.replace_cart_on_different_restaurant,
        });
        return okResult(cart);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "update_cart_item",
    {
      title: "Update Cart Item Quantity",
      description: "Update quantity of a dish in the cart (set 0 to remove) or clear cart.",
      inputSchema: {
        dish_id: z.string().describe("Dish ID in cart"),
        quantity: z.number().int().min(0).max(50).describe("New quantity (0 removes item)"),
      },
    },
    async (args) => {
      try {
        return okResult(updateCartItem(user, args.dish_id, args.quantity));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "clear_cart",
    {
      title: "Clear Cart",
      description: "Remove all items from the user's cart.",
      inputSchema: {},
    },
    async () => {
      try {
        return okResult(clearCart(user));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description: "View the authenticated user's current cart, total, and ETA.",
      inputSchema: {},
    },
    async () => {
      try {
        return okResult(viewCart(user));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Validate the current cart and generate a short-lived confirmation_id required by place_order. Clients MUST send max_total whenever the user states a per-request budget (e.g. 'under ₹300') so the server can enforce it in code. Also indicates if the order exceeds ₹2,000.",
      inputSchema: {
        max_total: z
          .number()
          .positive()
          .optional()
          .describe("Per-request maximum total budget in INR; send whenever the user states a budget"),
      },
    },
    async (args) => {
      try {
        return okResult(previewOrder(user, { max_total: args.max_total }));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "place_order",
    {
      title: "Place Order",
      description:
        "Place an order using a valid, unexpired confirmation_id from preview_order. Orders above ₹2,000 require confirm_above_2000=true.",
      inputSchema: {
        confirmation_id: z.string().describe("Confirmation ID returned by preview_order"),
        confirm_above_2000: z
          .boolean()
          .optional()
          .describe("Must be true when order total exceeds ₹2,000 after explicit user confirmation"),
      },
    },
    async (args) => {
      try {
        const order = placeOrder(user, args.confirmation_id, {
          confirm_above_2000: args.confirm_above_2000,
        });
        return okResult(order);
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description: "Track live status of an existing order belonging to the user.",
      inputSchema: {
        order_id: z.string().describe("Order ID, e.g. ORD-XXXXXXXX"),
      },
    },
    async (args) => {
      try {
        return okResult(trackOrder(user, args.order_id));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description: "Cancel an order if it has not yet gone OUT_FOR_DELIVERY or DELIVERED.",
      inputSchema: {
        order_id: z.string().describe("Order ID to cancel"),
      },
    },
    async (args) => {
      try {
        return okResult(cancelOrder(user, args.order_id));
      } catch (err) {
        return errResult(err);
      }
    }
  );

  return server;
}

interface McpSession {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  userId: string;
}

const sessions = new Map<string, McpSession>();

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  return authHeader.slice(7).trim() || null;
}

export async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: "Missing Authorization: Bearer <token> header." });
    return;
  }

  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: "Invalid or expired bearer token." });
    return;
  }

  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  if (sessionId && sessions.has(sessionId)) {
    const session = sessions.get(sessionId)!;
    if (session.userId !== user.id) {
      res.status(403).json({ error: "Session does not belong to this bearer token." });
      return;
    }
    await session.transport.handleRequest(req, res, req.body);
    return;
  }

  if (req.method === "POST" && isInitializeRequest(req.body)) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (newSessionId) => {
        sessions.set(newSessionId, { transport, server, userId: user.id });
      },
    });
    const server = createTwiggyMcpServer(user);
    transport.onclose = () => {
      if (transport.sessionId) {
        sessions.delete(transport.sessionId);
      }
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return;
  }

  // Stateless fallback for direct JSON-RPC calls without a prior initialize/session header.
  if (req.method === "POST") {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    const server = createTwiggyMcpServer(user);
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return;
  }

  res.status(400).json({
    error: "Invalid MCP request: missing or unknown Mcp-Session-Id.",
  });
}
