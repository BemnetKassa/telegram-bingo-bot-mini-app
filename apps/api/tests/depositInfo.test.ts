import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { ADMIN_TELEGRAM_ID, createTestApp, login, TEST_BOT_TOKEN } from "./helpers";
import type { AppInstance } from "../src/app";

const botHeader = { "x-bot-token": TEST_BOT_TOKEN };

describe("admin-editable deposit info", () => {
  let instance: AppInstance;
  let adminToken: string;
  let playerToken: string;
  const playerTelegramId = 821001;

  beforeAll(async () => {
    instance = await createTestApp({
      TELEBIRR_NUMBER: "0911111111",
      ADMIN_USERNAME: "@OldSupport",
      BOT_USERNAME: "JahTestBot",
    });
    adminToken = (await login(instance, ADMIN_TELEGRAM_ID, { firstName: "Admin" })).token;
    playerToken = (await login(instance, playerTelegramId, { firstName: "Player" })).token;
  });

  afterAll(async () => {
    await instance.close();
  });

  it("returns env/built-in defaults before an admin saves anything", async () => {
    const admin = await request(instance.app)
      .get("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(admin.status).toBe(200);
    expect(admin.body).toMatchObject({
      accountPhone: "0911111111",
      accountName: "JAH BINGO",
      supportUsername: "OldSupport",
      updatedAt: null,
    });

    const bot = await request(instance.app).get("/api/bot/deposit-info").set(botHeader);
    expect(bot.status).toBe(200);
    expect(bot.body).toMatchObject({
      accountPhone: "0911111111",
      accountName: "JAH BINGO",
      supportUsername: "OldSupport",
    });

    const unauthBot = await request(instance.app).get("/api/bot/deposit-info");
    expect(unauthBot.status).toBe(401);
  });

  it("rejects non-admin sessions and invalid bot tokens", async () => {
    const get = await request(instance.app)
      .get("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${playerToken}`);
    expect(get.status).toBe(403);

    const put = await request(instance.app)
      .put("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${playerToken}`)
      .send({ accountPhone: "0922334455", accountName: "Hacked", supportUsername: "hacker_user" });
    expect(put.status).toBe(403);

    const noAuth = await request(instance.app).get("/api/admin/deposit-info");
    expect(noAuth.status).toBe(401);

    const badBot = await request(instance.app)
      .get("/api/bot/deposit-info")
      .set("x-bot-token", "wrong-token");
    expect(badBot.status).toBe(401);
  });

  it("lets an admin update deposit info, exposes it to the bot, and logs the change", async () => {
    const updated = await request(instance.app)
      .put("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({
        accountPhone: " 0922334455 ",
        accountName: "  Mariam   Store ",
        supportUsername: "https://t.me/@MARIAM_6921",
      });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      accountPhone: "0922334455",
      accountName: "Mariam Store",
      supportUsername: "MARIAM_6921",
    });
    expect(typeof updated.body.updatedAt).toBe("string");

    const admin = await request(instance.app)
      .get("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(admin.status).toBe(200);
    expect(admin.body).toMatchObject({
      accountPhone: "0922334455",
      accountName: "Mariam Store",
      supportUsername: "MARIAM_6921",
    });

    const bot = await request(instance.app).get("/api/bot/deposit-info").set(botHeader);
    expect(bot.status).toBe(200);
    expect(bot.body).toMatchObject({
      accountPhone: "0922334455",
      accountName: "Mariam Store",
      supportUsername: "MARIAM_6921",
    });

    const audit = await request(instance.app)
      .get("/api/admin/audit")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(audit.status).toBe(200);
    const entry = audit.body.rows.find((row: { action: string }) => row.action === "deposit_info_update");
    expect(entry).toMatchObject({
      action: "deposit_info_update",
      payload: {
        accountPhone: "0922334455",
        accountName: "Mariam Store",
        supportUsername: "MARIAM_6921",
      },
    });
  });

  it("validates phone, account name, and support username without overwriting saved values", async () => {
    const badPhone = await request(instance.app)
      .put("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ accountPhone: "not-a-phone", accountName: "Mariam Store", supportUsername: "MARIAM_6921" });
    expect(badPhone.status).toBe(400);
    expect(badPhone.body.error.code).toBe("VALIDATION");

    const blankName = await request(instance.app)
      .put("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ accountPhone: "0922334455", accountName: "   ", supportUsername: "MARIAM_6921" });
    expect(blankName.status).toBe(400);

    const badUsername = await request(instance.app)
      .put("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ accountPhone: "0922334455", accountName: "Mariam Store", supportUsername: "not valid!" });
    expect(badUsername.status).toBe(400);

    const current = await request(instance.app)
      .get("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(current.body).toMatchObject({
      accountPhone: "0922334455",
      accountName: "Mariam Store",
      supportUsername: "MARIAM_6921",
    });
  });

  it("saves phone and account name without requiring a support username", async () => {
    const saved = await request(instance.app)
      .put("/api/admin/deposit-info")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ accountPhone: "0933445566", accountName: "JAH BINGO PLC" });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      accountPhone: "0933445566",
      accountName: "JAH BINGO PLC",
      supportUsername: "MARIAM_6921",
    });

    const bot = await request(instance.app).get("/api/bot/deposit-info").set(botHeader);
    expect(bot.body).toMatchObject({
      accountPhone: "0933445566",
      accountName: "JAH BINGO PLC",
    });
  });
});
