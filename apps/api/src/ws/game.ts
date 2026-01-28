import { FastifyInstance } from "fastify";
import { ClientToServerMessage, ServerToClientMessage } from "@padamus/common";
import {
  applyAction,
  getTableState,
  getLastHandResult,
  getPrivateCardsForUser,
  joinTable,
  leaveTable,
  onTableStateChange,
  onPrivateCards,
  onHandResult,
  sitStatus,
} from "../services/table";

const broadcast = (
  clients: Set<any>,
  message: ServerToClientMessage,
) => {
  const payload = JSON.stringify(message);
  clients.forEach((client) => {
    if (client?.readyState === 1 && typeof client.send === "function") {
      client.send(payload);
      return;
    }
    if (typeof client?.write === "function") {
      client.write(payload);
    }
  });
};

export const registerGameSocket = (app: FastifyInstance) => {
  const clients = new Set<any>();
  const clientUsers = new Map<any, string>();

  const unsubscribe = onTableStateChange((state) => {
    broadcast(clients, { type: "table_state", state });
  });
  const unsubscribePrivate = onPrivateCards(({ userId, cards }) => {
    clients.forEach((client) => {
      const mappedUser = clientUsers.get(client);
      if (mappedUser === userId && client.readyState === 1) {
        client.send(JSON.stringify({ type: "private_cards", cards }));
      }
    });
  });
  const unsubscribeResults = onHandResult((payload) => {
    broadcast(clients, {
      type: "hand_result",
      pots: payload.pots,
      winners: payload.winners,
    });
  });

  const getTokenFromRequest = (request: any) => {
    const auth = request.headers?.authorization as string | undefined;
    if (auth && auth.startsWith("Bearer ")) {
      return auth.slice(7);
    }
    const query = request.query as { token?: string } | undefined;
    return query?.token;
  };

  app.get("/ws/game", { websocket: true }, (connection, request) => {
      const wsSocket = (connection as any).socket ?? (connection as any);
      const send = (payload: string) => {
        if (wsSocket?.readyState === 1 && typeof wsSocket.send === "function") {
          wsSocket.send(payload);
          return true;
        }
        if (typeof wsSocket?.write === "function") {
          wsSocket.write(payload);
          return true;
        }
        return false;
      };
      const close = () => {
        if (typeof wsSocket?.close === "function") wsSocket.close();
        if (typeof wsSocket?.end === "function") wsSocket.end();
      };
      const token = getTokenFromRequest(request);
      if (!token) {
        app.log.warn("ws_missing_token");
        send(
          JSON.stringify({ type: "error", message: "missing_token" }),
        );
        close();
        return;
      }

      let userId: string;
      try {
        const payload = app.jwt.verify(token) as { sub: string };
        userId = payload.sub;
      } catch {
        app.log.warn("ws_invalid_token");
        send(
          JSON.stringify({ type: "error", message: "invalid_token" }),
        );
        close();
        return;
      }

      app.log.info({ userId }, "ws_connected");
      clients.add(wsSocket);
      clientUsers.set(wsSocket, userId);
      const privateCards = getPrivateCardsForUser(userId);
      const lastResult = getLastHandResult();
      send(
        JSON.stringify({ type: "table_state", state: getTableState() }),
      );
      if (privateCards) {
        send(
          JSON.stringify({ type: "private_cards", cards: privateCards }),
        );
      }
      if (lastResult) {
        send(
          JSON.stringify({
            type: "hand_result",
            pots: lastResult.pots,
            winners: lastResult.winners,
          }),
        );
      }

      const onMessage = (message: any) => {
        const payload = message.toString();
        let parsed: ClientToServerMessage;
        try {
          parsed = JSON.parse(payload);
        } catch {
          send(
            JSON.stringify({ type: "error", message: "invalid_payload" }),
          );
          return;
        }

        const senderId = clientUsers.get(wsSocket);
        if (!senderId) return;

        try {
          if (parsed.type === "join_table") {
            joinTable(senderId);
          } else if (parsed.type === "leave_table") {
            leaveTable(senderId);
          } else if (parsed.type === "sit_in") {
            sitStatus(senderId, "active");
          } else if (parsed.type === "sit_out") {
            sitStatus(senderId, "out");
          } else if (parsed.type === "bet") {
            applyAction(senderId, "bet", parsed.amount);
          } else if (parsed.type === "call") {
            applyAction(senderId, "call");
          } else if (parsed.type === "check") {
            applyAction(senderId, "check");
          } else if (parsed.type === "fold") {
            applyAction(senderId, "fold");
          }
        } catch (error) {
          send(
            JSON.stringify({
              type: "error",
              message: error instanceof Error ? error.message : "action_failed",
            }),
          );
        }
      };

      if (typeof wsSocket?.on === "function") {
        wsSocket.on("message", onMessage);
      } else if (typeof (connection as any)?.on === "function") {
        (connection as any).on("data", onMessage);
      }

      const cleanup = () => {
        app.log.info({ userId }, "ws_disconnected");
        clients.delete(wsSocket);
        clientUsers.delete(wsSocket);
      };

      if (typeof wsSocket?.on === "function") {
        wsSocket.on("close", cleanup);
        wsSocket.on("error", (error: unknown) => {
          app.log.warn({ userId, error }, "ws_error");
          cleanup();
        });
      } else if (typeof (connection as any)?.on === "function") {
        (connection as any).on("close", cleanup);
        (connection as any).on("error", (error: unknown) => {
          app.log.warn({ userId, error }, "ws_error");
          cleanup();
        });
      }
  });

  app.addHook("onClose", async () => {
    unsubscribe();
    unsubscribePrivate();
    unsubscribeResults();
  });
};
