import { normalizeFixtureAmount } from "./price.mjs";

export const FIXTURE_SOURCE = "yerel fixture";
export const FIXTURE_CURRENCY = "TRY";
export const DEFAULT_FIXTURE = "alarm-800";

// Authored test observations. These sequences do not describe actual flight fares.
const profiles = {
  [DEFAULT_FIXTURE]: ["840,00", 780, 760, 830, 790],
  "sinir-ve-hatalar": [800, 780, "fiyat 760 TL", { amount: 760, currency: "EUR" }, new Error("Kurgusal fixture hatası"), 760],
};

export const FIXTURE_IDS = Object.keys(profiles);

export function observeFixture(fixtureId, index, dueAt) {
  const entry = profiles[fixtureId][index];
  if (entry instanceof Error) throw entry;
  if (entry === undefined) throw new Error("Fixture dizisinde başka gözlem yok.");

  const fields = typeof entry === "object"
    ? entry
    : { amount: normalizeFixtureAmount(entry), currency: FIXTURE_CURRENCY };
  return { ...fields, source: FIXTURE_SOURCE, observed_at: dueAt };
}
