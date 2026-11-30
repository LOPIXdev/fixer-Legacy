export const TIME_ZONE = "Europe/Istanbul";

// Product V0.5's supported daily and Monday slots, with local rather than cron execution.
const schedules = {
  "gunde 1 kere": { label: "günde 1 kez", times: ["09:00"], weekdays: null },
  "gunde 2 kere": { label: "günde 2 kez", times: ["09:00", "18:00"], weekdays: null },
  "gunde 3 kere": { label: "günde 3 kez", times: ["08:00", "14:00", "20:00"], weekdays: null },
  "haftada 1 kere": { label: "haftada 1 kez (Pazartesi)", times: ["09:00"], weekdays: [1] },
};

export function fixtureSchedule(frequency) {
  return Object.hasOwn(schedules, frequency) ? { ...schedules[frequency], timezone: TIME_ZONE } : null;
}

export function isFixtureSchedule(schedule) {
  if (schedule?.timezone !== TIME_ZONE) return false;
  return Object.values(schedules).some(entry =>
    JSON.stringify(entry.times) === JSON.stringify(schedule.times) &&
    JSON.stringify(entry.weekdays) === JSON.stringify(schedule.weekdays)
  );
}

const formatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function istanbulMinute(instant) {
  const parts = Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function parseIstanbulMinute(local) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2} \d{2}:\d{2}$/.test(local)) return NaN;
  const asUtc = value => Date.parse(`${value.replace(" ", "T")}:00Z`);
  const guess = asUtc(local);
  if (!Number.isFinite(guess)) return NaN;
  const instant = 2 * guess - asUtc(istanbulMinute(guess));
  return Number.isFinite(instant) && istanbulMinute(instant) === local ? instant : NaN;
}

export function currentTime(state, injectedNow) {
  return state.clock_at ?? injectedNow;
}

export function nextOccurrence(schedule, after) {
  const date = new Date(`${istanbulMinute(after).slice(0, 10)}T00:00:00Z`);
  for (let day = 0; day <= 7; day++) {
    if (schedule.weekdays === null || schedule.weekdays.includes(date.getUTCDay())) {
      const localDate = date.toISOString().slice(0, 10);
      for (const time of schedule.times) {
        const candidate = parseIstanbulMinute(`${localDate} ${time}`);
        if (candidate > after) return new Date(candidate).toISOString();
      }
    }
    date.setUTCDate(date.getUTCDate() + 1);
  }
  throw new Error("Yerel izleme planında sonraki kontrol hesaplanamadı.");
}
