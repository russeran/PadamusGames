import { FastifyInstance } from "fastify";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { v4 as uuid } from "uuid";
import { query, withClient } from "../db";

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(2),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

export const registerAuthRoutes = (app: FastifyInstance) => {
  app.post("/auth/register", async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    const existing = await query("select id from users where email = $1", [
      body.email,
    ]);
    if (existing.rows.length > 0) {
      return reply.status(409).send({ error: "email_taken" });
    }

    const passwordHash = await bcrypt.hash(body.password, 10);
    const userId = uuid();

    await withClient(async (client) => {
      await client.query("begin");
      try {
        await client.query(
          "insert into users (id, email, display_name, password_hash) values ($1, $2, $3, $4)",
          [userId, body.email, body.displayName, passwordHash],
        );
        await client.query(
          "insert into wallet_balances (user_id) values ($1)",
          [userId],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    });

    return reply.send({
      user: {
        id: userId,
        email: body.email,
        displayName: body.displayName,
      },
    });
  });

  app.post("/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    const userResult = await query(
      "select id, email, display_name, password_hash from users where email = $1",
      [body.email],
    );
    if (userResult.rows.length === 0) {
      return reply.status(401).send({ error: "invalid_credentials" });
    }

    const user = userResult.rows[0];
    const match = await bcrypt.compare(body.password, user.password_hash);
    if (!match) {
      return reply.status(401).send({ error: "invalid_credentials" });
    }

    const accessToken = app.jwt.sign(
      { sub: user.id, email: user.email },
      { expiresIn: "1h" },
    );
    const refreshToken = app.jwt.sign(
      { sub: user.id, type: "refresh" },
      { expiresIn: "30d" },
    );

    return reply.send({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.display_name,
      },
      tokens: {
        accessToken,
        refreshToken,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    });
  });

  app.post("/auth/refresh", async (request, reply) => {
    const parsed = refreshSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: "invalid_payload" });
    }
    const body = parsed.data;
    let payload: { sub: string; type?: string };
    try {
      payload = app.jwt.verify(body.refreshToken) as {
        sub: string;
        type?: string;
      };
    } catch {
      return reply.status(401).send({ error: "invalid_refresh" });
    }

    if (payload.type !== "refresh") {
      return reply.status(401).send({ error: "invalid_refresh" });
    }

    const accessToken = app.jwt.sign({ sub: payload.sub }, { expiresIn: "1h" });
    const refreshToken = app.jwt.sign(
      { sub: payload.sub, type: "refresh" },
      { expiresIn: "30d" },
    );

    return reply.send({
      tokens: {
        accessToken,
        refreshToken,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      },
    });
  });

  app.get(
    "/auth/me",
    { preHandler: app.authenticate },
    async (request, reply) => {
      const userId = (request.user as { sub: string }).sub;
      const userResult = await query(
        "select id, email, display_name from users where id = $1",
        [userId],
      );
      if (userResult.rows.length === 0) {
        return reply.status(404).send({ error: "user_not_found" });
      }
      const user = userResult.rows[0];
      return reply.send({
        user: {
          id: user.id,
          email: user.email,
          displayName: user.display_name,
        },
      });
    },
  );
};
