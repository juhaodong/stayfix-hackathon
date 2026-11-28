import { describe, expect, it, vi } from "vitest";

import { firstLanguage, setLanguage, t } from "./i18n";

/** the app's language before the conversation says one. */
describe("the first language", () => {
  it("the last one this browser used, else the browser's when it is one of the five, else English", () => {
    expect(firstLanguage("de", ["fr-FR"])).toBe("de");
    expect(firstLanguage(null, ["pt-BR", "it-IT", "en"])).toBe("it");
    expect(firstLanguage("xx", ["pt-BR"])).toBe("en");
  });
});

describe("roles, never teams", () => {
  // The same words the playbooks refuse in what the guest hears (packages/playbook validate.ts), and their translations.
  const TEAM_WORDS = /\b(maintenance|local[_ ]ops|guest[_ ]comms|guest communication|building services)\b|\b(cleaning|local|ops|building|service|services) team\b|team vor ort|équipe locale|equipo local|team locale/i;
  it("every role and every sentence in every language names a role, never a team", () => {
    vi.stubGlobal("document", { documentElement: {} });
    for (const lang of ["en", "de", "fr", "es", "it"] as const) {
      setLanguage(lang);
      for (const role of ["support", "technician", "cleaner", "local_team"] as const) {
        expect(t(`role.${role}`), `${lang} role.${role}`).not.toMatch(TEAM_WORDS);
        expect(t(`the.${role}`), `${lang} the.${role}`).not.toMatch(TEAM_WORDS);
      }
    }
    setLanguage("en");
    expect(t("role.local_team")).toBe("colleague");
  });
});
