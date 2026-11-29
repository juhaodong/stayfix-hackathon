/** Whether the Cases list is hidden to its rail, per browser. */
const KEY = "stayfix-ops-cases-list";

export function listRemembered(): "hidden" | "shown" {
  try {
    return window.localStorage.getItem(KEY) === "hidden" ? "hidden" : "shown";
  } catch {
    return "shown";
  }
}

export function rememberList(state: "hidden" | "shown") {
  try {
    window.localStorage.setItem(KEY, state);
  } catch {
    // Private mode or blocked storage: the choice lasts for this page only.
  }
}
