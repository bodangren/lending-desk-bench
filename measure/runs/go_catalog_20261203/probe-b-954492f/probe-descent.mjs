// Review B probe: a Node-feasible race-free descent. Each component opens through
// /proc/self/fd/<parent>/<name> with O_NOFOLLOW|O_DIRECTORY, so a symlink in any
// component fails the open instead of being followed.
import fs from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "tree-descent");
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(join(root, "real", "artifacts"), { recursive: true });
fs.symlinkSync(join(root, "real"), join(root, "link"));

function descend(path) {
  const flags = fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW;
  let fd = fs.openSync("/", flags);
  for (const part of path.split("/").filter(Boolean)) {
    const next = fs.openSync(`/proc/self/fd/${fd}/${part}`, flags);
    fs.closeSync(fd);
    fd = next;
  }
  return fd;
}

for (const path of [join(root, "real", "artifacts"), join(root, "link", "artifacts")]) {
  try {
    const fd = descend(path);
    console.log(`open ok     ${path.replace(root, "")}  fstat ino=${fs.fstatSync(fd).ino}`);
    fs.closeSync(fd);
  } catch (error) {
    console.log(`open refused ${path.replace(root, "")}  ${error.code}`);
  }
}
fs.rmSync(root, { recursive: true, force: true });
