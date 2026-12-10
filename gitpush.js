require("dotenv").config();
const { execSync } = require("child_process");
const fs = require("fs");

// ================= CONFIG =================
const USER = process.env.GITHUB_USER;
const TOKEN = process.env.GITHUB_TOKEN;
const REPO = "skycatgamingespore74-hub/SKYFACT";
const BRANCH = "main";
const REMOTE = "origin";
const REMOTE_URL = `https://github.com/${REPO}.git`;

if (!USER || !TOKEN) {
  console.error("❌ GITHUB_USER et/ou GITHUB_TOKEN manquants");
  process.exit(1);
}

const AUTH_B64 = Buffer.from(`${USER}:${TOKEN}`).toString("base64");
const AUTH_HEADER = `-c http.extraHeader="Authorization: Basic ${AUTH_B64}"`;

function run(cmd) {
  try {
    return execSync(cmd, { stdio: "pipe" }).toString().trim();
  } catch (e) {
    throw new Error(e.message.split(AUTH_B64).join("[REDACTED]"));
  }
}

// ================= GIT SETUP =================
function setup() {
  // .gitignore
  const gi = ".gitignore";
  let content = fs.existsSync(gi) ? fs.readFileSync(gi, "utf8") : "";
  if (!content.includes(".env")) {
    fs.appendFileSync(gi, "\n.env\nnode_modules\n");
  }

  run('git config --global user.name "Replit Bot"');
  run('git config --global user.email "replit-bot@example.com"');
  
  try { run("git rev-parse --is-inside-work-tree"); } 
  catch { run("git init"); }

  try {
    const remotes = run("git remote");
    if (!remotes.includes(REMOTE)) {
      run(`git remote add ${REMOTE} ${REMOTE_URL}`);
    } else {
      run(`git remote set-url ${REMOTE} ${REMOTE_URL}`);
    }
  } catch {}
}

// ================= PUSH FORCE =================
function push() {
  setup();
  run("git add -A");
  
  try {
    run(`git commit -m "Auto backup ${Date.now()}" --allow-empty`);
  } catch {
    console.log("ℹ rien à committer");
  }

  run(`git branch -M ${BRANCH}`);
  // PAS DE PULL. PAS DE MERGE. QUE DU FORCE.
  run(`git ${AUTH_HEADER} push -f ${REMOTE} ${BRANCH}`);
  
  console.log("🚀 PUSH OK - Replit a écrasé GitHub");
}

// ================= DEMARRAGE =================
push();
setInterval(push, 5 * 60 * 1000);