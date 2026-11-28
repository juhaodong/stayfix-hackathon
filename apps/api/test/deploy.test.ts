import type { MikroORM } from "@mikro-orm/postgresql";
import { MikroOrmModule } from "@mikro-orm/nestjs";
import { Controller, Module, Sse, type INestApplication, type MessageEvent } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { UIMessageChunk } from "ai";
import { of, type Observable } from "rxjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AssistantController } from "../src/assistant/assistant.controller.js";
import { AssistantService } from "../src/assistant/assistant.service.js";
import { ChatController } from "../src/chat/chat.controller.js";
import { ChatService } from "../src/chat/chat.service.js";
import { corsOptions, parseCorsOrigins } from "../src/cors.js";
import { env } from "../src/env.js";
import { HealthController, healthOf } from "../src/health.controller.js";
import config from "../src/mikro-orm.config.js";
import { seedBase } from "../src/seed/base.js";
import { isSeeded, markSeeded } from "../src/seed/seed-state.js";
import { createTestOrm } from "./db.js";

describe("CORS_ORIGINS", () => {
  it("reads comma-separated exact origins, trims them and drops a trailing slash and repeats", () => {
    expect(parseCorsOrigins(undefined)).toEqual([]);
    expect(parseCorsOrigins("")).toEqual([]);
    expect(parseCorsOrigins(" https://stayfix-ops.vercel.app , https://stayfix-guest.vercel.app/,https://stayfix-ops.vercel.app,")).toEqual([
      "https://stayfix-ops.vercel.app",
      "https://stayfix-guest.vercel.app",
    ]);
    expect(parseCorsOrigins("http://10.0.0.5:8080")).toEqual(["http://10.0.0.5:8080"]);
  });

  it("lower-cases scheme and host, which are case-insensitive", () => {
    expect(parseCorsOrigins("HTTPS://Stayfix-Ops.vercel.app,https://stayfix-ops.vercel.app")).toEqual(["https://stayfix-ops.vercel.app"]);
  });

  it("refuses anything that is not an origin, so a typo can't open the api to every page", () => {
    for (const bad of [
      "*",
      "stayfix-ops.vercel.app",
      "https://stayfix-ops.vercel.app/board",
      "https://x.vercel.app?a=1",
      "https://x.vercel.app#top",
      "https://*.vercel.app",
      "https://user@x.vercel.app",
      "ftp://x.vercel.app",
    ]) {
      expect(() => parseCorsOrigins(bad), bad).toThrow(/CORS_ORIGINS/);
    }
  });
});

describe("GET /health", () => {
  it("says which commit runs and what is configured, as booleans only", () => {
    const noKey = () => false;
    expect(healthOf({ version: "dev", model: "google/gemini", providerHasKey: noKey })).toEqual({ ok: true, version: "dev", model: false, calls: false, demo: false });
    const on = healthOf({ version: "a2d98aa", model: "google/gemini", providerHasKey: (id) => id.startsWith("google/") });
    expect(on).toEqual({ ok: true, version: "a2d98aa", model: true, calls: false, demo: false });
    expect(JSON.stringify(on)).not.toMatch(/secret|sk-ant/);
  });
});

/** An SSE route like StreamController's (decorators applied by hand: tests have no decorator syntax). */
class FakeStream {
  ops(): Observable<MessageEvent> {
    return of({ data: "hello" });
  }
}
Sse("ops")(FakeStream.prototype, "ops", Object.getOwnPropertyDescriptor(FakeStream.prototype, "ops")!);
Controller("stream")(FakeStream);

/** A finished reply: what ChatService.turn / AssistantService.chat hand the controller. */
const reply = () =>
  new ReadableStream<UIMessageChunk>({
    start(c) {
      c.enqueue({ type: "start" });
      c.enqueue({ type: "text-start", id: "t" });
      c.enqueue({ type: "text-delta", id: "t", delta: "Hello" });
      c.enqueue({ type: "text-end", id: "t" });
      c.enqueue({ type: "finish" });
      c.close();
    },
  });

