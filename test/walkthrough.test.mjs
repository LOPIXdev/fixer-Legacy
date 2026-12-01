import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("scripted CLI interaction repeats from two empty sessions", () => {
  const cli = fileURLToPath(new URL("../local/cli.mjs", import.meta.url));
  const run = () => execFileSync(process.execPath, [cli, "--demo"], {
    encoding: "utf8", timeout: 15_000,
  });

  const first = run();
  assert.match(first, /Bilgi eksik veya geçersiz/);
  assert.match(first, /Tek başına onay yeterli değil/);
  assert.match(first, /Takip taslağı hazır/);
  assert.match(first, /Bu takip zaten kayitli/);
  assert.match(first, /Durum: approved_manual_only — Onaylandı, yerel izleme kapalı\./);
  assert.match(first, /Durum: active — Yerel izleme planı etkin\./);
  assert.match(first, /Sonraki kontrol: 2027-01-04 09:00 \(Europe\/Istanbul\)/);
  assert.deepEqual([...first.matchAll(/Kontrol: 1 · Yeni yerel alarm: (\d)/g)].map(match => Number(match[1])), [0, 1, 0, 0, 1]);
  assert.match(first, /830 TL · Alarm yeniden hazır/);
  assert.match(first, /Son başarılı fiyat: 790 TL/);
  assert.match(first, /Son alarm nedeni: 790 TL · 800 TL altına düşerse/);
  assert.match(first, /Kontrol geçmişi \(5\)/);
  assert.match(first, /Yerel alarm kutusu \(2\)/);
  assert.match(first, /Görev iptal edildi[\s\S]+Kontrol: 0 · Yeni yerel alarm: 0[\s\S]+Durum: cancelled[\s\S]+Sonraki kontrol: yok/);

  const hideIds = output => output
    .replace(/taslak-[0-9a-f-]{36}/g, "<taslak ID>")
    .replace(/fixer-flight-price-[0-9TZa-f-]+/g, "<görev ID>");
  assert.equal(hideIds(run()), hideIds(first));
});
