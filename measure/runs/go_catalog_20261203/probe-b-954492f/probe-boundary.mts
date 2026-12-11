// Review B probe (audit only): the trusted root boundary of writeRunSnapshot
// (harness/go-catalog.ts, commit a86f511). Each case builds its own tree under
// the probe root, runs the writer, and prints where the snapshot landed.
// The race cases patch node:fs (syncBuiltinESMExports) to swap a path
// component at one chosen call, so the race is deterministic.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { GoSnapshotError, writeRunSnapshot } from "../../../../harness/go-catalog.ts";

const ROOT = join(import.meta.dirname, "tree-boundary");
const BODY = '{"object":"list","data":[]}';
const WHEN = "2026-12-04T10:00:00.000Z";

function fresh(name: string): string {
  const dir = join(ROOT, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function snapshots(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((entry) => entry.startsWith("go-catalog-") || entry.startsWith(".go-catalog"));
  } catch {
    return ["<no dir>"];
  }
}

function attempt(label: string, runDir: string, watch: string[]): void {
  let outcome = "wrote";
  try {
    writeRunSnapshot(runDir, BODY, WHEN);
  } catch (error) {
    outcome = `${(error as Error).name === "GoSnapshotError" ? "GoSnapshotError" : `THROWS ${(error as Error).name}`}: ${(error as Error).message.slice(0, 90)}`;
  }
  const landed = watch.map((dir) => `${dir.replace(ROOT, "")}=[${snapshots(dir).join(",")}]`).join("  ");
  console.log(`${label}\n    outcome: ${outcome}\n    ${landed}`);
}

// --- static cases ----------------------------------------------------------
{
  const dir = fresh("s1");
  fs.mkdirSync(join(dir, "real", "artifacts"), { recursive: true });
  fs.symlinkSync(join(dir, "real"), join(dir, "link"));
  attempt("S1 symlinked ancestor, existing run dir", join(dir, "link", "artifacts"), [join(dir, "real", "artifacts")]);
}
{
  const dir = fresh("s2");
  fs.mkdirSync(join(dir, "real"), { recursive: true });
  fs.symlinkSync(join(dir, "real"), join(dir, "link"));
  attempt("S2 symlinked ancestor, run dir not yet created", join(dir, "link", "a", "b"), [join(dir, "real")]);
}
{
  const dir = fresh("s3");
  fs.mkdirSync(join(dir, "real"), { recursive: true });
  fs.symlinkSync(join(dir, "real"), join(dir, "artifacts"));
  attempt("S3 run dir itself is a symlink to a directory", join(dir, "artifacts"), [join(dir, "real")]);
}
{
  const dir = fresh("s4");
  fs.symlinkSync(join(dir, "nowhere"), join(dir, "artifacts"));
  attempt("S4 run dir is a dangling symlink", join(dir, "artifacts"), [dir]);
}
{
  const dir = fresh("s5");
  fs.mkdirSync(join(dir, "artifacts"), { recursive: true });
  fs.mkdirSync(join(dir, "outside"), { recursive: true });
  fs.symlinkSync(join(dir, "outside"), join(dir, "artifacts", ".go-catalog.tmp-x"));
  attempt("S5 a decoy symlink named like a temp file inside the run dir", join(dir, "artifacts"), [join(dir, "artifacts"), join(dir, "outside")]);
}
{
  const dir = fresh("s6");
  fs.mkdirSync(join(dir, "artifacts"), { recursive: true });
  fs.writeFileSync(join(dir, "victim.json"), "victim\n");
  fs.linkSync(join(dir, "victim.json"), join(dir, "artifacts", "go-catalog-2026-12-03.json"));
  attempt("S6 a hard link named like an old snapshot", join(dir, "artifacts"), [join(dir, "artifacts")]);
  console.log(`    victim bytes after: ${JSON.stringify(fs.readFileSync(join(dir, "victim.json"), "utf8"))}`);
}

// --- race cases ------------------------------------------------------------
const realOpen = fs.openSync;
const realRead = fs.readlinkSync;

function patchOpen(hook: (path: string) => void): () => void {
  (fs as unknown as { openSync: unknown }).openSync = (path: string, flags: number, mode?: number) => {
    // the pin open is the only open with O_DIRECTORY
    if (typeof flags === "number" && (flags & fs.constants.O_DIRECTORY) !== 0) hook(String(path));
    return realOpen(path as never, flags as never, mode as never);
  };
  syncBuiltinESMExports();
  return () => {
    (fs as unknown as { openSync: unknown }).openSync = realOpen;
    syncBuiltinESMExports();
  };
}

// R1: ancestor replaced by a symlink right before the pin open (check-to-pin window)
{
  const dir = fresh("r1");
  fs.mkdirSync(join(dir, "anc", "artifacts"), { recursive: true });
  fs.mkdirSync(join(dir, "attacker", "artifacts"), { recursive: true });
  const unpatch = patchOpen(() => {
    fs.renameSync(join(dir, "anc"), join(dir, "anc-moved"));
    fs.symlinkSync(join(dir, "attacker"), join(dir, "anc"));
  });
  attempt("R1 ancestor swapped for a symlink between the lexical check and the pin open",
    join(dir, "anc", "artifacts"), [join(dir, "anc-moved", "artifacts"), join(dir, "attacker", "artifacts")]);
  unpatch();
}

// R2: run dir replaced by a symlink right AFTER the pin (post-pin window)
{
  const dir = fresh("r2");
  fs.mkdirSync(join(dir, "anc", "artifacts"), { recursive: true });
  fs.mkdirSync(join(dir, "attacker"), { recursive: true });
  (fs as unknown as { openSync: unknown }).openSync = (path: string, flags: number, mode?: number) => {
    const handle = realOpen(path as never, flags as never, mode as never);
    if (typeof flags === "number" && (flags & fs.constants.O_DIRECTORY) !== 0) {
      fs.renameSync(join(dir, "anc"), join(dir, "anc-moved"));
      fs.symlinkSync(join(dir, "attacker"), join(dir, "anc"));
    }
    return handle;
  };
  syncBuiltinESMExports();
  attempt("R2 ancestor swapped for a symlink right after the pin open",
    join(dir, "anc", "artifacts"), [join(dir, "anc-moved", "artifacts"), join(dir, "attacker")]);
  (fs as unknown as { openSync: unknown }).openSync = realOpen;
  syncBuiltinESMExports();
}

// R3: ancestor swapped before the pin, then swapped back before the post-write check
{
  const dir = fresh("r3");
  fs.mkdirSync(join(dir, "anc", "artifacts"), { recursive: true });
  fs.mkdirSync(join(dir, "attacker", "artifacts"), { recursive: true });
  let swapped = false;
  let restored = false;
  (fs as unknown as { openSync: unknown }).openSync = (path: string, flags: number, mode?: number) => {
    if (!swapped && typeof flags === "number" && (flags & fs.constants.O_DIRECTORY) !== 0) {
      swapped = true;
      fs.renameSync(join(dir, "anc"), join(dir, "anc-moved"));
      fs.symlinkSync(join(dir, "attacker"), join(dir, "anc"));
    }
    return realOpen(path as never, flags as never, mode as never);
  };
  (fs as unknown as { readlinkSync: unknown }).readlinkSync = (path: string, ...rest: unknown[]) => {
    // the post-write check starts after the descriptor was closed; restore on the first readlink once swapped and written
    if (swapped && !restored && fs.readdirSync(join(dir, "attacker", "artifacts")).some((entry) => entry.startsWith("go-catalog-2026"))) {
      restored = true;
      fs.rmSync(join(dir, "anc"));
      fs.renameSync(join(dir, "anc-moved"), join(dir, "anc"));
    }
    return (realRead as (...args: unknown[]) => unknown)(path, ...rest);
  };
  syncBuiltinESMExports();
  attempt("R3 swap before the pin, swap back before the post-write check",
    join(dir, "anc", "artifacts"), [join(dir, "anc", "artifacts"), join(dir, "attacker", "artifacts")]);
  (fs as unknown as { openSync: unknown }).openSync = realOpen;
  (fs as unknown as { readlinkSync: unknown }).readlinkSync = realRead;
  syncBuiltinESMExports();
}

void GoSnapshotError;
fs.rmSync(ROOT, { recursive: true, force: true });
