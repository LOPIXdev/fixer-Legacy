import { createInterface } from "node:readline";
import { stdin, stdout } from "node:process";
import { fileURLToPath } from "node:url";
import { FIXTURE_IDS } from "./fixtures.mjs";
import { EXAMPLE } from "./intake.mjs";
import { handleMessage } from "./session.mjs";
import { openLocalStore } from "./store.mjs";
import { runWalkthrough } from "./walkthrough.mjs";

const help = `FIXER • Yerel uçak bileti takibi
Fiyatlar kurgusal fixture verisidir. Yerel kontrolleri komutla çalıştırırsın.
Bildirimler yerel alarm kutusuna kaydedilir.

${EXAMPLE}

takibi onaylıyorum <taslak ID>  (15 dakika geçerli)
görevleri listele
görev detay <görev ID>
görev dry-run <görev ID>
takibi etkinleştir <görev ID>
görev iptal <görev ID>
fixture seç <${FIXTURE_IDS.join(" | ")}>
saat
saati kur YYYY-AA-GG SS:DD  (Europe/Istanbul, taslaktan önce)
saati ilerlet YYYY-AA-GG SS:DD
alarmları kontrol et
kontrol geçmişi <görev ID>
fiyat alarmları
çıkış`;

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || !["--help", "--reset", "--demo"].includes(args[0]))) {
    throw new Error("Kullanım: npm start, npm start -- --help, npm run demo veya npm run reset");
  }
  if (args[0] === "--help") {
    console.log(help);
    return;
  }

  const directory = args[0] === "--demo" ? ":memory:" : fileURLToPath(new URL("../.fixer-local", import.meta.url));
  const store = openLocalStore(directory);
  try {
    if (args[0] === "--demo") {
      runWalkthrough(store);
      return;
    }
    if (args[0] === "--reset") {
      store.update(state => {
        state.draft = null;
        state.tasks = [];
        delete state.clock_at;
        delete state.fixture_id;
        delete state.outbox;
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
