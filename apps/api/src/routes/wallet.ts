import { FastifyInstance } from "fastify";
import { z } from "zod";
import { exchangeTokensForChips, getBalanceForUser } from "../services/ledger";

const purchaseSchema = z.object({
  tokens: z.number().positive(),
});

export const registerWalletRoutes = (app: FastifyInstance) => {
  app.get(
    "/wallet/balance",
    { preHandler: app.authenticate },
    async (request, reply) => {
      const userId = (request.user as { sub: string }).sub;
      const balance = await getBalanceForUser(userId);
      return reply.send({ balance });
    },
  );

  app.post(
    "/wallet/buy-chips",
    { preHandler: app.authenticate },
    async (request, reply) => {
      const userId = (request.user as { sub: string }).sub;
      const body = purchaseSchema.parse(request.body);
      const rate = Number(process.env.TOKEN_TO_CHIP_RATE ?? 100);
      const result = await exchangeTokensForChips(userId, body.tokens, rate);
      return reply.send({ rate, result });
    },
  );
};
