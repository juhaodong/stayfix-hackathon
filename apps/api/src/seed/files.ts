import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { allSecrets } from "../domain/access-codes.js";
import { fixieMayUseByDefault, pageCountOf, pagesOf, scrubCodes, subtitleOf } from "../domain/apartment-files.js";
import { ApartmentFileSchema, AttachmentSchema, FileChunkSchema } from "../entities/index.js";
import { fakePdf } from "./fake-pdf.js";
import { readApartmentFiles } from "./pack.js";

/**
 * The seed's apartment files: Lindenhof Loft 31's boiler manual (its page 12 is the water pressure, page 13
 * the status codes with F.28), house rules, check-in instructions, a floor plan, photos and the management
 * contract, and the Kanalblick Loft's washing machine instructions; and every apartment's own sheets from
 * `data/stayfix/apartment_files.json`, each a PDF. Invented: the pack has no files. Rebuilt by every seed
 * and demo reset.
 */

const VAILLANT_PAGES: string[][] = [
  ["Vaillant ecoTEC", "Wall-hung gas condensing boiler", "Operating instructions for the user", "Keep these instructions near the boiler."],
  ["Contents", "1 Safety  2 About the boiler  3 The controls  4 Switching on  5 Heating", "6 Hot water  7 Frost protection  8 Water pressure  9 Status codes  10 Care  11 Warranty"],
  ["1 Safety", "If you smell gas: do not use switches or flames, open the windows, leave the building.", "Close the gas valve below the boiler if it is safe to do so and call the gas emergency line."],
  ["1 Safety (continued)", "Do not remove the casing. Only a qualified technician may open or service the boiler.", "Do not block the air inlet or the flue outlet."],
  ["2 About the boiler", "The ecoTEC plus heats the radiators and the hot water for taps and the shower.", "It switches between heating and hot water by itself."],
  ["3 The controls", "The display shows the heating flow temperature, the hot water temperature and the water pressure.", "Buttons: on/off, heating, hot water, reset, the arrows and OK."],
  ["4 Switching on", "Open the gas valve. Switch the boiler on with the on/off button.", "The display lights up and shows the temperatures after about one minute."],
  ["5 Heating", "Set the heating flow temperature with the heating button and the arrows.", "Radiators are controlled in each room by their own thermostatic valve: turn it to 3 for about 20 degrees."],
  ["5 Heating (continued)", "A radiator that stays cold at the top has air in it: tell your host, it needs bleeding.", "After bleeding radiators, check the water pressure (chapter 8)."],
  ["6 Hot water", "Set the hot water temperature with the hot water button and the arrows, 45 to 60 degrees.", "Hot water comes after a few seconds; the boiler heats it as it flows."],
  ["7 Frost protection", "Leave the boiler switched on when you are away. Frost protection starts below 3 degrees.", "Never switch off the gas supply in winter."],
  [
    "8 Water pressure",
    "The heating needs enough water pressure. The display shows it in bar.",
    "The boiler pressure should be between 1 and 2 bar when the heating is cold.",
    "Below 0.8 bar the pressure is too low: the boiler shows F.22 and stops heating.",
    "Low pressure: first press the reset button once and wait two minutes.",
    "If the pressure stays below 1 bar, the heating must be topped up with water.",
    "Topping up is done at the filling valve under the boiler; ask your host or a technician.",
    "Above 2.5 bar the pressure is too high: do not open anything, tell your host.",
    "Pressure that falls again within days means a leak: a technician must check it.",
  ],
  ["9 Status codes", "S.00 no heat demand. S.04 heating on. S.24 hot water on.", "F.22 water pressure too low: see chapter 8. F.28 no ignition: press reset once; if it comes back, call a technician."],
  ["9 Status codes (continued)", "F.75 the pump does not detect a pressure rise: call a technician.", "F.83 no water in the boiler: call a technician."],
  ["10 Care", "Clean the casing with a damp cloth only. Have the boiler serviced once a year.", "Keep the area around the boiler free."],
  ["11 Warranty", "The warranty requires an annual service by a qualified technician.", "Vaillant GmbH, Remscheid. These instructions are invented for the StayFix demo."],
];

const BOSCH_PAGES: string[][] = [
  ["Bosch Serie 6 washing machine", "Instructions for use", "Read before the first wash."],
  ["Programmes", "Cotton 40 degrees, Synthetics, Mix, Delicates, Wool, Quick 15 minutes.", "Choose the programme with the dial, then press Start/Pause."],
  ["The door does not open", "The door stays locked while there is water in the drum or it is hot.", "Wait two minutes after the end of the programme. If water is left, choose Drain and press Start."],
  ["Error E18: does not drain", "Clean the pump filter behind the flap at the bottom right: put a towel down first, water comes out.", "Check the drain hose is not kinked."],
];

const CONTRACT_PAGES: string[][] = [
  ["Management contract", "Between the owner and Arbio as property manager.", "Fees, the approval limit and the term are set out in this contract."],
  ["Terms", "The manager decides on repairs up to the approval limit. Above it the owner is asked.", "This contract is not for guests."],
];

