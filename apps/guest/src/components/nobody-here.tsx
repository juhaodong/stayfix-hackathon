import { t } from "@/lib/i18n";

/** The link names an apartment where nobody is staying now: said plainly, no chat, no stay. */
export function NobodyHere() {
  return <p className="px-6 py-24 text-center text-lg font-semibold">{t("nobodyHere")}</p>;
}
