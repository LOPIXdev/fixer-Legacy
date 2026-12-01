import { randomUUID } from "node:crypto";
import {
  buildTaskFromNaturalMonitoring,
  findDuplicateNaturalMonitoringTask,
  hasNaturalMonitoringApproval,
  normalizeTurkishAscii,
  parseApprovalIntent,
  renderNaturalMonitoringApprovalResponse,
  renderNaturalMonitoringDraft,
  renderNaturalMonitoringDuplicateResponse,
  renderTaskDryRunResponse,
  renderTaskList,
} from "../monitoring-reference/fixer-router/flight-tasks.mjs";
import { parseLocalIntake } from "./intake.mjs";
import { DEFAULT_FIXTURE, FIXTURE_IDS } from "./fixtures.mjs";
import { monitoringProblem, renderCheck, renderMonitoringStatus, runDueChecks } from "./monitor.mjs";
import { currentTime, istanbulMinute, nextOccurrence, parseIstanbulMinute, TIME_ZONE } from "./schedule.mjs";

const DRAFT_TTL_MS = 15 * 60 * 1000;
const APPROVE = "takibi onayliyorum";
const ACTIVATE = "takibi etkinlestir";
const CANCEL = "gorev iptal";
const DETAIL = "gorev detay";
const DRY_RUN = "gorev dry-run";
const CHECK_HISTORY = "kontrol gecmisi";
const COMMANDS = new Set([APPROVE, ACTIVATE, CANCEL, DETAIL, DRY_RUN, CHECK_HISTORY]);
const APPROVAL_NEEDS_ID = "Tek başına onay yeterli değil. Son takip taslağındaki 'takibi onaylıyorum <taslak ID>' komutunu yaz.";
const STALE_DRAFT = "Taslak bulunamadı ya da güncel değil. Takip isteğini tekrar yaz.";
const MISSING_TASK = "Bu tam ID ile kayıtlı görev bulunamadı. 'görevleri listele' ile güncel ID'leri kontrol et.";
const TASK_STATUS = {
  approved_manual_only: "Onaylandı, yerel izleme kapalı.",
  active: "Yerel izleme planı etkin.",
  cancelled: "İptal edildi. Yeni kontrol planlanmaz.",
};

function isCurrent(draft, now) {
  return draft && now < draft.createdAt + DRAFT_TTL_MS;
}

function reviewDraft(store, draft, injectedNow) {
  const { data, issues } = draft;
  return store.update(state => {
    const now = currentTime(state, injectedNow);
    if (issues.length) {
      state.draft = null;
      return renderNaturalMonitoringDraft(data, { issues });
    }

    // An equivalent replay can keep the reviewed snapshot and its approval ID.
    if (!isCurrent(state.draft, now) || JSON.stringify(state.draft.data) !== JSON.stringify(data)) {
      state.draft = { id: `taslak-${randomUUID()}`, createdAt: now, data };
    }
    return renderNaturalMonitoringDraft(data, { issues, draftId: state.draft.id });
  });
}

function approveDraft(store, id, injectedNow) {
  return store.update(state => {
    const now = currentTime(state, injectedNow);
    const draft = state.draft;
    if (!isCurrent(draft, now) || draft.id !== id) return STALE_DRAFT;

    const duplicate = findDuplicateNaturalMonitoringTask(state.tasks, draft.data);
    if (duplicate) {
      draft.taskId = duplicate.id;
      return renderNaturalMonitoringDuplicateResponse(duplicate);
    }

    const timestamp = new Date(now).toISOString();
    const task = buildTaskFromNaturalMonitoring(draft.data, timestamp);
    task.preferences.currency = draft.data.currency;
    task.preferences.max_price = draft.data.condition === "lt" ? draft.data.threshold : null;
    task.monitoring.condition = draft.data.condition;
    task.monitoring.threshold = draft.data.threshold;
    task.monitoring.schedule = draft.data.schedule;
    task.safety.allowed_actions = ["read_local_fixture", "diagnostic_report"];
    task.evidence.screenshot_required = false;
    task.evidence.fields_to_report = ["source", "status", "last_price", "currency"];
    task.notes = "Product V0.5 task shape recovered for the synthetic local FIXER session.";
    state.tasks.push(task);
    draft.taskId = task.id;
    return renderNaturalMonitoringApprovalResponse(task, draft.data, { local: true });
  });
}

