import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

const children = [];

if (existsSync(".venv/bin/python")) {
  children.push(spawn(".venv/bin/python", ["server/separate.py"], { stdio: "inherit" }));
} else {
  console.warn("Drum separation is off. Create .venv and pip install -r server/requirements.txt");
}

children.push(spawn("npx", ["vite"], { stdio: "inherit", shell: true }));

function stop() {
  for (const child of children) child.kill("SIGTERM");
  process.exit(0);
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
