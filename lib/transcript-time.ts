import type { ImportedMessage } from "./conversation";

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const clockPattern = /(?:^|[t\s,])(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(am|pm)?\s*(z|[+-]\d{2}:?\d{2})?$/i;
const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const morning = /^\s*(?:good morning\b|morning[!.]?\s*$|gm\b|just woke up)/i;
const night = /^\s*(?:good\s?night\b|gn\b|sleep well\b|talk tomorrow\b|going to bed\b)/i;

function zonedClock(timeZone?: string) {
  const options = {
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23",
  } as const;
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: timeZone || "UTC" });
  } catch {
    formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  }

  function localClock(timestamp: number) {
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  }
  function utcClock(local: number) {
    const candidate = local + (local - localClock(local));
    return local + (candidate - localClock(candidate));
  }
  return { localClock, utcClock };
}

export function transcriptTimestampParser(reference: number, timeZone?: string) {
  const { localClock, utcClock } = zonedClock(timeZone);
  const referenceDate = localClock(reference);
  const referenceDay = Math.floor(referenceDate / day) * day;

  return (input: string, previous?: string): { time: string; estimatedTime?: true } | undefined => {
    const text = input.trim();
    const clock = clockPattern.exec(text);
    const dateText = (clock ? text.slice(0, clock.index) : text).replace(/\s+at\s*$/i, "").replace(/[\s,]+$/, "").trim();
    const numeric = /^(\d{1,4})([-/.])(\d{1,2})\2(\d{1,4})$/.exec(dateText);
    const relative = /^(today|yesterday)$/i.exec(dateText);
    const weekday = weekdays.indexOf(dateText.toLowerCase());
    let date: number;

    if (numeric) {
      const [, first, , middle, last] = numeric;
      const iso = first.length === 4;
      const dayFirst = !iso && Number(first) > 12;
      const yearText = iso ? first : last;
      const year = yearText.length === 2 ? Number(yearText) + (Number(yearText) < 70 ? 2000 : 1900) : Number(yearText);
      const month = Number(iso || dayFirst ? middle : first) - 1;
      const dateOfMonth = Number(dayFirst ? first : iso ? last : middle);
      date = Date.UTC(year, month, dateOfMonth);
      const check = new Date(date);
      if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month || check.getUTCDate() !== dateOfMonth) return;
    } else if (relative) {
      date = referenceDay - (relative[1].toLowerCase() === "yesterday" ? day : 0);
    } else if (weekday >= 0) {
      const prior = previous ? Math.floor(localClock(Date.parse(previous)) / day) * day : referenceDay;
      const priorWeekday = new Date(prior).getUTCDay();
      date = previous ? prior + ((weekday - priorWeekday + 7) % 7) * day
        : prior - ((priorWeekday - weekday + 7) % 7) * day;
    } else if (!dateText && clock) {
      date = previous ? Math.floor(localClock(Date.parse(previous)) / day) * day : referenceDay;
    } else if (/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/i.test(dateText) && /\b\d{4}\b/.test(dateText)) {
      date = Date.parse(`${dateText} UTC`);
    } else {
      return;
    }

    if (!Number.isFinite(date)) return;
    const [, rawHour, rawMinute, rawSecond, period, zone] = clock ?? [];
    const hours = clock ? Number(rawHour) : 12;
    const minutes = Number(rawMinute ?? 0);
    const seconds = Number(rawSecond ?? 0);
    if (hours > 23 || (period && (hours < 1 || hours > 12)) || minutes > 59 || seconds > 59) return;
    const clockHour = period ? hours % 12 + (period.toLowerCase() === "pm" ? 12 : 0) : hours;
    let local = date + clockHour * hour + minutes * minute + seconds * 1000;
    if (!dateText && previous && localClock(Date.parse(previous)) - local > 12 * hour) local += day;

    // A written offset wins. Otherwise interpret the written clock in the importer's time zone.
    const timestamp = zone ? Date.parse(new Date(local).toISOString().slice(0, -1) + zone.toUpperCase()) : utcClock(local);
    if (!Number.isFinite(timestamp)) return;
    return {
      time: new Date(timestamp).toISOString(),
      ...((!clock || !dateText || relative || weekday >= 0) && { estimatedTime: true as const }),
    };
  };
}

function estimatedGap(messages: ImportedMessage[], index: number) {
  const previous = messages[index - 1];
  const current = messages[index];
  if (morning.test(current.text) && messages.slice(Math.max(0, index - 4), index).some(({ text }) => night.test(text))) return 10 * hour;
  if (/\b(?:just saw (?:this|your message)|sorry (?:for the late reply|i took so long))\b/i.test(current.text)) return 45 * minute;
  const typingSeconds = Math.min(55, Math.ceil(current.text.length / 6));
  return (typingSeconds + (current.author === previous.author ? 8 : 32)) * 1000;
}

export function estimateImportedTimes(messages: ImportedMessage[], reference: number, timeZone?: string): ImportedMessage[] {
  if (messages.every(({ time }) => time && Number.isFinite(Date.parse(time)))) return messages;

  const offsets: number[] = [];
  const anchors: { index: number; time: number }[] = [];
  messages.forEach((message, index) => {
    offsets.push(index ? offsets[index - 1] + estimatedGap(messages, index) : 0);
    const time = message.time ? Date.parse(message.time) : NaN;
    if (Number.isFinite(time)) anchors.push({ index, time });
  });

  const { localClock, utcClock } = zonedClock(timeZone);
  const lastWritten = anchors.at(-1)?.time ?? -Infinity;
  const cutoff = lastWritten > reference ? Infinity : reference;
  let next = 0;
  let before: (typeof anchors)[number] | undefined;
  let previousTime = -Infinity;
  return messages.map((message, index) => {
    const after = anchors[next];
    if (after?.index === index) {
      next++;
      before = after;
      previousTime = after.time;
      return message;
    }
    let time = reference - day - (offsets.at(-1)! - offsets[index]);
    if (before && after) {
      const fraction = (offsets[index] - offsets[before.index]) / (offsets[after.index] - offsets[before.index]);
      time = before.time + fraction * (after.time - before.time);
    } else if (before) {
      time = before.time + offsets[index] - offsets[before.index];
    } else if (after) {
      time = after.time - (offsets[after.index] - offsets[index]);
    }
    const latest = after?.time ?? cutoff;
    if (latest >= previousTime) {
      const suggestedHour = morning.test(message.text) ? 9 : night.test(message.text) ? 22 : undefined;
      if (suggestedHour !== undefined) {
        const date = Math.floor(localClock(time) / day) * day;
        const candidates = [-day, 0, day].map((shift) => utcClock(date + shift + suggestedHour * hour))
          .filter((candidate) => candidate >= previousTime && candidate <= latest);
        if (candidates.length) {
          time = candidates.reduce((closest, candidate) => Math.abs(candidate - time) < Math.abs(closest - time) ? candidate : closest);
          before = { index, time };
        }
      }
      time = Math.min(latest, Math.max(time, previousTime));
    }
    previousTime = time;
    return { ...message, time: new Date(time).toISOString(), estimatedTime: true };
  });
}
