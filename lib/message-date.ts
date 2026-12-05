const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const monthDay = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const monthDayYear = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

export function formatMessageTime(date: Date) {
  return clock.format(date);
}

export function messageDayLabel(date: Date, now = new Date()) {
  const daysAgo = (localDay(now) - localDay(date)) / 86_400_000;
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo > 1 && daysAgo < 7) return weekday.format(date);
  return (date.getFullYear() === now.getFullYear() ? monthDay : monthDayYear).format(date);
}

export function showMessageDivider(timestamp?: string, previous?: string) {
  if (!timestamp) return false;
  if (!previous) return true;
  const date = new Date(timestamp);
  const before = new Date(previous);
  return localDay(date) !== localDay(before) || Math.abs(date.getTime() - before.getTime()) >= 3_600_000;
}
