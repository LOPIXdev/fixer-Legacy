import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { EXAMPLE } from "../local/intake.mjs";
import { runDueChecks } from "../local/monitor.mjs";
import { evaluateCondition, normalizeFixtureAmount } from "../local/price.mjs";
import { handleMessage } from "../local/session.mjs";
import { openLocalStore } from "../local/store.mjs";

const SANDBOX = fileURLToPath(new URL("../.fixer-local", import.meta.url));
const START = Date.parse("2027-01-04T05:00:00Z");
const FIRST_DUE = Date.parse("2027-01-04T06:00:00Z");
const REQUEST = EXAMPLE.replace("6.000 TL", "800 TRY");
const SLOTS = ["04 09:00", "04 18:00", "05 09:00", "05 18:00", "06 09:00", "06 18:00"];

function startSession(t) {
  mkdirSync(SANDBOX, { recursive: true });
  const directory = mkdtempSync(join(SANDBOX, "monitor-test-"));
  let store = openLocalStore(directory);
  t.after(() => {
    store.close();
    rmSync(join(directory, "tasks.sqlite"));
    rmdirSync(directory);
  });
  return {
    directory,
    send: (text, now = START) => handleMessage(store, text, now),
    advance: index => handleMessage(store, `saati ilerlet 2027-01-${SLOTS[index]}`, START),
    read: () => store.read(),
    update: change => store.update(change),
    restart() {
      store.close();
      store = openLocalStore(directory);
    },
  };
}

function approve(send, request = REQUEST) {
  const draft = send(request).match(/takibi onaylıyorum (taslak-[a-f0-9-]+)/)?.[1];
  assert.ok(draft);
  const id = send(`takibi onaylıyorum ${draft}`).match(/Dahili Gorev ID: (\S+)/)?.[1];
  assert.ok(id);
  return id;
}

test("normalizes complete price fields and preserves strict inequalities", () => {
  for (const [raw, expected] of [
    ["6.645,07", 6645.07], ["6645,07", 6645.07], [" 800.05 ", 800.05], [790, 790], ["800", 800],
  ]) {
    assert.equal(normalizeFixtureAmount(raw), expected);
  }
  for (const raw of ["1.234", "1,234", "fiyat 840 TL", "780 790", "1e3", -840, Infinity, 0, 12.345, { price: 840 }]) {
    assert.equal(normalizeFixtureAmount(raw), null);
  }
  assert.equal(evaluateCondition(799.99, "lt", 800), true);
  assert.equal(evaluateCondition(800, "lt", 800), false);
  assert.equal(evaluateCondition(800, "gt", 800), false);
  assert.equal(evaluateCondition(800.01, "gt", 800), true);
});

test("800 TRY walkthrough persists two alerts and no repeat, across restart and repeated ticks", t => {
  const session = startSession(t);
  const { send, read, advance } = session;
  assert.match(send("saati kur 2027-02-30 08:00"), /biçimini kullan/);
  assert.match(send("saati kur 2027-01-04 08:00"), /Europe\/Istanbul/);
  assert.match(send("fixture seç alarm-800"), /kurgusal veri/);
  const id = approve(send);
  assert.match(send("alarmları kontrol et", FIRST_DUE), /Kontrol: 0/);
  assert.equal(read().tasks[0].status, "approved_manual_only");
  assert.equal(read().tasks[0].monitoring.next_check_at, null);
  assert.match(send(`takibi etkinleştir ${id}`), /etkinleştirildi/);
  assert.equal(read().tasks[0].monitoring.next_check_at, "2027-01-04T06:00:00.000Z");
  assert.match(send("saati ilerlet 2027-01-04 07:00"), /yalnızca ileri/);

  const expected = [0, 1, 0, 0, 1];
  for (const [index, alerts] of expected.entries()) {
    const reply = advance(index);
    assert.match(reply, new RegExp(`Kontrol: 1 · Yeni yerel alarm: ${alerts}`));
    if (alerts) assert.match(reply, /🔔 Fiyat Alarmı!/);
    if (index === 3) assert.match(reply, /Alarm yeniden hazır/);
    assert.match(send("alarmları kontrol et"), /Kontrol: 0 · Yeni yerel alarm: 0/);
    if (index === 1) {
      session.restart();
      assert.match(send("saat"), /2027-01-04 18:00/);
      assert.match(send("fiyat alarmları"), /Yerel alarm kutusu \(1\)/);
      assert.match(send("alarmları kontrol et"), /Kontrol: 0/);
    }
  }

  const { tasks: [{ monitoring }], outbox } = read();
  assert.deepEqual(monitoring.checks.map(check => check.observation.amount), [840, 780, 760, 830, 790]);
  assert.deepEqual(monitoring.checks.map(check => check.result), ["not_matched", "matched", "matched", "not_matched", "matched"]);
  assert.deepEqual(monitoring.checks.filter(check => check.rearmed).map(check => check.observation.amount), [830]);
  assert.deepEqual(outbox.map(event => event.occurrence_id), [monitoring.checks[1].id, monitoring.checks[4].id]);
  assert.deepEqual(outbox.map(event => event.id), outbox.map(event => `alarm:${event.occurrence_id}`));
  assert.equal(new Set(monitoring.checks.map(check => check.id)).size, 5);
  assert.match(send(`kontrol geçmişi ${id}`), /Kontrol geçmişi \(5\)/);
  assert.match(send(`görev detay ${id}`), /Son başarılı fiyat: 790 TL/);

  send(`görev iptal ${id}`);
  assert.match(advance(5), /Kontrol: 0 · Yeni yerel alarm: 0/);
  assert.equal(read().tasks[0].monitoring.next_check_at, null);
  assert.deepEqual(read().outbox, outbox);
});

