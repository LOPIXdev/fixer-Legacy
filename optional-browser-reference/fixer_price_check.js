// Product V0.5 price-extraction excerpt. Consumes a supplied Playwright page.

// --- Price extraction ---

const CURRENCY_PATTERN = /(\d[\d.,\s]{1,12})\s*(TL|₺|TRY|EUR|USD|GBP|CHF)/i;

function parsePriceNumber(raw) {
  // Remove thousands separators (. or space), normalise decimal comma
  const cleaned = raw.replace(/\./g, "").replace(/,/g, ".").replace(/\s/g, "");
  const num = parseFloat(cleaned);
  return isFinite(num) ? num : null;
}

async function extractCheapestPrice(page) {
  // Strategy A: data-testid containing "price"
  const testIdCandidates = await page
    .locator('[data-testid*="price"]')
    .allInnerTexts()
    .catch(() => []);

  // Strategy B: specific Skyscanner BPK price class variants
  const bpkCandidates = await page
    .locator('[class*="BpkText"][class*="xl"], [class*="price"], [class*="Price"]')
    .allInnerTexts()
    .catch(() => []);

  // Strategy C+D: regex scan over full body text
  const bodyText = await page.locator("body").innerText().catch(() => "");
  const regexMatches = [];
  let m;
  const re = new RegExp(CURRENCY_PATTERN.source, "gi");
  while ((m = re.exec(bodyText)) !== null) {
    regexMatches.push(m[0].trim());
  }

  const allTexts = [...testIdCandidates, ...bpkCandidates, ...regexMatches];

  const prices = [];
  for (const text of allTexts) {
    const match = CURRENCY_PATTERN.exec(text);
    if (match) {
      const num = parsePriceNumber(match[1]);
      const currency = match[2].toUpperCase().replace("₺", "TL");
      if (num !== null && num > 0 && num < 1_000_000) {
        prices.push({ num, currency, raw: text.trim() });
      }
    }
  }

  if (prices.length === 0) {
    return { cheapestPrice: null, currency: null, priceText: null, pricesFound: 0 };
  }

  prices.sort((a, b) => a.num - b.num);
  const cheapest = prices[0];
  return {
    cheapestPrice: cheapest.num,
    currency: cheapest.currency,
    priceText: cheapest.raw,
    pricesFound: prices.length,
  };
}
