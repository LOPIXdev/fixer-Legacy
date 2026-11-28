// Sanitized Product V0.5 Playwright source reference. The command-line entry point is disabled.

const fs = require("fs");
const path = require("path");

const CONFIG_PATH = path.join(__dirname, "allowed_urls.json");
const SCREENSHOT_DIR = path.join(__dirname, "..", "screenshots");
function fail(message, extra = {}) {
  const payload = { success: false, error: message, ...extra };
  process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
  process.exit(1);
}

function loadAllowedUrls() {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  } catch (error) {
    fail("allowed_urls.json okunamadi veya gecersiz.", {
      configPath: CONFIG_PATH,
      details: error && error.message ? error.message : "unknown error",
    });
  }

  if (!parsed || !Array.isArray(parsed.allowed_urls)) {
    fail("allowed_urls.json icinde allowed_urls dizisi yok.", {
      configPath: CONFIG_PATH,
    });
  }

  const allowedUrls = parsed.allowed_urls.filter(
    (item) => typeof item === "string" && item.trim().length > 0
  );

  if (allowedUrls.length === 0) {
    fail("allowed_urls.json bos oldugu icin helper fail-closed durdu.", {
      configPath: CONFIG_PATH,
    });
  }

  return new Set(allowedUrls);
}

function normalizeText(text) {
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

function foldText(text) {
  return (text || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .replace(/İ/g, "i");
}

function bodyIncludesAny(text, patterns) {
  const haystack = foldText(text);
  return patterns.some((pattern) => haystack.includes(foldText(pattern)));
}

function normalizeUrlForComparison(urlString) {
  if (!urlString) {
    return "";
  }
  return urlString.endsWith("/") ? urlString.slice(0, -1) : urlString;
}

function safeHostnameLabel(urlString) {
  const hostname = new URL(urlString).hostname || "unknown-host";
  return hostname.replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
}

function urlContainsBotKeyword(urlString) {
  if (!urlString) return false;
  const lower = urlString.toLowerCase();
  return (
    lower.includes("captcha") ||
    lower.includes("blocked") ||
    lower.includes("challenge") ||
    lower.includes("verif")
  );
}

async function main() {
  const targetUrl = process.argv[2];
  if (!targetUrl) {
    fail("URL zorunlu. Sadece https://example.invalid veya http://example.invalid kabul edilir.");
  }

  const allowedUrls = loadAllowedUrls();
  if (!allowedUrls.has(targetUrl)) {
    fail("Bu URL exact allowlist disinda. Helper fail-closed calisiyor.", {
      requestedUrl: targetUrl,
      allowed: false,
      allowedUrls: Array.from(allowedUrls),
    });
  }

  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const { chromium } = require("playwright");
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const hostLabel = safeHostnameLabel(targetUrl);
  const screenshotPath = path.join(
    SCREENSHOT_DIR,
    `fixer-browser-smoke-${hostLabel}-${timestamp}.png`
  );

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: "tr-TR",
      timezoneId: "Europe/Istanbul",
    });

    const page = await context.newPage();

    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    const title = await page.title();
    const currentUrl = page.url();
    const rawBodyText = await page.locator("body").innerText().catch(() => "");
    const bodyText = normalizeText(rawBodyText);
    const status = response ? response.status() : null;
    const statusText = response ? response.statusText() : null;
    const responseUrl = response ? response.url() : null;
    await page.screenshot({ path: screenshotPath, fullPage: true });

    const anomalyFlags = [];
    if (status !== null && (status < 200 || status >= 300)) {
      anomalyFlags.push("non_2xx_status");
    }
    if (
      bodyIncludesAny(title, [
        "sayfa bulunamadi",
        "not found",
        "404",
        "page not found",
      ])
    ) {
      anomalyFlags.push("title_suggests_not_found");
    }
    if (
      bodyIncludesAny(bodyText, [
        "aradiginiz sayfaya ulasilamadi",
        "sayfaya erisemiyorsunuz",
        "not found",
        "access denied",
        "forbidden",
        "blocked",
      ])
    ) {
      anomalyFlags.push("body_suggests_not_found_or_block");
    }
    if (
      normalizeUrlForComparison(currentUrl) !==
      normalizeUrlForComparison(targetUrl)
    ) {
      anomalyFlags.push("final_url_changed");
    }
    if (urlContainsBotKeyword(currentUrl)) {
      anomalyFlags.push("bot_detected");
    }

    const result = {
      requestedUrl: targetUrl,
      allowed: true,
      success: true,
      status,
      statusText,
      responseUrl,
      currentUrl,
      title,
      bodyText,
      bodyTextLength: bodyText.length,
      screenshotPath,
      anomalyFlags,
    };

    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }
}

