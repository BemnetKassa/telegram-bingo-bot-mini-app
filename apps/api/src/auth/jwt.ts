import jwt from "jsonwebtoken";

export interface SessionUser {
  id: string;
  telegramId: number;
  role: "player" | "admin";
  firstName: string;
}

interface SessionPayload {
  sub: string;
  tg: number;
  role: "player" | "admin";
  name: string;
}

export function signSession(user: SessionUser, secret: string, ttlSeconds: number): string {
  const payload: SessionPayload = { sub: user.id, tg: user.telegramId, role: user.role, name: user.firstName };
  return jwt.sign(payload, secret, { expiresIn: ttlSeconds });
}

export function verifySession(token: string, secret: string): SessionUser | null {
  try {
    const decoded = jwt.verify(token, secret) as Partial<SessionPayload>;
    if (!decoded || typeof decoded.sub !== "string" || typeof decoded.tg !== "number" || typeof decoded.name !== "string") {
      return null;
    }
    return {
      id: decoded.sub,
      telegramId: decoded.tg,
      role: decoded.role === "admin" ? "admin" : "player",
      firstName: decoded.name,
    };
  } catch {
    return null;
  }
}
