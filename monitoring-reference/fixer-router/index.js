// Sanitized Product V0.5 source reference. See the R1 FIXER audit before reuse.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

function asNonEmptyString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function asText(value) {
  if (typeof value === "string") {
    return value;
  }

  if (value === null || value === undefined) {
    return "";
  }

  return String(value);
}

function normalizeTurkishAscii(value) {
  return asText(value)
    .normalize("NFD")
    .toLocaleLowerCase("tr-TR")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0131/g, "i") // Turkish dotless i
    .replace(/\u0130/g, "i") // Turkish dotted I
    .replace(/\u00f6/g, "o") // ö
    .replace(/\u015f/g, "s") // ş
    .replace(/\u00fc/g, "u") // ü
    .replace(/\u00e7/g, "c") // ç
    .replace(/\u011f/g, "g") // ğ
    .replace(/[^a-z0-9:_./\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolvePluginConfig(api) {
  const config = api?.pluginConfig;

  if (!config || typeof config !== "object") {
    return null;
  }

  const workspaceDir = asNonEmptyString(config.workspaceDir);
  const telegramAccountId = asNonEmptyString(config.telegramAccountId);
  const timezone = asNonEmptyString(config.timezone);

  if (!workspaceDir || !telegramAccountId || !timezone) {
    return null;
  }

  return {
    workspaceDir,
    telegramAccountId,
    timezone,
  };
}

function buildRoutedEvent(event, ctx) {
  return {
    ...event,
    channel: event?.channel || event?.provider || event?.surface || ctx?.channel || ctx?.channelId || "",
    accountId: event?.accountId || ctx?.accountId || "",
    isGroup: event?.isGroup === true,
    bodyForAgent:
      event?.bodyForAgent ||
      event?.body ||
      event?.text ||
      event?.content ||
      event?.message ||
      event?.transcript ||
      "",
  };
}

function isFixerInbound(event, config) {
  return (
    event?.channel === "telegram" &&
    event?.accountId === config.telegramAccountId &&
    event?.isGroup === false
  );
}

const FLIGHT_KEYWORDS_TR = ["ucus", "ucak", "bilet", "flight"];
const PRICE_TRACKING_KEYWORDS_TR = ["fiyat", "price", "takip", "tracking", "check"];

const BROWSER_HELPER_KEYWORDS_TR = [
    "browser helper",
    "browser test",
    "helper test",
    "browseri test", // "browser'i test" and "browseri test" are covered by this after normalization
    "tarayici test",
    "tarayici helper",
    "ekran goruntusu test",
    "screenshot test",
];

const APPROVAL_PHRASES = [
    "onayliyorum",
    "onay veriyorum",
    "aktif goreve cevir",
    "goreve cevir",
    "bu taslagi onayliyorum",
];

function parseFixerFlightPriceIntent(normalizedText) {
  if (!normalizedText) {
    return false;
  }

  const hasFlightKeyword = FLIGHT_KEYWORDS_TR.some(keyword => normalizedText.includes(keyword));
  const hasPriceTrackingKeyword = PRICE_TRACKING_KEYWORDS_TR.some(keyword => normalizedText.includes(keyword));

  return hasFlightKeyword && hasPriceTrackingKeyword;
}



function parseFixerBrowserHelperIntent(normalizedText) {
    if (!normalizedText) {
        return false;
    }

    return BROWSER_HELPER_KEYWORDS_TR.some(keyword => normalizedText.includes(keyword));
}

function parseApprovalIntent(normalizedText) {
    if (!normalizedText) {
        return false;
    }
    return APPROVAL_PHRASES.some(phrase => normalizedText.includes(phrase));
}

const TASK_LIST_PHRASES = [
    "aktif gorevleri listele",
    "gorevleri listele",
    "kayitli gorevleri listele",
    "aktif tasklari listele",
];

function parseTaskListIntent(normalizedText) {
    if (!normalizedText) {
        return false;
    }
    return TASK_LIST_PHRASES.some(phrase => normalizedText.includes(phrase));
}

async function renderTaskListResponse(api, workspaceDir) {
    const data = await readActiveTasks(api, workspaceDir);
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];

    if (tasks.length === 0) {
        return `Kayitli aktif gorev bulunamadi.\n\nSonraki guvenli adim: Bir gorevi calistirmak, duzenlemek veya silmek icin gorev ID ile acik onay vermelisin.`;
    }

    const lines = [`Kayitli gorevler (${tasks.length}):\n`];

    tasks.forEach((t, i) => {
        const cronStr = t.cron_enabled ? "acik" : "kapali";
        const origin = t?.route?.origin || "";
        const destination = t?.route?.destination || "";
        const routeStr = (origin && destination)
            ? `${origin} -> ${destination}`
            : (origin || destination || "belirtilmedi");
        const datesRaw = t?.dates?.raw || "";
        const datesType = t?.dates?.one_way_or_return || "";
        const source = t?.preferences?.source_site
            || t?.preferences?.source
            || (t?.preferences?.preferred_sources?.[0])
            || "belirtilmedi";
        const freq = t?.monitoring?.check_frequency || "belirtilmedi";

        lines.push(`${i + 1}. Gorev`);
        lines.push(`   ID: ${t.id || "?"}`);
        lines.push(`   Tip: ${t.task_type || "?"}`);
        lines.push(`   Durum: ${t.status || "?"}`);
        lines.push(`   Calisma modu: ${t.schedule_mode || "?"}`);
        lines.push(`   Cron: ${cronStr}`);
        lines.push(`   Rota: ${routeStr}`);
        if (datesRaw) { lines.push(`   Tarih: ${datesRaw}`); }
        if (datesType) { lines.push(`   Gidis/donus: ${datesType}`); }
        lines.push(`   Kaynak: ${source}`);
        lines.push(`   Kontrol sikligi: ${freq}`);
        lines.push("");
    });

    lines.push("Sonraki guvenli adim: Bir gorevi calistirmak, duzenlemek veya silmek icin gorev ID ile acik onay vermelisin.");

    return lines.join("\n");
}

function parseTaskDetailIntent(normalizedText) {
    if (!normalizedText) return { matched: false };
    for (const kw of ["gorev detayi", "gorev bilgisi", "gorev detay"]) {
        const idx = normalizedText.indexOf(kw);
        if (idx !== -1) {
            const after = normalizedText.slice(idx + kw.length).trim();
            const m = after.match(/^([a-z0-9_.\-:]+)/);
            return { matched: true, id: m ? m[1] : "" };
        }
    }
    const detayMatch = normalizedText.match(/(?:^|\s)detay(?:\s+([a-z0-9_.\-:]+))?(?:\s|$)/);
    if (detayMatch) {
        return { matched: true, id: detayMatch[1] || "" };
    }
    return { matched: false };
}

function parseTaskDryRunIntent(normalizedText) {
    if (!normalizedText) return { matched: false };
    for (const kw of ["gorev dry-run", "gorev dryrun", "gorev test", "dry-run", "dryrun"]) {
        const idx = normalizedText.indexOf(kw);
        if (idx !== -1) {
            const after = normalizedText.slice(idx + kw.length).trim();
            const m = after.match(/^([a-z0-9_.\-:]+)/);
            return { matched: true, id: m ? m[1] : "" };
        }
    }
    return { matched: false };
}

function findTaskByIdOrPrefix(tasks, idInput) {
    if (!idInput) return { error: "missing_id" };
    const inputLower = idInput.toLowerCase();
    const exact = tasks.find(t => (t.id || "").toLowerCase() === inputLower);
    if (exact) return { task: exact };
    if (inputLower.length >= 8) {
        const matches = tasks.filter(t => (t.id || "").toLowerCase().startsWith(inputLower));
        if (matches.length === 1) return { task: matches[0] };
        if (matches.length > 1) return { error: "multiple_matches" };
    }
    return { error: "not_found" };
}

function renderTaskDetailResponse(task) {
    const cronStr = task.cron_enabled ? "acik" : "kapali";
    const origin = task?.route?.origin || "";
    const destination = task?.route?.destination || "";
    const routeStr = (origin && destination)
        ? `${origin} -> ${destination}`
        : (origin || destination || "belirtilmedi");
    const source = task?.preferences?.source_site
        || task?.preferences?.source
        || (task?.preferences?.preferred_sources?.[0])
        || "belirtilmedi";
    const maxPrice = task?.preferences?.max_price != null
        ? `${task.preferences.max_price} ${task?.preferences?.currency || ""}`.trim()
        : "belirtilmedi";
    const adults = task?.passengers?.adults != null ? String(task.passengers.adults) : "belirtilmedi";
    const scheduledStr = task?.monitoring?.scheduled ? "evet" : "hayir";
    const nextCheck = task?.monitoring?.next_check_at || "belirtilmedi";

    const lines = [
        "Gorev Detayi:",
        "",
        `ID: ${task.id || "?"}`,
        `Tip: ${task.task_type || "?"}`,
        `Durum: ${task.status || "?"}`,
        `Calisma modu: ${task.schedule_mode || "?"}`,
        `Cron: ${cronStr}`,
        `Rota: ${routeStr}`,
        `Tarih: ${task?.dates?.raw || "belirtilmedi"}`,
        `Gidis/donus: ${task?.dates?.one_way_or_return || "belirtilmedi"}`,
        `Yetiskin: ${adults}`,
        `Kabin: ${task?.preferences?.cabin_class || "belirtilmedi"}`,
        `Maksimum fiyat: ${maxPrice}`,
        `Kaynak: ${source}`,
        `Kontrol sikligi: ${task?.monitoring?.check_frequency || "belirtilmedi"}`,
        `Zamanlanmis: ${scheduledStr}`,
        `Sonraki kontrol: ${nextCheck}`,
        "",
        "Sonraki guvenli adim: Bu gorev icin dry-run ozeti almak istersen 'gorev dry-run <ID>' yaz.",
    ];

    return lines.join("\n");
}

function renderTaskDryRunResponse(task) {
    const origin = task?.route?.origin || "belirtilmedi";
    const destination = task?.route?.destination || "belirtilmedi";
    const source = task?.preferences?.source_site
        || task?.preferences?.source
        || (task?.preferences?.preferred_sources?.[0])
        || "belirtilmedi";
    const maxPrice = task?.preferences?.max_price != null
        ? `${task.preferences.max_price} ${task?.preferences?.currency || ""}`.trim()
        : "belirtilmedi";

    const lines = [
        "Gorev Dry-Run Ozeti (planlama - hicbir islem yapilmadi):",
        "",
        `ID: ${task.id || "?"}`,
        `Tip: ${task.task_type || "?"}`,
        `Durum: ${task.status || "?"}`,
        `Calisma modu: ${task.schedule_mode || "manual_only"}`,
        "Cron: kapali",
        "",
        "Bu gorev calistirilsaydi ne yapilirdi:",
    ];

    if (task.task_type === "flight_price_check") {
        lines.push(`- Rota kontrol edilecekti: ${origin} -> ${destination}`);
        lines.push(`- Tarih aralik: ${task?.dates?.raw || "belirtilmedi"}`);
        lines.push(`- Gidis/donus: ${task?.dates?.one_way_or_return || "belirtilmedi"}`);
        lines.push(`- Kaynak/site: ${source}`);
        lines.push(`- Maksimum fiyat: ${maxPrice}`);
        lines.push(`- Kontrol sikligi: ${task?.monitoring?.check_frequency || "belirtilmedi"}`);
    } else {
        lines.push(`- Gorev tipi ${task.task_type || "bilinmiyor"} icin ayrintili plan tanimlanmadi.`);
    }

    lines.push(
        "",
        "Sinirlar (bu dry-run sirasinda da gecerli):",
        "- Browser calistirilmadi",
        "- Exec calistirilmadi",
        "- Web_search/web_fetch calistirilmadi",
        "- Cron tetiklenmedi",
        "- Giris/odeme/rezervasyon/form gonderimi yasak",
        "",
        "Bu yalnizca bir plan/onizlemedir. Hicbir gercek islem yapilmadi.",
        "",
        "Sonraki guvenli adim: Gercek read-only browser kontrolu icin tek gorev ID, hedef URL ve acik izin gerekir.",
    );

    return lines.join("\n");
}


// New constants for flight detail parsing
const ROUTE_CONNECTORS_REGEX = "(?:->|dan|den|tan|ten|to|ya|ye|a|e)"; // Normalized Turkish equivalents
const MONTH_NAMES_TR_REGEX_INNER = "ocak|subat|mart|nisan|mayis|haziran|temmuz|agustos|eylul|ekim|kasim|aralik";

function parseFlightDetails(normalizedText) {
    const details = {
        kalkis: "belirtilmedi",
        varis: "belirtilmedi",
        tarih: "belirtilmedi",
        yolcu: "belirtilmedi",
        kabin: "belirtilmedi",
        maksimum_fiyat: "belirtilmedi",
        kaynak_site: "belirtilmedi",
        kontrol_sikligi: "belirtilmedi",
        gidis_donus: "belirtilmedi", // New field for one_way_or_return
    };

    // Route parsing: "Istanbul -> Barcelona", "Istanbul'dan Barcelona'ya", "Istanbuldan Barcelonaya", "Istanbul to Barcelona"
    const routeMatch = normalizedText.match(new RegExp(`(?<from>\\w+)(?: ${ROUTE_CONNECTORS_REGEX} )(?<to>\\w+)`, 'i'));
    if (routeMatch?.groups?.from && routeMatch?.groups?.to) {
        details.kalkis = routeMatch.groups.from;
        details.varis = routeMatch.groups.to;
    } else {
        // If route is not found, return null to fall back to missing info response
        return null;
    }

    // Check for gidis-donus / tek yon
    if (normalizedText.includes("gidis-donus") || normalizedText.includes("gidis donus") || normalizedText.includes("round trip") || normalizedText.includes("return flight")) {
        details.gidis_donus = "gidis-donus";
    } else if (normalizedText.includes("tek yon") || normalizedText.includes("one way")) {
        details.gidis_donus = "tek-yon";
    }

    // Date parsing (e.g., "10-17 Eylul 2026", "Eylul 2026", "15 Eylul 2026", "Eylul 2026 civari")
    const dateRangeMatch = normalizedText.match(new RegExp(`(?<day1>\\d{1,2})\\s*-\\s*(?<day2>\\d{1,2})\\s+(?<month>${MONTH_NAMES_TR_REGEX_INNER})\\s*(?<year>\\d{4})`, 'i'));
    if (dateRangeMatch) {
        details.tarih = `${dateRangeMatch.groups.day1}-${dateRangeMatch.groups.day2} ${dateRangeMatch.groups.month} ${dateRangeMatch.groups.year}`;
    } else {
        const dateMatch = normalizedText.match(new RegExp(`(?:(\\d{1,2})\\s+)?(?:${MONTH_NAMES_TR_REGEX_INNER})\\s*(\\d{4})(?:\\s*civari)?`, 'i'));
        if (dateMatch) {
            details.tarih = normalizedText.substring(dateMatch.index, dateMatch.index + dateMatch[0].length).trim();
        }
    }

    // Passenger parsing (e.g., "1 kisi", "1 yetiskin", "tek kisiyim")
    const passengerMatch = normalizedText.match(/(\d+)\s*(kisi|yetiskin)|(tek)\s*(kisiyim)/);
    if (passengerMatch) {
        if (passengerMatch[1]) {
            details.yolcu = `${passengerMatch[1]} ${passengerMatch[2] || 'kisi'}`;
        } else if (passengerMatch[3]) {
            details.yolcu = "1 yetiskin";
        }
    }

    // Max price parsing (e.g., "6000 tl", "max 6000")
    const priceMatch = normalizedText.match(/(?:maksimum|max)\s*(\d+)\s*(tl)?/);
    if (priceMatch) {
        details.maksimum_fiyat = `${priceMatch[1]} TL`;
    }

    // Cabin parsing (e.g., "ekonomi")
    if (normalizedText.includes("ekonomi")) {
        details.kabin = "ekonomi";
    }

    // Frequency parsing (e.g., "haftalik", "gunluk", "her gun", "her hafta")
    const frequencyMatch = normalizedText.match(/(haftalik|gunluk|her gun|her hafta)/);
    if (frequencyMatch) {
        details.kontrol_sikligi = frequencyMatch[1];
    }

    // Source/site parsing (e.g., "Pegasus", "FlyPGS", "Skyscanner", "Google Flights")
    const sourceMatch = normalizedText.match(/(pegasus|flypgs|skyscanner|google flights)/);
    if (sourceMatch) {
        details.kaynak_site = sourceMatch[1];
    }

    return details;
}

const STATIC_INTAKE_RESPONSE_TEXT = `Ucus fiyat takibi istegini aldim.

Durum: bilgi eksik
Giris gerekli mi: Hayir
Islem seviyesi: read_only

Eksik bilgiler:
- Kalkis
- Varis
- Tarih
- Kisi sayisi
- Maksimum fiyat
- Kaynak/site
- Kontrol sikligi

Sonraki guvenli adim:
Eksik bilgileri tamamla; onay olmadan tool calistirmam.`;

const STATIC_BROWSER_HELPER_RESPONSE_TEXT = `Browser helper testi icin hedef URL ve izin seviyesini belirtmelisin.

Ornek:
Sadece https://example.invalid icin read-only screenshot test yap.

Not:
Onay olmadan browser, exec, dosya yazma veya rapor guncelleme calistirmam.`;

const STATIC_FLIGHT_DRAFT_SUMMARY_TEXT = (details) => {
    const missingFields = [];

    if (details.tarih === "belirtilmedi") {
        missingFields.push("- Tarih");
    } else if (details.tarih.includes("civari")) {
        missingFields.push("- Net gidis/donus tarihi veya tarih araligi");
    }

    if (details.yolcu === "belirtilmedi") {
        missingFields.push("- Kisi sayisi");
    }

    if (details.maksimum_fiyat === "belirtilmedi") {
        missingFields.push("- Maksimum fiyat");
    }

    if (details.kaynak_site === "belirtilmedi") {
        missingFields.push("- Kaynak/site");
    }

    if (details.kontrol_sikligi === "belirtilmedi") {
        missingFields.push("- Kontrol sikligi");
    }

    const missingFieldsList = missingFields.length > 0 ? missingFields.join("\n") : "- Yok";

    const nextSafeStepText = missingFields.length > 0
        ? "Eksik bilgileri tamamla. Onay olmadan active_tasks yazmam, browser/exec/tool calistirmam."
        : "Bu taslagi aktif goreve cevirmemi istiyorsan onay ver. Onay olmadan active_tasks yazmam, browser/exec/tool calistirmam.";

    return `Ucus fiyat takibi taslagi olusturdum.

Durum: onay bekliyor
Giris gerekli mi: Hayir
Islem seviyesi: read_only

Taslak:
- Kalkis: ${details.kalkis}
- Varis: ${details.varis}
- Tarih: ${details.tarih}
- Yolcu: ${details.yolcu}
- Kabin: ${details.kabin}
- Maksimum fiyat: ${details.maksimum_fiyat}
- Kaynak/site: ${details.kaynak_site}
- Kontrol sikligi: ${details.kontrol_sikligi}

Eksik bilgiler:
${missingFieldsList}

Sonraki guvenli adim:
${nextSafeStepText}`;
};

async function writeJsonAtomically(filePath, data) {
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    const jsonString = JSON.stringify(data, null, 2);
    await fs.mkdir(path.dirname(filePath), { recursive: true }); // Ensure directory exists
    await fs.writeFile(tempPath, jsonString, "utf8");
    await fs.rename(tempPath, filePath);
}

const DEFAULT_ACTIVE_TASKS_STRUCTURE = {
    "version": "fixer-task-registry-v0.1",
    "timezone": "Europe/Istanbul",
    "updated_at": "",
    "notes": "Active task registry for Fixer. This file is only a registry; it does not schedule cron or run automation by itself. Fixer is site-agnostic. Tasks are added only when the user explicitly asks for a concrete target.",
    "tasks": []
};

async function readActiveTasks(api, workspaceDir) {
    const ACTIVE_TASKS_PATH = path.join(workspaceDir, "tasks", "active_tasks.json");
    try {
        const fileContent = await fs.readFile(ACTIVE_TASKS_PATH, "utf8");
        return JSON.parse(fileContent);
    } catch (error) {
        if (error?.code === "ENOENT") {
            api.logger?.info?.("active_tasks.json not found, initializing with default structure.");
            return DEFAULT_ACTIVE_TASKS_STRUCTURE;
        } else {
            api.logger?.error?.(`Error reading active_tasks.json: ${error?.message}`);
            throw new Error("Gorevler okunurken hata olustu.");
        }
    }
}

function isEquivalentTask(candidateTask, existingTask) {
    if (candidateTask.task_type !== "flight_price_check" || existingTask.task_type !== "flight_price_check") {
        return false;
    }

    // Status check
    if (existingTask.status === "cancelled" || existingTask.status === "archived") {
        return false;
    }

    // Route check
    if (candidateTask.route.origin.toLowerCase() !== existingTask.route.origin.toLowerCase() ||
        candidateTask.route.destination.toLowerCase() !== existingTask.route.destination.toLowerCase()) {
        return false;
    }

    // Dates check
    if (candidateTask.dates.raw.toLowerCase() !== existingTask.dates.raw.toLowerCase() ||
        candidateTask.dates.one_way_or_return.toLowerCase() !== existingTask.dates.one_way_or_return.toLowerCase()) {
        return false;
    }

    // Source/site check
    const candidateSource = candidateTask.preferences.preferred_sources[0] ? candidateTask.preferences.preferred_sources[0].toLowerCase() : "";
    const existingSource = existingTask.preferences.preferred_sources[0] ? existingTask.preferences.preferred_sources[0].toLowerCase() : "";
    if (candidateSource !== existingSource) {
        return false;
    }

    // Check frequency
    if (candidateTask.monitoring.check_frequency.toLowerCase() !== existingTask.monitoring.check_frequency.toLowerCase()) {
        return false;
    }

    // Max price check - considering it as a duplicate criteria now
    const candidateMaxPrice = candidateTask.preferences.max_price || 0;
    const existingMaxPrice = existingTask.preferences.max_price || 0;
    if (candidateMaxPrice !== existingMaxPrice) {
        return false;
    }
    
    // Cabin class check
    const candidateCabin = candidateTask.preferences.cabin_class.toLowerCase();
    const existingCabin = existingTask.preferences.cabin_class.toLowerCase();
    if (candidateCabin !== existingCabin) {
        return false;
    }

    return true;
}

async function writeActiveTasks(api, task, workspaceDir) {
    const ACTIVE_TASKS_PATH = path.join(workspaceDir, "tasks", "active_tasks.json");
    const BACKUP_DIR = path.join(workspaceDir, "tasks", "backups");
    const nowIso = new Date().toISOString();

    let activeTasks = await readActiveTasks(api, workspaceDir);

    // Ensure tasks is an array
    if (!Array.isArray(activeTasks.tasks)) {
        activeTasks.tasks = [];
    }

    // Create backup
    try {
        await fs.mkdir(BACKUP_DIR, { recursive: true });
        const backupFileName = `fixer-router-active-tasks-${nowIso.replace(/[:.]/g, "-")}.json.bak`;
        await fs.copyFile(ACTIVE_TASKS_PATH, path.join(BACKUP_DIR, backupFileName));
        api.logger?.info?.(`Backed up active_tasks.json to ${path.join(BACKUP_DIR, backupFileName)}`);
    } catch (error) {
        api.logger?.warn?.(`Could not create backup of active_tasks.json: ${error?.message}`);
        // Continue without backup if it fails
    }

    activeTasks.tasks.push(task);
    activeTasks.updated_at = nowIso;

    try {
        await writeJsonAtomically(ACTIVE_TASKS_PATH, activeTasks);
        api.logger?.info?.("active_tasks.json updated successfully.");
    } catch (error) {
        api.logger?.error?.(`Error writing active_tasks.json: ${error?.message}`);
        throw new Error("Gorevler yazilirken hata olustu.");
    }
}


function buildTaskRecord(details) {
    const now = new Date().toISOString();
    const taskId = `fixer-flight-price-${now.replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;

    const task = {
        id: taskId,
        created_at: now,
        updated_at: now,
        task_type: "flight_price_check",
        status: "approved_manual_only",
        schedule_mode: "manual_only",
        cron_enabled: false,
        login_required: false,
        interaction_level: "read_only",
        risk_level: "low_until_interaction",
        route: {
            origin: details.kalkis !== "belirtilmedi" ? details.kalkis : "",
            destination: details.varis !== "belirtilmedi" ? details.varis : "",
        },
        dates: {
            raw: details.tarih !== "belirtilmedi" ? details.tarih : "",
            one_way_or_return: details.gidis_donus,
        },
        passengers: {
            adults: details.yolcu.includes("yetiskin") || details.yolcu.includes("kisi") ? parseInt(details.yolcu.split(" ")[0], 10) : 1, // Default to 1 adult
            children: 0,
            infants: 0,
        },
        preferences: {
            cabin_class: details.kabin !== "belirtilmedi" ? details.kabin : "ekonomi",
            baggage_preference: "",
            currency: "TL", // Assuming TL as default based on price parsing
            max_price: details.maksimum_fiyat !== "belirtilmedi" ? parseInt(details.maksimum_fiyat.replace(" TL", ""), 10) : null,
            preferred_sources: details.kaynak_site !== "belirtilmedi" ? [details.kaynak_site] : [],
        },
        monitoring: {
            check_frequency: details.kontrol_sikligi !== "belirtilmedi" ? details.kontrol_sikligi : "",
            alert_condition: "",
            scheduled: false,
            next_check_at: null,
        },
        safety: {
            allowed_actions: ["read_only_page_open", "screenshot", "diagnostic_report"],
            forbidden_actions: ["login", "captcha_bypass", "2fa_bypass", "anti_bot_bypass", "payment", "booking", "form_submit", "purchase"],
            requires_user_approval_before: [
                "allowlist_expansion",
                "search_filter_interaction",
                "new_source_use",
                "scheduled_monitoring",
                "external_action",
            ],
        },
        evidence: {
            screenshot_required: true,
            report_required: true,
            fields_to_report: [
                "source",
                "status",
                "currentUrl",
                "title",
                "price_candidates",
                "currency",
                "screenshotPath",
                "anomalyFlags",
            ],
        },
        notes: "Created by fixer-router after explicit the user approval. No browser, cron, exec, web_search, or web_fetch has run.",
    };

    return task;
}


// ---- Natural language monitoring intake helpers ----

function extractMonitoringSource(normalizedText) {
    if (normalizedText.includes("skyscanner")) return "skyscanner";
    if (normalizedText.includes("pegasus") || normalizedText.includes("flypgs")) return "pegasus/flypgs";
    if (normalizedText.includes("thy") || normalizedText.includes("turk hava")) return "thy";
    if (normalizedText.includes("google flights") || normalizedText.includes("google flight")) return "google flights";
    return "";
}

const NM_MONTH_MAP = {
    ocak: "Ocak", subat: "Subat", mart: "Mart", nisan: "Nisan",
    mayis: "Mayis", haziran: "Haziran", temmuz: "Temmuz",
    agustos: "Agustos", eylul: "Eylul", ekim: "Ekim",
    kasim: "Kasim", aralik: "Aralik",
};
const NM_MONTHS = Object.keys(NM_MONTH_MAP).join("|");

const NM_CITY_STOP_WORDS = new Set([
    "ucak", "ucus", "ucaga", "ucakla", "bilet", "bileti", "biletini",
    "biletleri", "biletlerini", "fiyat", "fiyati", "fiyatlari",
    "takip", "kontrol", "izle",
    "skyscanner", "pegasus", "flypgs", "thy", "google",
    "arasi", "arasinda", "icin", "sitesinde", "sitesine", "sitede",
    "gunde", "haftada", "kere", "kez", "defa",
    "haber", "bildir", "varis", "kalkis",
]);

function extractRouteCities(normalizedText) {
    // Pattern 1: explicit arrow
    const arrowMatch = normalizedText.match(/([a-z]{3,})\s*->\s*([a-z]{3,})/);
    if (arrowMatch) return { origin: arrowMatch[1], destination: arrowMatch[2] };

    // Pattern 2: "X dan/den Y" (Turkish ablative, space-separated after normalization of apostrophes)
    const danMatch = normalizedText.match(/\b([a-z]{4,})\s+(?:dan|den|tan|ten)\s+([a-z]{4,})\b/);
    if (danMatch) {
        const c1 = danMatch[1], c2 = danMatch[2];
        if (!NM_CITY_STOP_WORDS.has(c1) && !NM_CITY_STOP_WORDS.has(c2) &&
            !NM_MONTH_MAP[c1] && !NM_MONTH_MAP[c2]) {
            return { origin: c1, destination: c2 };
        }
    }

    // Pattern 3: two adjacent alphabetic words near a flight context word
    const words = normalizedText.split(/\s+/);
    for (let i = 0; i + 1 < words.length; i++) {
        const w1 = words[i], w2 = words[i + 1];
        if (
            w1.length >= 4 && w2.length >= 4 &&
            /^[a-z]+$/.test(w1) && /^[a-z]+$/.test(w2) &&
            !NM_CITY_STOP_WORDS.has(w1) && !NM_CITY_STOP_WORDS.has(w2) &&
            !NM_MONTH_MAP[w1] && !NM_MONTH_MAP[w2]
        ) {
            const ctx = words.slice(Math.max(0, i - 1), i + 4).join(" ");
            if (ctx.includes("arasi") || ctx.includes("ucak") || ctx.includes("bilet")) {
                return { origin: w1, destination: w2 };
            }
        }
    }

    return { origin: "", destination: "" };
}

function extractDateWindow(normalizedText) {
    // "2026 eylul-kasim"
    const p1 = new RegExp(`(\\d{4})\\s+(${NM_MONTHS})-(${NM_MONTHS})`);
    const m1 = normalizedText.match(p1);
    if (m1) return `${NM_MONTH_MAP[m1[2]]}-${NM_MONTH_MAP[m1[3]]} ${m1[1]}`;

    // "eylul-kasim 2026"
    const p2 = new RegExp(`(${NM_MONTHS})-(${NM_MONTHS})\\s*(\\d{4})`);
    const m2 = normalizedText.match(p2);
    if (m2) return `${NM_MONTH_MAP[m2[1]]}-${NM_MONTH_MAP[m2[2]]} ${m2[3]}`;

    // "2026 eylul ile kasim"
    const p3 = new RegExp(`(\\d{4})\\s+(${NM_MONTHS})\\s+(?:ile|ve)\\s+(${NM_MONTHS})`);
    const m3 = normalizedText.match(p3);
    if (m3) return `${NM_MONTH_MAP[m3[2]]}-${NM_MONTH_MAP[m3[3]]} ${m3[1]}`;

    // "eylul ile kasim 2026" or "eylul kasim 2026"
    const p4 = new RegExp(`(${NM_MONTHS})\\s+(?:ile\\s+|ve\\s+)?(${NM_MONTHS})\\s*(\\d{4})`);
    const m4 = normalizedText.match(p4);
    if (m4) return `${NM_MONTH_MAP[m4[1]]}-${NM_MONTH_MAP[m4[2]]} ${m4[3]}`;

    // "10-17 eylul 2026"
    const p5 = new RegExp(`(\\d{1,2})-(\\d{1,2})\\s+(${NM_MONTHS})\\s*(\\d{4})?`);
    const m5 = normalizedText.match(p5);
    if (m5) {
        const yr = m5[4] ? ` ${m5[4]}` : "";
        return `${m5[1]}-${m5[2]} ${NM_MONTH_MAP[m5[3]]}${yr}`;
    }

    // "eylul 2026"
    const p6 = new RegExp(`(${NM_MONTHS})\\s*(\\d{4})`);
    const m6 = normalizedText.match(p6);
    if (m6) return `${NM_MONTH_MAP[m6[1]]} ${m6[2]}`;

    return "";
}

function extractMonitoringFrequency(normalizedText) {
    const gundeN = normalizedText.match(/gunde\s+(\d+)\s*(?:kere|kez|defa)?/);
    if (gundeN) return `gunde ${gundeN[1]} kere`;
    const haftadaN = normalizedText.match(/haftada\s+(\d+)\s*(?:kere|kez|defa)?/);
    if (haftadaN) return `haftada ${haftadaN[1]} kere`;
    if (normalizedText.includes("her gun") || normalizedText.includes("gunluk")) return "gunluk";
    if (normalizedText.includes("haftalik") || normalizedText.includes("her hafta")) return "haftalik";
    return "";
}

function extractAlertCondition(normalizedText) {
    if (normalizedText.includes("fiyat duserse") || normalizedText.includes("fiyatlar duserse")) return "fiyat duserse haber ver";
    if (normalizedText.includes("ucuzlarsa") || normalizedText.includes("ucuz olursa")) return "ucuzlarsa haber ver";
    if (normalizedText.includes("haber ver") || normalizedText.includes("bildir")) return "kosul saglaninca haber ver";
    const maxP = normalizedText.match(/(?:maksimum|max)\s*(\d+)\s*(?:tl)?/);
    if (maxP) return `maksimum ${maxP[1]} tl altina duserse`;
    return "";
}

function parseNaturalMonitoringIntent(normalizedText) {
    if (!normalizedText) return { matched: false };

    // Skip explicit admin/debug commands and old approval phrases (let existing handlers manage)
    const ADMIN_GUARD = [
        "gorevleri listele", "aktif gorevleri",
        "gorev detay", "gorev bilgisi", "gorev dry-run", "gorev dryrun", "gorev test",
        "gorev browser-plan", "gorev browser plan",
        "browser-plan", "browser plan", "browser planla", "browser kontrol planla",
        "aktif goreve cevir", "goreve cevir", "bu taslagi onayliyorum",
    ];
    if (ADMIN_GUARD.some(g => normalizedText.includes(g))) return { matched: false };

    // Require flight keyword
    if (!["ucus", "ucak", "bilet", "flight"].some(k => normalizedText.includes(k))) return { matched: false };

    // Require monitoring/tracking signal
    const MON_SIGNALS = [
        "takip et", "kontrol et", "kontrol yap", "izle",
        "gunde", "haftada", "her gun", "her hafta", "haftalik", "gunluk",
        "duserse", "haber ver", "ucuzlarsa", "bildir", "takip",
    ];
    if (!MON_SIGNALS.some(s => normalizedText.includes(s))) return { matched: false };

    const source = extractMonitoringSource(normalizedText);
    const { origin, destination } = extractRouteCities(normalizedText);
    const dateWindow = extractDateWindow(normalizedText);
    const frequency = extractMonitoringFrequency(normalizedText);
    const alertCondition = extractAlertCondition(normalizedText);
    const maxPriceMatch = normalizedText.match(/(?:maksimum|max)\s*(\d+)\s*(?:tl)?/);
    const maxPrice = maxPriceMatch ? `${maxPriceMatch[1]} TL` : "";

    return { matched: true, source, origin, destination, dateWindow, frequency, alertCondition, maxPrice };
}

function renderNaturalMonitoringDraft(data) {
    const missingFields = [];
    if (!data.origin) missingFields.push("- Kalkis sehri");
    if (!data.destination) missingFields.push("- Varis sehri");
    if (!data.dateWindow) missingFields.push("- Tarih araligi (ornek: Eylul-Kasim 2026)");
    if (!data.frequency) missingFields.push("- Kontrol sikligi (ornek: gunde 3 kere, haftalik)");
    if (!data.alertCondition) missingFields.push("- Bildirim kosulu (ornek: fiyat duserse haber ver)");
    if (!data.source) missingFields.push("- Site/kaynak (ornek: skyscanner, pegasus)");

    if (missingFields.length > 0) {
        const understood = [];
        if (data.origin) understood.push(`Kalkis: ${data.origin}`);
        if (data.destination) understood.push(`Varis: ${data.destination}`);
        if (data.dateWindow) understood.push(`Tarih araligi: ${data.dateWindow}`);
        if (data.frequency) understood.push(`Kontrol sikligi: ${data.frequency}`);
        if (data.alertCondition) understood.push(`Bildirim kosulu: ${data.alertCondition}`);
        if (data.source) understood.push(`Site/kaynak: ${data.source}`);

        const lines = [
            "Ucak bileti takip istegini aldim.",
            "",
            "Bilgi eksik:",
            ...missingFields,
        ];
        if (understood.length > 0) {
            lines.push("", "Anlasildi:");
            lines.push(...understood.map(u => `- ${u}`));
        }
        lines.push(
            "",
            "Sonraki guvenli adim: Eksik bilgileri tamamla; onay olmadan browser, cron veya dosya yazma calistirmam.",
        );
        return lines.join("\n");
    }

    const lines = [
        "Takip taslagi hazir.",
        "",
        `Site/kaynak: ${data.source}`,
        `Rota: ${data.origin} -> ${data.destination}`,
        `Tarih araligi: ${data.dateWindow}`,
        `Kontrol sikligi: ${data.frequency}`,
        `Bildirim kosulu: ${data.alertCondition}`,
    ];
    if (data.maxPrice) lines.push(`Maksimum fiyat: ${data.maxPrice}`);
    lines.push(
        "Giris gerekli mi: Hayir",
        "Islem seviyesi: read_only",
        "Durum: taslak/onay bekliyor",
        "",
        "Browser calistirilmadi. Exec calistirilmadi. Cron tetiklenmedi. Dosya yazilmadi.",
        "",
        "Sonraki guvenli adim: Bu takibi kayitli goreve cevirmemi istiyorsan ayni istegi 'takibi onayliyorum' ifadesiyle tekrar yaz. Onay olmadan browser, cron veya dosya yazma calistirmam.",
    );
    return lines.join("\n");
}

// ---- Natural language monitoring approval helpers ----

const NATURAL_MONITORING_APPROVAL_PHRASES = [
    "takibi onayliyorum",
    "takibi kaydet",
    "takibi aktif goreve cevir",
];

function hasNaturalMonitoringApproval(normalizedText) {
    if (!normalizedText) return false;
    return NATURAL_MONITORING_APPROVAL_PHRASES.some(p => normalizedText.includes(p));
}

function buildTaskFromNaturalMonitoring(data) {
    const now = new Date().toISOString();
    const taskId = `fixer-flight-price-${now.replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
    const maxPriceRaw = data.maxPrice || "";
    const maxPriceNumMatch = maxPriceRaw.match(/(\d+)/);
    const maxPriceNum = maxPriceNumMatch ? parseInt(maxPriceNumMatch[1], 10) : null;
    const currency = maxPriceNum != null ? "TL" : "belirtilmedi";

    return {
        id: taskId,
        created_at: now,
        updated_at: now,
        task_type: "flight_price_check",
        status: "approved_manual_only",
        schedule_mode: "manual_only",
        cron_enabled: false,
        login_required: false,
        interaction_level: "read_only",
        risk_level: "low_until_interaction",
        route: {
            origin: data.origin,
            destination: data.destination,
        },
        dates: {
            raw: data.dateWindow,
            one_way_or_return: "belirtilmedi",
        },
        passengers: {
            adults: 1,
            children: 0,
            infants: 0,
        },
        preferences: {
            cabin_class: "belirtilmedi",
            baggage_preference: "",
            currency,
            max_price: maxPriceNum,
            preferred_sources: data.source ? [data.source] : [],
        },
        monitoring: {
            check_frequency: data.frequency,
            alert_condition: data.alertCondition || "",
            scheduled: false,
            next_check_at: null,
        },
        safety: {
            allowed_actions: ["read_only_page_open", "screenshot", "diagnostic_report"],
            forbidden_actions: ["login", "captcha_bypass", "2fa_bypass", "anti_bot_bypass", "payment", "booking", "form_submit", "purchase"],
            requires_user_approval_before: [
                "allowlist_expansion",
                "search_filter_interaction",
                "new_source_use",
                "scheduled_monitoring",
                "external_action",
            ],
        },
        evidence: {
            screenshot_required: true,
            report_required: true,
            fields_to_report: [
                "source",
                "status",
                "currentUrl",
                "title",
                "price_candidates",
                "currency",
                "screenshotPath",
                "anomalyFlags",
            ],
        },
        notes: "Created by fixer-router after natural language approval. No browser, cron, exec, web_search, or web_fetch has run.",
    };
}

function findDuplicateNaturalMonitoringTask(tasks, data) {
    if (!Array.isArray(tasks)) return null;
    const originLower = (data.origin || "").toLowerCase();
    const destLower = (data.destination || "").toLowerCase();
    const dateLower = (data.dateWindow || "").toLowerCase();
    const freqLower = (data.frequency || "").toLowerCase();
    const sourceLower = (data.source || "").toLowerCase();
    const alertLower = (data.alertCondition || "").toLowerCase();

    return tasks.find(t => {
        if (t.task_type !== "flight_price_check") return false;
        if (t.status === "cancelled" || t.status === "archived") return false;
        if ((t.route?.origin || "").toLowerCase() !== originLower) return false;
        if ((t.route?.destination || "").toLowerCase() !== destLower) return false;
        if ((t.dates?.raw || "").toLowerCase() !== dateLower) return false;
        const tSource = (t.preferences?.preferred_sources?.[0] || "").toLowerCase();
        if (tSource !== sourceLower) return false;
        if ((t.monitoring?.check_frequency || "").toLowerCase() !== freqLower) return false;
        if ((t.monitoring?.alert_condition || "").toLowerCase() !== alertLower) return false;
        return true;
    }) || null;
}

function renderNaturalMonitoringApprovalResponse(task, data) {
    const lines = [
        "Takip kayitli goreve cevrildi.",
        "",
        `Site/kaynak: ${data.source || "belirtilmedi"}`,
        `Rota: ${data.origin} -> ${data.destination}`,
        `Tarih araligi: ${data.dateWindow}`,
        `Kontrol sikligi: ${data.frequency}`,
        `Bildirim kosulu: ${data.alertCondition || "belirtilmedi"}`,
        "",
        "Durum: approved_manual_only",
        "Calisma modu: manual_only",
        "Cron: kapali",
        "Browser calistirilmadi. Exec calistirilmadi. Cron tetiklenmedi.",
        "",
        `Dahili Gorev ID: ${task.id}`,
        "",
        "Not: Gorev ID dahili kayit icin kullanilir. Normal kullanim icin ID girmen gerekmez.",
        "",
        "Sonraki guvenli adim: Gorev listesini gormek icin 'gorevleri listele' yazabilirsin. Gercek kontrol/browser/cron icin ayrica onay gerekir.",
    ];
    return lines.join("\n");
}

function renderNaturalMonitoringDuplicateResponse(existingTask) {
    const lines = [
        "Bu takip zaten kayitli.",
        "",
        `Gorev ID: ${existingTask.id || "?"}`,
        `Durum: ${existingTask.status || "?"}`,
        `Calisma modu: ${existingTask.schedule_mode || "?"}`,
        `Cron: ${existingTask.cron_enabled ? "acik" : "kapali"}`,
        "",
        "Yeni kayit olusturulmadi.",
        "",
        "Sonraki guvenli adim: Mevcut gorevi gormek icin 'gorev detay <ID>' yazabilirsin.",
    ];
    return lines.join("\n");
}

// ---- URL safety (browser plan) ----

function isUrlSafe(url) {
    if (!url) return false;
    const lower = url.toLowerCase();
    if (lower.startsWith("file:") || lower.startsWith("javascript:") || lower.startsWith("data:") || lower.startsWith("ftp:")) return false;
    return /^https?:\/\//.test(lower);
}

function parseBrowserPlanIntent(normalizedText) {
    if (!normalizedText) return { matched: false };

    const BROWSER_PLAN_TRIGGERS = [
        "browser kontrol planla",
        "browser planla",
        "browser-plan",
        "browser plan",
    ];

    let triggerEnd = -1;
    for (const trigger of BROWSER_PLAN_TRIGGERS) {
        const idx = normalizedText.indexOf(trigger);
        if (idx !== -1) {
            triggerEnd = idx + trigger.length;
            break;
        }
    }

    if (triggerEnd === -1) return { matched: false };

    const afterTrigger = normalizedText.slice(triggerEnd).trim();

    const urlMatch = afterTrigger.match(/([a-z][a-z0-9]*:\/\/[^\s]*)/);
    const url = urlMatch ? urlMatch[1] : "";

    let idRaw;
    if (url) {
        const urlIdx = afterTrigger.indexOf(url);
        idRaw = afterTrigger.slice(0, urlIdx).trim();
    } else {
        idRaw = afterTrigger;
    }

    const idMatch = idRaw.match(/^([a-z0-9_.\-:]+)/);
    const id = idMatch ? idMatch[1] : "";

    return { matched: true, id, url };
}

async function readAllowedUrlsSafe(workspaceDir) {
    const ALLOWED_URLS_PATH = path.join(workspaceDir, "browser-tools", "allowed_urls.json");
    try {
        const content = await fs.readFile(ALLOWED_URLS_PATH, "utf8");
        return JSON.parse(content);
    } catch (_) {
        return null;
    }
}

function isUrlAllowedByConfig(url, allowedUrlsData) {
    if (!allowedUrlsData) return "unknown";
    try {
        const list = allowedUrlsData.allowed_urls;
        if (!Array.isArray(list)) return "unknown";
        const urlLower = url.toLowerCase();
        return list.some(u => typeof u === "string" && u.toLowerCase() === urlLower)
            ? "allowed"
            : "not_allowed";
    } catch (_) {
        return "unknown";
    }
}

function renderBrowserPlanResponse(task, targetUrl, allowlistStatus) {
    const origin = task?.route?.origin || "";
    const destination = task?.route?.destination || "";
    const routeStr = (origin && destination)
        ? `${origin} -> ${destination}`
        : (origin || destination || "");
    const dateRaw = task?.dates?.raw || "";
    const source = task?.preferences?.source_site
        || task?.preferences?.source
        || (task?.preferences?.preferred_sources?.[0])
        || "";

    const allowlistLine =
        allowlistStatus === "allowed" ? "allowlistte gorunuyor" :
        allowlistStatus === "not_allowed" ? "allowlistte gorunmuyor" :
        "allowlist okunamadi/belirsiz";

    const lines = [
        "Browser Kontrol Plani",
        "",
        `Gorev ID: ${task.id || "?"}`,
        `Gorev tipi: ${task.task_type || "?"}`,
    ];

    if (routeStr) lines.push(`Rota: ${routeStr}`);
    if (dateRaw) lines.push(`Tarih: ${dateRaw}`);
    if (source) lines.push(`Kaynak/site: ${source}`);

    lines.push(
        `Hedef URL: ${targetUrl}`,
        `Allowlist durumu: ${allowlistLine}`,
        "",
        "Guvenlik sinirlari:",
        "- Browser calistirilmadi",
        "- Exec calistirilmadi",
        "- Web_search/web_fetch calistirilmadi",
        "- Cron tetiklenmedi",
        "- Login yok",
        "- Odeme yok",
        "- Rezervasyon yok",
        "- Form submit yok",
        "- Anti-bot bypass yok",
        "- Sadece read-only screenshot/diagnostic dusunulebilir",
        "",
        "Sonraki guvenli adim: Gercek read-only browser smoke testi icin gorev ID, hedef URL ve 'read-only browser smoke testine onay veriyorum' ifadesi ayni mesajda olmalidir.",
    );

    return lines.join("\n");
}

// ---- Natural task reference helpers ----

function getLatestTask(tasks) {
    if (!Array.isArray(tasks) || tasks.length === 0) return null;
    const withTs = tasks.filter(t => t.created_at);
    if (withTs.length > 0) {
        return withTs.reduce((latest, t) => t.created_at > latest.created_at ? t : latest);
    }
    return tasks[tasks.length - 1];
}

const LATEST_TASK_DETAIL_PHRASES = [
    "son takibi goster",
    "son takip detay",
    "son gorevi goster",
    "son gorev detay",
    "en son takibi goster",
    "en son takip detay",
    "en son gorevi goster",
    "en son gorev detay",
];

function parseLatestTaskDetailIntent(normalizedText) {
    if (!normalizedText) return false;
    if (["dry-run", "dryrun", "test et", "browser", "smoke"].some(x => normalizedText.includes(x))) return false;
    return LATEST_TASK_DETAIL_PHRASES.some(p => normalizedText.includes(p));
}

const LATEST_TASK_DRYRUN_PHRASES = [
    "son takip dry-run",
    "son takibin dry-runini goster",
    "son takip test",
    "son takibi test et",
    "son gorev dry-run",
    "son gorev test",
];

function parseLatestTaskDryRunIntent(normalizedText) {
    if (!normalizedText) return false;
    return LATEST_TASK_DRYRUN_PHRASES.some(p => normalizedText.includes(p));
}

const LATEST_BROWSER_PLAN_PREFIXES = [
    "son takip icin browser plani hazirla",
    "son takip icin browser-plan",
    "son takip icin read-only browser plani",
    "son takip icin browser kontrol plani",
    "son gorev icin browser plani hazirla",
    "son gorev icin browser-plan",
];

function parseLatestBrowserPlanIntent(normalizedText) {
    if (!normalizedText) return { matched: false };
    if (normalizedText.includes("onay veriyorum") && normalizedText.includes("smoke")) return { matched: false };
    for (const prefix of LATEST_BROWSER_PLAN_PREFIXES) {
        const idx = normalizedText.indexOf(prefix);
        if (idx !== -1) {
            const after = normalizedText.slice(idx + prefix.length).trim();
            const urlMatch = after.match(/([a-z][a-z0-9]*:\/\/[^\s]*)/);
            const url = urlMatch ? urlMatch[1] : "";
            return { matched: true, url };
        }
    }
    return { matched: false };
}

const LATEST_SMOKE_PREFLIGHT_PHRASES = [
    "son takip icin read-only browser smoke testine onay veriyorum",
    "son takip icin browser smoke testine onay veriyorum",
    "son takip icin read-only smoke testine onay veriyorum",
    "son gorev icin read-only browser smoke testine onay veriyorum",
    "son gorev icin browser smoke testine onay veriyorum",
];

function parseLatestBrowserSmokePreflightIntent(normalizedText) {
    if (!normalizedText) return { matched: false };
    for (const phrase of LATEST_SMOKE_PREFLIGHT_PHRASES) {
        const idx = normalizedText.indexOf(phrase);
        if (idx !== -1) {
            const after = normalizedText.slice(idx + phrase.length).trim();
            const urlMatch = after.match(/([a-z][a-z0-9]*:\/\/[^\s]*)/);
            const url = urlMatch ? urlMatch[1] : "";
            return { matched: true, url };
        }
    }
    return { matched: false };
}

function renderLatestBrowserSmokePreflightResponse(task, url, allowlistStatus) {
    const origin = task?.route?.origin || "";
    const destination = task?.route?.destination || "";
    const routeStr = (origin && destination) ? `${origin} -> ${destination}` : (origin || destination || "");
    const source = task?.preferences?.preferred_sources?.[0] || task?.preferences?.source || "";

    const allowlistLine =
        allowlistStatus === "allowed" ? "allowlistte gorunuyor" :
        allowlistStatus === "not_allowed" ? "allowlistte gorunmuyor" :
        "allowlist okunamadi/belirsiz";

    const lines = [
        "Browser Smoke Test Preflight",
        "",
        `Gorev ID: ${task.id || "?"}`,
    ];
    if (routeStr) lines.push(`Rota: ${routeStr}`);
    if (source) lines.push(`Kaynak/site: ${source}`);
    lines.push(
        `Hedef URL: ${url}`,
        `Allowlist durumu: ${allowlistLine}`,
        "",
    );

    if (allowlistStatus !== "allowed") {
        lines.push(
            "Smoke test henuz calistirilmadi.",
            "Hedef URL allowlistte gorunmuyor. Once bu URL icin allowlist izni gerekir.",
        );
    } else {
        lines.push(
            "Smoke test onayi alindi ama bu adimda browser calistirilmadi.",
            "Bir sonraki execution adiminda read-only browser helper calistirilabilir.",
        );
    }

    lines.push(
        "",
        "Guvenlik sinirlari:",
        "- Browser calistirilmadi",
        "- Exec calistirilmadi",
        "- Web_search/web_fetch calistirilmadi",
        "- Cron tetiklenmedi",
        "- Login yok",
        "- Odeme yok",
        "- Rezervasyon yok",
        "- Form submit yok",
        "- Anti-bot bypass yok",
        "",
        "Sonraki guvenli adim: Gercek read-only browser execution icin ayrica acik onay gerekir.",
    );

    return lines.join("\n");
}

// ---- Allowlist permission + smoke execution helpers (Step 37-38) ----

const LATEST_ALLOWLIST_PERMISSION_PREFIXES = [
    "son takip icin",
    "son gorev icin",
    "en son takip icin",
    "en son gorev icin",
];

function parseLatestAllowlistPermissionIntent(normalizedText) {
    if (!normalizedText) return { matched: false };
    if (!normalizedText.includes("allowlist")) return { matched: false };
    if (!LATEST_ALLOWLIST_PERMISSION_PREFIXES.some(p => normalizedText.includes(p))) return { matched: false };
    if (!["izni veriyorum", "izin veriyorum", "izni ver", "ekle"].some(p => normalizedText.includes(p))) return { matched: false };
    if (normalizedText.includes("calistir")) return { matched: false };
    const urlMatch = normalizedText.match(/([a-z][a-z0-9]*:\/\/[^\s]*)/);
    const url = urlMatch ? urlMatch[1] : "";
    return { matched: true, url };
}

async function writeAllowedUrlsSafe(api, workspaceDir, url) {
    const ALLOWED_URLS_PATH = path.join(workspaceDir, "browser-tools", "allowed_urls.json");
    const BACKUP_DIR = path.join(workspaceDir, "browser-tools", "backups");
    const nowIso = new Date().toISOString();

    let existing;
    try {
        const content = await fs.readFile(ALLOWED_URLS_PATH, "utf8");
        existing = JSON.parse(content);
    } catch (err) {
        return { success: false, error: `allowed_urls.json okunamadi: ${err?.message}` };
    }

    if (!existing || typeof existing !== "object" || !Array.isArray(existing.allowed_urls)) {
        return { success: false, error: "Allowlist yapisi belirsiz; dosya otomatik degistirilmedi." };
    }

    const urlLower = url.toLowerCase();
    if (existing.allowed_urls.some(u => typeof u === "string" && u.toLowerCase() === urlLower)) {
        return { success: true, alreadyPresent: true, backupPath: null };
    }

    let backupPath = null;
    try {
        await fs.mkdir(BACKUP_DIR, { recursive: true });
        const backupFileName = `allowed_urls-${nowIso.replace(/[:.]/g, "-")}.json.bak`;
        backupPath = path.join(BACKUP_DIR, backupFileName);
        await fs.copyFile(ALLOWED_URLS_PATH, backupPath);
    } catch (err) {
        api.logger?.warn?.(`Could not backup allowed_urls.json: ${err?.message}`);
    }

    existing.allowed_urls.push(url);
    existing.updated_at = nowIso;

    try {
        const tempPath = `${ALLOWED_URLS_PATH}.${randomUUID()}.tmp`;
        await fs.writeFile(tempPath, JSON.stringify(existing, null, 2), "utf8");
        await fs.rename(tempPath, ALLOWED_URLS_PATH);
    } catch (err) {
        return { success: false, error: `Allowlist yazilirken hata: ${err?.message}` };
    }

    return { success: true, alreadyPresent: false, backupPath };
}

function renderLatestAllowlistPermissionResponse(task, url, writeResult) {
    const origin = task?.route?.origin || "";
    const destination = task?.route?.destination || "";
    const routeStr = (origin && destination) ? `${origin} -> ${destination}` : (origin || destination || "");

    if (writeResult.alreadyPresent) {
        const lines = [
            "Bu URL zaten allowlistte.",
            "",
            `URL: ${url}`,
        ];
        if (routeStr) lines.push(`Son takip: ${routeStr}`);
        lines.push(
            "",
            "Sonraki guvenli adim: Read-only smoke testini calistirmak icin 'son takip icin read-only browser smoke testini calistir <URL>' yaz.",
        );
        return lines.join("\n");
    }

    const lines = [
        "Allowlist izni kaydedildi.",
        "",
        `URL: ${url}`,
    ];
    if (routeStr) lines.push(`Son takip: ${routeStr}`);
    if (writeResult.backupPath) lines.push(`Yedek: ${writeResult.backupPath}`);
    lines.push(
        "",
        "Browser calistirilmadi. Exec calistirilmadi. Sadece allowed_urls.json guncellendi.",
        "",
        "Sonraki guvenli adim: Read-only smoke testini calistirmak icin 'son takip icin read-only browser smoke testini calistir <URL>' yaz.",
    );
    return lines.join("\n");
}

const LATEST_SMOKE_EXECUTION_PHRASES = [
    "son takip icin read-only browser smoke testini calistir",
    "son takip icin browser smoke testini calistir",
    "son takip icin read-only smoke testini calistir",
    "son takip icin read-only browser smoke testine onay veriyorum ve calistir",
    "son gorev icin read-only browser smoke testini calistir",
    "son gorev icin browser smoke testini calistir",
];

function parseLatestBrowserSmokeExecutionIntent(normalizedText) {
    if (!normalizedText) return { matched: false };
    for (const phrase of LATEST_SMOKE_EXECUTION_PHRASES) {
        const idx = normalizedText.indexOf(phrase);
        if (idx !== -1) {
            const after = normalizedText.slice(idx + phrase.length).trim();
            const afterUrlMatch = after.match(/([a-z][a-z0-9]*:\/\/[^\s]*)/);
            const fullUrlMatch = normalizedText.match(/([a-z][a-z0-9]*:\/\/[^\s]*)/);
            const url = afterUrlMatch ? afterUrlMatch[1] : (fullUrlMatch ? fullUrlMatch[1] : "");
            return { matched: true, url };
        }
    }
    return { matched: false };
}

async function runBrowserSmokeHelper() {
    return { success: false, error: "Browser execution is disabled in the R1 source reference." };
}

function renderBrowserSmokeExecutionResponse(task, url, runResult) {
    const origin = task?.route?.origin || "";
    const destination = task?.route?.destination || "";
    const routeStr = (origin && destination) ? `${origin} -> ${destination}` : (origin || destination || "");

    const safetyLines = [
        "",
        "Guvenlik sinirlari (bu smoke testi sirasinda da gecerliydi):",
        "- Login yok",
        "- Odeme yok",
        "- Rezervasyon yok",
        "- Form submit yok",
        "- Anti-bot bypass yok",
        "- Cron tetiklenmedi",
    ];

    if (!runResult.success) {
        const errObj = runResult.parsedErr;
        const errMsg = errObj?.error || runResult.error || "Bilinmeyen hata";
        const lines = [
            "Read-only browser smoke testi basarisiz oldu.",
            "",
            `URL: ${url}`,
        ];
        if (routeStr) lines.push(`Takip: ${routeStr}`);
        lines.push(`Hata: ${errMsg}`);
        if (errObj?.allowed === false) lines.push("Neden: URL allowlistte degil (helper fail-closed)");
        lines.push(...safetyLines);
        return lines.join("\n");
    }

    const parsed = runResult.parsed;
    const lines = [
        "Read-only browser smoke testi tamamlandi.",
        "",
        `URL: ${url}`,
    ];
    if (routeStr) lines.push(`Takip: ${routeStr}`);
    if (parsed) {
        if (parsed.status != null) lines.push(`HTTP durum: ${parsed.status}`);
        if (parsed.title) lines.push(`Sayfa basligi: ${String(parsed.title).slice(0, 100)}`);
        if (parsed.currentUrl && parsed.currentUrl !== url) lines.push(`Son URL: ${parsed.currentUrl}`);
        if (parsed.screenshotPath) lines.push(`Ekran goruntusu: ${parsed.screenshotPath}`);
        if (Array.isArray(parsed.anomalyFlags) && parsed.anomalyFlags.length > 0) {
            lines.push(`Anomali isaretleri: ${parsed.anomalyFlags.join(", ")}`);
        } else {
            lines.push("Anomali: yok");
        }
    } else {
        const lastLines = (runResult.stdout || "").split("\n").filter(l => l.trim()).slice(-3).join(" | ");
        if (lastLines) lines.push(`Cikti: ${lastLines.slice(0, 200)}`);
    }
    lines.push(...safetyLines);
    return lines.join("\n");
}

// ---- Price Alarm System (Step 42) ----

const pendingAlarms = new Map(); // keyed by chatId

async function readPriceAlerts(workspaceDir) {
    const alertsPath = path.join(workspaceDir, "alerts", "price_alerts.json");
    try {
        const content = await fs.readFile(alertsPath, 'utf8');
        return JSON.parse(content);
    } catch (e) {
        if (e?.code === 'ENOENT') return { alerts: [] };
        throw e;
    }
}

async function writePriceAlerts(data, workspaceDir) {
    const alertsPath = path.join(workspaceDir, "alerts", "price_alerts.json");
    const tempPath = `${alertsPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tempPath, alertsPath);
}
// ---- Step 43: Cron Management ----
async function addAlarmCron() {
    throw new Error("Host scheduling is disabled in the R1 source reference.");
}

async function removeAlarmCron() {
    throw new Error("Host scheduling is disabled in the R1 source reference.");
}


function extractChatId(routedEvent) {
    return String(
        routedEvent?.senderId || routedEvent?.chatId || routedEvent?.chat_id ||
        routedEvent?.fromId || routedEvent?.from_id ||
        routedEvent?.from?.id || ''
    );
}

function extractThreshold(original) {
    const lower = original.toLowerCase();
    const milyonM = lower.match(/(\d+(?:[.,]\d*)?)\s*milyon/);
    if (milyonM) {
        const n = parseFloat(milyonM[1].replace(',', '.'));
        return isNaN(n) ? null : Math.round(n * 1000000);
    }
    const binM = lower.match(/(\d+(?:[.,]\d*)?)\s*bin/);
    if (binM) {
        const n = parseFloat(binM[1].replace(',', '.'));
        return isNaN(n) ? null : Math.round(n * 1000);
    }
    // Turkish thousands separator: "1.500" or "1.500,07"
    const trM = lower.match(/(\d{1,3}(?:\.\d{3})+)(?:,(\d+))?(?:\s*(?:tl|usd|eur|₺|\$|€))?/);
    if (trM) {
        const int = trM[1].replace(/\./g, '');
        const dec = trM[2] || '';
        const n = parseFloat(dec ? `${int}.${dec}` : int);
        return isNaN(n) ? null : n;
    }
    // Number with explicit currency
    const currM = lower.match(/(\d+(?:[.,]\d+)?)\s*(?:tl|usd|eur|₺|\$|€)/);
    if (currM) {
        const n = parseFloat(currM[1].replace(',', '.'));
        return isNaN(n) ? null : n;
    }
    // 4+ digit plain number
    const bigM = lower.match(/\b(\d{4,})\b/);
    if (bigM) return parseInt(bigM[1]);
    return null;
}

function extractCondition(normalized) {
    const LT = ['duserse', 'altina', 'asagi', 'azalirsa'];
    const GT = ['yukselirse', 'ustune', 'artarsa', 'gecerse', 'asarsa'];
    if (LT.some(k => normalized.includes(k))) return 'lt';
    if (GT.some(k => normalized.includes(k))) return 'gt';
    return null;
}

function extractAlarmCron(normalized) {
    if (/saatte\s*bir/.test(normalized)) return '0 * * * *';
    const mSaat = normalized.match(/(\d+)\s*saatte/);
    if (mSaat) { const n = parseInt(mSaat[1]); if (n >= 2) return `0 */${n} * * *`; }
    const mGunde = normalized.match(/gunde\s*(\d+)/);
    if (mGunde) {
        const n = parseInt(mGunde[1]);
        if (n === 1) return '0 9 * * *';
        if (n === 2) return '0 9,18 * * *';
        if (n === 3) return '0 8,14,20 * * *';
        return '0 6,12,18,23 * * *';
    }
    if (normalized.includes('haftada bir') || normalized.includes('haftalik')) return '0 9 * * 1';
    if (normalized.includes('gunluk') || normalized.includes('her gun') || normalized.includes('gunde bir')) return '0 9 * * *';
    return '0 9,18 * * *';
}

function extractAlarmFrequencyLabel(normalized) {
    if (/saatte\s*bir/.test(normalized)) return 'saatte bir';
    const mSaat = normalized.match(/(\d+)\s*saatte/);
    if (mSaat) return `${mSaat[1]} saatte bir`;
    const mGunde = normalized.match(/gunde\s*(\d+)/);
    if (mGunde) return `gunde ${mGunde[1]} kez`;
    if (normalized.includes('haftada bir') || normalized.includes('haftalik')) return 'haftada bir';
    if (normalized.includes('gunluk') || normalized.includes('her gun') || normalized.includes('gunde bir')) return 'gunluk';
    return 'gunde 2 kez';
}

function extractAlarmLabel(original) {
    let s = original.replace(/https?:\/\/[^\s]+/gi, '').trim();
    const norm = normalizeTurkishAscii(s).toLowerCase();
    let cut = s.length;
    const numM = norm.match(/\b\d+\b/);
    if (numM) cut = Math.min(cut, numM.index);
    const stops = [
        'duserse', 'yukselirse', 'altina', 'ustune', 'asagi', 'yukari',
        'haber ver', 'uyar', 'bildir', 'alarm ver', 'alarm kur',
        'gunde ', 'saatte ', 'haftada ', 'gunluk', 'kez ', 'kere ',
    ];
    for (const st of stops) {
        const i = norm.indexOf(st);
        if (i !== -1) cut = Math.min(cut, i);
    }
    s = s.slice(0, cut).replace(/\s+/g, ' ').trim();
    return (s.length >= 2 ? s : original.replace(/https?:\/\/[^\s]+/gi, '').trim()).slice(0, 40);
}

function extractAlarmUrl(text) {
    const m = text.match(/https?:\/\/[^\s]+/);
    return m ? m[0] : '';
}

const MANUAL_CHECK_PA = ['alarmlari kontrol et', 'fiyatlari kontrol et', 'alarm calistir'];

function isManualCheckIntent(normalized) {
    return MANUAL_CHECK_PA.some(p => normalized.includes(p));
}

const FLIGHT_KW_PA = ['ucus', 'ucak', 'bilet', 'flight'];

const LIST_ALARM_PA = ['alarm listesi', 'aktif alarmlar', 'hangi alarmlar var'];

function isListAlarmsIntent(normalized) {
    if (FLIGHT_KW_PA.some(k => normalized.includes(k))) return false;
    // "alarmlar" alone (not "alarm kur", "alarm ver" etc.)
    if (/\balarmlar\b/.test(normalized)) return true;
    if (normalized.includes('takipler') && !FLIGHT_KW_PA.some(k => normalized.includes(k))) return true;
    return LIST_ALARM_PA.some(p => normalized.includes(p));
}

const CANCEL_ALARM_PA = ['alarm iptal', 'alarmi sil', 'alarm kapat', 'takibi durdur'];

function isCancelAlarmIntent(normalized) {
    return CANCEL_ALARM_PA.some(p => normalized.includes(p));
}

const PRICE_ALARM_DIRECT = [
    'uyar', 'haber ver', 'bildir',
    'fiyat duserse', 'fiyat yukselirse',
    'altina duserse', 'ustune cikarsa',
];

function isPriceAlarmIntent(normalized) {
    if (!normalized) return false;
    if (isManualCheckIntent(normalized)) return false;
    if (isListAlarmsIntent(normalized)) return false;
    if (isCancelAlarmIntent(normalized)) return false;
    if (FLIGHT_KW_PA.some(k => normalized.includes(k))) return false;
    if (PRICE_ALARM_DIRECT.some(k => normalized.includes(k))) return true;
    // "alarm" + price context
    if (normalized.includes('alarm') && ['fiyat', 'tl', 'usd', 'eur', 'dolar', 'euro', 'altin', 'bitcoin', 'hisse', 'duserse', 'yukselirse'].some(k => normalized.includes(k))) return true;
    // tracking + fiyat
    if (['takip et', 'izle'].some(k => normalized.includes(k)) && normalized.includes('fiyat')) return true;
    return false;
}

function extractCancelTarget(normalized) {
    const idM = normalized.match(/alert-[a-z0-9]+/);
    if (idM) return { type: 'id', value: idM[0] };
    const stripped = CANCEL_ALARM_PA.reduce((s, p) => s.replace(p, ''), normalized).trim();
    return stripped ? { type: 'label', value: stripped } : { type: 'none', value: '' };
}

function conditionDisplayStr(condition, threshold) {
    if (condition === 'lt') return `< ${threshold} (altına düşerse)`;
    if (condition === 'gt') return `> ${threshold} (üstüne çıkarsa)`;
    if (condition === 'eq') return `≈ ${threshold} (yakın olursa)`;
    return `${condition} ${threshold}`;
}

function renderAlarmList(alerts) {
    const active = (alerts || []).filter(a => a.status === 'active');
    if (active.length === 0) return 'Aktif fiyat alarmı bulunamadı.';
    const lines = [`Aktif fiyat alarmları (${active.length}):\n`];
    active.forEach((a, i) => {
        lines.push(`${i + 1}. ${a.label}`);
        lines.push(`   ID: ${a.id}`);
        lines.push(`   Koşul: ${conditionDisplayStr(a.condition, a.threshold)}`);
        const lastP = (a.last_price !== null && a.last_price !== undefined) ? a.last_price : '-';
        lines.push(`   Son fiyat: ${lastP}`);
        lines.push(`   Son kontrol: ${a.last_checked ? a.last_checked.slice(0, 16).replace('T', ' ') : '-'}`);
        lines.push(`   Sıklık: ${a.frequency || '-'}`);
        lines.push('');
    });
    return lines.join('\n');
}

function runMonitor() {
    throw new Error("Worker execution is disabled in the R1 source reference.");
}

export default definePluginEntry({
  id: "fixer-router",
  name: "Fixer Router",
  description: "Deterministic inbound router for specific Fixer Telegram flight/price tracking intake messages.",
  register(api) {
    const config = resolvePluginConfig(api);

    if (!config) {
      api.logger?.warn?.("fixer-router: missing required plugin config");
      return;
    }

    api.on(
      "before_dispatch",
      async (event, ctx) => {
        const routedEvent = buildRoutedEvent(event, ctx);

        if (!isFixerInbound(routedEvent, config)) {
          return { handled: false };
        }

        const original = asText(routedEvent.bodyForAgent).trim();

        if (!original) {
          return { handled: false };
        }

        const normalized = normalizeTurkishAscii(original);

        // Latest smoke execution — must run before exclusion gate (contains "browser smoke test")
        const latestSmokeExecResult = parseLatestBrowserSmokeExecutionIntent(normalized);
        if (latestSmokeExecResult.matched) {
            if (!latestSmokeExecResult.url) {
                return {
                    handled: true,
                    text: "Hedef URL eksik. Read-only browser smoke testi icin hedef URL'yi de yaz.",
                };
            }
            if (!isUrlSafe(latestSmokeExecResult.url)) {
                return {
                    handled: true,
                    text: "URL gecersiz veya guvenli degil. Sadece http:// veya https:// ile baslayan hedef URL kabul edilir.",
                };
            }
            try {
                const execTaskData = await readActiveTasks(api, config.workspaceDir);
                const execTasks = Array.isArray(execTaskData.tasks) ? execTaskData.tasks : [];
                const execLatestTask = getLatestTask(execTasks);
                if (!execLatestTask) {
                    return {
                        handled: true,
                        text: "Kayitli takip bulunamadi. Once dogal dille bir takip istegi olusturabilirsin.",
                    };
                }
                const execAllowedData = await readAllowedUrlsSafe(config.workspaceDir);
                const execAllowlistStatus = isUrlAllowedByConfig(latestSmokeExecResult.url, execAllowedData);
                if (execAllowlistStatus !== "allowed") {
                    return {
                        handled: true,
                        text: "Smoke test calistirilmadi. Hedef URL allowlistte gorunmuyor. Once bu URL icin allowlist izni gerekir.",
                    };
                }
                const smokeRunResult = await runBrowserSmokeHelper(config.workspaceDir, latestSmokeExecResult.url);
                return {
                    handled: true,
                    text: renderBrowserSmokeExecutionResponse(execLatestTask, latestSmokeExecResult.url, smokeRunResult),
                };
            } catch (error) {
                api.logger?.error?.(`Error in smoke execution: ${error?.message}`);
                return {
                    handled: true,
                    text: `Smoke testi sirasinda hata olustu: ${error?.message}.`,
                };
            }
        }

        // Latest allowlist permission — must run before exclusion gate (some variants contain "browser smoke test")
        const latestAllowlistResult = parseLatestAllowlistPermissionIntent(normalized);
        if (latestAllowlistResult.matched) {
            if (!latestAllowlistResult.url) {
                return {
                    handled: true,
                    text: "Hedef URL eksik. Allowlist izni icin hedef URL'yi de yaz.",
                };
            }
            if (!isUrlSafe(latestAllowlistResult.url)) {
                return {
                    handled: true,
                    text: "URL gecersiz veya guvenli degil. Sadece http:// veya https:// ile baslayan hedef URL kabul edilir.",
                };
            }
            try {
                const alTaskData = await readActiveTasks(api, config.workspaceDir);
                const alTasks = Array.isArray(alTaskData.tasks) ? alTaskData.tasks : [];
                const alLatestTask = getLatestTask(alTasks);
                if (!alLatestTask) {
                    return {
                        handled: true,
                        text: "Kayitli takip bulunamadi. Once dogal dille bir takip istegi olusturabilirsin.",
                    };
                }
                const writeResult = await writeAllowedUrlsSafe(api, config.workspaceDir, latestAllowlistResult.url);
                if (!writeResult.success) {
                    return {
                        handled: true,
                        text: writeResult.error || "Allowlist izni kaydedilemedi.",
                    };
                }
                return {
                    handled: true,
                    text: renderLatestAllowlistPermissionResponse(alLatestTask, latestAllowlistResult.url, writeResult),
                };
            } catch (error) {
                api.logger?.error?.(`Error in allowlist permission: ${error?.message}`);
                return {
                    handled: true,
                    text: `Allowlist izni kaydedilirken hata olustu: ${error?.message}.`,
                };
            }
        }

        // Latest browser smoke preflight — must run before the exclusion gate (phrase contains "browser smoke test")
        const latestSmokeResult = parseLatestBrowserSmokePreflightIntent(normalized);
        if (latestSmokeResult.matched) {
            if (!latestSmokeResult.url) {
                return {
                    handled: true,
                    text: "Hedef URL eksik. Son takip icin smoke test preflight icin hedef URL'yi de yaz.",
                };
            }
            if (!isUrlSafe(latestSmokeResult.url)) {
                return {
                    handled: true,
                    text: "URL gecersiz veya guvenli degil. Sadece http:// veya https:// ile baslayan hedef URL kabul edilir.",
                };
            }
            try {
                const smokeData = await readActiveTasks(api, config.workspaceDir);
                const smokeTasks = Array.isArray(smokeData.tasks) ? smokeData.tasks : [];
                const latestSmokeTask = getLatestTask(smokeTasks);
                if (!latestSmokeTask) {
                    return {
                        handled: true,
                        text: "Kayitli takip bulunamadi. Once dogal dille bir takip istegi olusturabilirsin.",
                    };
                }
                const smokeAllowedData = await readAllowedUrlsSafe(config.workspaceDir);
                const smokeAllowlistStatus = isUrlAllowedByConfig(latestSmokeResult.url, smokeAllowedData);
                return {
                    handled: true,
                    text: renderLatestBrowserSmokePreflightResponse(latestSmokeTask, latestSmokeResult.url, smokeAllowlistStatus),
                };
            } catch (error) {
                api.logger?.error?.(`Error in smoke preflight: ${error?.message}`);
                return {
                    handled: true,
                    text: `Smoke test preflight sirasinda hata olustu: ${error?.message}.`,
                };
            }
        }

        // Explicitly exclude messages that should NOT be handled as per prompt
        if (
            normalized.includes("browser smoke test") ||
            normalized.includes("fixer v2 step 23") ||
            normalized.includes("exec") ||
            normalized.includes("web_search") ||
            normalized.includes("web_fetch")
        ) {
            return { handled: false };
        }

        // ---- Price alarm handlers ----

        // Manual check: "alarmları kontrol et"
        if (isManualCheckIntent(normalized)) {
            try {
                const monResult = await runMonitor();
                const errStr = monResult.errors.length > 0 ? `\nHatalar: ${monResult.errors.slice(0, 3).join('; ')}` : '';
                return {
                    handled: true,
                    text: `✅ Alarm kontrolü tamamlandı.\nKontrol edilen: ${monResult.checked}\nAlarm gönderilen: ${monResult.alerted}${errStr}`,
                };
            } catch (error) {
                api.logger?.error?.(`Error in manual alarm check: ${error?.message}`);
                return { handled: true, text: `Alarm kontrolünde hata: ${error?.message}` };
            }
        }

        // List alarms: "alarmlar", "alarm listesi"
        if (isListAlarmsIntent(normalized)) {
            const listChatId = String(routedEvent.chatId ?? routedEvent.chat_id ?? routedEvent.fromId ?? routedEvent.from_id ?? '');
            if (!listChatId) {
                return { handled: true, text: '❌ Kullanıcı kimliği alınamadı.' };
            }
            try {
                const pa = await readPriceAlerts(config.workspaceDir);
                const userAlarms = (pa.alerts || []).filter(a => String(a.chat_id) === listChatId);
                return { handled: true, text: renderAlarmList(userAlarms) };
            } catch (error) {
                api.logger?.error?.(`Error in alarm list: ${error?.message}`);
                return { handled: true, text: `Alarm listesi okunamadı: ${error?.message}` };
            }
        }

        // Cancel alarm: "alarm iptal", "takibi durdur"
        if (isCancelAlarmIntent(normalized)) {
            const cancelChatId = String(routedEvent.chatId ?? routedEvent.chat_id ?? routedEvent.fromId ?? routedEvent.from_id ?? '');
            if (!cancelChatId) {
                return { handled: true, text: '❌ Kullanıcı kimliği alınamadı.' };
            }
            try {
                const pa = await readPriceAlerts(config.workspaceDir);
                const alerts = Array.isArray(pa.alerts) ? pa.alerts : [];
                const target = extractCancelTarget(normalized);
                // Ownership filter: only show/cancel caller's own active alarms
                let matches = [];
                if (target.type === 'id') {
                    matches = alerts.filter(a => a.id === target.value && a.status === 'active');
                } else if (target.type === 'label') {
                    matches = alerts.filter(a => a.status === 'active' && (a.label || '').toLowerCase().includes(target.value));
                } else {
                    matches = alerts.filter(a => a.status === 'active');
                }
                // Ownership check
                if (target.type === 'id' && matches.length === 1) {
                    if (String(matches[0].chat_id) !== cancelChatId) {
                        return { handled: true, text: '❌ Bu alarm size ait değil.' };
                    }
                } else {
                    matches = matches.filter(a => String(a.chat_id) === cancelChatId);
                }
                if (matches.length === 0) {
                    return { handled: true, text: 'Eşleşen aktif alarm bulunamadı.' };
                }
                if (matches.length > 1) {
                    const list = matches.map((a, i) => `${i + 1}. ${a.label} (ID: ${a.id})`).join('\n');
                    return { handled: true, text: `Birden fazla alarm eşleşti. Hangisini iptal etmek istiyorsun?\n\n${list}\n\nAlarm ID'sini yazarak iptal edebilirsin.` };
                }
                const toCancel = matches[0];
                toCancel.status = 'cancelled';
                await writePriceAlerts(pa, config.workspaceDir);
                await removeAlarmCron(toCancel.id).catch(e => api.logger?.warn?.('Cron kaldirilamadi: ' + e.message));
                return { handled: true, text: `✅ Alarm iptal edildi.\n📊 ${toCancel.label}\nID: ${toCancel.id}` };
            } catch (error) {
                api.logger?.error?.(`Error in cancel alarm: ${error?.message}`);
                return { handled: true, text: `Alarm iptal edilirken hata: ${error?.message}` };
            }
        }

        // Pending alarm reply handler
        const chatIdForAlarm = extractChatId(routedEvent) || 'default';
        if (pendingAlarms.has(chatIdForAlarm)) {
            const pending = pendingAlarms.get(chatIdForAlarm);
            const trimmed = normalized.trim();
            const hasUrlInMsg = /https?:\/\/[^\s]+/.test(original);

            // Option 1 or non-URL reply: just ask for URL
            if (!hasUrlInMsg) {
                return { handled: true, text: `📎 Lütfen takip etmek istediğin sitenin URL'sini gönder.\n\nÖrnek: https://example.invalid` };
            }
            // URL received (after option 2, or directly with URL)
            if (hasUrlInMsg || pending.awaitingUrl) {
                const providedUrl = extractAlarmUrl(original);
                if (providedUrl && isUrlSafe(providedUrl)) {
                    pendingAlarms.delete(chatIdForAlarm);
                    try {
                        const pa = await readPriceAlerts(config.workspaceDir);
                        const newAlert = {
                            id: `alert-${randomUUID().replace(/-/g, '').slice(0, 12)}`,
                            created_at: new Date().toISOString(),
                            status: 'active',
                            label: pending.label,
                            url: providedUrl,
                            agent_task: `${pending.label} fiyatini bul, sadece sayiyi dondur`,
                            condition: pending.condition || 'lt',
                            threshold: pending.threshold || 0,
                            frequency: pending.frequencyLabel,
                            cron: pending.cron,
                            last_checked: null,
                            last_price: null,
                            alert_sent: false,
                            alert_sent_at: null,
                            chat_id: chatIdForAlarm,
                        };
                        pa.alerts.push(newAlert);
                        await writePriceAlerts(pa, config.workspaceDir);
                        await addAlarmCron(newAlert).catch(e => api.logger?.warn?.('Cron eklenemedi: ' + e.message));
                        return {
                            handled: true,
                            text: `✅ Alarm kuruldu!\n📊 ${newAlert.label}\n🌐 ${providedUrl}\n🎯 Hedef: ${conditionDisplayStr(newAlert.condition, newAlert.threshold)}\n⏰ ${newAlert.frequency}\n\nAlarm ID: ${newAlert.id}`,
                        };
                    } catch (error) {
                        api.logger?.error?.(`Error in pending alarm url-save: ${error?.message}`);
                        return { handled: true, text: `Alarm kaydedilirken hata: ${error?.message}` };
                    }
                } else if (pending.awaitingUrl) {
                    return { handled: true, text: `Geçerli bir URL bulunamadı. Lütfen https:// ile başlayan bir URL gönder.` };
                }
            }
        }

        // Price alarm creation
        if (isPriceAlarmIntent(normalized)) {
            const label = extractAlarmLabel(original);
            const threshold = extractThreshold(original);
            const condition = extractCondition(normalized);
            const cron = extractAlarmCron(normalized);
            const frequencyLabel = extractAlarmFrequencyLabel(normalized);
            const url = extractAlarmUrl(original);

            if (!condition) {
                return {
                    handled: true,
                    text: `Alarm koşulunu anlayamadım. "düşerse", "yükselirse" gibi bir koşul belirt.\n\nÖrnek: "gram altın 6000 TL altına düşerse alarm ver"`,
                };
            }

            if (url && isUrlSafe(url)) {
                const cIdDirect = extractChatId(routedEvent);
                if (!cIdDirect) {
                    return { handled: true, text: '❌ Kullanıcı kimliği alınamadı.' };
                }
                try {
                    const pa = await readPriceAlerts(config.workspaceDir);
                    const cId = cIdDirect;
                    const newAlert = {
                        id: `alert-${randomUUID().replace(/-/g, '').slice(0, 12)}`,
                        created_at: new Date().toISOString(),
                        status: 'active',
                        label,
                        url,
                        agent_task: `${label} fiyatini bul, sadece sayiyi dondur`,
                        condition,
                        threshold: threshold || 0,
                        frequency: frequencyLabel,
                        cron,
                        last_checked: null,
                        last_price: null,
                        alert_sent: false,
                        alert_sent_at: null,
                        chat_id: cId,
                    };
                    pa.alerts.push(newAlert);
                    await writePriceAlerts(pa, config.workspaceDir);
                    await addAlarmCron(newAlert).catch(e => api.logger?.warn?.('Cron eklenemedi: ' + e.message));
                    return {
                        handled: true,
                        text: `✅ Alarm kuruldu!\n📊 ${label}\n🌐 ${url}\n🎯 Hedef: ${conditionDisplayStr(condition, threshold || 0)}\n⏰ ${frequencyLabel}\n\nAlarm ID: ${newAlert.id}`,
                    };
                } catch (error) {
                    api.logger?.error?.(`Error saving price alarm: ${error?.message}`);
                    return { handled: true, text: `Alarm kaydedilirken hata: ${error?.message}` };
                }
            }

            // No URL → store pending state and ask
            const cId = extractChatId(routedEvent) || 'default';
            pendingAlarms.set(cId, {
                label,
                condition,
                threshold: threshold || 0,
                cron,
                frequencyLabel,
                awaitingUrl: false,
            });
            return {
                handled: true,
                text: `📎 Hangi kaynaktan takip edeyim? Takip etmek istediğin sitenin URL'sini gönder.\n\nÖrnek: https://example.invalid`,
            };
        }

        if (parseFixerBrowserHelperIntent(normalized)) {
            return {
                handled: true,
                text: STATIC_BROWSER_HELPER_RESPONSE_TEXT,
            };
        }

        // Latest task browser plan — runs before parseBrowserPlanIntent (which matches "browser plan" as substring)
        const latestBrowserPlanResult = parseLatestBrowserPlanIntent(normalized);
        if (latestBrowserPlanResult.matched) {
            if (!latestBrowserPlanResult.url) {
                return {
                    handled: true,
                    text: "Hedef URL eksik. Son takip icin browser plani hazirlamak istiyorsan hedef URL'yi de yaz.",
                };
            }
            if (!isUrlSafe(latestBrowserPlanResult.url)) {
                return {
                    handled: true,
                    text: "URL gecersiz veya guvenli degil. Sadece http:// veya https:// ile baslayan hedef URL kabul edilir.",
                };
            }
            try {
                const lbpData = await readActiveTasks(api, config.workspaceDir);
                const lbpTasks = Array.isArray(lbpData.tasks) ? lbpData.tasks : [];
                const lbpTask = getLatestTask(lbpTasks);
                if (!lbpTask) {
                    return {
                        handled: true,
                        text: "Kayitli takip bulunamadi. Once dogal dille bir takip istegi olusturabilirsin.",
                    };
                }
                const lbpAllowedData = await readAllowedUrlsSafe(config.workspaceDir);
                const lbpAllowlistStatus = isUrlAllowedByConfig(latestBrowserPlanResult.url, lbpAllowedData);
                return {
                    handled: true,
                    text: renderBrowserPlanResponse(lbpTask, latestBrowserPlanResult.url, lbpAllowlistStatus),
                };
            } catch (error) {
                api.logger?.error?.(`Error in latest browser plan: ${error?.message}`);
                return {
                    handled: true,
                    text: `Son takip browser plani okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        const browserPlanResult = parseBrowserPlanIntent(normalized);
        if (browserPlanResult.matched) {
            if (!browserPlanResult.id) {
                return {
                    handled: true,
                    text: "Gorev ID eksik. Once 'gorevleri listele' yazarak ID'yi gorebilir, sonra 'gorev browser-plan <ID> <URL>' yazabilirsin.",
                };
            }
            if (!browserPlanResult.url) {
                return {
                    handled: true,
                    text: "Hedef URL eksik. Read-only browser plani icin 'gorev browser-plan <ID> <URL>' formatini kullan.",
                };
            }
            if (!isUrlSafe(browserPlanResult.url)) {
                return {
                    handled: true,
                    text: "URL gecersiz veya guvenli degil. Sadece http:// veya https:// ile baslayan hedef URL kabul edilir.",
                };
            }
            try {
                const bpData = await readActiveTasks(api, config.workspaceDir);
                const bpTasks = Array.isArray(bpData.tasks) ? bpData.tasks : [];
                const bpLookup = findTaskByIdOrPrefix(bpTasks, browserPlanResult.id);
                if (bpLookup.error === "multiple_matches") {
                    return {
                        handled: true,
                        text: "Bu ID kismi birden fazla gorevle eslesiyor. Lutfen tam gorev ID'sini yaz.",
                    };
                }
                if (bpLookup.error === "not_found" || bpLookup.error === "missing_id") {
                    return {
                        handled: true,
                        text: "Bu ID ile kayitli gorev bulunamadi. Once 'gorevleri listele' yazarak guncel ID'leri kontrol et.",
                    };
                }
                const allowedUrlsData = await readAllowedUrlsSafe(config.workspaceDir);
                const allowlistStatus = isUrlAllowedByConfig(browserPlanResult.url, allowedUrlsData);
                return {
                    handled: true,
                    text: renderBrowserPlanResponse(bpLookup.task, browserPlanResult.url, allowlistStatus),
                };
            } catch (error) {
                api.logger?.error?.(`Error in browser plan: ${error?.message}`);
                return {
                    handled: true,
                    text: `Browser plan ozeti okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        // Latest task detail
        if (parseLatestTaskDetailIntent(normalized)) {
            try {
                const ltdData = await readActiveTasks(api, config.workspaceDir);
                const ltdTasks = Array.isArray(ltdData.tasks) ? ltdData.tasks : [];
                const ltdTask = getLatestTask(ltdTasks);
                if (!ltdTask) {
                    return {
                        handled: true,
                        text: "Kayitli takip bulunamadi. Once dogal dille bir takip istegi olusturabilirsin.",
                    };
                }
                return {
                    handled: true,
                    text: renderTaskDetailResponse(ltdTask).replace("Gorev Detayi:", "Son Takip Detayi:"),
                };
            } catch (error) {
                api.logger?.error?.(`Error in latest task detail: ${error?.message}`);
                return {
                    handled: true,
                    text: `Son takip detayi okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        // Latest task dry-run
        if (parseLatestTaskDryRunIntent(normalized)) {
            try {
                const ltdrData = await readActiveTasks(api, config.workspaceDir);
                const ltdrTasks = Array.isArray(ltdrData.tasks) ? ltdrData.tasks : [];
                const ltdrTask = getLatestTask(ltdrTasks);
                if (!ltdrTask) {
                    return {
                        handled: true,
                        text: "Kayitli takip bulunamadi. Once dogal dille bir takip istegi olusturabilirsin.",
                    };
                }
                return {
                    handled: true,
                    text: renderTaskDryRunResponse(ltdrTask),
                };
            } catch (error) {
                api.logger?.error?.(`Error in latest task dry-run: ${error?.message}`);
                return {
                    handled: true,
                    text: `Son takip dry-run ozeti okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        // Compute intents
        const hasApprovalIntent = parseApprovalIntent(normalized);
        const isTaskMgmtCommand = parseTaskDetailIntent(normalized).matched || parseTaskDryRunIntent(normalized).matched;
        const hasFlightPriceIntent = !isTaskMgmtCommand && parseFixerFlightPriceIntent(normalized);
        const naturalMonResult = parseNaturalMonitoringIntent(normalized);
        const nmHasApproval = hasNaturalMonitoringApproval(normalized);

        // Standalone approval guard (old or new approval phrases, but no actual content)
        if ((hasApprovalIntent || nmHasApproval) && !hasFlightPriceIntent && !naturalMonResult.matched) {
            return {
                handled: true,
                text: `Tek basina onay yeterli degil. Guvenlik icin taslak detaylarini ayni mesajda tekrar yazip "aktif goreve cevir" demelisin.`,
            };
        }

        // Natural monitoring with approval → validate and create task
        if (naturalMonResult.matched && nmHasApproval) {
            const nmRequiredFields = [];
            if (!naturalMonResult.origin) nmRequiredFields.push("- Kalkis sehri");
            if (!naturalMonResult.destination) nmRequiredFields.push("- Varis sehri");
            if (!naturalMonResult.dateWindow) nmRequiredFields.push("- Tarih araligi (ornek: Eylul-Kasim 2026)");
            if (!naturalMonResult.frequency) nmRequiredFields.push("- Kontrol sikligi (ornek: gunde 3 kere, haftalik)");

            if (nmRequiredFields.length > 0) {
                const nmMissingLines = [
                    "Onay alindi ancak eksik bilgiler nedeniyle gorev olusturulamadi. Hicbir kayit yapilmadi.",
                    "",
                    "Eksik bilgiler:",
                    ...nmRequiredFields,
                    "",
                    "Sonraki guvenli adim: Eksik bilgileri tamamlayarak 'takibi onayliyorum' ifadesiyle tekrar yaz.",
                ];
                return { handled: true, text: nmMissingLines.join("\n") };
            }

            try {
                const nmExistingData = await readActiveTasks(api, config.workspaceDir);
                const nmTasks = Array.isArray(nmExistingData.tasks) ? nmExistingData.tasks : [];
                const nmDuplicate = findDuplicateNaturalMonitoringTask(nmTasks, naturalMonResult);
                if (nmDuplicate) {
                    return { handled: true, text: renderNaturalMonitoringDuplicateResponse(nmDuplicate) };
                }
                const nmNewTask = buildTaskFromNaturalMonitoring(naturalMonResult);
                await writeActiveTasks(api, nmNewTask, config.workspaceDir);
                return { handled: true, text: renderNaturalMonitoringApprovalResponse(nmNewTask, naturalMonResult) };
            } catch (error) {
                api.logger?.error?.(`Error creating natural monitoring task: ${error?.message}`);
                return {
                    handled: true,
                    text: `Gorev kaydi olusturulurken hata olustu: ${error?.message}.`,
                };
            }
        }

        // Natural monitoring without approval → draft response
        if (naturalMonResult.matched) {
            return {
                handled: true,
                text: renderNaturalMonitoringDraft(naturalMonResult),
            };
        }

        if (hasFlightPriceIntent) {
          const flightDetails = parseFlightDetails(normalized);
          // const hasApprovalIntent = parseApprovalIntent(normalized); // Already defined above

          const missingFields = [];

          if (flightDetails?.tarih === "belirtilmedi") {
              missingFields.push("- Tarih");
          } else if (flightDetails?.tarih?.includes("civari")) {
              missingFields.push("- Net gidis/donus tarihi veya tarih araligi");
          }

          if (flightDetails?.yolcu === "belirtilmedi") {
              missingFields.push("- Kisi sayisi");
          }

          if (flightDetails?.maksimum_fiyat === "belirtilmedi") {
              missingFields.push("- Maksimum fiyat");
          }

          if (flightDetails?.kaynak_site === "belirtilmedi") {
              missingFields.push("- Kaynak/site");
          }

          if (flightDetails?.kontrol_sikligi === "belirtilmedi") {
              missingFields.push("- Kontrol sikligi");
          }

          // Handle approval intent
          if (hasApprovalIntent) {
              if (flightDetails && flightDetails.kalkis !== "belirtilmedi" && flightDetails.varis !== "belirtilmedi" && missingFields.length === 0) {
                  try {
                      const newTaskCandidate = buildTaskRecord(flightDetails);
                      const existingTasksData = await readActiveTasks(api, config.workspaceDir);
                      const duplicateTask = existingTasksData.tasks.find(existingTask => isEquivalentTask(newTaskCandidate, existingTask));

                      if (duplicateTask) {
                          const duplicateResponseText = `Bu gorev zaten kayitli.

Durum: mevcut kayit bulundu
Gorev ID: ${duplicateTask.id}
Calisma modu: ${duplicateTask.schedule_mode}
Cron: ${duplicateTask.cron_enabled ? "acik" : "kapali"}

Sonraki guvenli adim:
Yeni kayit olusturmadim. Mevcut gorevi calistirmak veya duzenlemek icin ayrica onay vermelisin.`;
                          return {
                              handled: true,
                              text: duplicateResponseText,
                          };
                      }

                      await writeActiveTasks(api, newTaskCandidate, config.workspaceDir);

                      // User-facing success response
                      const successSummaryText = `Gorev kaydi olusturuldu.

Durum: approved_manual_only
Calisma modu: manual_only
Cron: kapali
Browser/exec/tool: calistirilmadi

Ozet:
- Kalkis: ${flightDetails.kalkis}
- Varis: ${flightDetails.varis}
- Tarih: ${flightDetails.tarih}
- Yolcu: ${flightDetails.yolcu}
- Kabin: ${flightDetails.kabin}
- Maksimum fiyat: ${flightDetails.maksimum_fiyat}
- Kaynak/site: ${flightDetails.kaynak_site}
- Kontrol sikligi: ${flightDetails.kontrol_sikligi}

Sonraki guvenli adim:
Bu kayit sadece registry'ye eklendi. Gercek kontrol/browser/cron icin ayrica onay gerekir.`;

                      return {
                          handled: true,
                          text: successSummaryText,
                      };
                  } catch (error) {
                      api.logger?.error?.(`Error creating task record: ${error?.message}`);
                      return {
                          handled: true,
                          text: `Gorev kaydi olusturulurken bir hata olustu: ${error?.message}.`,
                      };
                  }
              } else {
                  // User said "onayliyorum" but details are incomplete
                  return {
                      handled: true,
                      text: `Tek basina onay yeterli degil. Guvenlik icin taslak detaylarini ayni mesajda tekrar yazip "aktif goreve cevir" demelisin.`,
                  };
              }
          }


          if (flightDetails && flightDetails.kalkis !== "belirtilmedi" && flightDetails.varis !== "belirtilmedi") {
              // If route is parsed, return draft summary
              return {
                  handled: true,
                  text: STATIC_FLIGHT_DRAFT_SUMMARY_TEXT(flightDetails),
              };
          } else {
              // Otherwise, return existing missing info response
              return {
                  handled: true,
                  text: STATIC_INTAKE_RESPONSE_TEXT,
              };
          }
        }

        if (parseTaskListIntent(normalized)) {
            try {
                const listText = await renderTaskListResponse(api, config.workspaceDir);
                return {
                    handled: true,
                    text: listText,
                };
            } catch (error) {
                api.logger?.error?.(`Error reading task list: ${error?.message}`);
                return {
                    handled: true,
                    text: `Gorev listesi okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        const taskDetailResult = parseTaskDetailIntent(normalized);
        if (taskDetailResult.matched) {
            if (!taskDetailResult.id) {
                return {
                    handled: true,
                    text: "Gorev ID eksik. Once 'gorevleri listele' yazarak ID'yi gorebilir, sonra 'gorev detay <ID>' veya 'gorev dry-run <ID>' yazabilirsin.",
                };
            }
            try {
                const dataForDetail = await readActiveTasks(api, config.workspaceDir);
                const tasksForDetail = Array.isArray(dataForDetail.tasks) ? dataForDetail.tasks : [];
                const detailLookup = findTaskByIdOrPrefix(tasksForDetail, taskDetailResult.id);
                if (detailLookup.error === "multiple_matches") {
                    return {
                        handled: true,
                        text: "Bu ID kismi birden fazla gorevle eslesiyor. Lutfen tam gorev ID'sini yaz.",
                    };
                }
                if (detailLookup.error === "not_found" || detailLookup.error === "missing_id") {
                    return {
                        handled: true,
                        text: "Bu ID ile kayitli gorev bulunamadi. Once 'gorevleri listele' yazarak guncel ID'leri kontrol et.",
                    };
                }
                return {
                    handled: true,
                    text: renderTaskDetailResponse(detailLookup.task),
                };
            } catch (error) {
                api.logger?.error?.(`Error reading task detail: ${error?.message}`);
                return {
                    handled: true,
                    text: `Gorev detayi okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        const taskDryRunResult = parseTaskDryRunIntent(normalized);
        if (taskDryRunResult.matched) {
            if (!taskDryRunResult.id) {
                return {
                    handled: true,
                    text: "Gorev ID eksik. Once 'gorevleri listele' yazarak ID'yi gorebilir, sonra 'gorev detay <ID>' veya 'gorev dry-run <ID>' yazabilirsin.",
                };
            }
            try {
                const dataForDryRun = await readActiveTasks(api, config.workspaceDir);
                const tasksForDryRun = Array.isArray(dataForDryRun.tasks) ? dataForDryRun.tasks : [];
                const dryRunLookup = findTaskByIdOrPrefix(tasksForDryRun, taskDryRunResult.id);
                if (dryRunLookup.error === "multiple_matches") {
                    return {
                        handled: true,
                        text: "Bu ID kismi birden fazla gorevle eslesiyor. Lutfen tam gorev ID'sini yaz.",
                    };
                }
                if (dryRunLookup.error === "not_found" || dryRunLookup.error === "missing_id") {
                    return {
                        handled: true,
                        text: "Bu ID ile kayitli gorev bulunamadi. Once 'gorevleri listele' yazarak guncel ID'leri kontrol et.",
                    };
                }
                return {
                    handled: true,
                    text: renderTaskDryRunResponse(dryRunLookup.task),
                };
            } catch (error) {
                api.logger?.error?.(`Error reading task dry-run: ${error?.message}`);
                return {
                    handled: true,
                    text: `Gorev dry-run ozeti okunurken hata olustu: ${error?.message}.`,
                };
            }
        }

        return { handled: false };
      },
      { priority: 1000, timeoutMs: 250000 }, // Agent needs up to 120s
    );
  },
});
