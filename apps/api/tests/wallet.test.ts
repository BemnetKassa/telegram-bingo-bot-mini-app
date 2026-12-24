import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { AppInstance } from "../src/app";
import { AppError } from "../src/errors";
import { moveCoins } from "../src/services/wallet";
import { ADMIN_TELEGRAM_ID, TEST_BOT_TOKEN, createTestApp, login, userInitData } from "./helpers";

let app: AppInstance;

beforeEach(async () => {
  app = await createTestApp();
});

afterEach(async () => {
  await app?.close();
});

describe("auth endpoints", () => {
  it("registers a user with a signup grant and a wallet", async () => {
    const body = await login(app, 1001, { firstName: "Abebe" });
    expect(body.balance).toBe(10);
    expect(body.playBalance).toBe(10);
    expect(body.mainBalance).toBe(0);
    expect(body.user.firstName).toBe("Abebe");
    expect(body.user.role).toBe("player");
    expect(body.token).toBeTruthy();

    const me = await request(app.app).get("/api/me").set("Authorization", `Bearer ${body.token}`).expect(200);
    expect(me.body).toMatchObject({ balance: 10, playBalance: 10, mainBalance: 0 });
    expect(me.body.user.telegramId).toBe(1001);

    const ledger = await request(app.app).get("/api/wallet/ledger").set("Authorization", `Bearer ${body.token}`).expect(200);
    expect(ledger.body.entries).toHaveLength(1);
    expect(ledger.body.entries[0]).toMatchObject({
      type: "signup_grant",
      amount: 10,
      balanceAfter: 10,
      walletKind: "play",
    });
  });

  it("logs in an existing user without granting the signup bonus twice", async () => {
    const first = await login(app, 1002);
    const second = await login(app, 1002);
    expect(second.user.id).toBe(first.user.id);
    expect(second.balance).toBe(10);
    const ledger = await request(app.app).get("/api/wallet/ledger").set("Authorization", `Bearer ${second.token}`).expect(200);
    expect(ledger.body.entries).toHaveLength(1);
  });

  it("rejects invalid initData and missing tokens", async () => {
    await request(app.app).post("/api/auth/telegram").send({ initData: "user=%7B%7D&hash=deadbeef" }).expect(401);
    await request(app.app).post("/api/auth/telegram").send({}).expect(400);
    await request(app.app).get("/api/me").expect(401);
    await request(app.app).get("/api/me").set("Authorization", "Bearer nonsense").expect(401);
  });

  it("marks configured admin Telegram IDs as admins", async () => {
    const admin = await login(app, ADMIN_TELEGRAM_ID);
    expect(admin.user.role).toBe("admin");
  });

  it("records a pending referral when launched with a referral start parameter", async () => {
    const referrer = await login(app, 1003);
    const referee = await login(app, 1004, { startParam: `ref_${referrer.user.referralCode}` });
    const rows = await app.db.query<{ referrer_id: string; referee_id: string; status: string }>("SELECT referrer_id, referee_id, status FROM referrals");
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ referrer_id: referrer.user.id, referee_id: referee.user.id, status: "pending" });

    // Unknown referral code is ignored, not an error.
    const other = await login(app, 1005, { startParam: "ref_DOESNOTEXIST" });
    expect(other.balance).toBe(10);
  });

  it("accepts a referral code passed as a login fallback parameter", async () => {
    const referrer = await login(app, 1012);
    const res = await request(app.app)
      .post("/api/auth/telegram")
      .send({ initData: userInitData(1013), startParam: `ref_${referrer.user.referralCode}` })
      .expect(200);
    const rows = await app.db.query<{ status: string }>("SELECT status FROM referrals WHERE referee_id = $1", [res.body.user.id]);
    expect(rows.rows[0]?.status).toBe("pending");

    // Malformed or non-referral parameters are ignored.
    const bogus = await request(app.app)
      .post("/api/auth/telegram")
      .send({ initData: userInitData(1014), startParam: "ref_../../etc" })
      .expect(200);
    const none = await app.db.query("SELECT 1 FROM referrals WHERE referee_id = $1", [bogus.body.user.id]);
    expect(none.rows).toHaveLength(0);
  });

  it("lets the bot look up a referral code only with the shared bot token", async () => {
    const user = await login(app, 1015);
    await request(app.app).get("/api/bot/referral-code?telegramId=1015").expect(401);
    await request(app.app).get("/api/bot/referral-code?telegramId=1015").set("x-bot-token", "wrong").expect(401);
    const ok = await request(app.app)
      .get("/api/bot/referral-code?telegramId=1015")
      .set("x-bot-token", TEST_BOT_TOKEN)
      .expect(200);
    expect(ok.body).toEqual({ referralCode: user.user.referralCode, telegramId: 1015 });
    await request(app.app)
      .get("/api/bot/referral-code?telegramId=999999")
      .set("x-bot-token", TEST_BOT_TOKEN)
      .expect(404);
  });
});

