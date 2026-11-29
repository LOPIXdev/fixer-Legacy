// Pure flight task and alarm helpers recovered from the Product V0.5 fixer-router.
import { randomUUID } from "node:crypto";

export function asText(value) {
  if (typeof value === "string") {
    return value;
  }

  if (value === null || value === undefined) {
    return "";
  }

  return String(value);
}

export function normalizeTurkishAscii(value, { keepRouteArrow = false } = {}) {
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
    .replace(keepRouteArrow ? /[^a-z0-9:_./>\-\s]/g : /[^a-z0-9:_./\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const APPROVAL_PHRASES = [
    "onayliyorum",
    "onay veriyorum",
    "aktif goreve cevir",
    "goreve cevir",
    "bu taslagi onayliyorum",
];

export function parseApprovalIntent(normalizedText) {
    if (!normalizedText) {
        return false;
    }
    return APPROVAL_PHRASES.some(phrase => normalizedText.includes(phrase));
}

export function renderTaskList(tasks) {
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
        if (t.monitoring?.condition) lines.push(`   Fiyat Alarmı koşulu: ${t.monitoring.alert_condition}`);
        lines.push("");
    });

    lines.push("Sonraki guvenli adim: Bir gorevi calistirmak, duzenlemek veya silmek icin gorev ID ile acik onay vermelisin.");

    return lines.join("\n");
}

export function renderTaskDetailResponse(task) {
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
        ...(task.monitoring?.condition ? [
            `Fiyat Alarmı koşulu: ${task.monitoring.alert_condition}`,
        ] : []),
        ...(task.monitoring?.schedule ? [
            `Yerel plan: ${task.monitoring.schedule.label}, ${task.monitoring.schedule.times.join(", ")} (${task.monitoring.schedule.timezone})`,
        ] : []),
        `Zamanlanmis: ${scheduledStr}`,
        `Sonraki kontrol: ${nextCheck}`,
        "",
        "Sonraki guvenli adim: Bu gorev icin dry-run ozeti almak istersen 'gorev dry-run <ID>' yaz.",
    ];

    return lines.join("\n");
}

export function renderTaskDryRunResponse(task, { local = false } = {}) {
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
        if (local) {
            const { times, timezone } = task.monitoring.schedule;
            lines.push(`- Fiyat Alarmı koşulu: ${task.monitoring.alert_condition}`);
            lines.push(`- Yerel plan: ${times.join(", ")} (${timezone})`);
        }
    } else {
        lines.push(`- Gorev tipi ${task.task_type || "bilinmiyor"} icin ayrintili plan tanimlanmadi.`);
    }

    let nextStep = "Sonraki guvenli adim: Gercek read-only browser kontrolu icin tek gorev ID, hedef URL ve acik izin gerekir.";
    if (local) {
        nextStep = task.status === "approved_manual_only"
            ? "Sonraki güvenli adım: Yerel fixture planını açmak için 'takibi etkinleştir <görev ID>' yaz."
            : "Sonraki güvenli adım: Güncel durumu 'görev detay <görev ID>' ile gör.";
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
        nextStep,
    );

    return lines.join("\n");
}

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

