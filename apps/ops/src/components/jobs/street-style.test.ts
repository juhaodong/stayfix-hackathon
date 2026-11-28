import { describe, expect, it } from "vitest";

import { BASEMAP_HOST, streetStyleUrl } from "./street-style";

describe("the street map", () => {
  it("draws OpenFreeMap's hosted styles: Positron by day, Dark by night, one host", () => {
    expect(streetStyleUrl(false)).toBe("https://tiles.openfreemap.org/styles/positron");
    expect(streetStyleUrl(true)).toBe("https://tiles.openfreemap.org/styles/dark");
    expect(new URL(streetStyleUrl(true)).origin).toBe(BASEMAP_HOST);
  });
});
