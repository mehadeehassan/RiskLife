const timeZone = "Asia/Dhaka";

const localPartsFormatter = new Intl.DateTimeFormat("en-CA", {
  calendar: "iso8601",
  numberingSystem: "latn",
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function dateTimeParts(value: Date): DateTimeParts {
  const parts = localPartsFormatter.formatToParts(value);
  const number = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: number("year"),
    month: number("month"),
    day: number("day"),
    hour: number("hour"),
    minute: number("minute"),
  };
}

function sameParts(left: DateTimeParts, right: DateTimeParts) {
  return (
    left.year === right.year &&
    left.month === right.month &&
    left.day === right.day &&
    left.hour === right.hour &&
    left.minute === right.minute
  );
}

export function bangladeshLocalDateTimeToUtc(date: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    return null;

  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  if (year < 1000) return null;

  const target = { year, month, day, hour, minute };
  const calendar = new Date(Date.UTC(year, month - 1, day));
  if (
    calendar.getUTCFullYear() !== year ||
    calendar.getUTCMonth() + 1 !== month ||
    calendar.getUTCDate() !== day
  )
    return null;

  const wallClockAsUtc = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = wallClockAsUtc;
  for (let attempt = 0; attempt < 4; attempt++) {
    const local = dateTimeParts(new Date(candidate));
    const representedAsUtc = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
    );
    const next = wallClockAsUtc - (representedAsUtc - candidate);
    if (next === candidate) break;
    candidate = next;
  }

  const result = new Date(candidate);
  return sameParts(dateTimeParts(result), target) ? result : null;
}

export function utcToBangladeshLocalDateTime(value: Date) {
  if (!Number.isFinite(value.getTime())) return null;
  const parts = dateTimeParts(value);
  const date = [
    String(parts.year).padStart(4, "0"),
    String(parts.month).padStart(2, "0"),
    String(parts.day).padStart(2, "0"),
  ].join("-");
  const time = `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
  return { date, time };
}
