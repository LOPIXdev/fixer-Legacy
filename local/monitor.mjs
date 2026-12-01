import { DEFAULT_FIXTURE, FIXTURE_CURRENCY, FIXTURE_SOURCE, observeFixture } from "./fixtures.mjs";
import { conditionText, evaluateCondition, formatPrice, isPriceAmount } from "./price.mjs";
import { isFixtureSchedule, istanbulMinute, nextOccurrence } from "./schedule.mjs";

const MAX_CHECKS_PER_TICK = 32;

export function monitoringProblem(task) {
  const { condition, threshold, schedule } = task.monitoring;
  if (!isFixtureSchedule(schedule)) return "Kontrol sıklığı veya saat dilimi geçersiz.";
  if (!["lt", "gt"].includes(condition) || !isPriceAmount(threshold)) return "Fiyat Alarmı koşulu veya eşiği geçersiz.";
  if (task.preferences.currency !== FIXTURE_CURRENCY) return "Yerel fixture yalnızca TRY destekler.";
  if (task.preferences.preferred_sources?.[0] !== FIXTURE_SOURCE) return "Yerel fixture kaynağı gerekli.";
  return null;
}

function checkObservation(observation, task, dueAt, now) {
  if (!isPriceAmount(observation?.amount)) return "Sayısal fiyat geçersiz.";
  if (observation.currency !== task.preferences.currency) return "Para birimi görevle uyuşmuyor.";
  if (observation.source !== FIXTURE_SOURCE) return "Gözlem kaynağı görevle uyuşmuyor.";
  const timestamp = typeof observation.observed_at === "string" ? Date.parse(observation.observed_at) : NaN;
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString() !== observation.observed_at ||
      timestamp < Date.parse(dueAt) || timestamp > now) {
    return "Gözlem zamanı geçersiz.";
  }
  return null;
}

function readObservation(task, check, index, now, observe) {
  let observation;
  try {
    observation = observe(check.fixture_id, index, check.due_at);
  } catch (error) {
    check.result = "observation_failed";
    check.reason = error instanceof Error ? error.message : "Fixture gözlemi alınamadı.";
    return null;
  }

  const reason = checkObservation(observation, task, check.due_at, now);
  if (reason) {
    check.result = "invalid_observation";
    check.reason = reason;
    return null;
  }
  const { amount, currency, source, observed_at } = observation;
  return { amount, currency, source, observed_at };
}

function evaluatePrice(state, task, check, observation) {
  const monitoring = task.monitoring;
  const matches = evaluateCondition(observation.amount, monitoring.condition, monitoring.threshold);
  check.result = matches ? "matched" : "not_matched";
  check.observation = observation;
  monitoring.last_observation = observation;
  if (!matches) {
    if (monitoring.alert_sent) check.rearmed = true;
    monitoring.alert_sent = false;
    return null;
  }
  if (monitoring.alert_sent) return null;

  // Recover the V0.5 Turkish message and latch. The local outbox replaces the sender.
  const event = {
    id: `alarm:${check.id}`,
    occurrence_id: check.id,
    task_id: task.id,
    created_at: check.checked_at,
    fixture_id: check.fixture_id,
    message: [
      "🔔 Fiyat Alarmı!",
      `📊 ${task.route.origin} → ${task.route.destination}`,
      `💰 Güncel: ${formatPrice(observation.amount)}`,
      `🎯 Koşul sağlandı: ${conditionText(monitoring.condition, monitoring.threshold)}`,
      `📎 Kaynak: ${observation.source} (${check.fixture_id}, kurgusal veri)`,
    ].join("\n"),
  };
  (state.outbox ??= []).push(event);
  monitoring.alert_sent = true;
  monitoring.alert_sent_at = check.checked_at;
  check.outbox_id = event.id;
  return event;
}

// Called only inside store.update. The synchronous provider has no effects outside this transaction.
export function runDueChecks(state, now, observe = observeFixture) {
  const fixtureId = state.fixture_id ?? DEFAULT_FIXTURE;
  const summary = { checks: [], alerts: [], problems: [], pending: false };
  const checkedAt = new Date(now).toISOString();

  for (const task of state.tasks) {
    const monitoring = task.monitoring;
    if (task.status !== "active" || task.schedule_mode !== "local_fixture" || !monitoring.scheduled) continue;
    const activatedAt = Date.parse(monitoring.activated_at);
    const problem = monitoringProblem(task) ?? (Number.isFinite(activatedAt) ? null : "Etkinleştirme zamanı geçersiz.");
    if (problem) {
      summary.problems.push(`${task.id} — ${problem}`);
      continue;
    }

    // Accepted L1 records can be active without an initialized next slot.
    monitoring.next_check_at ??= nextOccurrence(monitoring.schedule, activatedAt);
    if (monitoring.next_check_at > checkedAt) continue;
    const checks = monitoring.checks ??= [];
    let fixtureIndex = checks.filter(check => check.fixture_id === fixtureId).length;
    while (monitoring.next_check_at <= checkedAt && summary.checks.length < MAX_CHECKS_PER_TICK) {
      const dueAt = monitoring.next_check_at;
      const check = {
        id: `check:${task.id}:${dueAt}`,
        task_id: task.id,
        due_at: dueAt,
        checked_at: checkedAt,
        fixture_id: fixtureId,
      };
      const observation = readObservation(task, check, fixtureIndex++, now, observe);
      if (observation) {
        const event = evaluatePrice(state, task, check, observation);
        if (event) summary.alerts.push(event);
      }

      checks.push(check);
      summary.checks.push(check);
      monitoring.next_check_at = nextOccurrence(monitoring.schedule, Date.parse(dueAt));
    }
    if (monitoring.next_check_at <= checkedAt) summary.pending = true;
  }
  return summary;
}

const resultLabels = {
  matched: "Koşul sağlandı",
  not_matched: "Koşul sağlanmadı",
  invalid_observation: "Geçersiz gözlem",
  observation_failed: "Gözlem başarısız",
};

export function renderCheck(check, { showTask = false } = {}) {
  const detail = check.observation ? formatPrice(check.observation.amount) : check.reason;
  let alarm = check.outbox_id ? "Yerel alarm kaydedildi" : "Yeni alarm yok";
  if (check.rearmed) alarm = "Alarm yeniden hazır";
  if (check.result === "matched" && !check.outbox_id) alarm += " (bu eşleşme için alarm zaten kayıtlı)";
  const due = istanbulMinute(Date.parse(check.due_at));
  const checked = istanbulMinute(Date.parse(check.checked_at));
  const time = due === checked ? due : `${due} planı, ${checked} kontrolü`;
  const task = showTask ? `${check.task_id} — ` : "";
  return `${task}${time} — ${resultLabels[check.result]} · ${detail} · ${alarm} [${check.fixture_id}, kurgusal]`;
}

export function renderMonitoringStatus(task) {
  const { last_observation: last, checks = [], condition, threshold } = task.monitoring;
  const latest = checks.at(-1);
  const lastAlert = checks.findLast(check => check.outbox_id);
  const price = last
    ? `${formatPrice(last.amount)} (${last.source}, kurgusal, ${istanbulMinute(Date.parse(last.observed_at))})`
    : "henüz yok";
  const reason = lastAlert
    ? `${formatPrice(lastAlert.observation.amount)} · ${conditionText(condition, threshold)} (yerel alarm kutusuna kaydedildi)`
    : "henüz yok";
  return [
    `Son başarılı fiyat: ${price}`,
    `Son kontrol: ${latest ? renderCheck(latest) : "henüz yok"}`,
    `Son alarm nedeni: ${reason}`,
  ].join("\n");
}
