// Product V0.5 fixer_price_monitor.js used Turkish grouping and strict lt/gt checks.
// The fixture adapter accepts whole price fields only. The engine accepts typed amounts.
export function isPriceAmount(amount) {
  if (typeof amount !== "number" || amount <= 0) return false;
  const minorUnits = Math.round(amount * 100);
  return Number.isSafeInteger(minorUnits) && minorUnits / 100 === amount;
}

export function normalizeFixtureAmount(value) {
  let amount = value;
  if (typeof value === "string") {
    const text = value.trim();
    if (/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(text)) {
      amount = Number(text.replaceAll(".", "").replace(",", "."));
    } else if (/^\d+(?:\.\d{1,2})?$/.test(text)) {
      amount = Number(text);
    }
  }
  return isPriceAmount(amount) ? amount : null;
}

export function evaluateCondition(price, condition, threshold) {
  if (condition === "lt") return price < threshold;
  if (condition === "gt") return price > threshold;
  return false;
}

const formatter = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 2 });

export function formatPrice(price) {
  return `${formatter.format(price)} TL`;
}

export function conditionText(condition, threshold) {
  return `${formatPrice(threshold)} ${condition === "lt" ? "altına düşerse" : "üstüne çıkarsa"}`;
}
