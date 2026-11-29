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
  renderTaskDetailResponse,
  renderTaskDryRunResponse,
  renderTaskList,
} from "../monitoring-reference/fixer-router/flight-tasks.mjs";
import { parseLocalIntake } from "./intake.mjs";

const DRAFT_TTL_MS = 15 * 60 * 1000;
const APPROVE = "takibi onayliyorum";
const ACTIVATE = "takibi etkinlestir";
const CANCEL = "gorev iptal";
const DETAIL = "gorev detay";
const DRY_RUN = "gorev dry-run";
const COMMANDS = new Set([APPROVE, ACTIVATE, CANCEL, DETAIL, DRY_RUN]);
const APPROVAL_NEEDS_ID = "Tek başına onay yeterli değil. Son takip taslağındaki 'takibi onaylıyorum <taslak ID>' komutunu yaz.";
const STALE_DRAFT = "Taslak bulunamadı ya da güncel değil. Takip isteğini tekrar yaz.";
const MISSING_TASK = "Bu tam ID ile kayıtlı görev bulunamadı. 'görevleri listele' ile güncel ID'leri kontrol et.";

function isCurrent(draft, now) {
  return draft && now < draft.createdAt + DRAFT_TTL_MS;
}

function reviewDraft(store, draft, now) {
  const { data, issues } = draft;
  return store.update(state => {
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

function approveDraft(store, id, now) {
  return store.update(state => {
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

  // L1 adds this transition. Product V0.5 stopped at manual-only approval.
  task.updated_at = new Date(now).toISOString();
  task.status = "active";
  task.schedule_mode = "local_fixture";
  task.monitoring.scheduled = true;
  task.monitoring.activated_at = task.updated_at;
  return `Yerel fixture izleme planı etkinleştirildi.\nGörev ID: ${task.id}\nFiyat Alarmı koşulu: ${task.monitoring.alert_condition}\nPlan kaydedildi. İlk kontrol henüz yapılmadı.`;
}

export function handleMessage(store, input, now = Date.now()) {
  const text = normalizeTurkishAscii(input);
  const words = input.trim().split(/\s+/);
  const id = words.pop();
  const command = normalizeTurkishAscii(words.join(" "));

  if (command === APPROVE) return approveDraft(store, id, now);
  if (parseApprovalIntent(text) || hasNaturalMonitoringApproval(text)) return APPROVAL_NEEDS_ID;
  if (text === "gorevleri listele") return renderTaskList(store.read().tasks);
  if (COMMANDS.has(text)) return "Tam görev ID'si gerekli. 'görevleri listele' ile ID'yi gör.";

  if (command === DETAIL || command === DRY_RUN) {
    const task = store.read().tasks.find(saved => saved.id === id);
    if (!task) return MISSING_TASK;
    return command === DETAIL ? renderTaskDetailResponse(task) : renderTaskDryRunResponse(task, { local: true });
  }

  if (command === ACTIVATE || command === CANCEL) {
    return store.update(state => {
      const task = state.tasks.find(saved => saved.id === id);
      if (!task) return MISSING_TASK;
      if (command === ACTIVATE) return activateTask(task, now);
      if (task.status === "cancelled") return `Görev zaten iptal edildi.\nGörev ID: ${id}`;

      task.status = "cancelled";
      task.updated_at = new Date(now).toISOString();
      task.monitoring.scheduled = false;
      task.monitoring.next_check_at = null;
      if (state.draft?.taskId === id) state.draft = null;
      return `Görev iptal edildi.\nGörev ID: ${id}`;
    });
  }

  const draft = parseLocalIntake(input);
  return draft ? reviewDraft(store, draft, now) : "Bir uçak bileti takip isteği yaz veya 'görevleri listele' komutunu kullan.";
}