test("boundary, malformed, wrong-currency and failed observations preserve the last good result and latch", t => {
  const { send, read, advance } = startSession(t);
  send("saati kur 2027-01-04 08:00");
  send("fixture seç sinir-ve-hatalar");
  const id = approve(send);
  send(`takibi etkinleştir ${id}`);

  assert.match(advance(0), /Koşul sağlanmadı · 800 TL/);
  assert.match(advance(1), /Yeni yerel alarm: 1/);
  const valid = read().tasks[0].monitoring.last_observation;
  assert.deepEqual(valid, {
    amount: 780, currency: "TRY", source: "yerel fixture", observed_at: "2027-01-04T15:00:00.000Z",
  });
  assert.match(advance(2), /Geçersiz gözlem · Sayısal fiyat/);
  assert.match(advance(3), /Geçersiz gözlem · Para birimi/);
  assert.match(advance(4), /Gözlem başarısız · Kurgusal fixture hatası/);
  assert.equal(read().tasks[0].monitoring.alert_sent, true);
  assert.deepEqual(read().tasks[0].monitoring.last_observation, valid);
  const detail = send(`görev detay ${id}`);
  assert.match(detail, /Son başarılı fiyat: 780 TL/);
  assert.match(detail, /Son kontrol:.*Gözlem başarısız/);
  assert.match(detail, /Son alarm nedeni: 780 TL · 800 TL altına düşerse \(yerel alarm kutusuna kaydedildi\)/);
  assert.match(advance(5), /Koşul sağlandı · 760 TL · Yeni alarm yok/);
  assert.equal(read().outbox.length, 1);
});

test("validates the schedule, threshold and currency before activating", t => {
  const { send, read, update } = startSession(t);
  const id = approve(send);
  const original = read().tasks[0];
  for (const [invalid, message] of [
    [{ ...original, monitoring: { ...original.monitoring, schedule: { ...original.monitoring.schedule, times: ["25:00"] } } }, /Kontrol sıklığı/],
    [{ ...original, monitoring: { ...original.monitoring, threshold: 0 } }, /eşiği geçersiz/],
    [{ ...original, preferences: { ...original.preferences, currency: "EUR" } }, /yalnızca TRY/],
  ]) {
    update(state => { state.tasks[0] = invalid; });
    assert.match(send(`takibi etkinleştir ${id}`), message);
    assert.equal(read().tasks[0].status, "approved_manual_only");
  }
});

test("older L1 activation resumes on its next Istanbul Monday and rejects untyped metadata", t => {
  const { send, update, read } = startSession(t);
  const id = approve(send, REQUEST.replace("günde 2 kez", "haftada bir"));
  send(`takibi etkinleştir ${id}`);
  update(state => { state.tasks[0].monitoring.next_check_at = null; });

  const observations = [
    { amount: 780, currency: "TRY", source: "other fixture" },
    { amount: 780, currency: "TRY", source: "yerel fixture" },
    { amount: 780, currency: "TRY", source: "yerel fixture", observed_at: "2027-01-17T06:00:00.000Z" },
    { amount: "780", currency: "TRY", source: "yerel fixture", observed_at: "2027-01-25T06:00:00.000Z" },
  ];
  update(state => runDueChecks(state, Date.parse("2027-01-25T06:00:00Z"), (fixture, index, dueAt) =>
    index === 0 ? { ...observations[index], observed_at: dueAt } : observations[index]
  ));
  const { monitoring } = read().tasks[0];
  assert.deepEqual(monitoring.checks.map(check => check.due_at), [
    "2027-01-04T06:00:00.000Z", "2027-01-11T06:00:00.000Z", "2027-01-18T06:00:00.000Z", "2027-01-25T06:00:00.000Z",
  ]);
  assert.deepEqual(monitoring.checks.map(check => check.result), Array(4).fill("invalid_observation"));
  assert.equal(monitoring.last_observation, undefined);
  assert.equal(read().outbox, undefined);
});

test("two processes ticking the same due time record each occurrence and local event once", async t => {
  const { send, read, directory } = startSession(t);
  const id = approve(send);
  send(`takibi etkinleştir ${id}`);
  const code = `
    import { openLocalStore } from "${new URL("../local/store.mjs", import.meta.url).href}";
    import { handleMessage } from "${new URL("../local/session.mjs", import.meta.url).href}";
    const store = openLocalStore(process.argv[1]);
    try { console.log(handleMessage(store, "alarmlari kontrol et", Date.parse("2027-01-04T15:00:00Z"))); }
    finally { store.close(); }
  `;
  const exec = promisify(execFile);
  const replies = await Promise.all([1, 2].map(() =>
    exec(process.execPath, ["--input-type=module", "-e", code, directory])
  ));
  assert.equal(replies.filter(reply => /Kontrol: 2 · Yeni yerel alarm: 1/.test(reply.stdout)).length, 1);
  assert.equal(replies.filter(reply => /Kontrol: 0 · Yeni yerel alarm: 0/.test(reply.stdout)).length, 1);
  assert.equal(read().tasks[0].monitoring.checks.length, 2);
  assert.equal(read().outbox.length, 1);
  assert.match(send(`kontrol geçmişi ${id}`), /2027-01-04 09:00 planı, 2027-01-04 18:00 kontrolü/);
});
