import { env } from "../env.js";

/** Provider options for every model call of the api: no thinking phase unless STAYFIX_THINKING=on. */
export const turnOptions = () => (env.thinking === "on" ? {} : { providerOptions: { google: { thinkingConfig: { thinkingBudget: 0 } } } });
