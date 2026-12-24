import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { AppInstance } from "../src/app";
import { createTestApp, login } from "./helpers";

describe("Mini App first-time phone registration", () => {
  let instance: AppInstance;

  beforeAll(async () => {
    instance = await createTestApp();
  });

  afterAll(async () => {
    await instance.close();
  });

  it("starts with no phone and registers one through the authenticated Mini App endpoint", async () => {
    const session = await login(instance, 830001, { firstName: "MiniPlayer" });
    expect(session.user.phone).toBeNull();

    const initialMe = await request(instance.app)
      .get("/api/me")
      .set("Authorization", `Bearer ${session.token}`);
    expect(initialMe.status).toBe(200);
    expect(initialMe.body.user.phone).toBeNull();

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
    expect(me.status).toBe(200);
    expect(me.body.user.phone).toBe("+251966666666");

    const relogin = await login(instance, 830001);
    expect(relogin.user.phone).toBe("+251966666666");

    const again = await request(instance.app)
      .post("/api/me/phone")
      .set("Authorization", `Bearer ${session.token}`)
      .send({ phone: "0966666666" });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("ALREADY_REGISTERED");

    const other = await login(instance, 830002);
    expect(other.user.phone).toBeNull();
    const taken = await request(instance.app)
      .post("/api/me/phone")
      .set("Authorization", `Bearer ${other.token}`)
      .send({ phone: "0966666666" });
    expect(taken.status).toBe(409);
    expect(taken.body.error.code).toBe("PHONE_TAKEN");
  });
});
