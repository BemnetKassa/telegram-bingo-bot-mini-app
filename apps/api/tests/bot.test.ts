import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createTestApp, login, TEST_BOT_TOKEN } from "./helpers";
import type { AppInstance } from "../src/app";

describe("bot bridge endpoints", () => {
  let instance: AppInstance;

  beforeAll(async () => {
    instance = await createTestApp();
  });

  afterAll(async () => {
    await instance.close();
  });

  const botHeader = { "x-bot-token": TEST_BOT_TOKEN };

  it("rejects requests without the shared bot token", async () => {
    const noToken = await request(instance.app).post("/api/bot/register").send({ telegramId: 700001 });
    expect(noToken.status).toBe(401);
    const wrong = await request(instance.app)
      .get("/api/bot/profile?telegramId=700001")
      .set("x-bot-token", "wrong-token");
    expect(wrong.status).toBe(401);
    const lang = await request(instance.app).post("/api/bot/language").send({ telegramId: 700001, language: "am" });
    expect(lang.status).toBe(401);
  });

  it("registers a player from the bot once and grants the 10 ETB starting bonus once", async () => {
    const first = await request(instance.app)
      .post("/api/bot/register")
      .set(botHeader)
      .send({ telegramId: 700002, firstName: "Abebe", username: "abebe", language: "am" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ created: true, balance: 10, language: "am" });
    expect(typeof first.body.referralCode).toBe("string");

    const second = await request(instance.app)
      .post("/api/bot/register")
      .set(botHeader)
      .send({ telegramId: 700002, firstName: "Abebe", language: "en" });
    expect(second.body).toMatchObject({ created: false, balance: 10, language: "am" });

    const profile = await request(instance.app).get("/api/bot/profile?telegramId=700002").set(botHeader);
    expect(profile.status).toBe(200);
    expect(profile.body).toMatchObject({ found: true, telegramId: 700002, balance: 10, language: "am" });
    expect(profile.body.entries).toHaveLength(1);
    expect(profile.body.entries[0]).toMatchObject({ type: "signup_grant", amount: 10, balanceAfter: 10 });
  });

  it("returns found=false for unknown players", async () => {
    const res = await request(instance.app).get("/api/bot/profile?telegramId=777777").set(botHeader);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ found: false, telegramId: 777777 });
  });

  it("shows recent ledger activity after a daily bonus", async () => {
    await request(instance.app).post("/api/bot/register").set(botHeader).send({ telegramId: 700003, firstName: "Sara" });
    const session = await login(instance, 700003);
    const bonus = await request(instance.app)
      .post("/api/wallet/daily-bonus")
      .set("Authorization", `Bearer ${session.token}`);
    expect(bonus.status).toBe(200);

    const profile = await request(instance.app).get("/api/bot/profile?telegramId=700003").set(botHeader);
    expect(profile.body.balance).toBe(110);
    expect(profile.body.entries[0]).toMatchObject({ type: "daily_bonus", amount: 100, balanceAfter: 110 });
    expect(profile.body.entries).toHaveLength(2);
  });

  it("persists a language chosen with /language", async () => {
    await request(instance.app).post("/api/bot/register").set(botHeader).send({ telegramId: 700004, firstName: "Dawit" });
    const res = await request(instance.app)
      .post("/api/bot/language")
      .set(botHeader)
      .send({ telegramId: 700004, language: "am" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, language: "am" });

    // A later /start from the bot must not overwrite the stored preference.
    await request(instance.app).post("/api/bot/register").set(botHeader).send({ telegramId: 700004, language: "en" });
    const profile = await request(instance.app).get("/api/bot/profile?telegramId=700004").set(botHeader);
    expect(profile.body.language).toBe("am");

    const unknown = await request(instance.app)
      .post("/api/bot/language")
      .set(botHeader)
      .send({ telegramId: 799999, language: "en" });
    expect(unknown.status).toBe(404);
  });

  it("records a pending referral when the bot registers a user with a ref start parameter", async () => {
    const referrer = await request(instance.app)
      .post("/api/bot/register")
      .set(botHeader)
      .send({ telegramId: 700005, firstName: "Referrer" });
    const code = referrer.body.referralCode as string;

    const referee = await request(instance.app)
      .post("/api/bot/register")
      .set(botHeader)
      .send({ telegramId: 700006, firstName: "Friend", startParam: `ref_${code}` });
    expect(referee.body.created).toBe(true);

    const rows = await instance.db.query<{ status: string }>("SELECT status FROM referrals");
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].status).toBe("pending");
  });
});
