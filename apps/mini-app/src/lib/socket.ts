import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@bingo/shared";
import { API_URL } from "./api";

export type BingoClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let shared: BingoClientSocket | null = null;

/** One shared authenticated socket per Mini App session. */
export function getSocket(token: string): BingoClientSocket {
  if (shared) return shared;
  shared = io(API_URL, {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionDelay: 800,
    reconnectionDelayMax: 5000,
  });
  return shared;
}

export function disposeSocket(): void {
  if (!shared) return;
  shared.removeAllListeners();
  shared.disconnect();
  shared = null;
}
