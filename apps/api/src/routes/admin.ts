import { FastifyInstance } from "fastify";
import { z } from "zod";
import { grantCurrency, getLedgerForUser } from "../services/ledger";

const grantSchema = z.object({
  userId: z.string().min(1),
  currency: z.enum(["chips", "tokens"]),
  amount: z.number().positive(),
  note: z.string().optional(),
});

export const registerAdminRoutes = (app: FastifyInstance) => {
  app.post(
    "/admin/grant",
    { preHandler: app.adminGuard },
    async (request, reply) => {
      const body = grantSchema.parse(request.body);
      const record = await grantCurrency(
        body.userId,
        body.currency,
        body.amount,
        {
          note: body.note ?? "admin_grant",
        },
      );
      return reply.send({ record });
    },
  );

  app.get(
    "/admin/ledger/:userId",
    { preHandler: app.adminGuard },
    async (request, reply) => {
      const { userId } = request.params as { userId: string };
      const entries = await getLedgerForUser(userId);
      return reply.send({ entries });
    },
  );
};