const HOUSE_RULES = `House rules, Lindenhofer Straße 38
Quiet hours are from 22:00 to 6:00. No parties.
No smoking inside the apartment, in the staircase or in the courtyard.
Rubbish: the bins are in the courtyard on the right, behind the bike stands. Yellow packaging, blue paper, brown food waste, black the rest.
Bikes go in the courtyard, never in the staircase.
Please close the windows and switch off the lights when you leave.`;

const CHECK_IN = `Check-in instructions, Lindenhof Loft 31
Check-in from 15:00, check-out by 11:00.
The courtyard gate is the big wooden door next to the bakery; your personal code opens it.
Cross the courtyard to the back building; the same code opens its door.
Third floor, the top, no lift. The keypad is next to the apartment door.
Your personal code is sent to you in the chat two days before you arrive.
An old sheet said the gate code was 482915; it no longer works.`;

/** A small grey PNG, `w` × `h` pixels (the floor plan and the photo stand-ins). */
function png(w: number, h: number, shade: number): Buffer {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const rows = Buffer.alloc((w + 1) * h, shade);
  for (let y = 0; y < h; y++) rows[y * (w + 1)] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

type SeedFile = { id: string; unitId: string; kind: C.ApartmentFileKind; title: string; applianceKind: C.ApplianceKind | null; mediaType: string; data: Buffer; fixieMayUse?: boolean };

export function seedFiles(): SeedFile[] {
  const loft = "unt-a80ad179fd0b";
  const kanal = "unt-01c572fed84c";
  return [
    { id: "afl-a80ad1790001", unitId: loft, kind: "manual", title: "Vaillant ecoTEC · user manual", applianceKind: "boiler", mediaType: "application/pdf", data: fakePdf("Vaillant ecoTEC - user manual", VAILLANT_PAGES) },
    { id: "afl-a80ad1790002", unitId: loft, kind: "house_rules", title: "House rules", applianceKind: null, mediaType: "text/plain", data: Buffer.from(HOUSE_RULES) },
    { id: "afl-a80ad1790003", unitId: loft, kind: "check_in", title: "Check-in instructions", applianceKind: null, mediaType: "text/plain", data: Buffer.from(CHECK_IN) },
    { id: "afl-a80ad1790004", unitId: loft, kind: "floor_plan", title: "Floor plan", applianceKind: null, mediaType: "image/png", data: png(64, 48, 200) },
    { id: "afl-a80ad1790005", unitId: loft, kind: "photos", title: "Photos of the apartment", applianceKind: null, mediaType: "image/png", data: png(48, 32, 160) },
    { id: "afl-a80ad1790006", unitId: loft, kind: "contract", title: "Management contract", applianceKind: null, mediaType: "application/pdf", data: fakePdf("Management contract", CONTRACT_PAGES) },
    { id: "afl-01c572fe0001", unitId: kanal, kind: "manual", title: "Bosch washing machine · instructions", applianceKind: "washing_machine", mediaType: "application/pdf", data: fakePdf("Bosch Serie 6 - instructions for use", BOSCH_PAGES) },
    ...readApartmentFiles().map((f) => ({ id: f.id, unitId: f.unitId, kind: f.kind, title: f.title, applianceKind: f.applianceKind, mediaType: "application/pdf", data: fakePdf(f.title, f.pages), fixieMayUse: true })),
  ];
}

/** Writes the seed's files, their bytes and their chunks (door codes taken out, as an upload does). */
export async function seedApartmentFiles(em: EntityManager, at = new Date()): Promise<number> {
  const secrets = await allSecrets(em);
  const files = seedFiles();
  for (const [i, f] of files.entries()) {
    const attachmentId = `att-${f.id.slice(4)}`;
    const pages = await pageCountOf(f.data, f.mediaType);
    em.create(AttachmentSchema, { id: attachmentId, ownerKind: "apartment_file", ownerId: f.id, sha256: createHash("sha256").update(f.data).digest("hex"), mediaType: f.mediaType, size: f.data.length, data: f.data });
    em.create(ApartmentFileSchema, {
      id: f.id,
      unit: f.unitId,
      kind: f.kind,
      title: f.title,
      subtitle: subtitleOf({ pages, applianceKind: f.applianceKind, mediaType: f.mediaType }),
      applianceKind: f.applianceKind,
      attachmentId,
      mediaType: f.mediaType,
      pages,
      version: 1,
      lineage: f.id,
      replacedBy: null,
      fixieMayUse: f.kind === "contract" ? false : (f.fixieMayUse ?? fixieMayUseByDefault(f.kind)),
      uploadedBy: { type: "system" },
      // In the tab's order, a few weeks old.
      createdAt: new Date(at.getTime() - (30 - i) * 86_400_000),
      removedAt: null,
    });
    for (const [n, p] of (await pagesOf(f.data, f.mediaType)).entries()) {
      const text = scrubCodes(p.text, secrets);
      if (text) em.create(FileChunkSchema, { id: `chk-${createHash("sha256").update(`${f.id}:${n + 1}`).digest("hex").slice(0, 12)}`, file: f.id, page: p.page, text });
    }
  }
  await em.flush();
  return files.length;
}