function activateTask(task, now) {
  if (task.status === "cancelled") return "Bu görev iptal edildi. Yeni bir takip taslağı oluştur.";
  if (task.status === "active") return `Yerel izleme planı zaten etkin.\nGörev ID: ${task.id}`;
  const problem = monitoringProblem(task);
  if (problem) return problem;

  // L1 adds this transition. Product V0.5 stopped at manual-only approval.
  task.updated_at = new Date(now).toISOString();
  task.status = "active";
  task.schedule_mode = "local_fixture";
  task.monitoring.scheduled = true;
  task.monitoring.activated_at = task.updated_at;
  task.monitoring.next_check_at = nextOccurrence(task.monitoring.schedule, now);
  task.monitoring.alert_sent = false;
  return [
    "Yerel fixture izleme planı etkinleştirildi.",
    `Görev ID: ${task.id}`,
    `Fiyat Alarmı koşulu: ${task.monitoring.alert_condition}`,
    `Sonraki kontrol: ${istanbulMinute(Date.parse(task.monitoring.next_check_at))} (${TIME_ZONE})`,
    "Sonraki güvenli adım: Fixture saatini ilerlet veya 'alarmları kontrol et' yaz.",
  ].join("\n");
}

function renderLocalTaskDetail(task) {
  const { id, status, monitoring, route, dates } = task;
  const { schedule, next_check_at: next } = monitoring;
  const nextCheck = next ? `${istanbulMinute(Date.parse(next))} (${TIME_ZONE})` : "yok";
  const nextStep = status === "approved_manual_only"
    ? `Sonraki güvenli adım: 'görev dry-run ${id}' ile planı gör. Ayrı onay için 'takibi etkinleştir ${id}' yaz.`
    : `Kontrol geçmişi için 'kontrol geçmişi ${id}', yerel bildirimler için 'fiyat alarmları' yaz.`;
  return [
    "Görev detayı",
    `ID: ${id}`,
    `Durum: ${status} — ${TASK_STATUS[status]}`,
    `Rota: ${route.origin} → ${route.destination} · ${dates.raw}`,
    "Kaynak: yerel fixture (kurgusal fiyat verisi)",
    `Yerel plan: ${schedule.label} · ${schedule.times.join(", ")} (${schedule.timezone})`,
    `Fiyat Alarmı koşulu: ${monitoring.alert_condition}`,
    `Sonraki kontrol: ${nextCheck}`,
    renderMonitoringStatus(task),
    "",
    nextStep,
    ...(status === "active" ? [`Yerel planı durdurmak için 'görev iptal ${id}' yaz.`] : []),
  ].join("\n");
}

function renderTick(state, now) {
  const { checks, alerts, problems, pending } = runDueChecks(state, now);
  const fixture = state.fixture_id ?? DEFAULT_FIXTURE;
  const lines = [
    `${istanbulMinute(now)} (${TIME_ZONE}) · Fixture: ${fixture} (kurgusal veri)`,
    `Kontrol: ${checks.length} · Yeni yerel alarm: ${alerts.length}`,
    ...checks.map(check => renderCheck(check, { showTask: true })),
    ...problems,
    ...alerts.map(event => event.message),
  ];
  if (pending) lines.push("Vadesi gelen başka kontroller var. 'alarmları kontrol et' ile devam et.");
  return lines.join("\n");
}

