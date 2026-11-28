import { GROUP_LABEL, type FlowKind, type PlaybookGroup } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";

import { LINK } from "@/components/shell/buttons";
import type { CatalogueRow } from "@stayfix/contracts";

import { ShapeStrip } from "./step-mark";

const TH = "border-b border-border bg-muted/40 px-3 py-2 text-left text-xs leading-5 font-normal text-muted-foreground";
// 39px rows as the design draws them (its 9px padding is off the 4px grid: 8px and a 22px line instead).
const TD = "border-b border-border px-3 py-[9px] align-middle";

/**
 * The catalogue: one block per group, its name and what it covers above its own bordered table. A row
 * is not a link: each playbook's name in it is (a row can hold two, "No heating · Lift out of order").
 * Every table has the same fixed columns, so the groups line up under each other.
 */
export function CatalogueTable({ rows }: { rows: CatalogueRow[] }) {
  const groups = [...new Set(rows.map((r) => r.group as PlaybookGroup))];
  return (
    <div className="flex flex-col gap-10 pt-4 pb-10">
      {groups.map((g) => {
        const mine = rows.filter((r) => r.group === g);
        // The design marks a whole group new only where it is new as a kind of work (Between stays).
        const allNew = g === "between_stays" && mine.every((r) => r.isNew);
        const { label, hint } = GROUP_LABEL[g];
        return (
          <section key={g} aria-labelledby={`group-${g}`} className="flex flex-col gap-3">
            <h2 id={`group-${g}`} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-base font-semibold text-foreground">{label}</span>
              {allNew && <NewTag />}
              {hint && <span className="text-sm font-normal text-muted-foreground">{hint.charAt(0).toUpperCase() + hint.slice(1)}</span>}
            </h2>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[900px] table-fixed border-collapse text-sm">
                <colgroup>
                  <col className="w-[250px]" />
                  <col className="w-[280px]" />
                  <col className="w-[200px]" />
                  <col />
                  <col className="w-[130px]" />
                </colgroup>
                <thead>
                  <tr>
                    <th className={TH}>Workflow</th>
                    <th className={TH}>Starts when</th>
                    <th className={TH}>Shape</th>
                    <th className={TH}>Can end in</th>
                    <th className={TH}>Suggestions</th>
                  </tr>
                </thead>
                <tbody className="[&>tr:last-child>td]:border-b-0">
                  {mine.map((r) => (
                    <tr key={r.key}>
                      <td className={cn(TD, "font-medium")}>
                        {r.names.map((n, i) => (
                          <Fragment key={`${n.id}${i}`}>
                            {i > 0 && r.joiner}
                            <Link to="/playbooks/$id" params={{ id: n.id }} className={LINK}>
                              {n.title}
                            </Link>
                          </Fragment>
                        ))}
                        {r.isNew && !allNew && <NewTag />}
                      </td>
                      <td className={TD}>{r.startsWhen}</td>
                      <td className={TD}>
                        <ShapeStrip shape={r.shape as FlowKind[]} />
                      </td>
                      <td className={TD}>{r.ends}</td>
                      <td className={TD}>
                        {/* A link to the row's suggestions. */}
                        {r.suggestions.length > 0 && (
                          <Link to="/playbooks/suggestions" search={{ playbook: r.names.map((n) => n.id).join(",") }} className={LINK}>
                            {r.suggestions.length === 1 ? "1 suggestion" : `${r.suggestions.length} suggestions`}
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function NewTag() {
  // As the design draws it: 12px with 6px insets.
  return <span className="ml-[6px] rounded-[6px] border border-border px-[6px] text-[12px] font-normal text-muted-foreground">New</span>;
}

