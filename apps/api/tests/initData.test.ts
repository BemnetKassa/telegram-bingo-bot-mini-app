import { describe, expect, it } from "vitest";
import { signInitData, validateInitData, type TelegramInitUser } from "../src/auth/initData";
import { signSession, verifySession } from "../src/auth/jwt";

const TOKEN = "123456:TEST-token";
const user: TelegramInitUser = { id: 42, first_name: "Abebe", username: "abebe", language_code: "am" };

describe("Telegram initData validation", () => {
  it("accepts correctly signed initData", () => {
    const initData = signInitData(user, TOKEN, { startParam: "ref_ABC123" });
    const result = validateInitData(initData, TOKEN, { maxAgeSeconds: 3600 });
    expect(result).not.toBeNull();
    expect(result?.user.id).toBe(42);
    expect(result?.user.first_name).toBe("Abebe");
    expect(result?.startParam).toBe("ref_ABC123");
  });

  it("rejects a tampered user payload", () => {
    const initData = signInitData(user, TOKEN);
    const tampered = initData.replace(encodeURIComponent("Abebe"), encodeURIComponent("Hacker"));
    expect(validateInitData(tampered, TOKEN, { maxAgeSeconds: 3600 })).toBeNull();
  });

  it("rejects a signature made with a different bot token", () => {
    const initData = signInitData(user, "999:OTHER-TOKEN");
    expect(validateInitData(initData, TOKEN, { maxAgeSeconds: 3600 })).toBeNull();
  });

  it("rejects expired initData", () => {
    const old = Math.floor(Date.now() / 1000) - 7200;
    const initData = signInitData(user, TOKEN, { authDate: old });
    expect(validateInitData(initData, TOKEN, { maxAgeSeconds: 3600 })).toBeNull();
    expect(validateInitData(initData, TOKEN, { maxAgeSeconds: 9000 })?.user.id).toBe(42);
  });

  it("rejects missing hash and garbage input", () => {
    expect(validateInitData("user=%7B%7D&auth_date=1", TOKEN, { maxAgeSeconds: 3600 })).toBeNull();
    expect(validateInitData("", TOKEN, { maxAgeSeconds: 3600 })).toBeNull();
    expect(validateInitData("not-a-query-string", TOKEN, { maxAgeSeconds: 3600 })).toBeNull();
  });
});

describe("session JWTs", () => {
  const session = { id: "11111111-1111-4111-8111-111111111111", telegramId: 42, role: "player" as const, firstName: "Abebe" };

  it("round-trips a session", () => {
    const token = signSession(session, "a-strong-secret", 3600);
    expect(verifySession(token, "a-strong-secret")).toEqual(session);
  });

  it("rejects a token signed with another secret", () => {
    const token = signSession(session, "a-strong-secret", 3600);
    expect(verifySession(token, "another-secret")).toBeNull();
  });

  it("rejects malformed tokens", () => {
    expect(verifySession("abc.def.ghi", "a-strong-secret")).toBeNull();
  });
});
