import type { ImportedMessage } from "./conversation";

const filler = new Set((
  "a about actually all am an and are as at bc be been but by can could did do does dont down else for from get " +
  "got had has have he hey hi him his how i if im in is it its just kinda know like literally lol lmao me mean " +
  "mentioned more my of oh ok okay on one or out please remember right said say she so some tell that the their " +
  "them then there they thing this though to u up ur us was we were what whats when where which who whos why will " +
  "with would yeah yesterday you your"
).split(" "));

const precedingMessages = 12;
const followingMessages = 8;
const excerptLimit = 2;

function normalize(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

function words(text: string) {
  return normalize(text).match(/[\p{L}\p{N}]+/gu) ?? [];
}

function terms(text: string) {
  return [...new Set(words(text).filter((word) => word.length >= 2 && word.length <= 36 && !filler.has(word)))].slice(-12);
}

function distanceWithin(word: string, candidate: string, limit: number) {
  if (Math.abs(word.length - candidate.length) > limit) return Infinity;
  let previous = Array.from({ length: candidate.length + 1 }, (_, index) => index);
  for (let i = 1; i <= word.length; i++) {
    const current = [i];
    for (let j = 1; j <= candidate.length; j++) {
      const substitution = word[i - 1] === candidate[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + substitution);
    }
    if (Math.min(...current) > limit) return Infinity;
    previous = current;
  }
  return previous[candidate.length];
}

function excerptText(text: string, matches: Map<string, number>) {
  if (text.length <= 300) return text;
  const anchor = [...text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].find((match) => matches.has(normalize(match[0])));
  const start = Math.max(0, (anchor?.index ?? 0) - 100);
  return `${start ? "…" : ""}${text.slice(start, start + 300)}${start + 300 < text.length ? "…" : ""}`;
}

export function relevantTranscriptExcerpts(history: ImportedMessage[], query: string) {
  const keywords = terms(query);
  if (!history.length || !keywords.length) return [];

  const indexed = history.map(({ text }) => new Set(words(text)));
  const frequency = new Map<string, number>();
  for (const entry of indexed) {
    for (const word of entry) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  }

  const matches = new Map<string, number>();
  for (const keyword of keywords) {
    const exact = frequency.get(keyword);
    if (exact) {
      matches.set(keyword, 2 + 1 / Math.sqrt(exact));
      continue;
    }
    if (keyword.length < 5) continue;
    const limit = keyword.length >= 7 ? 2 : 1;
    const close = [...frequency.keys()].flatMap((candidate) => {
      const distance = distanceWithin(keyword, candidate, limit);
      return distance <= limit ? [{ candidate, distance }] : [];
    }).sort((a, b) => a.distance - b.distance || frequency.get(a.candidate)! - frequency.get(b.candidate)!);
    for (const { candidate, distance } of close.slice(0, 3)) {
      const weight = (1 + 1 / Math.sqrt(frequency.get(candidate)!)) / distance;
      matches.set(candidate, Math.max(weight, matches.get(candidate) ?? 0));
    }
  }

  const ranked = indexed.map((entry, index) => ({
    index, score: [...entry].reduce((total, word) => total + (matches.get(word) ?? 0), 0),
  })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score || a.index - b.index);

  const ranges: { start: number; end: number }[] = [];
  for (const { index } of ranked) {
    const start = Math.max(0, index - precedingMessages);
    const end = Math.min(history.length, index + followingMessages + 1);
    if (ranges.some((range) => start < range.end && end > range.start)) continue;
    ranges.push({ start, end });
    if (ranges.length === excerptLimit) break;
  }

  return ranges.sort((a, b) => a.start - b.start).map(({ start, end }) => (
    history.slice(start, end).map(({ author, text, time, estimatedTime }) => ({
      speaker: author === "assistant" ? "contact" : "user",
      text: excerptText(text, matches),
      ...(time && !estimatedTime && { time }),
    }))
  ));
}
