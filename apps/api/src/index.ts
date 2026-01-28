import Fastify from "fastify";
import websocket from "@fastify/websocket";
import jwt from "@fastify/jwt";
import cors from "@fastify/cors";
import { registerAuthRoutes } from "./routes/auth";
import { registerAdminRoutes } from "./routes/admin";
import { registerWalletRoutes } from "./routes/wallet";
import { registerTableRoutes } from "./routes/table";
import { registerGameSocket } from "./ws/game";

const app = Fastify({ logger: true });

app.register(websocket);
app.register(jwt, {
  secret: process.env.JWT_SECRET ?? "dev-secret",
});
app.register(cors, {
  origin: ["http://localhost:5173"],
  credentials: true,
});

app.decorate("authenticate", async (request, reply) => {
  try {
    await request.jwtVerify();
  } catch {
    reply.status(401).send({ error: "unauthorized" });
  }
});

app.decorate("adminGuard", async (request, reply) => {
  const key = request.headers["x-admin-key"];
  if (!key || key !== process.env.ADMIN_API_KEY) {
    reply.status(403).send({ error: "forbidden" });
  }
});

app.get("/health", async () => ({ ok: true }));

registerAuthRoutes(app);
registerAdminRoutes(app);
registerWalletRoutes(app);
registerTableRoutes(app);
app.register(async (instance) => {
  registerGameSocket(instance);
});

const start = async () => {
  try {
    await app.listen({ port: 3001, host: "0.0.0.0" });
  } catch (error) {
    app.log.error(error);
    process.exit(1);
  }
};

start();
