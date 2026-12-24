import type { Server, Socket } from "socket.io";
import type {
  BingoActionResult,
  BingoClaimResult,
  BingoNotice,
  BingoStake,
  BingoStateEvent,
  BingoWalletEvent,
} from "@bingo/shared";
import { verifySession, type SessionUser } from "../auth/jwt";
import type { AppConfig } from "../config";
import type { Db } from "../db/types";
import { errorPayload } from "../errors";
import { isBingoStake, type BingoEngine } from "../game/bingoEngine";
import { getUserById } from "../services/users";
import { getWallet } from "../services/wallet";

type Ack<T> = (result: T) => void;

function reply<T>(ack: Ack<T> | undefined, result: T): T {
  if (typeof ack === "function") ack(result);
  return result;
}

const userChannel = (userId: string) => `user:${userId}`;

/**
 * Socket.IO gateway for JAH BINGO on the `/bingo` namespace.
 *
 * - Authenticates the handshake with the same session JWT as the REST API.
 * - A socket "watches" the 10 ETB stake table.
 * - Every state change is pushed as a personalized snapshot (own cartela,
 *   taken cartelas by others, called balls, winner, phase).
 * - Wallet balance changes (buy-in debit, win credit, refund) are pushed to
 *   the player's private channel; the current balance is also sent on watch.
 */
