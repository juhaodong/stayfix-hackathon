/**
 * An apartment's files as Fixie's knowledge. Door codes never reach a chunk; the Files tab's
 * routes (add, a new version, the switch, remove, the bytes) with a partner's person kept out; Fixie's
 * search finds the boiler manual's page 12 on the pressure; a reply that used it stores the page as its
 * sources, which the team reads ("From the … manual, p. 12") and the guest never does; the case's
 * Documents tab lists the apartment's manuals with the case's appliance first.
 */
import { MikroOrmModule } from "@mikro-orm/nestjs";
import type { MikroORM } from "@mikro-orm/postgresql";
import { Module, type INestApplication } from "@nestjs/common";
import { EventEmitterModule } from "@nestjs/event-emitter";
import { Test } from "@nestjs/testing";
import type { UIMessageChunk } from "ai";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AgentsService } from "../src/agents/agents.service.js";
import { HTTP_GLOBALS } from "../src/app.module.js";
import { ChatService } from "../src/chat/chat.service.js";
import { allSecrets } from "../src/domain/access-codes.js";
import { filesFor, pagesOf, passageForGuest, scrubCodes, searchQueryOf, withoutPageMarks, withoutRunningLines, withoutSharedEdges, withoutTitle } from "../src/domain/apartment-files.js";
import { readFileSync } from "node:fs";
import { hasPageMark } from "@stayfix/agents";
import { getPlaybook } from "@stayfix/playbook";
import { ApartmentFileSchema } from "../src/entities/index.js";
import { ApartmentFilesService } from "../src/domain/apartment-files.service.js";
import { DomainModule } from "../src/domain/domain.module.js";
import { CaseSchema, EventSchema, FileChunkSchema, ManagerSchema, MessageSchema, ReservationSchema } from "../src/entities/index.js";
import { AccessModule, AccessService } from "../src/http/access.js";
import { FilesController } from "../src/http/files.controller.js";
import config from "../src/mikro-orm.config.js";
import { CaseViewService, noDocuments } from "../src/read/case-view/service.js";
import { ReadModule } from "../src/read/read.module.js";
import { seedBase } from "../src/seed/base.js";
import { fakePdf } from "../src/seed/fake-pdf.js";
import { GuestDelivery } from "../src/translate/guest-delivery.js";
import { toMessageDto } from "../src/domain/mappers.js";
import { createTeam, createTestOrm, services } from "./db.js";
import { scriptedModel } from "./mock-model.js";

const PETRA = { "x-staff-id": "petra", "x-staff-name": "Petra Brandl" };
const LENA_ID = "80204b2637f39f058f9823c3";
const LENA = { "x-staff-id": LENA_ID, "x-staff-name": "Lena Hartmann" };
const LOFT = "unt-a80ad179fd0b";
const LOFT_CODE = "LST-7304";
const VAILLANT = "afl-a80ad1790001";
const VAILLANT_TITLE = "Vaillant ecoTEC · user manual";
const CONTRACT = "afl-a80ad1790006";
const BOSCH = "afl-01c572fe0001";

let orm: MikroORM;
let app: INestApplication;
let base: string;

const call = async (method: string, path: string, who: Record<string, string>, body?: unknown) => {
  const r = await fetch(`${base}${path}`, { method, headers: { "content-type": "application/json", ...who }, body: body === undefined ? undefined : JSON.stringify(body) });
  const buf = Buffer.from(await r.arrayBuffer());
  let json: unknown = null;
  try {
    json = JSON.parse(buf.toString("utf8"));
  } catch {
    json = null;
  }
  return { status: r.status, body: json as Record<string, any>, raw: buf, headers: r.headers };
};

