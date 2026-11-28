#!/usr/bin/env node
// Lists Aikido issues through the public REST API (https://apidocs.aikido.dev/reference/exportissues).
//   pnpm security:issues [--status open|all|ignored|snoozed|closed] [--severity critical,high] [--repo name] [--json]
// Needs AIKIDO_CLIENT_ID and AIKIDO_CLIENT_SECRET (env or the root .env): a REST API client with issues:read,
// created at https://app.aikido.dev/settings/integrations/api/aikido/rest
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BASE = process.env.AIKIDO_API_BASE ?? "https://app.aikido.dev";

function fromDotEnv(name) {
  try {
    const text = readFileSync(fileURLToPath(new URL("../.env", import.meta.url)), "utf8");
    const line = text.split("\n").find((l) => l.startsWith(`${name}=`));
    return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, "") || undefined;
  } catch {
    return undefined;
  }
}

const id = process.env.AIKIDO_CLIENT_ID ?? fromDotEnv("AIKIDO_CLIENT_ID");
const secret = process.env.AIKIDO_CLIENT_SECRET ?? fromDotEnv("AIKIDO_CLIENT_SECRET");
if (!id || !secret) {
  console.error("Set AIKIDO_CLIENT_ID and AIKIDO_CLIENT_SECRET (env or .env).");
  process.exit(2);
}

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const tokenRes = await fetch(`${BASE}/api/oauth/token`, {
  method: "POST",
  headers: {
    authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
    "content-type": "application/json",
  },
  body: JSON.stringify({ grant_type: "client_credentials" }),
});
if (!tokenRes.ok) {
  console.error(`token: HTTP ${tokenRes.status} ${await tokenRes.text()}`);
  process.exit(1);
}
const { access_token: token } = await tokenRes.json();

const query = new URLSearchParams({ format: "json", filter_status: opt("status") ?? "open" });
if (opt("severity")) query.set("filter_severities", opt("severity"));
if (opt("repo")) query.set("filter_code_repo_name", opt("repo"));

const res = await fetch(`${BASE}/api/public/v1/issues/export?${query}`, { headers: { authorization: `Bearer ${token}` } });
if (!res.ok) {
  console.error(`issues: HTTP ${res.status} ${await res.text()}`);
  process.exit(1);
}
const issues = await res.json();

if (args.includes("--json")) {
  console.log(JSON.stringify(issues, null, 2));
} else {
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  issues.sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9));
  for (const i of issues) {
    const where = i.affected_file ? `${i.affected_file}${i.start_line ? `:${i.start_line}` : ""}` : i.affected_package ?? "";
    console.log(`${i.severity.padEnd(8)} ${i.type.padEnd(13)} ${i.code_repo_name ?? "-"}  ${i.rule ?? ""}  ${where}`);
  }
  console.log(`${issues.length} issue(s)`);
}
