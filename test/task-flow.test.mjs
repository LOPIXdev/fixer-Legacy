import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { EXAMPLE } from "../local/intake.mjs";
import { handleMessage } from "../local/session.mjs";
import { openLocalStore } from "../local/store.mjs";

const NOW = Date.parse("2027-01-01T12:00:00Z");
const SANDBOX = fileURLToPath(new URL("../.fixer-local", import.meta.url));

function localSession(t) {
  mkdirSync(SANDBOX, { recursive: true });
  const directory = mkdtempSync(join(SANDBOX, "test-"));
  const store = openLocalStore(directory);
  const connections = [store];
  t.after(() => {
    for (const connection of connections) connection.close();
    rmSync(join(directory, "tasks.sqlite"));
    rmdirSync(directory);
  });
  function connect() {
    const connection = openLocalStore(directory);
    connections.push(connection);
    return connection;
  }
  return { store, connect, send: (input, time = NOW) => handleMessage(store, input, time) };
}

function review(send, input = EXAMPLE) {
  const reply = send(input);
  assert.match(reply, /Takip taslağı hazır/);
  const id = reply.match(/takibi onaylıyorum (taslak-[0-9a-f-]+)/)?.[1];
  assert.ok(id);
  return id;
}

test("accented Turkish draft preserves route, date, currency, threshold and cadence", t => {
  const { send, store } = localSession(t);
  const draft = review(send);
  assert.deepEqual(store.read().tasks, []);
  const reply = send(`takibi onaylıyorum ${draft}`);
  assert.match(reply, /approved_manual_only/);
  const [task] = store.read().tasks;
  assert.deepEqual(task.route, { origin: "izmir", destination: "ankara" });
  assert.equal(task.dates.raw, "Eylul-Kasim 2027");
  assert.equal(task.preferences.currency, "TRY");
  assert.deepEqual(task.preferences.preferred_sources, ["yerel fixture"]);
  assert.equal(task.monitoring.condition, "lt");
  assert.equal(task.monitoring.threshold, 6000);
  assert.equal(task.monitoring.scheduled, false);
  assert.equal(task.monitoring.next_check_at, null);
  assert.equal(task.cron_enabled, false);
  assert.deepEqual(task.monitoring.schedule, {
    label: "günde 2 kez",
    times: ["09:00", "18:00"],
    weekdays: null,
    timezone: "Europe/Istanbul",
  });
});

test("clarifies missing or invalid route, dates, source, cadence, currency and amount", t => {
  const { send, store } = localSession(t);
  const cases = [
    ["Uçak bileti fiyatını takip et.", /Rota.*\n.*Tarih aralığı.*\n.*Kaynak.*\n.*Kontrol sıklığı.*\n.*Bildirim koşulu/],
    [EXAMPLE.replace("Ankara'ya", "İzmir'e"), /Rota/],
    [EXAMPLE.replace("Eylül-Kasım", "Kasım-Eylül"), /Tarih aralığı/],
    [EXAMPLE.replace("2027", "20277"), /Tarih aralığı/],
    [EXAMPLE.replace("yerel fixture", "Skyscanner"), /Kaynak/],
    [EXAMPLE + " https://example.invalid", /Kaynak/],
    [EXAMPLE.replace("günde 2", "günde 0"), /Kontrol sıklığı/],
    [EXAMPLE.replace("günde 2", "günde 2.5"), /Kontrol sıklığı/],
    [EXAMPLE.replace("günde 2", "haftada 3"), /Kontrol sıklığı/],
    [EXAMPLE.replace("6.000 TL", "6.000 EUR"), /Bildirim koşulu/],
    [EXAMPLE + " Ya da 200 EUR üstüne çıkarsa", /Bildirim koşulu/],
    [EXAMPLE.replace("6.000 TL", "-6000 TL"), /Bildirim koşulu/],
    [EXAMPLE.replace("6.000 TL", "0 TL"), /Bildirim koşulu/],
    [EXAMPLE.replace("6.000 TL", "60.00 TL"), /Bildirim koşulu/],
    [EXAMPLE.replace("altına düşerse", "civarında"), /Bildirim koşulu/],
  ];
  for (const [input, issue] of cases) {
    const reply = send(input);
    assert.match(reply, /Bilgi eksik veya geçersiz/);
    assert.match(reply, issue, input);
    assert.doesNotMatch(reply, /taslak-[0-9a-f]/);
  }
  assert.deepEqual(store.read(), { draft: null, tasks: [] });
});