beforeAll(async () => {
  orm = await createTestOrm();
  await seedBase(orm);
  const em = orm.em.fork();
  em.create(ManagerSchema, { id: "m_partner", name: "Partner Homes", kind: "third_party" });
  await em.flush();
  await createTeam(em, { manager: "m_partner", id: "t_partner_wien", kind: "property_management", name: "Partner Homes Wien", city: "Wien", people: [{ id: "petra", name: "Petra Brandl" }], leadId: "petra" });
  await em.flush();
  class TestApp {}
  Module({
    imports: [MikroOrmModule.forRoot({ ...config, clientUrl: orm.config.get("clientUrl") }), EventEmitterModule.forRoot({ wildcard: true, delimiter: "." }), DomainModule, AccessModule, ReadModule],
    controllers: [FilesController],
    providers: [...HTTP_GLOBALS],
  })(TestApp);
  const moduleRef = await Test.createTestingModule({ imports: [TestApp] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, "127.0.0.1");
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
  await orm?.close();
});

describe("door codes never reach a chunk", () => {
  it("a page with a current code is dropped; another 4–8 digit number is taken out; years and measurements stay", () => {
    expect(scrubCodes("Type 731812 and press #.", ["731812"])).toBeNull();
    expect(scrubCodes("The Wi-Fi password is Stay-868255.", ["stay-868255"])).toBeNull();
    expect(scrubCodes("The old code was 482915, the keybox 4711.", [])).toBe("The old code was [number removed], the keybox [number removed].");
    expect(scrubCodes("Built in 2019. Keep 1.5 bar, 1600 rpm, 2300 W. Model 236/5-5.", [])).toBe("Built in 2019. Keep 1.5 bar, 1600 rpm, 2300 W. Model 236/5-5.");
    // After a code word, any word with a digit goes, a year-like one or a short one too; an error code stays.
    expect(scrubCodes("The door code was 1987, the keybox code A12B. PIN: 482.", [])).toBe("The door code was [number removed], the keybox code [number removed]. PIN: [number removed].");
    expect(scrubCodes("Error code F.22 means low pressure. Status codes S.04 and S.24.", [])).toBe("Error code F.22 means low pressure. Status codes S.04 and S.24.");
    expect(scrubCodes("Keybox A12, top shelf. Der Schlüssel liegt im Tresor 482.", [])).toBe("Keybox [number removed], top shelf. Der Schlüssel liegt im Tresor [number removed].");
    // A bare "safe" is a manual's fact, not a code word; a key safe and a Schlüsselsafe are.
    expect(scrubCodes("Keep a safe distance of 30 cm. Safe at 60 °C.", [])).toBe("Keep a safe distance of 30 cm. Safe at 60 °C.");
    expect(scrubCodes("Key safe 4711b by the door. Schlüsselsafe B7.", [])).toBe("Key safe [number removed] by the door. Schlüsselsafe [number removed].");
  });

  it("the seeded check-in sheet keeps its words but none of the apartment's codes, old or current", async () => {
    const em = orm.em.fork();
    const chunks = await em.find(FileChunkSchema, { file: { unit: LOFT } });
    const all = chunks.map((c) => c.text).join("\n");
    expect(all).toContain("Your personal code is sent to you in the chat two days before you arrive.");
    expect(all).toContain("[number removed]");
    expect(all).not.toContain("482915");
    for (const secret of await allSecrets(em)) expect(all.toLowerCase()).not.toContain(secret.toLowerCase());
  });
});

describe("Fixie's search", () => {
  it("a question as any of its words, each a prefix", () => {
    expect(searchQueryOf("What should the boiler pressure be?")).toBe("boiler:* | pressure:*");
    expect(searchQueryOf("is it?")).toBeNull();
  });

  it("asking about the boiler pressure finds the manual's page 12 first; the contract never", async () => {
    const files = new ApartmentFilesService(orm.em, services(orm).bus);
    const hits = await files.search(LOFT, "The boiler pressure is too low, what do I do?", { guestSafe: true });
    expect(hits[0]).toMatchObject({ fileId: VAILLANT, fileTitle: VAILLANT_TITLE, page: 12 });
    expect(hits[0]!.text).toContain("between 1 and 2 bar");
    expect(await files.search(LOFT, "management contract approval limit fees", { guestSafe: false })).toEqual([]);
    expect(await files.search("unt-467bd4d4d64f", "boiler pressure", { guestSafe: true })).toEqual([]);
  });
});

describe("the Files tab over http", () => {
  it("lists the apartment's files in the design's order, the contract's switch disabled", async () => {
    const r = await call("GET", `/apartments/${LOFT_CODE}/files`, LENA);
    expect(r.status).toBe(200);
    const rows = r.body.files as { id: string; kind: string; fixieMayUse: boolean | null; note: string | null; badge: string; subtitle: string }[];
    expect(rows.map((f) => f.kind)).toEqual(["manual", "house_rules", "check_in", "floor_plan", "photos", "contract"]);
    expect(rows[0]).toMatchObject({ id: VAILLANT, badge: "PDF", subtitle: "16 pages · boiler", fixieMayUse: true });
    expect(rows.find((f) => f.kind === "contract")).toMatchObject({ fixieMayUse: null, note: "Never: not for guests" });
    expect(rows.find((f) => f.kind === "check_in")).toMatchObject({ note: "No codes: they come from the stay", fixieMayUse: false });
    expect(rows.find((f) => f.kind === "photos")?.fixieMayUse).toBe(false);
  });

  it("a partner's person gets 404 on every route of an Arbio apartment's files", async () => {
    expect((await call("GET", `/apartments/${LOFT_CODE}/files`, PETRA)).status).toBe(404);
    expect((await call("POST", `/apartments/${LOFT_CODE}/files`, PETRA, { name: "x.pdf", mediaType: "application/pdf", data: fakePdf("x", [["x"]]).toString("base64") })).status).toBe(404);
    expect((await call("GET", `/files/${VAILLANT}/content`, PETRA)).status).toBe(404);
    expect((await call("PATCH", `/files/${VAILLANT}`, PETRA, { fixieMayUse: false })).status).toBe(404);
    expect((await call("DELETE", `/files/${VAILLANT}`, PETRA)).status).toBe(404);
    expect((await call("PUT", `/files/${VAILLANT}`, PETRA, { name: "x.pdf", mediaType: "application/pdf", data: fakePdf("x", [["x"]]).toString("base64") })).status).toBe(404);
  });

  it("an apartment file's attachment belongs to its apartment's manager (the shared attachment scope)", async () => {
    const access = new AccessService(orm.em);
    const unitManager = (await access.managersOf("unit", [LOFT])).get(LOFT);
    expect(unitManager).toBe("7f3c2a10-5b8e-4c61-9d2f-0a1b2c3d4e5f");
    expect((await access.managersOf("attachment", [`att-${VAILLANT.slice(4)}`])).get(`att-${VAILLANT.slice(4)}`)).toBe(unitManager);
    expect((await access.managersOf("file", [VAILLANT])).get(VAILLANT)).toBe(unitManager);
  });

  it("serves the bytes inline, nosniff", async () => {
    const r = await call("GET", `/files/${VAILLANT}/content`, LENA);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.raw.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("adds, replaces, switches and removes a file; each change says so on the event log, never with a code", async () => {
    const pdf = fakePdf("Dishwasher", [["Siemens dishwasher", "Programme Eco 50 degrees."], ["Salt", "Refill the salt when the light is on."]]);
    const added = await call("POST", `/apartments/${LOFT_CODE}/files`, LENA, { name: "siemens_dishwasher_manual.pdf", mediaType: "application/pdf", data: pdf.toString("base64"), applianceKind: "dishwasher" });
    expect(added.status).toBe(201);
    const id = added.body.id as string;
    let list = (await call("GET", `/apartments/${LOFT_CODE}/files`, LENA)).body.files as { id: string; title: string; version: number; subtitle: string; fixieMayUse: boolean }[];
    expect(list.find((f) => f.id === id)).toMatchObject({ title: "Siemens dishwasher manual", version: 1, subtitle: "2 pages · dishwasher", fixieMayUse: true });

    const files = new ApartmentFilesService(orm.em, services(orm).bus);
    expect((await files.search(LOFT, "dishwasher salt", { guestSafe: true }))[0]).toMatchObject({ fileId: id, page: 2 });

    const v2 = await call("PUT", `/files/${id}`, LENA, { name: "siemens_v2.pdf", mediaType: "application/pdf", data: fakePdf("Dishwasher", [["Siemens dishwasher", "Rinse aid goes in the second lid."]]).toString("base64") });
    expect(v2.status).toBe(200);
    list = (await call("GET", `/apartments/${LOFT_CODE}/files`, LENA)).body.files;
    expect(list.some((f) => f.id === id)).toBe(false);
    expect(list.find((f) => f.id === v2.body.id)).toMatchObject({ title: "Siemens dishwasher manual", version: 2, subtitle: "1 page · dishwasher" });
    // The replaced version is still served (a citation may point at it), but not changed.
    expect((await call("GET", `/files/${id}/content`, LENA)).status).toBe(200);
    expect((await call("PATCH", `/files/${id}`, LENA, { fixieMayUse: false })).status).toBe(404);

    expect((await call("PATCH", `/files/${v2.body.id}`, LENA, { fixieMayUse: false })).status).toBe(204);
    expect(await files.search(LOFT, "rinse aid lid", { guestSafe: true })).toEqual([]);
    expect((await files.search(LOFT, "rinse aid lid", { guestSafe: false }))[0]?.fileId).toBe(v2.body.id);

    expect((await call("DELETE", `/files/${v2.body.id}`, LENA)).status).toBe(204);
    list = (await call("GET", `/apartments/${LOFT_CODE}/files`, LENA)).body.files;
    expect(list.some((f) => f.id === v2.body.id)).toBe(false);
    expect(await files.search(LOFT, "rinse aid lid", { guestSafe: false })).toEqual([]);

    const events = await orm.em.fork().find(EventSchema, { type: "unit.changed" });
    const fileEvents = events.filter((e) => (e.payload as { change?: string }).change === "file");
    expect(fileEvents.length).toBeGreaterThanOrEqual(4);
    const text = JSON.stringify(fileEvents);
    for (const secret of await allSecrets(orm.em.fork())) expect(text).not.toContain(secret);
  });

  it("a new check-in file is not Fixie's until a person switches it on (it may hold codes nobody registered)", async () => {
    const sheet = "Arrival notes. Walk through the archway to the green door, ring twice for the caretaker.";
    const added = await call("POST", `/apartments/${LOFT_CODE}/files`, LENA, { name: "check-in notes.txt", mediaType: "text/plain", data: Buffer.from(sheet).toString("base64") });
    expect(added.status).toBe(201);
    const id = added.body.id as string;
    const row = ((await call("GET", `/apartments/${LOFT_CODE}/files`, LENA)).body.files as { id: string; kind: string; fixieMayUse: boolean }[]).find((f) => f.id === id);
    expect(row).toMatchObject({ kind: "check_in", fixieMayUse: false });
    const files = new ApartmentFilesService(orm.em, services(orm).bus);
    expect((await files.search(LOFT, "caretaker green door archway", { guestSafe: true })).map((h) => h.fileId)).not.toContain(id);
    expect((await call("PATCH", `/files/${id}`, LENA, { fixieMayUse: true })).status).toBe(204);
    expect((await files.search(LOFT, "caretaker green door archway", { guestSafe: true })).map((h) => h.fileId)).toContain(id);
    expect((await call("DELETE", `/files/${id}`, LENA)).status).toBe(204);
  });

  it("a contract is never for Fixie: switching it on is refused (422)", async () => {
    const r = await call("PATCH", `/files/${CONTRACT}`, LENA, { fixieMayUse: true });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("refused");
    // A patch must say what to change.
    expect((await call("PATCH", `/files/${CONTRACT}`, LENA, {})).status).toBe(400);
  });

  it("refuses what is not a file it can show or read", async () => {
    const r = await call("POST", `/apartments/${LOFT_CODE}/files`, LENA, { name: "run.exe", mediaType: "application/x-msdownload", data: Buffer.from("MZ").toString("base64") });
    expect(r.status).toBe(400);
    const fake = await call("POST", `/apartments/${LOFT_CODE}/files`, LENA, { name: "x.pdf", mediaType: "application/pdf", data: Buffer.from("<html>").toString("base64") });
    expect(fake.status).toBe(400);
  });
});

describe("a reply that used the manual", () => {
  async function stayInLoft() {
    const r = await orm.em.fork().findOneOrFail(ReservationSchema, { unit: LOFT, lifecycleState: { $ne: "cancelled" } }, { orderBy: { checkInAt: "desc" } });
    return r.id;
  }
  async function drain(stream: ReadableStream<UIMessageChunk>) {
    const chunks: UIMessageChunk[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    return chunks;
  }

  it("the model's look-up is stored as the reply's sources: page 12; the guest's stream carries none", async () => {
    const s = services(orm);
    const files = new ApartmentFilesService(orm.em, s.bus);
    const { model, prompts } = scriptedModel([
      { tools: [{ name: "look_up_apartment_file", input: { question: "boiler pressure low" } }] },
      { text: "The pressure should be between 1 and 2 bar. Press the reset button once and wait two minutes." },
    ]);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, model, undefined, undefined, undefined, undefined, undefined, files);
    const chat = new ChatService(agents, s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: await stayInLoft(), channel: "app_chat" });

    const chunks = await drain(chat.turn(conv.id, "What should the boiler pressure be? It shows 0.6"));
    // The model read the passages' words, never which file or page: it cannot tell the guest.
    const toModel = JSON.stringify(prompts[1]);
    expect(toModel).toContain("between 1 and 2 bar");
    expect(toModel).not.toContain(VAILLANT);
    expect(toModel).not.toContain(VAILLANT_TITLE);
    expect(toModel).not.toMatch(/"page"\s*:/);
    const said = JSON.stringify(chunks);
    expect(said).not.toContain(VAILLANT);
    expect(said).not.toContain("tool-");

    const reply = await orm.em.fork().findOneOrFail(MessageSchema, { conversation: conv.id, role: "agent" }, { orderBy: { createdAt: "desc" } });
    expect(reply.sources).toEqual([{ fileId: VAILLANT, page: 12 }]);
    // What the guest receives of that message: no sources.
    const forGuest = new GuestDelivery(undefined as never, undefined as never, undefined as never).message(toMessageDto(reply));
    expect(forGuest).not.toHaveProperty("sources");
  });

  it("the rules concierge quotes the manual too, and the team reads the citation in the case", async () => {
    const s = services(orm);
    const files = new ApartmentFilesService(orm.em, s.bus);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, files);
    const chat = new ChatService(agents, s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: await stayInLoft(), channel: "app_chat" });
    await drain(chat.turn(conv.id, "The heating is cold and the boiler pressure shows 0.5 bar"));

    const reply = await orm.em.fork().findOneOrFail(MessageSchema, { conversation: conv.id, role: "agent" }, { orderBy: { createdAt: "desc" } });
    expect(reply.text).toContain("The apartment's manual says:");
    expect(reply.text).toContain("between 1 and 2 bar");
    expect(reply.sources).toEqual([{ fileId: VAILLANT, page: 12 }]);

    const c = await orm.em.fork().findOneOrFail(CaseSchema, { conversation: conv.id });
    const cb = new CaseViewService(orm.em, noDocuments);
    const messages = await cb.messages(c.id, { staffId: LENA_ID, name: "Lena Hartmann" });
    expect(messages.find((m) => m.id === reply.id)?.sources).toEqual([{ fileId: VAILLANT, title: VAILLANT_TITLE, page: 12 }]);

    // The case's Documents tab lists the apartment's manuals, the case's appliance first; never the contract or photos.
    const manuals = (await call("GET", `/cases/${c.id}/manuals`, LENA)).body as unknown as { fileId: string; kind: string; forThisCase: boolean; pages: number | null }[];
    expect(manuals[0]).toMatchObject({ fileId: VAILLANT, forThisCase: true, pages: 16 });
    expect(manuals.slice(1).every((m) => !m.forThisCase)).toBe(true);
    expect(manuals.map((m) => m.kind)).not.toContain("contract");
    expect(manuals.map((m) => m.kind)).not.toContain("photos");
    expect((await call("GET", `/cases/${c.id}/manuals`, PETRA)).status).toBe(404);

    // The Files tab counts the citation and shows it under "How Fixie uses a file".
    const tab = (await call("GET", `/apartments/${LOFT_CODE}/files`, LENA)).body;
    expect(tab.files[0]).toMatchObject({ id: VAILLANT, note: expect.stringMatching(/^Cited \d+ times? this month$/) });
    expect(tab.lastCitation).toMatchObject({ fileId: VAILLANT, page: 12, fileTitle: VAILLANT_TITLE, group: expect.stringMatching(/^LST-7304 · C-\d+$/) });
  });
});