function handleMonitoringMessage(store, text, injectedNow) {
  if (text === "alarmlari kontrol et") {
    return store.update(state => renderTick(state, currentTime(state, injectedNow)));
  }
  if (text === "fiyat alarmlari") {
    const events = store.read().outbox ?? [];
    return [
      `Yerel alarm kutusu (${events.length})`,
      "Bildirimler FIXER'ın yerel kayıtlarıdır.",
      ...events.map(event => `${event.id}\n${event.message}`),
    ].join("\n\n");
  }
  if (text === "saat") {
    const state = store.read();
    const clock = state.clock_at == null ? "sistem saati" : "fixture saati";
    return `${istanbulMinute(currentTime(state, injectedNow))} (${TIME_ZONE}, ${clock})`;
  }

  const fixture = /^(?:fixture sec)(?: (.+))?$/.exec(text);
  if (fixture) {
    const id = fixture[1];
    if (!FIXTURE_IDS.includes(id)) return `Fixture seç: ${FIXTURE_IDS.join(", ")}`;
    return store.update(state => {
      state.fixture_id = id;
      return `Fixture seçildi: ${id} (kurgusal veri).`;
    });
  }

  const clock = /^saati (kur|ilerlet)(?: (.+))?$/.exec(text);
  if (!clock) return null;
  const [, action, local] = clock;
  const now = parseIstanbulMinute(local ?? "");
  if (!Number.isFinite(now)) return `Saat için YYYY-AA-GG SS:DD biçimini kullan (${TIME_ZONE}).`;
  return store.update(state => {
    if (action === "kur") {
      if (state.clock_at != null || state.tasks.length || state.draft) {
        return "Fixture saati taslak veya görev oluşturmadan önce kurulabilir.";
      }
      state.clock_at = now;
      return `Fixture saati kuruldu: ${istanbulMinute(now)} (${TIME_ZONE}).`;
    }
    if (state.clock_at == null) return "Önce 'saati kur YYYY-AA-GG SS:DD' ile fixture saatini başlat.";
    if (now <= state.clock_at) return "Fixture saati yalnızca ileri alınabilir.";
    state.clock_at = now;
    return renderTick(state, now);
  });
}

export function handleMessage(store, input, injectedNow = Date.now()) {
  const text = normalizeTurkishAscii(input);
  const words = input.trim().split(/\s+/);
  const id = words.pop();
  const command = normalizeTurkishAscii(words.join(" "));

  if (command === APPROVE) return approveDraft(store, id, injectedNow);
  if (parseApprovalIntent(text) || hasNaturalMonitoringApproval(text)) return APPROVAL_NEEDS_ID;
  if (text === "gorevleri listele") return renderTaskList(store.read().tasks);
  if (COMMANDS.has(text)) return "Tam görev ID'si gerekli. 'görevleri listele' ile ID'yi gör.";

  const monitoringReply = handleMonitoringMessage(store, text, injectedNow);
  if (monitoringReply !== null) return monitoringReply;

  if (command === DETAIL || command === DRY_RUN || command === CHECK_HISTORY) {
    const task = store.read().tasks.find(saved => saved.id === id);
    if (!task) return MISSING_TASK;
    if (command === CHECK_HISTORY) {
      const checks = task.monitoring.checks ?? [];
      return [`Kontrol geçmişi (${checks.length}) · ${TIME_ZONE}`, ...checks.map(check => renderCheck(check))].join("\n");
    }
    if (command === DRY_RUN) return renderTaskDryRunResponse(task, { local: true });
    return renderLocalTaskDetail(task);
  }

  if (command === ACTIVATE || command === CANCEL) {
    return store.update(state => {
      const now = currentTime(state, injectedNow);
      const task = state.tasks.find(saved => saved.id === id);
      if (!task) return MISSING_TASK;
      if (command === ACTIVATE) return activateTask(task, now);
      if (task.status === "cancelled") return `Görev zaten iptal edildi.\nGörev ID: ${id}`;

      task.status = "cancelled";
      task.updated_at = new Date(now).toISOString();
      task.monitoring.scheduled = false;
      task.monitoring.next_check_at = null;
      if (state.draft?.taskId === id) state.draft = null;
      return `Görev iptal edildi. Yeni kontrol planlanmaz.\nGörev ID: ${id}`;
    });
  }

  const draft = parseLocalIntake(input);
  return draft ? reviewDraft(store, draft, injectedNow) : "Bir uçak bileti takip isteği yaz veya 'görevleri listele' komutunu kullan.";
}
