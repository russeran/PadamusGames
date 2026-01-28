import { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  buyIn,
  cashOut,
  getPrivateCardsForUser,
  getTableState,
  joinTable,
  leaveTable,
} from "../services/table";
import { tableBuyIn, tableCashOut } from "../services/ledger";
import { getRecentHands } from "../services/handHistory";

const buyInSchema = z.object({
  tableId: z.string().min(1),
  amount: z.number().positive(),
});

const leaveSchema = z.object({
  tableId: z.string().min(1),
});

const historySchema = z.object({
  limit: z.string().optional(),
});

export const registerTableRoutes = (app: FastifyInstance) => {
  app.get("/table/state", async (_request, reply) => {
    return reply.send({ state: getTableState() });
  });

  app.get(
    "/table/private",
    { preHandler: app.authenticate },
    async (request, reply) => {
      const userId = (request.user as { sub: string }).sub;
      const cards = getPrivateCardsForUser(userId);
      return reply.send({ cards });
    },
  );

  app.get("/table/hands", async (request, reply) => {
    const query = historySchema.parse(request.query ?? {});
    const limit = Math.min(Number(query.limit ?? 20), 100);
    const hands = await getRecentHands(limit);
    return reply.send({ hands });
  });

  app.post("/table/join", { preHandler: app.authenticate }, async (request, reply) => {
    const userId = (request.user as { sub: string }).sub;
    const parsed = leaveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    if (body.tableId !== "table-1") {
      return reply.status(404).send({ error: "table_not_found" });
    }
    const seat = joinTable(userId);
    return reply.send({ seat, state: getTableState() });
  });

  app.post("/table/leave", { preHandler: app.authenticate }, async (request, reply) => {
    const userId = (request.user as { sub: string }).sub;
    const parsed = leaveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    if (body.tableId !== "table-1") {
      return reply.status(404).send({ error: "table_not_found" });
    }
    leaveTable(userId);
    return reply.send({ state: getTableState() });
  });

  app.post("/table/buy-in", { preHandler: app.authenticate }, async (request, reply) => {
    const userId = (request.user as { sub: string }).sub;
    const parsed = buyInSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    if (body.tableId !== "table-1") {
      return reply.status(404).send({ error: "table_not_found" });
    }
    try {
      await tableBuyIn(userId, body.amount);
      const seat = buyIn(userId, body.amount);
      return reply.send({ seat, state: getTableState() });
    } catch (error) {
      const message = error instanceof Error ? error.message : "buyin_failed";
      if (message === "insufficient_chips" || message === "wallet_not_found") {
        return reply.status(400).send({ error: message });
      }
      throw error;
    }
  });

  app.post("/table/cash-out", { preHandler: app.authenticate }, async (request, reply) => {
    const userId = (request.user as { sub: string }).sub;
    const parsed = leaveSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    if (body.tableId !== "table-1") {
      return reply.status(404).send({ error: "table_not_found" });
    }
    try {
      const amount = cashOut(userId);
      await tableCashOut(userId, amount);
      return reply.send({ amount, state: getTableState() });
    } catch (error) {
      const message = error instanceof Error ? error.message : "cashout_failed";
      if (message === "not_seated" || message === "wallet_not_found") {
        return reply.status(400).send({ error: message });
      }
      throw error;
    }
  });
};
