const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const ARM_B_SKILLS = JSON.parse(fs.readFileSync(path.join(__dirname, "arm-b-skills.json"), "utf8"));

const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");
const shaFile = (file) => sha(fs.readFileSync(file));

function hashTree(root) {
  const files = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) throw new Error("skill tree contains a symlink: " + full);
      if (stat.isDirectory()) visit(full);
      else if (stat.isFile()) files.push(full);
      else throw new Error("skill tree contains an unsupported entry: " + full);
    }
  };
  visit(root);
  return sha(files.sort().map((file) => `${shaFile(file)}  ${path.relative(root, file)}\n`).join(""));
}

function checkSkillPins(skillRoot, pinsPath, label = "arm-B skill") {
  const ids = ARM_B_SKILLS;
  let pins;
  try {
    pins = JSON.parse(fs.readFileSync(pinsPath, "utf8"));
  } catch (error) {
    console.error(`arm-B skill pin table unavailable: ${error.message}`);
    return false;
  }
  if (pins?.schema !== 1 || !pins.skills || typeof pins.skills !== "object" || Array.isArray(pins.skills)) {
    console.error("arm-B skill pin table is invalid");
    return false;
  }
  const pinIds = Object.keys(pins.skills);
  if (pinIds.length !== ids.length || ids.some((id, index) => pinIds[index] !== id)) {
    console.error("arm-B skill pin table is invalid");
    return false;
  }
  const skills = {};
  for (const id of ids) {
    const root = path.join(skillRoot, id);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
      console.error(`arm-B skill missing: ${id}`);
      return false;
    }
    try {
      skills[id] = hashTree(root);
    } catch (error) {
      console.error(`${label} drifted from pin: ${id}`);
      console.error(error.message);
      return false;
    }
    if (!/^[a-f0-9]{64}$/.test(pins.skills[id] || "") || skills[id] !== pins.skills[id]) {
      console.error(`${label} drifted from pin: ${id}`);
      return false;
    }
  }
  if (pins.skill_tree_sha256 !== sha(JSON.stringify(skills))) {
    console.error("arm-B skill pin table tree hash is invalid");
    return false;
  }
  return true;
}

module.exports = { hashTree, checkSkillPins, ARM_B_SKILLS };
