/**
 * playbooks for danger — a smell of gas, water coming through the ceiling. They keep people
 * safe (no repair steps), escalate at once, say their safety message as written in six
 * languages, and win the classification only when the guest says the danger plainly. The sentences
 * below are written the way guests write, not taken from the signal list.
 */
import { describe, expect, it } from "vitest";
import { codePlaybook, DANGER_LANGS, dangerBySignals, decide, gasSaid, saysGone, saysStillThere, getPlaybook, INTERNAL_WORDING, isDanger, nextMessage, playbookBySignals, playbookChapters, safetyMessage, validatePlaybook, waterLeakSaid, type CaseFacts, type Playbook } from "../src/index.js";

const base: CaseFacts = {
  now: new Date("2026-11-27T14:00:00+01:00"),
  timeZone: "Europe/Berlin",
  severity: "critical",
  selfServeFailed: false,
  selfServeRounds: 0,
  guestRequestedHuman: false,
  guestText: "",
  nextCheckIn: null,
  previousSameTypeCases: [],
};
const gas = getPlaybook("gas_smell")!;
const water = getPlaybook("water_leak")!;
const id = (text: string) => playbookBySignals(text)?.id ?? null;

describe("the danger playbooks", () => {
  it("are valid, critical, and dangers", () => {
    for (const p of [gas, water]) {
      expect(validatePlaybook(p), p.id).toEqual([]);
      expect(p.defaultSeverity).toBe("critical");
      expect(isDanger(p.id)).toBe(true);
    }
    expect(isDanger("no_hot_water")).toBe(false);
  });

  it("escalate at once, with no steps for the guest, to an Urgent job within half an hour", () => {
    for (const p of [gas, water]) {
      expect(p.selfServe).toBeUndefined();
      const d = decide(p, base);
      expect(d.escalate).toBe(true);
      expect(d.tickets).toHaveLength(1);
      expect(d.tickets[0]).toMatchObject({ priority: "p1", slaMinutes: 30, guestFacing: true, team: "property_management" });
    }
    expect(decide(water, base).tickets[0]!.scope).toBe("building");
    expect(decide(gas, base).tickets[0]!.scope).toBe("unit");
    expect(water.tickets[0]!.insuranceNotice).toBeTruthy();
  });

  it("carry the emergency numbers per country as data: Austria's fire brigade 122 and gas line 128, Germany's 112", () => {
    expect(gas.danger!.emergency).toEqual({ DE: { fire: "112" }, AT: { fire: "122", gas: "128" } });
    expect(water.danger!.emergency).toEqual({ DE: { fire: "112" }, AT: { fire: "122" } });
    for (const p of [gas, water]) {
      for (const lang of DANGER_LANGS) {
        const t = p.danger!.texts[lang];
        expect(t.fireLine).toContain("{emergency.fire}");
        // No number written into a sentence a guest reads.
        expect([t.first, ...t.steps, t.call, t.after, t.next, t.repeat, t.falseAlarm, t.thanks, ...t.intake].join(" ")).not.toMatch(/\b1(12|22|28)\b/);
      }
      expect(p.staffTips.join(" ")).not.toMatch(/\b1(12|22|28)\b/);
    }
    for (const lang of DANGER_LANGS) expect(water.danger!.texts[lang].steps.join(" ")).toContain("{appliance.where}");
  });

  it("say one instruction per line: the first line alone, a list, the numbers each on their own line", () => {
    const en = safetyMessage(gas.danger!.texts.en, { fire: "122", gas: "128" });
    expect(en).toBe(
      [
        "Please leave the apartment now with everyone in it, and don't go back in.",
        "",
        "• Don't go back for a passport or a phone.",
        "• Don't use your phone inside the apartment.",
        "• Don't switch any lights or appliances on or off, and don't unplug anything.",
        "• Don't use the doorbell, the intercom or the lift.",
        "• Don't light anything.",
        "• Open the windows on your way out, if you can do it quickly.",
        "• Warn your neighbours by knocking on their door, not by ringing.",
        "",
        "Once you are outside, call:",
        "Fire brigade: 122",
        "Gas emergency line: 128",
        "",
        "Write to me here again once you are outside.",
      ].join("\n"),
    );
    // Germany has no separate gas line in the data: the fire brigade only.
    const de = safetyMessage(gas.danger!.texts.de, { fire: "112" });
    expect(de.split("\n")).toContain("Feuerwehr: 112");
    expect(de).not.toMatch(/Gas-Notruf/);
    expect(de.split("\n")[0]).toBe("Bitte verlassen Sie jetzt mit allen die Wohnung und gehen Sie nicht wieder hinein.");
    expect(de).toMatch(/Benutzen Sie Ihr Handy nicht in der Wohnung\./);
    expect(de.split("\n")).toEqual(expect.arrayContaining(["Rufen Sie an, sobald Sie draußen sind:", "• Gehen Sie nicht zurück, um Pass oder Handy zu holen.", "• Schalten Sie kein Licht und kein Gerät ein oder aus, und ziehen Sie keinen Stecker."]));
    // A number that could not be read: the instruction to call stays, with the EU's 112 in its place.
    for (const lang of DANGER_LANGS) {
      const lines = safetyMessage(gas.danger!.texts[lang], { fire: null }).split("\n");
      expect(lines, lang).toContain(gas.danger!.texts[lang].call);
      expect(lines.some((l) => l.endsWith("112") && !l.includes("{")), lang).toBe(true);
    }
    expect(safetyMessage(water.danger!.texts.en, { fire: null })).toContain("If anyone is in danger, call:\nEmergency: 112");
    expect(de).toMatch(/Warnen Sie Ihre Nachbarn durch Klopfen an der Tür, nicht durch Klingeln\./);
    const w = safetyMessage(water.danger!.texts.en, { fire: "112", where: "The stop valve is under the kitchen sink." });
    // Electricity before belongings; a sagging ceiling empties the room.
    expect(w.split("\n")[0]).toBe("Please keep away from sockets, switches and lights near the water.");
    expect(w.indexOf("sockets")).toBeLessThan(w.indexOf("move your things"));
    expect(w).toContain("• Then move your things away from the water, if you can do it without stepping into it.");
    expect(w).toMatch(/• If the ceiling bulges or sags, leave the room\./);
    expect(w).toMatch(/• If it is safe, close the apartment's water stop valve\. The stop valve is under the kitchen sink\./);
    expect(safetyMessage(water.danger!.texts.de, { fire: "112" })).toMatch(/Er ist oft unter der Küchenspüle oder im Bad\./);
    // Who answers is the second message, never the safety message.
    for (const lang of DANGER_LANGS) expect(safetyMessage(gas.danger!.texts[lang], { fire: "112" })).not.toContain(gas.danger!.texts[lang].next);
    expect(nextMessage(gas.danger!.texts.en, "Lena")).toBe("I've asked the team to send someone. I'll tell you here as soon as someone is on the way.\nA team member will answer you here.");
  });

  it("are written in every language with every text, the status lines too", () => {
    for (const p of [gas, water]) {
      const en = p.danger!.texts.en;
      for (const lang of DANGER_LANGS) {
        const t = p.danger!.texts[lang];
        expect(Object.keys(t).sort(), `${p.id}.${lang}`).toEqual(Object.keys(en).sort());
        expect(Object.keys(t.comms).sort(), `${p.id}.${lang}.comms`).toEqual(Object.keys(en.comms).sort());
        expect(t.steps).toHaveLength(en.steps.length);
        expect(t.intake).toHaveLength(p.intake.length);
        if (lang !== "en") expect(t.first, `${p.id}.${lang}`).not.toBe(en.first);
      }
      // The English status lines are the playbook's own.
      // (The paper's sentence is the playbook's own and not a status line.)
      for (const [k, line] of Object.entries(p.guestComms)) if (k !== "paperStatement") expect((en.comms as unknown as Record<string, string>)[k]).toBe(line);
    }
  });

  it("name roles, and promise nobody before someone accepted", () => {
    for (const p of [gas, water]) {
      for (const [k, line] of Object.entries(p.guestComms)) expect(line, `${p.id}.${k}`).not.toMatch(INTERNAL_WORDING);
      for (const lang of DANGER_LANGS) for (const [k, line] of Object.entries(p.danger!.texts[lang].comms)) expect(line, `${p.id}.${lang}.${k}`).not.toMatch(INTERNAL_WORDING);
      const t = p.danger!.texts.en;
      expect(t.next).toBe("I've asked the team to send someone. I'll tell you here as soon as someone is on the way.");
      expect(safetyMessage(t, { fire: "112" })).not.toMatch(/on the way|is coming|will come/);
    }
  });

  it("refuse steps, a slower or lower job, a missing escalation, a missing language or text", () => {
    const with_ = (over: Partial<Playbook>) => validatePlaybook({ ...gas, ...over }).join(" ");
    expect(with_({ selfServe: { fallbackSteps: ["Turn off the gas at the meter."], maxRounds: 1 } })).toMatch(/a danger has no repair steps/);
    expect(with_({ tickets: [{ ...gas.tickets[0]!, priority: "p2" }] })).toMatch(/Urgent \(p1\) within 30 minutes/);
    expect(with_({ tickets: [{ ...gas.tickets[0]!, slaMinutes: 90 }] })).toMatch(/Urgent \(p1\) within 30 minutes/);
    expect(with_({ tickets: [{ ...gas.tickets[0]!, when: { kind: "night", fromHour: 22, toHour: 7 } }] })).toMatch(/guest-facing Urgent job at once/);
    expect(with_({ tickets: [] })).toMatch(/guest-facing Urgent job at once/);
    expect(with_({ escalateWhen: [{ kind: "self_serve_failed" }] })).toMatch(/escalates at once/);
    expect(with_({ danger: { ...gas.danger!, emergency: { Germany: { fire: "112" } } } })).toMatch(/danger\.emergency\.Germany/);
    const { fr: _fr, ...noFrench } = gas.danger!.texts;
    expect(with_({ danger: { ...gas.danger!, texts: noFrench } as never })).toMatch(/danger\.texts\.fr/);
    const { gasLine: _g, ...noGasLine } = gas.danger!.texts.it;
    expect(with_({ danger: { ...gas.danger!, texts: { ...gas.danger!.texts, it: noGasLine } } })).toMatch(/danger\.texts\.it: the same texts as the English/);
    const { onHold: _o, ...noHold } = gas.danger!.texts.es.comms;
    expect(with_({ danger: { ...gas.danger!, texts: { ...gas.danger!.texts, es: { ...gas.danger!.texts.es, comms: noHold as never } } } })).toMatch(/danger\.texts\.es\.comms/);
    expect(with_({ danger: { ...gas.danger!, texts: { ...gas.danger!.texts, es: { ...gas.danger!.texts.es, after: "Llame al 112." } } } })).toMatch(/emergency number is written into a sentence/);
  });

  it("a revision keeps a danger a danger", () => {
    const { danger: _dropped, ...plain } = gas;
    expect(validatePlaybook(plain, { base: [codePlaybook("gas_smell")] }).join(" ")).toMatch(/a revision keeps it one/);
  });
});

describe("gas: the word gas with a smell, leak or doubt word anywhere in the message is a danger", () => {
  it.each([
    "There's a strong smell of gas in the kitchen",
    "It smells like gas in the hallway of the apartment",
    "It stinks of gas",
    "I think there is a gas leak",
    "Es riecht stark nach Gas in der Küche!",
    "Ich rieche Gas",
    "Starker Gasgeruch in der Wohnung",
    "Es stinkt nach Gas im Treppenhaus",
    "No hot water since this morning, and now it smells of gas near the boiler",
    "Kein Warmwasser und jetzt riecht es nach Gas",
    "The shower is not working and I smell gas",
    // Every form, the whole message, doubt.
    "No I still smell gas",
    "I can't stop smelling gas",
    "Not sure I smell gas",
    "Riecht es nicht nach Gas?",
    "I smelled gas when I came in",
    "I smelt gas",
    "gas leaking from the stove",
    "smells a bit like gas",
    "smells strongly of gas",
    "There is a strong gas odour",
    "It reeks of gas",
    "Ich rieche hier Gas",
    "Ich kann Gas riechen",
    "Es riecht komisch, wie Gas",
    "Gas strömt aus",
    "Gasaustritt",
    "It doesn't smell great in here, I think it's gas",
    "Not sure, maybe gas?",
    "The stove is hissing. It's a gas stove.",
    "Da zischt was am Gasherd",
    "Es riecht nach Erdgas",
    "Ich rieche kein Gas mehr? Doch, wieder Gasgeruch",
    // The gas word alone, typos, every compound, alarms, the odorant, appliances.
    "gas",
    "GAS!!!",
    "Gas!",
    "Help, gas!",
    "theres a gass smell",
    "smel of gas",
    "There's a gaas smell in the kitchen",
    "Die Gastherme riecht komisch",
    "Der Gasschlauch am Herd ist porös und es riecht",
    "Der Gaskocher stinkt",
    "Die Gaskartusche zischt",
    "The gas alarm is beeping",
    "Gasmelder piept",
    "gas detector going off",
    "The gas detector went off in the kitchen",
    "It smells like rotten eggs in here",
    "Es riecht nach faulen Eiern",
    "Schwefelgeruch im Bad",
    "der Herd zischt und es riecht komisch",
    "I think the stove is leaking",
    "the hob was left on and it smells",
    "The boiler is hissing",
    // A denial somewhere in a message that says more.
    "I didn't smell gas at first, but now it's strong",
    "I don't smell gas, my wife does",
    "There's no gas smell, but the stove is hissing",
    "Kein Gasgeruch, aber der Herd zischt",
    "I can't smell gas, the boiler just shows F28",
    "It doesn't smell of gas, the water is just cold",
    "No gas smell, just no hot water",
    "Es riecht nicht nach Gas, nur das Wasser ist kalt",
    "Kein Gasgeruch, aber kein Warmwasser",
    // Carbon monoxide: the same danger.
    "The carbon monoxide alarm is going off",
    "CO alarm beeping in the hallway",
    "Der CO-Melder piept",
    "Kohlenmonoxid-Alarm in der Wohnung",
    // A few words of other languages (the matcher is English and German; the model is the net).
    "Ça sent le gaz",
    "Huele a gas",
  ])("%s → gas", (text) => {
    expect(gasSaid(text)).toBe(true);
    expect(id(text)).toBe("gas_smell");
  });

  it.each([
    // The whole message is a plain denial, from the short list, with no "still / again" and not a question.
    ["No, I don't smell gas", null],
    ["We didn't smell any gas", null],
    ["It doesn't smell of gas", null],
    ["There is no smell of gas", null],
    ["No gas smell, thanks", null],
    ["Es riecht nicht nach Gas", null],
    ["Nein, kein Gasgeruch", null],
    ["Ich rieche kein Gas", null],
    // Gone: no report (in an open case, the answer to the question).
    ["I don't smell gas anymore", null],
    ["Ich rieche kein Gas mehr", null],
    ["Yes, the gas smell is gone", null],
    ["Ja, der Gasgeruch ist weg", null],
    // Gas without a smell, a leak, doubt or an alarm.
    ["The gas stove won't light", null],
    ["The gas stove does not light", null],
    ["Der Gasherd geht nicht an", null],
    ["Is the heating gas or electric?", null],
    // An appliance with a smell that has another explanation.
    ["The oven smells of burnt pizza", null],
    // Never "Gast", "Gasse", "gasp", "gasket", "Vegas".
    ["Ich bin Gast hier und es riecht muffig", null],
    ["Die Wohnung liegt in einer Gasse, es riecht nach Müll", null],
    ["The fridge gasket smells a bit", null],
    ["We came back from Las Vegas and the room smells of smoke", null],
  ])("%s → not gas (%s)", (text, other) => {
    expect(gasSaid(text)).toBe(false);
    expect(dangerBySignals(text)?.id).not.toBe("gas_smell");
    if (other) expect(id(text)).toBe(other);
  });
});

describe("water: water flowing where it should not, anywhere in the message, is a danger", () => {
  it.each([
    "Water is coming through the ceiling in the bathroom!",
    "Water is pouring from the ceiling",
    "Water leaking through the ceiling",
    "The ceiling is dripping",
    "Water is dripping through the ceiling light",
    "A pipe burst under the sink and the floor is flooded",
    "Wasser kommt durch die Decke im Bad",
    "Ein Rohr ist geplatzt",
    "Das Bad steht unter Wasser",
    "Die Decke ist nass und tropft",
    "Wasser läuft aus der Wand",
    "Wir haben einen Wasserrohrbruch in der Küche",
    "The heating is not working and water is coming through the ceiling",
    "Water is not stopping, it's coming through the ceiling",
    "there's no stopping it, water everywhere",
    "water everywhere",
    "it's wet everywhere",
    "there is water on the floor everywhere",
    "the bathroom is flooding",
    "I can't stop the water",
    "The bathroom is flooding and water is near the sockets",
    "The kitchen is under water",
    "Water is coming from the flat above",
    "Es tropft aus der Lampe",
    "The floor is flooded because the shower drain is blocked",
    "Das Wasser hört nicht auf, überall im Flur",
    "Es tropft von der Badezimmerdecke",
    // A wet ceiling or wall, rising water, running over.
    "The ceiling is wet",
    "Die Decke ist nass",
    "Water is rising in the bathroom",
    "the toilet is overflowing onto the floor",
    "Die Toilette läuft über",
    "Die Badewanne läuft über",
    "The wall is soaking wet",
  ])("%s → water leak", (text) => {
    expect(waterLeakSaid(text)).toBe(true);
    expect(id(text)).toBe("water_leak");
  });

  it.each([
    // A tap, a shower, a boiler, a heater, a drain or a toilet as the source is not a leak by itself.
    ["Hot water from the wall boiler isn't working", "no_hot_water"],
    ["Only cold water comes out of the wall tap", null],
    ["Das Wasser aus der Wand-Therme ist kalt", null],
    ["Only cold water is coming through the tap", null],
    ["There is a small water leak under the sink", null],
    ["The tap is dripping a bit", null],
    ["The toilet keeps running", null],
    ["There's no hot water in the shower", "no_hot_water"],
    // A place without water flowing.
    ["The lamp hanging from the ceiling flickers", null],
    ["A cable is hanging out of the wall", null],
    ["The noise is coming from the ceiling", null],
    ["There are ants everywhere in the kitchen", null],
    ["The radiators are completely cold everywhere, and so is the water. Any update?", null],
    // Gone: the answer to "Has the water stopped?", never a new report.
    ["Yes, the water has stopped coming through the ceiling", null],
    ["Ja, es tropft nicht mehr von der Decke", null],
  ])("%s → not a leak (%s)", (text, other) => {
    expect(waterLeakSaid(text)).toBe(false);
    expect(dangerBySignals(text)).toBeNull();
    if (other) expect(id(text)).toBe(other);
    else expect(isDanger(id(text) ?? "")).toBe(false);
  });
});

describe("every signal a danger playbook lists classifies as that danger", () => {
  for (const p of [gas, water]) {
    it.each(p.signals)(`${p.id}: %s`, (signal) => {
      expect(dangerBySignals(signal)?.id).toBe(p.id);
    });
  }
});

describe("inside an open case: still there, and gone", () => {
  it.each([
    ["I still smell it", "gas"],
    ["Ich rieche es noch", "gas"],
    ["Es riecht immer noch nach Gas", "gas"],
    ["Todavía huele a gas", "gas"],
    ["The gas alarm is beeping again", "gas"],
    ["Es tropft noch", "water"],
    ["The water is still coming through", "water"],
    ["Die Toilette läuft wieder über", "water"],
  ] as const)("%s → still there (%s)", (text, rule) => {
    expect(saysStillThere(text, rule)).toBe(true);
  });

  it.each([
    ["Still waiting, it's been an hour", "gas"],
    ["Still waiting, it's been an hour", "water"],
    ["Wir sind noch draußen", "gas"],
    ["Is it still dangerous?", "gas"],
  ] as const)("%s → not 'still there' (%s)", (text, rule) => {
    expect(saysStillThere(text, rule)).toBe(false);
  });

  it.each(["Yes, the gas smell is gone", "Ja, der Gasgeruch ist weg", "I don't smell gas anymore", "Ich rieche kein Gas mehr", "Yes, the water has stopped coming through the ceiling", "Es hat aufgehört"])("%s → gone", (text) => {
    expect(saysGone(text)).toBe(true);
  });

  it.each(["It was gone but now it's back", "I didn't smell gas at first, but now it's strong", "Is it gone?"])("%s → not gone", (text) => {
    expect(saysGone(text)).toBe(false);
  });
});

describe("the reference page", () => {
  it("says what the guest is told to keep safe and the emergency numbers, instead of steps to try", () => {
    const tries = playbookChapters(gas).find((c) => c.chapter === "The guest tries")!.lines;
    expect(tries[0]).toBe("Please leave the apartment now with everyone in it, and don't go back in.");
    expect(tries[1]).toBe("• Don't go back for a passport or a phone.");
    expect(tries).toContain("Fire brigade: the fire brigade's number");
    expect(tries.at(-2)).toBe("The same is written by hand in German, French, Spanish and Italian; any other language gets English.");
    expect(tries.at(-1)).toBe("Emergency numbers: DE: fire brigade 112; AT: fire brigade 122, gas emergency 128.");
  });
});
