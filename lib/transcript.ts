export const MAX_TRANSCRIPT_LENGTH = 200_000;
export const MAX_SPEAKER_LENGTH = 80;

export function readTranscriptMessages(text: string) {
  const messages: { speaker: string; text: string }[] = [];
  let current: (typeof messages)[number] | undefined;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/^[\u200e\u200f\ufeff]+/, "");
    const withoutTimestamp = line
      .replace(/^\[[^\]]*\d[^\]]*\]\s*/, "")
      .replace(/^\d[\d/.-]+,?\s+\d.*?\s+-\s+/, "");
    const match = withoutTimestamp.match(/^([^:\n]{1,80}):[ \t]+(\S.*)$/);
    if (match) {
      const [, label, message] = match;
      const name = label.trim();
      if (name) {
        current = { speaker: name, text: message };
        messages.push(current);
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
  messages: ReturnType<typeof readTranscriptMessages>, selectedSpeaker: string,
): ImportedMessage[] {
  return messages.map(({ speaker, text }) => ({
    author: speaker === selectedSpeaker ? "assistant" : "user",
    text,
  }));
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
import type { ImportedMessage } from "./conversation";
