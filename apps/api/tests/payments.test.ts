import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { ADMIN_TELEGRAM_ID, createTestApp, login, TEST_BOT_TOKEN } from "./helpers";
import type { AppInstance } from "../src/app";

const botHeader = { "x-bot-token": TEST_BOT_TOKEN };

async function registerFromBot(instance: AppInstance, telegramId: number, firstName = `Player${telegramId}`) {
  const res = await request(instance.app).post("/api/bot/register").set(botHeader).send({ telegramId, firstName });
  expect(res.status).toBe(200);
  return res.body as { created: boolean; balance: number; referralCode: string };
}

async function registerPhone(instance: AppInstance, telegramId: number, phone: string) {
  return request(instance.app).post("/api/bot/register-phone").set(botHeader).send({ telegramId, phone });
}

async function createRequest(instance: AppInstance, body: Record<string, unknown>) {
  return request(instance.app).post("/api/bot/payment-request").set(botHeader).send(body);
}

async function insertFinishedGames(instance: AppInstance, telegramId: number, count: number) {
  const user = await instance.db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [telegramId]);
  const userId = user.rows[0].id;
  for (let i = 0; i < count; i += 1) {
    const gameId = randomUUID();
    await instance.db.query(
      `INSERT INTO games (id, room_id, status, seed_hash, created_at, ended_at)
       VALUES ($1, '00000000-0000-4000-8000-000000000001', 'finished', 'hash', now(), now())`,
      [gameId],
    );
    await instance.db.query(
      `INSERT INTO game_players (game_id, player_key, user_id, display_name, is_bot, card_count, paid_amount)
       VALUES ($1, $2, $3, 'Test', FALSE, 1, 10)`,
      [gameId, `u:${userId}`, userId],
    );
  }
}

