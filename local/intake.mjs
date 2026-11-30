import {
  extractCondition,
  extractThreshold,
  normalizeTurkishAscii,
  parseNaturalMonitoringIntent,
} from "../monitoring-reference/fixer-router/flight-tasks.mjs";
import { FIXTURE_CURRENCY, FIXTURE_SOURCE } from "./fixtures.mjs";
import { conditionText, isPriceAmount } from "./price.mjs";
import { fixtureSchedule } from "./schedule.mjs";

export const EXAMPLE = "İzmir'den Ankara'ya uçak bileti fiyatını Eylül-Kasım 2027 için yerel fixture kaynağında günde 2 kez takip et. 6.000 TL altına düşerse haber ver.";

const MONTHS = "Ocak Subat Mart Nisan Mayis Haziran Temmuz Agustos Eylul Ekim Kasim Aralik".split(" ");

function getSchedule(text, frequency) {
  const cadenceTokens = text.match(/\b(?:gunde|haftada|saatte|dakikada|gunluk|haftalik|her gun|her hafta)\b/g);
  if (cadenceTokens?.length !== 1) return null;
  if (/^(gunde|haftada)$/.test(cadenceTokens[0]) && !/\b(?:gunde|haftada) \d+ (?:kez|kere|defa)\b/.test(text)) return null;

  const key = { gunluk: "gunde 1 kere", haftalik: "haftada 1 kere" }[frequency] ?? frequency;
  return fixtureSchedule(key);
}

function getPriceRule(input) {
  const matches = [...input.matchAll(/(?<![\p{L}\p{N}.,+-])([+-]?\d[\d.,]*)\s*(TL|TRY|₺|EUR|USD|GBP|€|\$)(?![\p{L}\p{N}])/giu)];
  if (matches.length !== 1) return null;
  const [price, amount, currency] = matches[0];
  if (!/^(?:TL|TRY|₺)$/i.test(currency)) return null;
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(amount)) return null;

  const afterPrice = normalizeTurkishAscii(input.slice(matches[0].index + price.length));
  const conditionPhrase = afterPrice.match(/^(?:altina duserse|ustune cikarsa|gecerse|asarsa)\b/)?.[0];
  if (!conditionPhrase) return null;

  const threshold = extractThreshold(`${amount} TL`);
  if (!isPriceAmount(threshold)) return null;

  const condition = extractCondition(conditionPhrase);
  return { condition, threshold, currency: FIXTURE_CURRENCY, alertCondition: `${conditionText(condition, threshold)} haber ver` };
}

export function parseLocalIntake(input) {
  const text = normalizeTurkishAscii(input, { keepRouteArrow: true })
    .replace(/\b(gunde|haftada) bir(?: (?:kez|kere|defa))?\b/g, "$1 1 kez");
  const parsed = parseNaturalMonitoringIntent(text, { local: true });
  if (!parsed.matched) return null;

  const issues = [];
  const validRoute = parsed.origin && parsed.destination && parsed.origin !== parsed.destination;
  if (!validRoute) issues.push("- Rota (iki farklı şehir, örn. İzmir -> Ankara)");

  const [first, last, year] = parsed.dateWindow.split(/[- ]/);
  const foundMonthRange = first && last && year;
  const validDate = foundMonthRange && /^[1-9]\d{3}$/.test(year) && MONTHS.indexOf(first) <= MONTHS.indexOf(last);
  if (!validDate) issues.push("- Tarih aralığı (aynı yıl içinde sıralı aylar, örn. Eylül-Kasım 2027)");

  const safeSource = /\bfixture\b/.test(text) && !parsed.source && !/(?:\b\w+:\/\/|\bwww\.)/i.test(input);
  if (!safeSource) issues.push("- Kaynak olarak 'yerel fixture' yaz");

  const schedule = getSchedule(text, parsed.frequency);
  if (!schedule) issues.push("- Kontrol sıklığı (günde 1, 2 veya 3 kez ya da haftada bir)");

  const rule = getPriceRule(input);
  if (!rule) issues.push("- Bildirim koşulu (ör. 6.000 TL altına düşerse veya 6.000 TL üstüne çıkarsa)");

  const data = {
    origin: validRoute ? parsed.origin : "",
    destination: validRoute ? parsed.destination : "",
    dateWindow: validDate ? parsed.dateWindow : "",
    source: safeSource ? FIXTURE_SOURCE : "",
    frequency: schedule?.label ?? "",
    schedule,
    ...rule,
  };
  return { issues, data };
}
