import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { EXAMPLE } from "./intake.mjs";
import { handleMessage } from "./session.mjs";
import { openLocalStore } from "./store.mjs";

const help = `FIXER • Yerel uçak bileti takibi

${EXAMPLE}

takibi onaylıyorum <taslak ID>  (15 dakika geçerli)
görevleri listele
görev detay <görev ID>
görev dry-run <görev ID>
takibi etkinleştir <görev ID>
görev iptal <görev ID>
çıkış`;

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || !["--help", "--reset"].includes(args[0]))) {
    throw new Error("Kullanım: npm start, npm start -- --help veya npm run reset");
  }
  if (args[0] === "--help") {
    console.log(help);
    return;
  }

  const store = openLocalStore(fileURLToPath(new URL("../.fixer-local", import.meta.url)));
  try {
    if (args[0] === "--reset") {
      store.update(state => {
        state.draft = null;
        state.tasks = [];
      });
      console.log("Yerel FIXER oturumu sıfırlandı.");
      return;
    }

    const interactive = Boolean(stdin.isTTY && stdout.isTTY);
    const lines = createInterface({ input: stdin, output: stdout, terminal: interactive, prompt: "> " });
    try {
      if (interactive) {
        console.log(help);
        lines.prompt();
      }
      for await (const line of lines) {
        const input = line.trim();
        if (/^(?:çıkış|cikis)$/iu.test(input)) break;
        if (input) {
          console.log(input === "yardım" ? help : handleMessage(store, input));
          console.log();
        }
        if (interactive) lines.prompt();
      }
    } finally {
      lines.close();
    }
  } finally {
    store.close();
  }
}

main().catch(error => {
  console.error(`FIXER: ${error.message}`);
  process.exitCode = 1;
});