/**
 * A file answers only a case about its subject (getting in never reads a manual), and no file title or page
 * mark ever stands in what the guest gets, on the rules path or the model path.
 */
describe("only the case's subject, and never a title or a page in a guest's text", () => {
  const loftStays = async () => (await orm.em.fork().find(ReservationSchema, { unit: LOFT, lifecycleState: { $ne: "cancelled" } }, { orderBy: { checkInAt: "asc" } })).map((r) => r.id);
  async function drainAll(stream: ReadableStream<UIMessageChunk>) {
    const chunks: UIMessageChunk[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    return chunks;
  }
  /** Everything a guest gets in that conversation: its stored messages to everyone as the guest's delivery shapes them, and the chat's own stream. */
  async function guestSees(conversationId: string, chunks: UIMessageChunk[]) {
    const s = services(orm);
    const delivery = new GuestDelivery(undefined as never, undefined as never, undefined as never);
    const messages = (await s.conversations.messages(conversationId, { includeInternal: false })).filter((m) => m.role !== "guest").map((m) => delivery.message(m));
    return JSON.stringify({ messages, chunks });
  }
  async function expectNoFileMarks(text: string) {
    const titles = (await orm.em.fork().find(ApartmentFileSchema, { unit: LOFT })).map((f) => f.title);
    for (const t of [...titles, "Bosch Serie 6", "instructions for use", "user manual", "Vaillant"]) expect(text.toLowerCase()).not.toContain(t.toLowerCase());
    expect(hasPageMark(text)).toBe(false);
    expect(text).not.toMatch(/\bpages?\b|\bseite\b/i);
    expect(text).not.toContain("afl-");
  }

  it("a PDF's running header (its title and page) is off every page; a passage for a guest loses the title and page marks", () => {
    expect(withoutRunningLines([["Bosch Serie 6 - instructions for use - page 1", "Programmes Cotton."], ["Bosch Serie 6 - instructions for use - page 12", "The door does not open."]])).toEqual([["Programmes Cotton."], ["The door does not open."]]);
    const said = passageForGuest("Vaillant ecoTEC plus · user manual, p. 12: keep it between 1 and 2 bar (page 12 of 16).", "Vaillant ecoTEC plus · user manual");
    expect(said).toContain("keep it between 1 and 2 bar");
    expect(said).not.toMatch(/user manual|p\.\s*12|page/i);
  });

  it("a manual like a real one: a cover without a header, a header that is not the system's title, footers with page numbers; all of it off", async () => {
    const HEADS = ["", "", "Safety", "Hot water", "Water pressure", "Status codes", "Care"];
    const body = (n: number) => [HEADS[n]!, n === 4 ? "Keep the pressure between 1 and 2 bar; 1/2 turn of the filling valve is enough." : `What to know about ${HEADS[n]!.toLowerCase()}.`];
    const pdf = fakePdf("ignored", [["Vaillant ecoTEC plus", "Betriebsanleitung und Installationsanleitung"], body(2), body(3), body(4), body(5), body(6)], {
      header: (i) => (i === 0 ? null : "ecoTEC plus VC 206/5-5 Betriebsanleitung"),
      footer: (i) => (i === 0 ? null : i % 2 ? `- ${i + 1} -` : `0020156452_04 ecoTEC plus ${i + 1}`),
    });
    const pages = await pagesOf(pdf, "application/pdf");
    expect(pages[0]!.text).toContain("Betriebsanleitung und Installationsanleitung"); // the cover keeps its own lines
    for (const p of pages.slice(1)) {
      expect(p.text).not.toMatch(/VC 206|0020156452|ecoTEC plus \d|- \d+ -/);
      expect(p.text).toMatch(/^(Safety|Hot water|Water pressure|Status codes|Care) /);
      expect(p.text).not.toMatch(/ \d+$/);
    }
    expect(pages[3]!.text).toContain("between 1 and 2 bar; 1/2 turn"); // real numbers stay
    // Only the whole title goes from a passage, never a pair of its words: those are the manual's subject.
    expect(withoutTitle("See the Bosch washing machine instructions: the washing machine drains in 2 minutes.", "Bosch washing machine · instructions")).toBe("See the : the washing machine drains in 2 minutes.");
    expect(withoutTitle("The boiler heats the hot water.", "Vaillant ecoTEC plus · hot water manual")).toBe("The boiler heats the hot water.");
  });

  it("page marks in the manuals' languages go; real numbers stay", () => {
    const de = "Siehe Seite 12 von 48. Mehr auf S. 14. Vedi pagina 3, pag. 4; zie blz. 5; ver página 6, pág. 7; strona 8; strana 10. Druck 1–2 bar, 1,5 bar, 1/2 Umdrehung, 1/8 turn, Modell 236/5-5, 230 V, Kreuzberger Str. 12.";
    const out = withoutPageMarks(de);
    expect(hasPageMark(out)).toBe(false);
    for (const gone of ["Seite 12", "von 48", "S. 14", "pagina 3", "pag. 4", "blz. 5", "página 6", "pág. 7", "strona 8", "strana 10"]) expect(out).not.toContain(gone);
    // Real numbers stay: a fraction in a sentence, a model, a street with its number.
    for (const kept of ["1–2 bar", "1,5 bar", "1/2 Umdrehung", "1/8 turn", "236/5-5", "230 V", "Kreuzberger Str. 12"]) expect(out).toContain(kept);
  });

  it("a PDF from a real generator (Chromium, test/fixtures/real-manual.pdf): lines come with breaks; header and footer go, real words stay", async () => {
    const pages = await pagesOf(readFileSync(new URL("./fixtures/real-manual.pdf", import.meta.url)), "application/pdf");
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3, 4, 5]);
    for (const p of pages) expect(p.text).not.toMatch(/VC 206\/5-5|Betriebsanleitung$|- \d -/);
    expect(pages[0]!.text).toContain("Betriebsanleitung und Installationsanleitung");
    expect(pages[2]!.text).toContain("The washing machine and the dishwasher take water from the same pipe.");
    expect(pages[3]!.text).toContain("Open the filling valve 1/8 turn at a time");
    expect(pages[3]!.text).toContain("Kreuzberger Str. 12, 10965 Berlin");
    expect(pages[4]!.text).not.toContain("Seite 7 von 9");
    // The fallback when pages come without line breaks: the start and end every page shares.
    expect(withoutSharedEdges(["ecoTEC plus VC 206/5-5 Betriebsanleitung 1 Safety. Leave. - 2 -", "ecoTEC plus VC 206/5-5 Betriebsanleitung 2 Hot water. Arrows. - 3 -"])).toEqual(["1 Safety. Leave.", "2 Hot water. Arrows."]);
  });

  it("which files may answer a case: none for getting in or a danger; a boiler case the boiler's and the heating's manuals", () => {
    expect(filesFor(getPlaybook("locked_out"), "the door does not open")).toBeNull();
    expect(filesFor(getPlaybook("no_hot_water"), "boiler pressure")).toEqual({ appliances: ["boiler", "heating"], kinds: [] });
    // No case yet (the model looks up before open_case): getting in reads nothing; else the house's general files, never a check-in sheet.
    expect(filesFor(undefined, "I'm locked out, the door does not open")).toBeNull();
    expect(filesFor(undefined, "when are the quiet hours")).toEqual({ appliances: [], kinds: ["house_rules", "floor_plan"] });
    expect(filesFor(undefined, "how does the washing machine work")).toEqual({ appliances: ["washing_machine"], kinds: ["house_rules", "floor_plan"] });
  });

  it("the stored chunks carry no running header: the manuals' titles and page numbers are gone from the text", async () => {
    const chunks = await orm.em.fork().find(FileChunkSchema, { file: { $in: [BOSCH, VAILLANT] } });
    expect(chunks.length).toBeGreaterThan(10);
    for (const c of chunks) {
      expect(c.text).not.toMatch(/\bpages?\s*\d/i);
      expect(c.text).not.toMatch(/instructions for use - |user manual - /i);
    }
  });

  it("rules: a locked-out guest gets the lock's steps and no manual; nothing a guest gets names a file or a page", async () => {
    const s = services(orm);
    const files = new ApartmentFilesService(orm.em, s.bus);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, files);
    const chat = new ChatService(agents, s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: (await loftStays())[0]!, channel: "app_chat" });
    const chunks = await drainAll(chat.turn(conv.id, "I'm locked out, the door code doesn't work and the door does not open"));
    const reply = await orm.em.fork().findOneOrFail(MessageSchema, { conversation: conv.id, role: "agent" }, { orderBy: { createdAt: "desc" } });
    expect((await orm.em.fork().findOneOrFail(CaseSchema, { conversation: conv.id })).playbookId).toBe("locked_out");
    expect(reply.text).not.toContain("manual");
    expect(reply.text).not.toMatch(/drum|washing/i);
    expect(reply.sources ?? []).toEqual([]);
    await expectNoFileMarks(await guestSees(conv.id, chunks));
  });

  it("rules: a boiler question still quotes page 12 for the team; the guest's text has no title or page", async () => {
    const s = services(orm);
    const files = new ApartmentFilesService(orm.em, s.bus);
    const agents = new AgentsService(s.cases, s.tickets, s.workflow, undefined, undefined, undefined, undefined, undefined, undefined, files);
    const chat = new ChatService(agents, s.conversations);
    const conv = await s.conversations.findOrStart({ reservationId: (await loftStays())[1]!, channel: "app_chat" });
    const chunks = await drainAll(chat.turn(conv.id, "No hot water and the boiler pressure shows 0.5 bar"));
    const reply = await orm.em.fork().findOneOrFail(MessageSchema, { conversation: conv.id, role: "agent" }, { orderBy: { createdAt: "desc" } });
    expect(reply.text).toContain("between 1 and 2 bar");
    expect(reply.sources).toEqual([{ fileId: VAILLANT, page: 12 }]);
    await expectNoFileMarks(await guestSees(conv.id, chunks));
  });

  it("model: in a lockout the look-up finds nothing; in a boiler case the model reads the words only; the guest never gets a title or a page", async () => {
    const s = services(orm);
    const files = new ApartmentFilesService(orm.em, s.bus);
    const stays = await loftStays();
    // Lockout: the case is open, the model looks something up anyway.
    const lock = scriptedModel([
      { tools: [{ name: "open_case", input: { playbookId: "locked_out", summary: "Guest cannot get in" } }] },
      { tools: [{ name: "look_up_apartment_file", input: { question: "door does not open locked" } }] },
      { text: "Let's get you in. Press the keypad's # for three seconds, then type the code again." },
    ]);
    const a1 = new AgentsService(s.cases, s.tickets, s.workflow, lock.model, undefined, undefined, undefined, undefined, undefined, files);
    const c1 = await s.conversations.findOrStart({ reservationId: stays[2]!, channel: "app_chat" });
    const chunks1 = await drainAll(new ChatService(a1, s.conversations).turn(c1.id, "I'm locked out, the door does not open"));
    expect(JSON.stringify((lock.prompts[2] as { role: string }[]).filter((m) => m.role === "tool"))).toContain('"passages":[]');
    expect((await orm.em.fork().findOneOrFail(MessageSchema, { conversation: c1.id, role: "agent" }, { orderBy: { createdAt: "desc" } })).sources ?? []).toEqual([]);
    await expectNoFileMarks(await guestSees(c1.id, chunks1));
    // Boiler: the passage reaches the model without the manual's title or page; the reply's sources keep page 12.
    const boiler = scriptedModel([
      { tools: [{ name: "open_case", input: { playbookId: "no_hot_water", summary: "No hot water" } }] },
      { tools: [{ name: "look_up_apartment_file", input: { question: "boiler pressure low" } }] },
      { text: "The pressure should be between 1 and 2 bar. Press the reset button once and wait two minutes." },
    ]);
    const a2 = new AgentsService(s.cases, s.tickets, s.workflow, boiler.model, undefined, undefined, undefined, undefined, undefined, files);
    // The boiler case of the rules' test above is open in this stay: the model's look-up is about it.
    const c2 = await s.conversations.findOrStart({ reservationId: stays[1]!, channel: "app_chat" });
    const chunks2 = await drainAll(new ChatService(a2, s.conversations).turn(c2.id, "No hot water, the boiler pressure is low"));
    // What the tool gave the model (its result in the prompt), not the stay's own note (which lists the appliances' models).
    const toolResult = JSON.stringify((boiler.prompts[2] as { role: string }[]).filter((m) => m.role === "tool"));
    expect(toolResult).toContain("between 1 and 2 bar");
    await expectNoFileMarks(toolResult.replace(/"(?:id|toolCallId)":"[^"]*"/g, ""));
    await expectNoFileMarks(await guestSees(c2.id, chunks2));
  });
});