describe("phone registration, deposits and withdrawals", () => {
  let instance: AppInstance;

  beforeAll(async () => {
    instance = await createTestApp();
    // The admin must have opened the bot once so the account exists.
    await registerFromBot(instance, ADMIN_TELEGRAM_ID, "Admin");
  });

  afterAll(async () => {
    await instance.close();
  });

  it("registers a phone number once and rejects duplicates and invalid numbers", async () => {
    await registerFromBot(instance, 810001, "Abebe");

    const invalid = await registerPhone(instance, 810001, "12345");
    expect(invalid.status).toBe(400);

    const ok = await registerPhone(instance, 810001, "0912 345 678");
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, phone: "+251912345678" });

    const again = await registerPhone(instance, 810001, "0912345678");
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_REGISTERED");

    await registerFromBot(instance, 810002, "Sara");
    const taken = await registerPhone(instance, 810002, "0912345678");
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe("PHONE_TAKEN");

    const profile = await request(instance.app).get("/api/bot/profile?telegramId=810001").set(botHeader);
    expect(profile.body).toMatchObject({
      found: true,
      registered: true,
      phone: "+251912345678",
      gamesPlayed: 0,
      minGamesForWithdraw: 10,
    });
    const session = await login(instance, 810001);
    expect(session.user.phone).toBe("+251912345678");
  });

  it("lets a new Mini App player register a phone number on first login", async () => {
    const session = await login(instance, 810010, { firstName: "MiniPlayer" });
    expect(session.user.phone).toBeNull();

    const unauthenticated = await request(instance.app)
      .post("/api/me/phone")
      .send({ phone: "0966666666" });
    expect(unauthenticated.status).toBe(401);

    const invalid = await request(instance.app)
      .post("/api/me/phone")
      .set("Authorization", `Bearer ${session.token}`)
      .send({ phone: "12345" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION");

    const ok = await request(instance.app)
      .post("/api/me/phone")
      .set("Authorization", `Bearer ${session.token}`)
      .send({ phone: "0966 666 666" });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ ok: true, phone: "+251966666666" });

    const me = await request(instance.app)
      .get("/api/me")
      .set("Authorization", `Bearer ${session.token}`);
    expect(me.body.user.phone).toBe("+251966666666");

    const relogin = await login(instance, 810010);
    expect(relogin.user.phone).toBe("+251966666666");

    const again = await request(instance.app)
      .post("/api/me/phone")
      .set("Authorization", `Bearer ${session.token}`)
      .send({ phone: "0966666666" });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_REGISTERED");

    const other = await login(instance, 810011);
    const taken = await request(instance.app)
      .post("/api/me/phone")
      .set("Authorization", `Bearer ${other.token}`)
      .send({ phone: "0966666666" });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe("PHONE_TAKEN");
  });

  it("requires phone registration before a deposit request", async () => {
    await registerFromBot(instance, 810003, "Unregistered");
    const res = await createRequest(instance, {
      telegramId: 810003,
      kind: "deposit",
      method: "telebirr",
      amount: 50,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("NOT_REGISTERED");
  });

  it("creates a pending deposit and lets an admin approve it exactly once", async () => {
    await registerFromBot(instance, 810004, "Depositor");
    await registerPhone(instance, 810004, "0911111111");
    const created = await createRequest(instance, {
      telegramId: 810004,
      kind: "deposit",
      method: "telebirr",
      amount: 75,
    });
    expect(created.status).toBe(200);
    expect(created.body.request).toMatchObject({ kind: "deposit", method: "telebirr", amount: 75, status: "pending" });
    const requestId = created.body.request.id as string;

    const list = await request(instance.app)
      .get(`/api/bot/admin/payments?telegramId=${ADMIN_TELEGRAM_ID}&status=pending`)
      .set(botHeader);
    expect(list.status).toBe(200);
    expect(list.body.requests.some((r: { id: string }) => r.id === requestId)).toBe(true);

    const notAdmin = await request(instance.app)
      .post("/api/bot/admin/payments/approve")
      .set(botHeader)
      .send({ telegramId: 810004, requestId });
    expect(notAdmin.status).toBe(403);

    const approve = await request(instance.app)
      .post("/api/bot/admin/payments/approve")
      .set(botHeader)
      .send({ telegramId: ADMIN_TELEGRAM_ID, requestId: requestId.slice(0, 8) });
    expect(approve.status).toBe(200);
    expect(approve.body).toMatchObject({ balance: 85, telegramId: 810004 });
    expect(approve.body.request.status).toBe("approved");

    const replay = await request(instance.app)
      .post("/api/bot/admin/payments/approve")
      .set(botHeader)
      .send({ telegramId: ADMIN_TELEGRAM_ID, requestId });
    expect(replay.status).toBe(409);

    const profile = await request(instance.app).get("/api/bot/profile?telegramId=810004").set(botHeader);
    expect(profile.body.balance).toBe(85);
    expect(profile.body.entries[0]).toMatchObject({ type: "deposit", amount: 75, balanceAfter: 85 });

    const audit = await instance.db.query<{ action: string }>("SELECT action FROM admin_audit_logs WHERE action = 'payment_approve'");
    expect(audit.rows).toHaveLength(1);
  });

  it("rejects a request without crediting the wallet", async () => {
    await registerFromBot(instance, 810005, "Rejected");
    await registerPhone(instance, 810005, "0922222222");
    const created = await createRequest(instance, {
      telegramId: 810005,
      kind: "deposit",
      method: "telebirr",
      amount: 40,
    });
    const requestId = created.body.request.id as string;
    const reject = await request(instance.app)
      .post("/api/bot/admin/payments/reject")
      .set(botHeader)
      .send({ telegramId: ADMIN_TELEGRAM_ID, requestId, reason: "No payment received" });
    expect(reject.status).toBe(200);
    expect(reject.body.request).toMatchObject({ status: "rejected", note: "No payment received" });

    const profile = await request(instance.app).get("/api/bot/profile?telegramId=810005").set(botHeader);
    expect(profile.body.balance).toBe(10);
  });

  it("rejects CBE Birr and manual deposit requests", async () => {
    await registerFromBot(instance, 810008, "OldMethod");
    await registerPhone(instance, 810008, "0955555555");
    for (const method of ["cbebirr", "manual"]) {
      const res = await createRequest(instance, {
        telegramId: 810008,
        kind: "deposit",
        method,
        amount: 50,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION");
    }
    const profile = await request(instance.app).get("/api/bot/profile?telegramId=810008").set(botHeader);
    expect(profile.body.balance).toBe(10);
  });

  it("blocks withdrawals until 10 finished games are played, then allows a manual payout", async () => {
    const telegramId = 810006;
    await registerFromBot(instance, telegramId, "Withdrawer");
    await registerPhone(instance, telegramId, "0933333333");

    const locked = await createRequest(instance, {
      telegramId,
      kind: "withdrawal",
      method: "manual",
      amount: 100,
    });
    expect(locked.status).toBe(400);
    expect(locked.body.error.code).toBe("WITHDRAW_LOCKED");

    await insertFinishedGames(instance, telegramId, 9);
    const stillLocked = await createRequest(instance, { telegramId, kind: "withdrawal", method: "manual", amount: 100 });
    expect(stillLocked.status).toBe(400);
    expect(stillLocked.body.error.code).toBe("WITHDRAW_LOCKED");

    await insertFinishedGames(instance, telegramId, 1);
    const profile = await request(instance.app).get(`/api/bot/profile?telegramId=${telegramId}`).set(botHeader);
    expect(profile.body.gamesPlayed).toBe(10);

    const tooMuch = await createRequest(instance, { telegramId, kind: "withdrawal", method: "manual", amount: 501 });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.error.code).toBe("INSUFFICIENT_FUNDS");

    const created = await createRequest(instance, { telegramId, kind: "withdrawal", method: "manual", amount: 10 });
    expect(created.status).toBe(200);
    expect(created.body.request).toMatchObject({ kind: "withdrawal", status: "pending", phone: "+251933333333" });

    const approve = await request(instance.app)
      .post("/api/bot/admin/payments/approve")
      .set(botHeader)
      .send({ telegramId: ADMIN_TELEGRAM_ID, requestId: created.body.request.id });
    expect(approve.status).toBe(200);
    expect(approve.body.balance).toBe(0);

    const after = await request(instance.app).get(`/api/bot/profile?telegramId=${telegramId}`).set(botHeader);
    expect(after.body.balance).toBe(0);
    expect(after.body.entries[0]).toMatchObject({ type: "withdrawal", amount: -10, balanceAfter: 0 });
  });

  it("sends withdrawals to any valid Telebirr number chosen by the player", async () => {
    const telegramId = 810009;
    await registerFromBot(instance, telegramId, "CustomDestination");
    await registerPhone(instance, telegramId, "0977777777");
    await insertFinishedGames(instance, telegramId, 10);

    const created = await createRequest(instance, {
      telegramId,
      kind: "withdrawal",
      method: "telebirr",
      amount: 10,
      phone: "0988 888 888",
    });
    expect(created.status).toBe(200);
    expect(created.body.request).toMatchObject({
      kind: "withdrawal",
      method: "telebirr",
      status: "pending",
      phone: "+251988888888",
      amount: 10,
    });

    // The destination number differs from the registered phone.
    const profile = await request(instance.app).get(`/api/bot/profile?telegramId=${telegramId}`).set(botHeader);
    expect(profile.body.phone).toBe("+251977777777");
  });

  it("counts finished JAH BINGO rounds (not legacy rooms) toward the withdrawal requirement", async () => {
    const telegramId = 810007;
    await registerFromBot(instance, telegramId, "BingoPlayer");
    await registerPhone(instance, telegramId, "0944444444");
    const user = await instance.db.query<{ id: string }>("SELECT id FROM users WHERE telegram_id = $1", [telegramId]);
    const userId = user.rows[0].id;

    const insertRound = async (opts: { roundNo: number; code: string; status: string; winnerName?: string | null }) => {
      const roundId = randomUUID();
      await instance.db.query(
        `INSERT INTO bingo_rounds (id, code, stake, round_no, phase, registration_ends_at, finished_at, winner_name)
         VALUES ($1, $2, 10, $3, 'finished', now(), now(), $4)`,
        [roundId, opts.code, opts.roundNo, opts.winnerName ?? null],
      );
      await instance.db.query(
        `INSERT INTO bingo_entries (round_id, user_id, cartela, stake, status, prize, pattern, joined_at, finished_at)
         VALUES ($1, $2, 1, 10, $3, 0, NULL, now(), now())`,
        [roundId, userId, opts.status],
      );
    };

    // Two completed rounds count.
    await insertRound({ roundNo: 9001, code: "T-9001", status: "lost" });
    await insertRound({ roundNo: 9002, code: "T-9002", status: "won" });
    // A round the player left early and a cancelled round do not count.
    await insertRound({ roundNo: 9003, code: "T-9003", status: "left" });
    await insertRound({ roundNo: 9004, code: "T-9004", status: "lost", winnerName: "Round cancelled" });

    const profile = await request(instance.app).get(`/api/bot/profile?telegramId=${telegramId}`).set(botHeader);
    expect(profile.body.gamesPlayed).toBe(2);

    // With 2 counted games the withdrawal is still locked.
    const locked = await createRequest(instance, { telegramId, kind: "withdrawal", method: "manual", amount: 50 });
    expect(locked.status).toBe(400);
    expect(locked.body.error.code).toBe("WITHDRAW_LOCKED");

    // 8 more completed rounds unlock it.
    for (let i = 0; i < 8; i += 1) {
      await insertRound({ roundNo: 9100 + i, code: `T-${9100 + i}`, status: "lost" });
    }
    const created = await createRequest(instance, { telegramId, kind: "withdrawal", method: "manual", amount: 10 });
    expect(created.status).toBe(200);
    expect(created.body.request).toMatchObject({ kind: "withdrawal", status: "pending" });
  });
});
