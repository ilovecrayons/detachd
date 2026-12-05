import type { ImportedMessage } from "./conversation";
import { estimateImportedTimes, transcriptTimestampParser } from "./transcript-time";

export const MAX_TRANSCRIPT_LENGTH = 200_000;
export const MAX_SPEAKER_LENGTH = 80;

type TranscriptMessage = Omit<ImportedMessage, "author"> & { speaker: string };

export function readTranscriptMessages(text: string, timeZone?: string, reference = Date.now()) {
  const messages: TranscriptMessage[] = [];
  const parseTime = transcriptTimestampParser(reference, timeZone);
  let current: (typeof messages)[number] | undefined;
  let heading: ReturnType<typeof parseTime>;
  let previousTime: string | undefined;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^[\u200e\u200f\ufeff]+/, "");
    const bracket = /^\[([^\]]*\d[^\]]*)\]\s*/.exec(line);
    const dashed = !bracket ? /^(.{1,65}?)\s+[-–]\s+/.exec(line) : null;
    const embedded = bracket ?? dashed;
    const time = embedded && parseTime(embedded[1], previousTime);
    const oldExport = dashed && /^\d[\d/.-]+,?\s+\d/.test(dashed[1]);
    const withoutTimestamp = embedded && (bracket || time || oldExport) ? line.slice(embedded[0].length) : line;
    const match = withoutTimestamp.match(/^([^:\n]{1,80}):[ \t]+(\S.*)$/);
    if (match) {
      const [, label, message] = match;
      const name = label.trim();
      if (name) {
        const stamp = time || heading;
        current = { speaker: name, text: message, ...stamp };
        heading = undefined;
        if (stamp) previousTime = stamp.time;
        messages.push(current);
        continue;
      }
    }

    if (!match && line.length <= 80) {
      const stamp = time || parseTime(line, previousTime);
      if (stamp && (!time || !withoutTimestamp.trim())) {
        heading = stamp;
        previousTime = stamp.time;
        continue;
      }
    }
    if (current && line.trim()) {
      current.text += "\n" + line.trim();
    }
  }

  return messages;
}

export function parseTranscript(text: string) {
  const speakers = new Map<string, string[]>();
  for (const { speaker, text: message } of readTranscriptMessages(text)) {
    const messages = speakers.get(speaker) ?? [];
    messages.push(message);
    speakers.set(speaker, messages);
  }
  return speakers;
}

export function importedMessages(
  messages: TranscriptMessage[], selectedSpeaker: string, reference: number, timeZone?: string,
): ImportedMessage[] {
  return estimateImportedTimes(messages.map(({ speaker, ...message }) => ({
    author: speaker === selectedSpeaker ? "assistant" : "user",
    ...message,
  })), reference, timeZone);
}

export function transcriptSpeakerStyle(history: ImportedMessage[]) {
  const messages: string[] = [];
  const runs: number[] = [];
  history.forEach(({ author, text, time }, index) => {
    if (author !== "assistant") return;
    messages.push(text);
    const previous = history[index - 1];
    const longPause = time && previous?.time && Math.abs(Date.parse(time) - Date.parse(previous.time)) >= 30 * 60_000;
    if (previous?.author === author && !longPause) runs[runs.length - 1]++;
    else runs.push(1);
  });
  return { messages, runs };
}

export function summarizeMessageHabits(messages: string[], runs: number[] = []) {
  const lengths = messages.map((message) => Array.from(message.trim()).length).sort((a, b) => a - b);
  const percentage = (predicate: (message: string) => boolean) =>
    Math.round(messages.filter(predicate).length * 100 / messages.length);
  return {
    sampleSize: messages.length,
    medianCharacters: lengths[Math.floor(lengths.length / 2)],
    shortMessagePercent: percentage((message) => Array.from(message.trim()).length <= 30),
    lowercaseOpeningPercent: percentage((message) => /^\p{Ll}/u.test(message.trim())),
    endsWithPeriodPercent: percentage((message) => /\.$/.test(message.trim())),
    questionPercent: percentage((message) => /\?/.test(message)),
    emojiPercent: percentage((message) => /\p{Extended_Pictographic}/u.test(message)),
    exclamationPercent: percentage((message) => /!/.test(message)),
    ...(runs.length ? {
      runCount: runs.length,
      multiBubbleRunPercent: Math.round(runs.filter((count) => count > 1).length * 100 / runs.length),
      threeOrMoreBubbleRunPercent: Math.round(runs.filter((count) => count >= 3).length * 100 / runs.length),
    } : {}),
  };
}

export function genericTextExamples(messages: string[]) {
  const everydayWords = new Set((
    "a actually ah alright am and are as at be been bruh but can cant could did do dont down dude even for " +
    "fr from get good got ha haha hahaha he hey heyy hi hii how huh i idk if ill im in is it its just know " +
    "k kk later let like literally lol lmao look love man maybe me mean meh might my nah no not now of oh " +
    "ok okay on omg or out really right rn same say see she so some sure tbh that thats the them then there " +
    "they tho though to too true u uh up ur us wait was we well were what whats when why will with wow " +
    "ya yeah yep yes you your youre yup"
  ).split(" "));
  const examples: string[] = [];
  const seen = new Set<string>();
  for (const raw of messages) {
    const text = raw.trim();
    if (text.length < 3 || text.length > 46 || /[\n\d@]/u.test(text) || /[^\p{L}\p{M}\p{Extended_Pictographic}\s.'’,!?\u200d]/u.test(text)) continue;
    const words = text.toLowerCase().replace(/['’]/g, "").match(/\p{L}+/gu) ?? [];
    if (!words.length || !words.every((word) => everydayWords.has(word))) continue;
    const normalized = words.join(" ");
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    examples.push(text);
  }
  if (examples.length <= 8) return examples;
  return Array.from({ length: 8 }, (_, index) => examples[Math.round(index * (examples.length - 1) / 7)]);
}
