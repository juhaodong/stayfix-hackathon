import { codeFree } from "@stayfix/contracts";
import { describe, expect, it } from "vitest";
import { scrubCodes } from "../src/domain/apartment-files.js";
import { maskNames, nameParts, redact } from "../src/domain/privacy.js";
import { withoutAccess } from "../src/read/assistant-facts.service.js";

describe("codes written with separators", () => {
  it("a floor-plan text with a code split by dots, slashes or spaces is not code-free", () => {
    expect(codeFree("Box 12.34.56", [])).toBe(false);
    expect(codeFree("Box 12/34", [])).toBe(false);
    expect(codeFree("the wifi is Kreuz 2024", ["Kreuz2024!"])).toBe(false);
    expect(codeFree("ab.cd.ef", ["abcdef"])).toBe(false);
    expect(codeFree("Floor 1, door 3", [])).toBe(true);
  });

  it("a file page with a known secret split by separators is dropped", () => {
    expect(scrubCodes("Keybox: 12-34-56, turn left.", ["123456"])).toBeNull();
    expect(scrubCodes("Network password k r e u z 2 0 2 4", ["Kreuz2024"])).toBeNull();
    expect(scrubCodes("Turn the knob left.", ["123456"])).toBe("Turn the knob left.");
  });
});

describe("names and contacts", () => {
  it("one-character names in CJK scripts are masked; a Latin initial is not a name", () => {
    expect(nameParts(["\u738B \u82B3"])).toEqual(["\u738B", "\u82B3"]);
    expect(nameParts(["J. Smith"])).toEqual(["Smith"]);
    expect(maskNames("Message from \u738B about the boiler", ["\u738B \u82B3"])).toBe("Message from the guest about the boiler");
  });

  it("redact drops phone numbers and emails as well as the name", () => {
    expect(redact("Call Anna on +49 170 1234567 or anna@example.com", ["Anna Test"])).toBe("Call the guest on [phone] or [email]");
  });
});

describe("assistant redaction", () => {
  it("hides a known short non-digit secret as a whole word only", () => {
    expect(withoutAccess("The password is mint, mint tea is in the kitchen", ["mint"])).toBe("The password is [hidden], [hidden] tea is in the kitchen");
    expect(withoutAccess("Peppermint tea", ["mint"])).toBe("Peppermint tea");
  });
});
