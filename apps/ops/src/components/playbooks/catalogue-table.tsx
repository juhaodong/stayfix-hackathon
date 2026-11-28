import { GROUP_LABEL, type FlowKind, type PlaybookGroup } from "@stayfix/playbook";
import { cn } from "@stayfix/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { Fragment } from "react";

import { LINK } from "@/components/shell/buttons";
import type { CatalogueRow } from "@stayfix/contracts";

import { GROUP_ICON } from "./group-icon";
import { ShapeStrip } from "./step-mark";

const TH = "border-b border-border px-3 py-2 text-left text-sm leading-5 font-normal text-muted-foreground";
// 39px rows as the design draws them (its 9px padding is off the 4px grid: 8px and a 22px line instead).
const TD = "border-b border-border px-3 py-[9px] align-middle";

/**
 * The catalogue: a table of 14px rows under a heading per group. A row is not a link: each
 * playbook's name in it is (a row can hold two, "No heating · Lift out of order").
 */
export function CatalogueTable({ rows }: { rows: CatalogueRow[] }) {
  const groups = [...new Set(rows.map((r) => r.group as PlaybookGroup))];
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[900px] border-collapse text-sm">
        <thead>
          <tr>
            <th className={cn(TH, "w-[250px]")}>Workflow</th>
            <th className={cn(TH, "w-[280px]")}>Starts when</th>
            <th className={cn(TH, "w-[200px]")}>Shape</th>
            <th className={TH}>Can end in</th>
            <th className={cn(TH, "w-[130px]")}>Suggestions</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => {
            const mine = rows.filter((r) => r.group === g);
            // The design marks a whole group new only where it is new as a kind of work (Between stays).
            const allNew = g === "between_stays" && mine.every((r) => r.isNew);
            return (
              <Fragment key={g}>
                <GroupRow group={g} isNew={allNew} />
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
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function NewTag() {
  // As the design draws it: 12px with 6px insets.
  return <span className="ml-[6px] rounded-[6px] border border-border px-[6px] text-[12px] font-normal text-muted-foreground">New</span>;
}

function GroupRow({ group, isNew }: { group: PlaybookGroup; isNew: boolean }) {
  const G = GROUP_ICON[group];
  const { label, hint } = GROUP_LABEL[group];
  return (
    <tr>
      <td colSpan={5} className="px-3 pt-[18px] pb-3 text-sm leading-6 font-normal text-muted-foreground">
        <span className="ml-2 inline-flex items-baseline">
          <span className="mr-2 inline-grid size-6 place-items-center self-center text-foreground">
            <G />
          </span>
          {label}
          {isNew && <NewTag />}
          {hint && <span className="ml-2">{hint}</span>}
        </span>
      </td>
    </tr>
  );
}
