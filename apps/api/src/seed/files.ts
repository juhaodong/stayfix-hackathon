import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { EntityManager } from "@mikro-orm/postgresql";
import type * as C from "@stayfix/contracts";
import { allSecrets } from "../domain/access-codes.js";
import { fixieMayUseByDefault, pageCountOf, pagesOf, scrubCodes, subtitleOf } from "../domain/apartment-files.js";
import { ApartmentFileSchema, AttachmentSchema, FileChunkSchema } from "../entities/index.js";
import { fakePdf } from "./fake-pdf.js";

/**
 * The seed's apartment files: BER-KRZ-101's manuals, house rules,
 * check-in instructions, a floor plan, photos and the management contract. Invented: no real manual is
 * available, so the boiler's is a small PDF whose page 12 is about the pressure (the card's done
 * criterion: asking about the boiler pressure cites page 12). Rebuilt by every seed and demo reset.
 */

const VAILLANT_PAGES: string[][] = [
  ["Vaillant ecoTEC plus", "Wall-hung gas condensing boiler", "Operating instructions for the user", "Keep these instructions near the boiler."],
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

const HOUSE_RULES = `House rules, Oranienstraße 31
Quiet hours are from 22:00 to 7:00. No parties.
No smoking inside the apartment or on the staircase.
Rubbish: the bins are in the courtyard, paper blue, packaging yellow, glass in the containers on the street.
Bikes go in the courtyard, never in the staircase.
Please switch off the lights and close the windows when you leave.`;

const CHECK_IN = `Check-in instructions, BER-KRZ-101
Check-in from 16:00, check-out by 11:00.
The street door has a keypad on the right, between the bakery and the bike shop.
Your door code and the keybox code are sent to you in the chat on the day you arrive.
Go through the archway; staircase B is on the left, 1st floor, door on the left.
The key is in the keybox on the right of the door frame. Put it back at check-out.
An old sheet said the keypad code was 482915; it no longer works.`;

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
  const u = "u_ber_krz_101";
  return [
    { id: "file_krz_vaillant", unitId: u, kind: "manual", title: "Vaillant ecoTEC plus · user manual", applianceKind: "boiler", mediaType: "application/pdf", data: fakePdf("Vaillant ecoTEC plus - user manual", VAILLANT_PAGES) },
    { id: "file_krz_bosch", unitId: u, kind: "manual", title: "Bosch washing machine · instructions", applianceKind: "washing_machine", mediaType: "application/pdf", data: fakePdf("Bosch Serie 6 - instructions for use", BOSCH_PAGES) },
    { id: "file_krz_rules", unitId: u, kind: "house_rules", title: "House rules", applianceKind: null, mediaType: "text/plain", data: Buffer.from(HOUSE_RULES) },
    { id: "file_krz_checkin", unitId: u, kind: "check_in", title: "Check-in instructions", applianceKind: null, mediaType: "text/plain", data: Buffer.from(CHECK_IN) },
    { id: "file_krz_plan", unitId: u, kind: "floor_plan", title: "Floor plan", applianceKind: null, mediaType: "image/png", data: png(64, 48, 200) },
    { id: "file_krz_photos", unitId: u, kind: "photos", title: "Photos of the apartment", applianceKind: null, mediaType: "image/png", data: png(48, 32, 160) },
    { id: "file_krz_contract", unitId: u, kind: "contract", title: "Management contract", applianceKind: null, mediaType: "application/pdf", data: fakePdf("Management contract", CONTRACT_PAGES) },
  ];
}

/** Writes the seed's files, their bytes and their chunks (door codes taken out, as an upload does). */
export async function seedApartmentFiles(em: EntityManager, at = new Date()): Promise<number> {
  const secrets = await allSecrets(em);
  const files = seedFiles();
  for (const [i, f] of files.entries()) {
    const attachmentId = `att_${f.id}`;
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
      if (text) em.create(FileChunkSchema, { id: `chk_${f.id}_${n + 1}`, file: f.id, page: p.page, text });
    }
  }
  await em.flush();
  return files.length;
}
