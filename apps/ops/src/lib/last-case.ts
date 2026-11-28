/**
 * The case last opened beside the Board, for its rail: the rail brings it back. Per tab
 * (sessionStorage); nothing breaks without it.
 */
const KEY = "stayfix.board.lastCase";

export type LastCase = { caseId: string; name: string };

export function rememberCase(c: LastCase) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    // Storage refused: the rail just has nothing to bring back.
  }
}

export function lastCase(): LastCase | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as LastCase | null;
    return v && typeof v.caseId === "string" && typeof v.name === "string" ? v : null;
  } catch {
    return null;
  }
}
