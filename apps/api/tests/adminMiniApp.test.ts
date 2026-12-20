import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { ADMIN_TELEGRAM_ID, createTestApp, login, TEST_BOT_TOKEN } from "./helpers";
import type { AppInstance } from "../src/app";

const botHeader = { "x-bot-token": TEST_BOT_TOKEN };

describe("admin Mini App endpoints", () => {
  let instance: AppInstance;
  let adminToken: string;
  let playerToken: string;
  const playerTelegramId = 820001;

  beforeAll(async () => {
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

    const again = await request(instance.app)
      .post(`/api/admin/payments/${requestId}/approve`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});
    expect(again.status).toBe(409);

    const me = await request(instance.app).get("/api/me").set("Authorization", `Bearer ${playerToken}`);
    expect(me.body.balance).toBe(580);

    const audit = await request(instance.app).get("/api/admin/audit").set("Authorization", `Bearer ${adminToken}`);
    expect(audit.status).toBe(200);
    expect(audit.body.rows.some((r: { action: string }) => r.action === "payment_approve")).toBe(true);
  });

  it("lets an admin reject a pending request with a reason", async () => {
    const created = await request(instance.app)
      .post("/api/bot/payment-request")
      .set(botHeader)
      .send({ telegramId: playerTelegramId, kind: "deposit", method: "cbebirr", amount: 40 });
    const requestId = created.body.request.id as string;

    const reject = await request(instance.app)
      .post(`/api/admin/payments/${requestId}/reject`)
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ reason: "Reference not found" });
    expect(reject.status).toBe(200);
    expect(reject.body.request).toMatchObject({ status: "rejected", note: "Reference not found" });
  });

  it("lets an admin adjust a player balance by Telegram ID", async () => {
    const res = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetTelegramId: playerTelegramId, amount: -50, reason: "Correction", idempotencyKey: "adjust-1" });
    expect(res.status).toBe(200);
    expect(res.body.balance).toBe(530);

    const duplicate = await request(instance.app)
      .post("/api/admin/adjust")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ targetTelegramId: playerTelegramId, amount: -50, reason: "Correction", idempotencyKey: "adjust-1" });
    expect(duplicate.status).toBe(200);
    expect(duplicate.body).toMatchObject({ duplicate: true, balance: 530 });
  });
});