test("rejects standalone, changed, incomplete and expired approvals", t => {
  const { send, store } = localSession(t);
  assert.match(send("Onaylıyorum"), /Tek başına onay yeterli değil/);
  assert.match(send("Takibi onaylıyorum"), /Tek başına onay yeterli değil/);
  assert.match(send(`${EXAMPLE} Takibi onaylıyorum`), /Tek başına onay yeterli değil/);
  const original = review(send);
  const changed = review(send, EXAMPLE.replace("6.000", "7.000"));
  assert.notEqual(original, changed);
  assert.match(send(`takibi onaylıyorum ${original}`), /güncel değil/);
  assert.match(send(`takibi onaylıyorum ${changed}`, NOW + 15 * 60 * 1000), /güncel değil/);
  send("Uçak bileti fiyatını takip et.");
  assert.match(send(`takibi onaylıyorum ${changed}`), /güncel değil/);
  assert.deepEqual(store.read().tasks, []);
});

test("duplicate approval and equivalent request replay preserve identity across connections", t => {
  const { send, store, connect } = localSession(t);
  const draft = review(send);
  const second = connect();
  const otherSend = input => handleMessage(second, input, NOW + 500);
  assert.match(otherSend(`takibi onaylıyorum ${draft}`), /approved_manual_only/);
  const [original] = store.read().tasks;
  const duplicateApproval = send(`takibi onaylıyorum ${draft}`);
  assert.match(duplicateApproval, /Bu takip zaten kayitli/);
  assert.ok(duplicateApproval.includes(original.id));

  const replay = review(otherSend, EXAMPLE.replace("İzmir'den Ankara'ya", "İzmir -> Ankara").replace("6.000 TL", "6000 TRY"));
  assert.equal(replay, draft);
  assert.match(otherSend(`takibi onaylıyorum ${replay}`), /Bu takip zaten kayitli/);
  assert.deepEqual(second.read().tasks, [original]);

  const distinct = review(send, EXAMPLE.replace("6.000", "6.500,25").replace("altına düşerse", "üstüne çıkarsa"));
  assert.match(send(`takibi onaylıyorum ${distinct}`), /approved_manual_only/);
  assert.equal(store.read().tasks.length, 2);
  const [, otherTask] = store.read().tasks;
  assert.equal(otherTask.monitoring.condition, "gt");
  assert.equal(otherTask.monitoring.threshold, 6500.25);
});

test("recovers the historical Monday slot for a weekly fixture plan", t => {
  const { send, store } = localSession(t);
  const draft = review(send, EXAMPLE.replace("günde 2 kez", "haftada bir").replace("6.000 TL", "6.000₺"));
  assert.match(send(`takibi onaylıyorum ${draft}`), /approved_manual_only/);
  const [task] = store.read().tasks;
  assert.deepEqual(task.monitoring.schedule.weekdays, [1]);
  assert.deepEqual(task.monitoring.schedule.times, ["09:00"]);
});

test("list, detail, dry run, separate activation and cancellation require exact task IDs", t => {
  const { send, store } = localSession(t);
  assert.match(send("görevleri listele"), /bulunamadi/);
  const draft = review(send);
  assert.match(send(`takibi etkinleştir ${draft}`), /bulunamadı/);
  send(`takibi onaylıyorum ${draft}`);
  const [task] = store.read().tasks;
  const { id } = task;
  assert.ok(send("görevleri listele").includes(id));
  for (const verb of ["görev detay", "görev dry-run", "takibi etkinleştir", "görev iptal"]) {
    assert.match(send(`${verb} ${id.slice(0, -1)}`), /bulunamadı/);
    assert.match(send(`${verb} ${id}!`), /bulunamadı/);
  }
  assert.match(send(`görev detay ${id}`), /Fiyat Alarmı koşulu: 6.000 TL altına düşerse/);
  assert.match(send(`görev dry-run ${id}`), /Dry-Run Ozeti/);
  assert.deepEqual(store.read().tasks, [task]);

  assert.match(send(`takibi etkinleştir ${id}`, NOW + 1000), /izleme planı etkinleştirildi/);
  const [active] = store.read().tasks;
  assert.equal(active.status, "active");
  assert.equal(active.schedule_mode, "local_fixture");
  assert.equal(active.monitoring.scheduled, true);
  assert.equal(active.monitoring.next_check_at, "2027-01-01T15:00:00.000Z");
  assert.equal(active.cron_enabled, false);
  assert.match(send(`takibi etkinleştir ${id}`, NOW + 2000), /zaten etkin/);
  assert.deepEqual(store.read().tasks, [active]);

  assert.match(send(`görev iptal ${id}`, NOW + 3000), /Görev iptal edildi/);
  const [cancelled] = store.read().tasks;
  assert.equal(cancelled.id, id);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.monitoring.scheduled, false);
  assert.match(send(`takibi etkinleştir ${id}`), /iptal edildi/);
  assert.match(send(`takibi onaylıyorum ${draft}`), /güncel değil/);
  assert.match(send(`görev iptal ${id}`), /zaten iptal/);

  const fresh = review(send);
  assert.notEqual(fresh, draft);
  assert.match(send(`takibi onaylıyorum ${fresh}`), /approved_manual_only/);
  const [, replacement] = store.read().tasks;
  assert.notEqual(replacement.id, id);
});