describe("corsOptions(parseCorsOrigins(…)) on a Nest app, and the stream controllers' headers", () => {
  const allowed = "https://stayfix-ops.vercel.app";
  let orm: MikroORM;
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    orm = await createTestOrm();
    class TestApp {}
    Module({
      imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") })],
      controllers: [HealthController, FakeStream, ChatController, AssistantController],
      providers: [
        { provide: ChatService, useValue: { isTeamConversation: async () => false, turn: () => reply() } },
        { provide: AssistantService, useValue: { chat: () => reply() } },
      ],
    })(TestApp);
    const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
    app = moduleRef.createNestApplication();
    app.enableCors(corsOptions(parseCorsOrigins(`${allowed},https://stayfix-guest.vercel.app`)));
    await app.listen(0);
    base = (await app.getUrl()).replace("[::1]", "localhost");
  });
  afterAll(async () => {
    await app?.close();
    await orm?.close();
  });

  const preflight = (origin: string) =>
    fetch(`${base}/demo/reset`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-staff-id,x-staff-name,x-owner-id,x-owner-name,x-demo-reset" },
    });

  it("a configured origin passes a preflight with the fronts' custom headers", async () => {
    const r = await preflight(allowed);
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe(allowed);
    expect(r.headers.get("access-control-allow-headers")).toBe("content-type,x-staff-id,x-staff-name,x-owner-id,x-owner-name,x-demo-reset");
  });

  it("localhost still passes; any other origin gets no Access-Control-Allow-Origin", async () => {
    expect((await preflight("http://localhost:5174")).headers.get("access-control-allow-origin")).toBe("http://localhost:5174");
    for (const origin of ["https://evil.example", "https://stayfix-ops.vercel.app.evil.example", "https://stayfix-owner.vercel.app"]) {
      expect((await preflight(origin)).headers.get("access-control-allow-origin"), origin).toBeNull();
    }
  });

  it("covers plain GETs and SSE streams the same way", async () => {
    const health = await fetch(`${base}/health`, { headers: { origin: allowed } });
    expect(health.headers.get("access-control-allow-origin")).toBe(allowed);
    expect(await health.json()).toMatchObject({ ok: true, version: env.version, model: false });
    const sse = await fetch(`${base}/stream/ops`, { headers: { origin: allowed } });
    expect(sse.headers.get("content-type")).toMatch(/text\/event-stream/);
    expect(sse.headers.get("access-control-allow-origin")).toBe(allowed);
    await sse.body?.cancel();
  });

  it("the chat and Fixie streams tell proxies not to buffer or transform them, and carry CORS", async () => {
    const body = JSON.stringify({ messages: [{ role: "user", parts: [{ type: "text", text: "Hi" }] }] });
    for (const path of ["/conversations/conv_1/chat", "/assistant/chat"]) {
      const r = await fetch(`${base}${path}`, { method: "POST", headers: { origin: allowed, "content-type": "application/json" }, body });
      expect(r.status, path).toBe(200);
      expect(r.headers.get("cache-control"), path).toBe("no-cache, no-transform");
      expect(r.headers.get("x-accel-buffering"), path).toBe("no");
      expect(r.headers.get("content-type"), path).toMatch(/text\/event-stream/);
      expect(r.headers.get("access-control-allow-origin"), path).toBe(allowed);
      expect(await r.text(), path).toContain('"delta":"Hello"');
    }
  });

  it("the seed marker: written when a seed finishes, gone as soon as the next seed starts", async () => {
    expect(await isSeeded(orm.em)).toBe(false);
    await markSeeded(orm.em);
    await markSeeded(orm.em); // a second reset finishing again is fine
    expect(await isSeeded(orm.em)).toBe(true);
    await seedBase(orm);
    expect(await isSeeded(orm.em)).toBe(false);
  });
});
