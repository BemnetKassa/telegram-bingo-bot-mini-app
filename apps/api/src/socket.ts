import type { Server } from "socket.io";
import type { AppConfig } from "./config";
import { verifySession, type SessionUser } from "./auth/jwt";
import { AppError, errorPayload } from "./errors";
import type { GameEngine } from "./game/engine";

const roomChannel = (roomId: string) => `room:${roomId}`;
const userChannel = (userId: string) => `user:${userId}`;

/**
 * Socket.IO gateway: authenticates the handshake JWT, tracks which users are
 * subscribed to each room, and forwards player intents to the engine.
 */
export function attachSockets(io: Server, engine: GameEngine, config: AppConfig): void {
  // roomId -> (socketId -> userId)
  const roomSockets = new Map<string, Map<string, string>>();

  engine.setHooks({
    emitRoom(roomId, event, payload) {
      io.to(roomChannel(roomId)).emit(event, payload);
    },
    emitUser(userId, event, payload) {
      io.to(userChannel(userId)).emit(event, payload);
    },
    subscribers(roomId) {
      const map = roomSockets.get(roomId);
      return map ? Array.from(new Set(map.values())) : [];
    },
  });

  io.use((socket, next) => {
    const token = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
    const user = token ? verifySession(token, config.jwtSecret) : null;
    if (!user) {
      next(new Error("unauthorized"));
      return;
    }
    (socket.data as { user?: SessionUser }).user = user;
    next();
  });

  io.on("connection", (socket) => {
    const user = (socket.data as { user: SessionUser }).user;
    void socket.join(userChannel(user.id));
    const subscribedRooms = new Set<string>();

    const fail = (err: unknown) => {
      socket.emit("error:message", errorPayload(err));
    };

    const unsubscribe = (roomId: string) => {
      const map = roomSockets.get(roomId);
      if (!map) return;
      map.delete(socket.id);
      if (map.size === 0) roomSockets.delete(roomId);
      void socket.leave(roomChannel(roomId));
      subscribedRooms.delete(roomId);
    };

    socket.on("disconnect", () => {
      for (const roomId of Array.from(subscribedRooms)) unsubscribe(roomId);
    });

    socket.on("room:subscribe", (payload: { roomId?: unknown } | undefined) => {
      const roomId = typeof payload?.roomId === "string" ? payload.roomId : "";
      const summary = engine.getRoomSummary(roomId);
      if (!summary) {
        fail(new AppError("ROOM_NOT_FOUND", "Room not found", 404));
        return;
      }
      void socket.join(roomChannel(roomId));
      let sockets = roomSockets.get(roomId);
      if (!sockets) {
        sockets = new Map();
        roomSockets.set(roomId, sockets);
      }
      sockets.set(socket.id, user.id);
      subscribedRooms.add(roomId);
      socket.emit("room:update", summary);
      const queue = engine.queueState(roomId, user.id);
      if (queue) socket.emit("queue:state", queue);
      socket.emit("game:snapshot", engine.getSnapshot(roomId, user.id));
    });

    socket.on("room:unsubscribe", (payload: { roomId?: unknown } | undefined) => {
      const roomId = typeof payload?.roomId === "string" ? payload.roomId : "";
      if (roomId) unsubscribe(roomId);
    });

    socket.on("room:join", async (payload: { roomId?: unknown; cardCount?: unknown } | undefined) => {
      try {
        const roomId = typeof payload?.roomId === "string" ? payload.roomId : "";
        const cardCount = Number(payload?.cardCount);
        const summary = await engine.joinRoom(user.id, user.firstName, roomId, cardCount);
        socket.emit("room:update", summary);
      } catch (err) {
        fail(err);
      }
    });

    socket.on("room:leave", async (payload: { roomId?: unknown } | undefined) => {
      try {
        const roomId = typeof payload?.roomId === "string" ? payload.roomId : "";
        const summary = await engine.leaveRoom(user.id, roomId);
        socket.emit("room:update", summary);
      } catch (err) {
        fail(err);
      }
    });

    socket.on("claim:bingo", async (payload: { roomId?: unknown; claimType?: unknown } | undefined) => {
      try {
        const roomId = typeof payload?.roomId === "string" ? payload.roomId : "";
        const claimType = payload?.claimType === "full_house" ? "full_house" : payload?.claimType === "line" ? "line" : null;
        if (!claimType) throw new AppError("VALIDATION", "Invalid claim type");
        await engine.claimBingo(user.id, roomId, claimType);
      } catch (err) {
        fail(err);
      }
    });
  });
}