export function attachBingo(
  io: Server,
  engine: BingoEngine,
  db: Db,
  config: AppConfig,
): void {
  const nsp = io.of("/bingo");
  // stake -> (socketId -> authenticated user)
  const watchers = new Map<BingoStake, Map<string, SessionUser>>();
  const watchedStake = new Map<string, BingoStake>();

  const sendState = (socket: Socket, user: SessionUser, stake: BingoStake): void => {
    const event: BingoStateEvent = {
      state: engine.getRoundState(stake, user.id),
      serverNow: Date.now(),
    };
    socket.emit("bingo:state", event);
  };

  const sendWallet = async (socket: Socket, userId: string): Promise<void> => {
    try {
      const wallet = await getWallet(db, userId);
      const event: BingoWalletEvent = {
        balance: wallet.balance,
        playBalance: wallet.playBalance,
        mainBalance: wallet.mainBalance,
      };
      socket.emit("bingo:wallet", event);
    } catch (err) {
      console.error("[bingo-socket] balance lookup failed", userId, err);
    }
  };

  const notify = (socket: Socket, notice: BingoNotice): void => {
    socket.emit("bingo:notice", notice);
  };

  const fail = (socket: Socket, err: unknown): BingoActionResult => {
    const payload = errorPayload(err);
    const notice: BingoNotice = { code: payload.code, message: payload.message };
    notify(socket, notice);
    return { ok: false, ...payload };
  };

  nsp.use((socket, next) => {
    const token = typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : "";
    const user = token ? verifySession(token, config.jwtSecret) : null;
    if (!user) {
      next(new Error("unauthorized"));
      return;
    }
    (socket.data as { user?: SessionUser }).user = user;
    next();
  });

  nsp.on("connection", (socket) => {
    const user = (socket.data as { user: SessionUser }).user;
    void socket.join(userChannel(user.id));

    const stopWatching = (): void => {
      const previous = watchedStake.get(socket.id);
      if (previous === undefined) return;
      watchers.get(previous)?.delete(socket.id);
      if (watchers.get(previous)?.size === 0) watchers.delete(previous);
      watchedStake.delete(socket.id);
    };

    socket.on("bingo:watch", async (payload: { stake?: unknown } | undefined, ack?: Ack<BingoActionResult>) => {
      try {
        const stake = payload?.stake;
        if (!isBingoStake(stake)) {
          const result: BingoActionResult = { ok: false, code: "INVALID_STAKE", reason: "Only the 10 ETB table is available." };
          notify(socket, { code: "INVALID_STAKE", message: "Only the 10 ETB table is available." });
          reply(ack, result);
          return;
        }
        if (watchedStake.get(socket.id) !== stake) {
          stopWatching();
          let table = watchers.get(stake);
          if (!table) {
            table = new Map();
            watchers.set(stake, table);
          }
          table.set(socket.id, user);
          watchedStake.set(socket.id, stake);
        }
        sendState(socket, user, stake);
        void sendWallet(socket, user.id);
        reply(ack, { ok: true });
      } catch (err) {
        reply(ack, fail(socket, err));
      }
    });

    socket.on("bingo:refresh", async (_payload: unknown, ack?: Ack<BingoActionResult>) => {
      try {
        const stake = watchedStake.get(socket.id);
        if (stake === undefined) {
          reply(ack, { ok: false, code: "NOT_WATCHING", reason: "Open a table first." });
          return;
        }
        sendState(socket, user, stake);
        void sendWallet(socket, user.id);
        reply(ack, { ok: true });
      } catch (err) {
        reply(ack, fail(socket, err));
      }
    });

    socket.on("bingo:selectCartela", async (payload: { cartela?: unknown } | undefined, ack?: Ack<BingoActionResult>) => {
      try {
        const stake = watchedStake.get(socket.id);
        if (stake === undefined) {
          reply(ack, { ok: false, code: "NOT_WATCHING", reason: "Open a table first." });
          return;
        }
        const raw = payload?.cartela;
        const cartela = raw === null ? null : typeof raw === "number" ? raw : Number.NaN;
        // Always announce the player by their full name (first + last), not username.
        const profile = await getUserById(db, user.id);
        const fullName =
          [profile?.first_name, profile?.last_name].map((part) => (part ?? "").trim()).filter(Boolean).join(" ") ||
          user.firstName ||
          "Player";
        const result = await engine.selectCartela(user.id, fullName, stake, cartela);
        if (!result.ok) {
          // Re-send the authoritative snapshot so an optimistic client selection is reverted.
          // The failure reason travels in the ack; no duplicate notice is emitted.
          sendState(socket, user, stake);
        }
        reply(ack, result);
      } catch (err) {
        reply(ack, fail(socket, err));
      }
    });

    socket.on("bingo:claim", async (payload: { pattern?: unknown; cartela?: unknown } | undefined, ack?: Ack<BingoClaimResult>) => {
      try {
        const stake = watchedStake.get(socket.id);
        if (stake === undefined) {
          reply(ack, { ok: false, code: "NOT_WATCHING", reason: "Open a table first." });
          return;
        }
        const pattern = typeof payload?.pattern === "string" ? payload.pattern : undefined;
        const cartela = typeof payload?.cartela === "number" && Number.isInteger(payload.cartela) ? payload.cartela : undefined;
        const result = await engine.claimBingo(user.id, stake, pattern, cartela);
        // Success/failure is delivered through the ack (and the state broadcast).
        reply(ack, result);
      } catch (err) {
        reply(ack, fail(socket, err));
      }
    });

    socket.on("bingo:leave", async (_payload: unknown, ack?: Ack<BingoActionResult>) => {
      try {
        const stake = watchedStake.get(socket.id);
        if (stake === undefined) {
          reply(ack, { ok: false, code: "NOT_WATCHING", reason: "Open a table first." });
          return;
        }
        await engine.leaveRound(user.id, stake);
        reply(ack, { ok: true });
      } catch (err) {
        reply(ack, fail(socket, err));
      }
    });

    socket.on("disconnect", () => {
      stopWatching();
    });
  });

  engine.setHooks({
    tableChanged(stake) {
      const table = watchers.get(stake);
      if (!table) return;
      const serverNow = Date.now();
      for (const [socketId, user] of table) {
        const socket = nsp.sockets.get(socketId);
        if (!socket) continue;
        const event: BingoStateEvent = {
          state: engine.getRoundState(stake, user.id),
          serverNow,
        };
        socket.emit("bingo:state", event);
      }
    },
    walletUpdated(userId, wallet) {
      const event: BingoWalletEvent = {
        balance: wallet.balance,
        playBalance: wallet.playBalance,
        mainBalance: wallet.mainBalance,
      };
      nsp.to(userChannel(userId)).emit("bingo:wallet", event);
    },
    notifyUser(userId, code, message) {
      const notice: BingoNotice = { code, message };
      nsp.to(userChannel(userId)).emit("bingo:notice", notice);
    },
  });
}