describe("daily bonus removal", () => {
  it("only grants the 10 ETB welcome bonus and no longer exposes a daily bonus endpoint", async () => {
    const user = await login(app, 1006);
    expect(user.balance).toBe(10);

    const res = await request(app.app)
      .post("/api/wallet/daily-bonus")
      .set("Authorization", `Bearer ${user.token}`);
    expect(res.status).toBe(404);

    const config = await request(app.app).get("/api/config").expect(200);
    expect(config.body).toMatchObject({ startingGrant: 10 });
    expect(config.body).not.toHaveProperty("dailyBonus");
  });
});

describe("ledger primitives", () => {
  it("is idempotent: the same key credits exactly once", async () => {
    const user = await login(app, 1007);
    const a = await moveCoins(app.db, { userId: user.user.id, type: "admin_credit", amount: 50, idempotencyKey: "test:key:1" });
    const b = await moveCoins(app.db, { userId: user.user.id, type: "admin_credit", amount: 50, idempotencyKey: "test:key:1" });
    expect(a.balance).toBe(60);
    expect(b.balance).toBe(60);
    expect(a.duplicate).toBe(false);
    expect(b.duplicate).toBe(true);
    const sum = await app.db.query<{ total: string }>("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE wallet_id = $1", [user.user.id]);
    expect(Number(sum.rows[0].total)).toBe(60);
  });

  it("never lets the Play Wallet balance go negative", async () => {
    const user = await login(app, 1008);
    await expect(
      moveCoins(app.db, {
        userId: user.user.id,
        type: "admin_debit",
        amount: -501,
        walletKind: "play",
        idempotencyKey: "test:overdraw",
      }),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
    const check = await app.db.query<{ play_balance: number }>("SELECT play_balance FROM wallets WHERE user_id = $1", [user.user.id]);
    expect(check.rows[0].play_balance).toBe(10);
  });

  it("handles parallel debits without overdrawing", async () => {
    const user = await login(app, 1009);
    const attempts = Array.from({ length: 15 }, (_, i) =>
      moveCoins(app.db, {
        userId: user.user.id,
        type: "admin_debit",
        amount: -1,
        walletKind: "play",
        idempotencyKey: `test:parallel:${i}`,
      }).then(
        (r) => ({ ok: true as const, balance: r.balance }),
        (e) => ({ ok: false as const, code: e instanceof AppError ? e.code : String(e) }),
      ),
    );
    const results = await Promise.all(attempts);
    const succeeded = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    expect(succeeded).toHaveLength(10); // the 10 ETB grant (Play Wallet) can fund exactly 10 one-birr debits
    expect(failed).toHaveLength(5);
    expect(failed.every((f) => !f.ok && f.code === "INSUFFICIENT_FUNDS")).toBe(true);

    const wallet = await app.db.query<{ play_balance: number }>("SELECT play_balance FROM wallets WHERE user_id = $1", [user.user.id]);
    const ledger = await app.db.query<{ total: string }>("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_entries WHERE wallet_id = $1", [user.user.id]);
    expect(Number(wallet.rows[0].play_balance)).toBe(0);
    expect(Number(ledger.rows[0].total)).toBe(0);
  });

  it("handles parallel requests with the same idempotency key", async () => {
    const user = await login(app, 1010);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => moveCoins(app.db, { userId: user.user.id, type: "admin_credit", amount: 25, idempotencyKey: "test:same-key" })),
    );
    expect(results.every((r) => r.balance === 35)).toBe(true);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
  });
});

describe("admin adjustments", () => {
  it("lets an admin credit a user with an audit trail and rejects non-admins", async () => {
    const admin = await login(app, ADMIN_TELEGRAM_ID);
    const player = await login(app, 1011);

    await request(app.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${player.token}`)
      .send({ targetTelegramId: 1011, amount: 100, reason: "test", idempotencyKey: "k1" })
      .expect(403);

    const res = await request(app.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ targetTelegramId: 1011, amount: 250, reason: "support compensation", idempotencyKey: "adjust-1" })
      .expect(200);
    expect(res.body).toMatchObject({ userId: player.user.id, balance: 260, duplicate: false });

    // Replay with the same key is a no-op.
    const replay = await request(app.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ targetTelegramId: 1011, amount: 250, reason: "support compensation", idempotencyKey: "adjust-1" })
      .expect(200);
    expect(replay.body).toMatchObject({ balance: 260, duplicate: true });

    const audit = await request(app.app).get("/api/admin/audit").set("Authorization", `Bearer ${admin.token}`).expect(200);
    expect(audit.body.rows).toHaveLength(1);
    expect(audit.body.rows[0]).toMatchObject({ action: "balance_adjust", targetUserId: player.user.id });

    await request(app.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${admin.token}`)
      .send({ targetTelegramId: 1011, amount: -99999, reason: "too much", idempotencyKey: "adjust-2" })
      .expect(400);

    await request(app.app).post("/api/admin/adjust").set("Authorization", `Bearer ${admin.token}`).send({ targetUserId: "00000000-0000-4000-8000-000000000000", amount: 5, reason: "x", idempotencyKey: "adjust-3" }).expect(404);
  });
});
