"""Product V0.5 price-text excerpt from the historical Python worker."""

import re


# --- Price regex ---
PRICE_RE = re.compile(
    r'(\d[\d.]*\d|\d)[\s\xa0 ]*(TL|TRY|₺|EUR|USD)',
    re.UNICODE,
)


def parse_price(s: str) -> float | None:
    """Turkish number format: '4.316' → 4316.0, '1.234,50' → 1234.50"""
    s = s.strip().replace("\xa0", "").replace(" ", "").replace(" ", "")
    try:
        if "," in s:
            s = s.replace(".", "").replace(",", ".")
        else:
            parts = s.split(".")
            if len(parts) > 1 and len(parts[-1]) == 3:
                s = s.replace(".", "")
        return float(s)
    except Exception:
        return None


def extract_prices(text: str) -> list[tuple[float, str]]:
    """Return (price_float, currency) pairs from text, filtering out <= 100."""
    results = []
    for num_str, cur in PRICE_RE.findall(text):
        val = parse_price(num_str)
        if val is not None and val > 100:
            results.append((val, cur.upper().replace("₺", "TL")))
    return results
