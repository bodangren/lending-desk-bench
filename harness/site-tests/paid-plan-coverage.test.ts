/**
 * Every paid route of a route registry has a plan row in site-design/plans.json.
 *
 * The registries stay read-only: harness/model-guide/routes.json is the snapshot
 * of this repository, and ~/.config/ra-quota/routes.json is the live registry.
 * A paid plan without a plan row fails. site-design/routes.py holds the lookup
 * rules of that registry shape and the site plan of each registry plan.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const SRC = join(ROOT, "site-design");
const PLANS = join(SRC, "plans.json");
const SNAPSHOT = join(ROOT, "harness", "model-guide", "routes.json");
const LIVE = join(process.env.HOME ?? "", ".config", "ra-quota", "routes.json");

type Gap = { route: string; plan: string | null; missing: string[] };

/** One Python expression, read as JSON. */
function py(expr: string): any {
  const script = `import json, sys\nsys.path.insert(0, ${JSON.stringify(SRC)})\nimport routes\nprint(json.dumps(${expr}))`;
  const r = spawnSync("python3", ["-c", script], { encoding: "utf8" });
  expect(r.status, r.stderr).toBe(0);
  return JSON.parse(r.stdout);
}

const sitePlans = `[p["id"] for p in json.load(open(${JSON.stringify(PLANS)}))["plans"]]`;
const read = (path: string) => `json.load(open(${JSON.stringify(path)}))`;
const lines = (gaps: Gap[]) => gaps.map((g) => `${g.plan} <- ${g.route} -> ${g.missing.join(", ")}`);

describe("the route registry lookup", () => {
  it("takes an exact route before a prefix", () => {
    expect(py(`routes.route_plan("openai/gpt-6-luna", {"openai/": "codex", "openai/gpt-6-luna": "codex-light"})`)).toBe("codex-light");
  });

  it("takes the longest prefix that ends with a slash", () => {
    expect(py(`routes.route_plan("openrouter/stealth/tinsel-alpha", {"openrouter/": "free", "openrouter/stealth/": "stealth"})`)).toBe("stealth");
  });

  it("takes no plan when no key matches", () => {
    expect(py(`routes.route_plan("xai/grok", {"opencode-go/": "opencode-go"})`)).toBeNull();
  });

  it("follows an alias chain to its source", () => {
    const sources = { "ark-acceptance": "alias:ark-agent", "ark-agent": "arkcli:agent-plan" };
    expect(py(`routes.plan_source("ark-acceptance", json.loads('${JSON.stringify(sources)}'))`)).toBe("arkcli:agent-plan");
  });

  it("takes no source for an alias cycle or a missing plan", () => {
    expect(py(`routes.plan_source("a", json.loads('${JSON.stringify({ a: "alias:b", b: "alias:a" })}'))`)).toBeNull();
    expect(py(`routes.plan_source("ghost", json.loads('{}'))`)).toBeNull();
  });

  it("counts a plan quota as paid and a free offer or a credit balance as not paid", () => {
    expect(py(`[routes.is_paid(s) for s in ["quota", "arkcli:agent-plan", "free", "credit", "", None]]`)).toEqual([
      true, true, false, false, false, false,
    ]);
  });
});

describe("paid plans of the route registries", () => {
  it("names the site plan of every paid row of the repository snapshot", () => {
    const gaps: Gap[] = py(`routes.uncovered_rows(${read(SNAPSHOT)}, ${sitePlans})`);
    expect(lines(gaps)).toEqual([]);
  });

  it.skipIf(!existsSync(LIVE))("names the site plan of every paid plan of the live registry", () => {
    const gaps: Gap[] = py(`routes.uncovered_registry(${read(LIVE)}, ${sitePlans})`);
    expect(lines(gaps)).toEqual([]);
  });

  it("fails when a paid plan has no plan row", () => {
    const rows = JSON.stringify([
      { route: "minimax-cn-coding-plan/DeepSeek-Flash" },
      { route: "volcengine-agent-plan/glm-5.3-flash", trial: true },
      { route: "opencode-go/hungerg-free" },
    ]);
    expect(py(`routes.uncovered_rows(json.loads('${rows}'), ["go", "claude"])`)).toEqual([
      { route: "minimax-cn-coding-plan/DeepSeek-Flash", plan: "minimax-cn-coding-plan", missing: ["minimax"] },
    ]);
  });

  it("fails when a paid plan of a synthetic registry has no plan row, and passes when it has", () => {
    const registry = JSON.stringify({
      allowedRoutes: ["minimax-cn-coding-plan/DeepSeek-Flash", "claude-agent/haiku", "opencode/hy4-flash-free"],
      routeToPlan: { "minimax-cn-coding-plan/": "minimax-cn-coding-plan", "claude-agent/": "claude-light", "opencode/": "opencode-free-hy" },
      planSources: { "minimax-cn-coding-plan": "quota", "claude-light": "alias:claude", claude: "quota", "opencode-free-hy": "free" },
    });
    expect(py(`routes.uncovered_registry(json.loads('${registry}'), ["go"])`)).toEqual([
      { route: "minimax-cn-coding-plan/DeepSeek-Flash", plan: "minimax-cn-coding-plan", missing: ["minimax"] },
      { route: "claude-agent/haiku", plan: "claude-light", missing: ["claude"] },
    ]);
    expect(py(`routes.uncovered_registry(json.loads('${registry}'), ["minimax", "claude"])`)).toEqual([]);
  });

  it("gives each exact route of the site a plan that the registry can reach", () => {
    const gaps: Gap[] = py(`[{"route": r, "plan": None, "missing": [s["plan"]]} for r, s in routes.EXACT.items()
 if s["plan"] not in routes.site_plans(routes.route_plan(r, routes.ROUTE_TO_PLAN) or "")]`);
    expect(lines(gaps)).toEqual([]);
    expect(py(`routes.EXACT["minimax-cn-coding-plan/DeepSeek-Flash"]["plan"]`)).toBe("minimax");
    expect(py(`routes.site_plans("minimax-cn-coding-plan")`)).toEqual(["minimax"]);
  });
});
