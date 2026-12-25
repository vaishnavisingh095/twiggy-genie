import { EventEmitter } from "node:events";
import { getDb } from "./db.js";
import type { Order, OrderStatus } from "./types.js";

const LIFECYCLE: OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

const STEP_DELAY_MS = Number(process.env.TWIGGY_SIM_STEP_MS || 4500);

export const orderEvents = new EventEmitter();
orderEvents.setMaxListeners(100);

const activeTimers = new Map<string, NodeJS.Timeout>();

export function startOrderSimulation(orderId: string): void {
  if (activeTimers.has(orderId)) return;

  const scheduleNext = () => {
    const timer = setTimeout(() => {
      activeTimers.delete(orderId);
      const db = getDb();
      const row = db
        .prepare("SELECT status, status_history FROM orders WHERE id = ?")
        .get(orderId) as
        | { status: OrderStatus; status_history: string }
        | undefined;

      if (!row || row.status === "CANCELLED" || row.status === "DELIVERED") {
        return;
      }

      const idx = LIFECYCLE.indexOf(row.status);
      if (idx === -1 || idx >= LIFECYCLE.length - 1) return;

      const nextStatus = LIFECYCLE[idx + 1];
      const now = new Date().toISOString();
      const history = JSON.parse(row.status_history) as Array<{
        status: OrderStatus;
        timestamp: string;
      }>;
      history.push({ status: nextStatus, timestamp: now });

      db.prepare(
        "UPDATE orders SET status = ?, status_history = ?, updated_at = ? WHERE id = ?"
      ).run(nextStatus, JSON.stringify(history), now, orderId);

      orderEvents.emit(`order:${orderId}`, {
        order_id: orderId,
        status: nextStatus,
        status_history: history,
        updated_at: now,
      });

      if (nextStatus !== "DELIVERED") {
        scheduleNext();
      }
    }, STEP_DELAY_MS);

    timer.unref?.();
    activeTimers.set(orderId, timer);
  };

  scheduleNext();
}

export function stopOrderSimulation(orderId: string): void {
  const timer = activeTimers.get(orderId);
  if (timer) {
    clearTimeout(timer);
    activeTimers.delete(orderId);
  }
}

export function emitOrderUpdate(order: Order): void {
  orderEvents.emit(`order:${order.id}`, {
    order_id: order.id,
    status: order.status,
    status_history: order.status_history,
    updated_at: order.updated_at,
  });
}
