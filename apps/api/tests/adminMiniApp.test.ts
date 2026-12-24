import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { ADMIN_TELEGRAM_ID, createTestApp, login, TEST_BOT_TOKEN } from "./helpers";
import type { AppInstance } from "../src/app";

const botHeader = { "x-bot-token": TEST_BOT_TOKEN };

describe("admin Mini App endpoints", () => {
  let instance: AppInstance;
  let adminToken: string;
  let playerToken: string;
  const playerTelegramId = 820001;

  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => "" }) as Response);

  function notificationsTo(telegramId: number): Array<{ chat_id: number; text: string }> {
    return fetchMock.mock.calls
      .map((call) => {
        const init = (call as unknown as [string, RequestInit])[1];
        try {
          return JSON.parse(String(init?.body ?? "{}")) as { chat_id: number; text: string };
        } catch {
          return null;
        }
      })
      .filter((body): body is { chat_id: number; text: string } => Boolean(body) && body!.chat_id === telegramId);
  }

  beforeAll(async () => {
    vi.stubGlobal("fetch", fetchMock);
    instance = await createTestApp();
    adminToken = (await login(instance, ADMIN_TELEGRAM_ID, { firstName: "Admin" })).token;
    await login(instance, playerTelegramId, { firstName: "Player" });
    const registered = await request(instance.app)
      .post("/api/bot/register-phone")
      .set(botHeader)
      .send({ telegramId: playerTelegramId, phone: "0911223344" });
    expect(registered.status).toBe(200);
    playerToken = (await login(instance, playerTelegramId, { firstName: "Player" })).token;
  });

  afterAll(async () => {
    await instance.close();
    vi.unstubAllGlobals();
  });

  it("rejects non-admin sessions", async () => {
    const list = await request(instance.app).get("/api/admin/payments").set("Authorization", `Bearer ${playerToken}`);
    expect(list.status).toBe(403);
    const adjust = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${playerToken}`)
      .send({ targetTelegramId: playerTelegramId, amount: 10, reason: "nope", idempotencyKey: "k1" });
    expect(adjust.status).toBe(403);
  });

  it("lets an admin approve a pending deposit once and logs it", async () => {
    const created = await request(instance.app)
      .post("/api/bot/payment-request")
      .set(botHeader)
      .send({ telegramId: playerTelegramId, kind: "deposit", method: "telebirr", amount: 80 });
    expect(created.status).toBe(200);
    const requestId = created.body.request.id as string;

    const list = await request(instance.app)
      .get("/api/admin/payments?status=pending")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(list.status).toBe(200);
    expect(list.body.requests.some((r: { id: string }) => r.id === requestId)).toBe(true);

    const approve = await request(instance.app)
      .post(`/api/admin/payments/${requestId}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(approve.status).toBe(200);
    expect(approve.body.request.status).toBe("approved");

    // The player receives a Telegram confirmation when the deposit is approved.
    expect(notificationsTo(playerTelegramId).some((n) => n.text.includes("deposit of 80 ETB via Telebirr"))).toBe(true);

    const again = await request(instance.app)
      .post(`/api/admin/payments/${requestId}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(again.status).toBe(409);

    const me = await request(instance.app).get("/api/me").set("Authorization", `Bearer ${playerToken}`);
    expect(me.body).toMatchObject({ balance: 90, playBalance: 90, mainBalance: 0 });

    const audit = await request(instance.app).get("/api/admin/audit").set("Authorization", `Bearer ${adminToken}`);
    expect(audit.status).toBe(200);
    expect(audit.body.rows.some((r: { action: string }) => r.action === "payment_approve")).toBe(true);
  });

  it("lets an admin reject a pending request with a reason", async () => {
    const created = await request(instance.app)
      .post("/api/bot/payment-request")
      .set(botHeader)
      .send({ telegramId: playerTelegramId, kind: "deposit", method: "telebirr", amount: 40 });
    const requestId = created.body.request.id as string;

    const reject = await request(instance.app)
      .post(`/api/admin/payments/${requestId}/reject`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Reference not found" });
    expect(reject.status).toBe(200);
    expect(reject.body.request).toMatchObject({ status: "rejected", note: "Reference not found" });
    expect(notificationsTo(playerTelegramId).some((n) => n.text.includes("Reason: Reference not found"))).toBe(true);
  });

  it("rejects deposits made with any method other than Telebirr", async () => {
    const created = await request(instance.app)
      .post("/api/bot/payment-request")
      .set(botHeader)
      .send({ telegramId: playerTelegramId, kind: "deposit", method: "cbebirr", amount: 40 });
    expect(created.status).toBe(400);
    expect(created.body.error.code).toBe("VALIDATION");

    const manual = await request(instance.app)
      .post("/api/bot/payment-request")
      .set(botHeader)
      .send({ telegramId: playerTelegramId, kind: "deposit", method: "manual", amount: 40 });
    expect(manual.status).toBe(400);
  });

  it("lets an admin adjust a player balance by Telegram ID", async () => {
    // The 90 ETB balance from the welcome bonus + deposit is Play Wallet credit.
    const emptyMain = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetTelegramId: playerTelegramId, amount: -10, reason: "Correction", idempotencyKey: "adjust-main-empty" });
    expect(emptyMain.status).toBe(400);
    expect(emptyMain.body.error.code).toBe("INSUFFICIENT_FUNDS");

    // Adjustments default to the withdrawable Main Wallet and can explicitly target Play.
    const res = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        targetTelegramId: playerTelegramId,
        amount: -50,
        reason: "Correction",
        idempotencyKey: "adjust-1",
        walletKind: "play",
      });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ balance: 40, playBalance: 40, mainBalance: 0, walletKind: "play" });

    const duplicate = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        targetTelegramId: playerTelegramId,
        amount: -50,
        reason: "Correction",
        idempotencyKey: "adjust-1",
        walletKind: "play",
      });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ duplicate: true, balance: 40, playBalance: 40, mainBalance: 0 });

    const mainCredit = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetTelegramId: playerTelegramId, amount: 25, reason: "Main credit", idempotencyKey: "adjust-2" });
    expect(mainCredit.status).toBe(200);
    expect(mainCredit.body).toMatchObject({ balance: 65, playBalance: 40, mainBalance: 25, walletKind: "main" });
  });
});
