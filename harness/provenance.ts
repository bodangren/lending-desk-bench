import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(import.meta.dirname, "..");

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

const IGNORED_DIRECTORIES = new Set(["node_modules", ".next", ".git"]);

function walkFiles(relativeDir: string): string[] {
  const files: string[] = [];
  const visit = (relativePath: string) => {
    const fullPath = join(ROOT, relativePath);
    for (const entry of readdirSync(fullPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const childPath = join(relativePath, entry.name);
      if (entry.isDirectory() && !IGNORED_DIRECTORIES.has(entry.name)) visit(childPath);
      else if (entry.isFile()) files.push(childPath);
    }
  };
  visit(relativeDir);
  return files.sort();
}

function hashPaths(relativePaths: string[], root = ROOT): string {
  const rows = relativePaths
    .slice()
    .sort()
    .map((relativePath) => `${sha256(readFileSync(join(root, relativePath)))}  ${relativePath}\n`);
  return sha256(rows.join(""));
}

const SUITE_PATHS = [
  "harness/tests",
  "fixture",
  "reference",
  "reference-variant",
  "reference-change",
  "harness/package.json",
  "harness/package-lock.json",
  "harness/playwright.config.ts",
  "harness/vitest.config.ts",
];

export function suiteHashes(root: string): string {
  const repository = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd: root,
    encoding: "utf8",
  });
  if (repository.error || repository.status !== 0) {
    const detail = repository.error?.message ?? repository.stderr.trim();
    throw new Error(`Git could not resolve the work-tree root for ${root}: ${detail}`);
  }

  const resolvedRoot = realpathSync(root);
  const resolvedRepository = realpathSync(repository.stdout.trim());
  if (resolvedRepository !== resolvedRoot) {
    throw new Error(`Git work-tree root ${resolvedRepository} does not match suite root ${resolvedRoot}`);
  }

  const result = spawnSync("git", ["ls-files", "-z", "--", ...SUITE_PATHS], {
    cwd: root,
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message ?? result.stderr.trim();
    throw new Error(`Git could not list tracked suite files in ${root}: ${detail}`);
  }

  const trackedPaths = result.stdout
    .split("\0")
    .filter(Boolean)
    .filter((path) => !path.startsWith("harness/tests/meta/"))
    .filter((path) => !path.split("/").some((part) => IGNORED_DIRECTORIES.has(part)))
    .filter((path) => path !== "reference/doctor-raw.json");
  if (trackedPaths.length === 0) {
    throw new Error(`Git listed zero tracked suite files for ${root}`);
  }
  return hashPaths(trackedPaths, root);
}

export function currentHashes() {
  const testsTrackFiles = [
    ...walkFiles("harness/tests-track/model-visible"),
    ...walkFiles("harness/tests-track/sets"),
    ...walkFiles("harness/tests-track/oracle-overlay"),
  ];
  const changeTrackFiles = [...walkFiles("harness/change/model-visible"), ...walkFiles("harness/change/sets")];
  const docsOpsTrackFiles = [
    ...walkFiles("harness/docs-and-ops/model-visible"),
    ...walkFiles("harness/docs-and-ops/sets"),
    ...walkFiles("harness/docs-and-ops/oracle-overlay"),
  ];
  return {
    runner_sha256: hashPaths([
      "harness/run.sh",
      "harness/grade.sh",
      "harness/score.ts",
      "harness/score-calculation.ts",
      "harness/score-attestation.ts",
      "harness/verify-controls.ts",
      "harness/verify-bugs.ts",
      "harness/executor-attestation.ts",
      "harness/collect.ts",
      "harness/score-freshness.ts",
      "harness/doctor.ts",
      "harness/source-signals.ts",
      "harness/provenance.ts",
      "harness/execution-identity.ts",
      "harness/candidate-contract.ts",
      "harness/public-api.ts",
      "harness/preflight.sh",
      "harness/usage.ts",
      "harness/opencode-entry.sh",
      "harness/opencode-credential.sh",
      "harness/toolchain.sh",
      "harness/go-cost.ts",
      "harness/go-catalog.ts",
      "harness/bugfix/registry.ts",
      "harness/bugfix/set-loader.ts",
      "harness/bugfix/make-variant.ts",
      "harness/bugfix/sets/v1.json",
      "harness/bugfix/model-visible/AGENTS.md",
      "harness/bugfix/model-visible/track/spec.md",
      "harness/bugfix/model-visible/track/plan.md",
      "harness/bugfix/model-visible/track/metadata.json",
      "harness/browser-check.ts",
      "harness/revisions.ts",
      "harness/track-bindings.ts",
      "harness/track-scoring.ts",
      "harness/provenance-check.ts",
      "harness/provenance-record.ts",
      "harness/tests-track/mutants.ts",
      "harness/tests-track/set-loader.ts",
      "harness/tests-track/make-variant.ts",
      "harness/tests-track/grade-tests.ts",
      "harness/change/requests.ts",
      "harness/change/make-variant.ts",
      "harness/docs-and-ops/tasks.ts",
      "harness/docs-and-ops/make-variant.ts",
      "harness/docs-and-ops/grade-docs-ops.ts",
      ...testsTrackFiles,
      ...changeTrackFiles,
      ...docsOpsTrackFiles,
    ]),
    suite_sha256: suiteHashes(ROOT),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const hashes = currentHashes();
  if (process.argv[2] === "--shell") {
    console.log(`${hashes.runner_sha256}\t${hashes.suite_sha256}`);
  } else {
    console.log(JSON.stringify(hashes));
  }
}