function extractRouteCities(normalizedText, explicitRoute) {
    // Pattern 1: explicit arrow
    const arrowMatch = normalizedText.match(/\b([a-z]{3,})\s*->\s*([a-z]{3,})\b/);
    if (arrowMatch) return { origin: arrowMatch[1], destination: arrowMatch[2] };

    // Pattern 2: "X dan/den Y" (Turkish ablative, space-separated after normalization of apostrophes)
    const danMatch = normalizedText.match(explicitRoute
        ? /\b([a-z]{3,})\s+(?:dan|den|tan|ten)\s+([a-z]{3,})\s+(?:ya|ye|a|e)\b/
        : /\b([a-z]{4,})\s+(?:dan|den|tan|ten)\s+([a-z]{4,})\b/);
    if (danMatch) {
        const c1 = danMatch[1], c2 = danMatch[2];
        if (!NM_CITY_STOP_WORDS.has(c1) && !NM_CITY_STOP_WORDS.has(c2) &&
            !NM_MONTH_MAP[c1] && !NM_MONTH_MAP[c2]) {
            return { origin: c1, destination: c2 };
        }
    }

    if (explicitRoute) return { origin: "", destination: "" };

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

function extractDateWindow(normalizedText, requireMonthRange) {
    // "2026 eylul-kasim"
    const p1 = new RegExp(`\\b(\\d{4})\\s+(${NM_MONTHS})-(${NM_MONTHS})\\b`);
    const m1 = normalizedText.match(p1);
    if (m1) return `${NM_MONTH_MAP[m1[2]]}-${NM_MONTH_MAP[m1[3]]} ${m1[1]}`;

    // "eylul-kasim 2026"
    const p2 = new RegExp(`\\b(${NM_MONTHS})-(${NM_MONTHS})\\s*(\\d{4})\\b`);
    const m2 = normalizedText.match(p2);
    if (m2) return `${NM_MONTH_MAP[m2[1]]}-${NM_MONTH_MAP[m2[2]]} ${m2[3]}`;

    // "2026 eylul ile kasim"
    const p3 = new RegExp(`\\b(\\d{4})\\s+(${NM_MONTHS})\\s+(?:ile|ve)\\s+(${NM_MONTHS})\\b`);
    const m3 = normalizedText.match(p3);
    if (m3) return `${NM_MONTH_MAP[m3[2]]}-${NM_MONTH_MAP[m3[3]]} ${m3[1]}`;

    // "eylul ile kasim 2026" or "eylul kasim 2026"
    const p4 = new RegExp(`\\b(${NM_MONTHS})\\s+(?:ile\\s+|ve\\s+)?(${NM_MONTHS})\\s*(\\d{4})\\b`);
    const m4 = normalizedText.match(p4);
    if (m4) return `${NM_MONTH_MAP[m4[1]]}-${NM_MONTH_MAP[m4[2]]} ${m4[3]}`;

    if (requireMonthRange) return "";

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

export function parseNaturalMonitoringIntent(normalizedText, { local = false } = {}) {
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
    const { origin, destination } = extractRouteCities(normalizedText, local);
    const dateWindow = extractDateWindow(normalizedText, local);
    const frequency = extractMonitoringFrequency(normalizedText);
    const alertCondition = extractAlertCondition(normalizedText);
    const maxPriceMatch = normalizedText.match(/(?:maksimum|max)\s*(\d+)\s*(?:tl)?/);
    const maxPrice = maxPriceMatch ? `${maxPriceMatch[1]} TL` : "";

    return { matched: true, source, origin, destination, dateWindow, frequency, alertCondition, maxPrice };
}

export function renderNaturalMonitoringDraft(data, { issues, draftId } = {}) {
    const missingFields = issues ?? [];
    if (!issues) {
        if (!data.origin) missingFields.push("- Kalkis sehri");
        if (!data.destination) missingFields.push("- Varis sehri");
        if (!data.dateWindow) missingFields.push("- Tarih araligi (ornek: Eylul-Kasim 2026)");
        if (!data.frequency) missingFields.push("- Kontrol sikligi (ornek: gunde 3 kere, haftalik)");
        if (!data.alertCondition) missingFields.push("- Bildirim kosulu (ornek: fiyat duserse haber ver)");
        if (!data.source) missingFields.push("- Site/kaynak (ornek: skyscanner, pegasus)");
    }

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
            issues ? "Bilgi eksik veya geçersiz:" : "Bilgi eksik:",
            ...missingFields,
        ];
        if (understood.length > 0) {
            lines.push("", "Anlasildi:");
            lines.push(...understood.map(u => `- ${u}`));
        }
        lines.push(
            "",
            issues
                ? "Sonraki güvenli adım: Eksik bilgileri tamamlayıp isteği tekrar yaz."
                : "Sonraki guvenli adim: Eksik bilgileri tamamla; onay olmadan browser, cron veya dosya yazma calistirmam.",
        );
        return lines.join("\n");
    }

    const lines = [
        draftId ? "Takip taslağı hazır." : "Takip taslagi hazir.",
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
        draftId ? "Görev kaydedilmedi. İzleme başlatılmadı." : "Browser calistirilmadi. Exec calistirilmadi. Cron tetiklenmedi. Dosya yazilmadi.",
        "",
        draftId
            ? `Sonraki güvenli adım: Bu taslağı kaydetmek için 'takibi onaylıyorum ${draftId}' yaz.`
            : "Sonraki guvenli adim: Bu takibi kayitli goreve cevirmemi istiyorsan ayni istegi 'takibi onayliyorum' ifadesiyle tekrar yaz. Onay olmadan browser, cron veya dosya yazma calistirmam.",
    );
    return lines.join("\n");
}

const NATURAL_MONITORING_APPROVAL_PHRASES = [
    "takibi onayliyorum",
    "takibi kaydet",
    "takibi aktif goreve cevir",
];

export function hasNaturalMonitoringApproval(normalizedText) {
    if (!normalizedText) return false;
    return NATURAL_MONITORING_APPROVAL_PHRASES.some(p => normalizedText.includes(p));
}

export function buildTaskFromNaturalMonitoring(data, now = new Date().toISOString()) {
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

export function findDuplicateNaturalMonitoringTask(tasks, data) {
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

export function renderNaturalMonitoringApprovalResponse(task, data, { local = false } = {}) {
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
        ...(local ? [
            "Yerel izleme henüz etkin değil.",
            `Sonraki güvenli adım: 'görev dry-run ${task.id}' ile planı gör. Etkinleştirmek için ayrıca 'takibi etkinleştir ${task.id}' yaz.`,
        ] : [
            "Not: Gorev ID dahili kayit icin kullanilir. Normal kullanim icin ID girmen gerekmez.",
            "",
            "Sonraki guvenli adim: Gorev listesini gormek icin 'gorevleri listele' yazabilirsin. Gercek kontrol/browser/cron icin ayrica onay gerekir.",
        ]),
    ];
    return lines.join("\n");
}

export function renderNaturalMonitoringDuplicateResponse(existingTask) {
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

export function extractThreshold(original) {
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

export function extractCondition(normalized) {
    const LT = ['duserse', 'altina', 'asagi', 'azalirsa'];
    const GT = ['yukselirse', 'ustune', 'artarsa', 'gecerse', 'asarsa'];
    if (LT.some(k => normalized.includes(k))) return 'lt';
    if (GT.some(k => normalized.includes(k))) return 'gt';
    return null;
}
