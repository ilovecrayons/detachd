export const REPLY_LIMIT = 100;
export const WARM_REPLY_LIMIT = 30;
export const RESERVED_REPLY_START = 71;
export const MAX_MESSAGE_LENGTH = 4_000;
export const MAX_PHOTO_LENGTH = 360_000;

export function isJpegPhoto(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_PHOTO_LENGTH
    && /^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/.test(value);
}

export type ReplyTarget = { turnId: string; bubble?: number | "photo"; sentIndex?: number };
export type QuotedMessage = { text: string; author: "user" | "assistant"; target?: ReplyTarget };
export type ImportedMessage = { author: "user" | "assistant"; text: string; time?: string; estimatedTime?: true };

export type Turn = {
  id: string;
  message: string;
  initiated?: true;
  messages?: string[];
  reply: string | string[];
  replyDelivery?: "burst" | "separate";
  replyReaction?: "love" | "like";
  sentAt?: string;
  repliedAt?: string;
  quote?: QuotedMessage;
  photo?: string;
  replyPhoto?: string;
};

export type Conversation = {
  name: string;
  avatar?: string;
  turns: Turn[];
  importedMessages?: ImportedMessage[];
  closed: boolean;
};

export function canStartCheckIn(conversation: Conversation) {
  return !conversation.closed && conversation.turns.length < WARM_REPLY_LIMIT && !conversation.turns.at(-1)?.initiated;
}

export function messageCounts(conversation: Conversation, currentOutgoing: number) {
  const chat = { outgoing: currentOutgoing, incoming: 0 };
  for (const turn of conversation.turns) {
    if (!turn.initiated) chat.outgoing += turn.messages?.length ?? 1;
    chat.incoming += Array.isArray(turn.reply) ? turn.reply.length : 1;
    if (turn.replyPhoto) chat.incoming++;
  }
  const imported = { outgoing: 0, incoming: 0 };
  for (const message of conversation.importedMessages ?? []) {
    if (message.author === "user") imported.outgoing++;
    else imported.incoming++;
  }
  return {
    chat, imported,
    all: { outgoing: chat.outgoing + imported.outgoing, incoming: chat.incoming + imported.incoming },
  };
}

export function messageCountReply(conversation: Conversation, message: string, currentOutgoing: number) {
  const question = message.trim().toLowerCase();
  if (!/\bhow many\s+(?:(?:total|chat|old|imported)\s+)?(?:messages|texts|bubbles)\b/.test(question)) return;
  if (/\b(today|yesterday|tomorrow|since|before|after|last|during|about|mention|contain|include the word)\b/.test(question)
      || /\b(?:should|could|can|will|would) (?:i|you|we)\b/.test(question)) return;
  const counts = messageCounts(conversation, currentOutgoing);
  const importedOnly = /\b(imported|original|old)\b/.test(question);
  const chatOnly = /\b(this chat|this thread|in the app|here)\b/.test(question);
  const scope = importedOnly ? counts.imported : chatOnly ? counts.chat : counts.all;
  const total = scope.outgoing + scope.incoming;
  const qualifier = importedOnly ? "in the import" : chatOnly ? "in this chat so far" : "so far";
  const askOutgoing = /\bi (?:sent|send|have sent)\b/.test(question) || /\b(?:did|have) i\b/.test(question);
  const askIncoming = /\byou (?:sent|send|have sent)\b/.test(question) || /\b(?:did|have) you\b/.test(question);
  const answer = askOutgoing && !askIncoming ? `you sent ${scope.outgoing} ${qualifier}`
    : askIncoming && !askOutgoing ? `i sent ${scope.incoming} ${qualifier}`
    : `${total} ${qualifier}, ${scope.outgoing} from you and ${scope.incoming} from me`;
  return conversation.turns.length + 1 === REPLY_LIMIT ? `${answer}. i’m going to leave it there. take care.` : answer;
}

export function replyKey({ turnId, bubble, sentIndex }: ReplyTarget) {
  if (sentIndex !== undefined) return `${turnId}:out-${sentIndex}`;
  return bubble === undefined ? turnId : `${turnId}:${bubble}`;
}

export function findQuote(turns: Turn[], target: ReplyTarget): QuotedMessage | undefined {
  const turn = turns.find(({ id }) => id === target.turnId);
  if (!turn) return;
  if (target.sentIndex !== undefined) {
    if (!Number.isInteger(target.sentIndex) || target.sentIndex < 0) return;
    const text = turn.messages?.[target.sentIndex];
    if (text) return { text, author: "user", target: { turnId: turn.id, sentIndex: target.sentIndex } };
    return;
  }
  if (target.bubble === undefined) {
    if (turn.initiated) return;
    return { text: turn.message || "Photo", author: "user", target: { turnId: turn.id } };
  }
  if (target.bubble === "photo") {
    return turn.replyPhoto
      ? { text: "Photo", author: "assistant", target: { turnId: turn.id, bubble: "photo" } }
      : undefined;
  }
  if (!Number.isInteger(target.bubble) || target.bubble < 0) return;
  const replies = Array.isArray(turn.reply) ? turn.reply : [turn.reply];
  const text = replies[target.bubble];
  if (text) return { text, author: "assistant", target: { turnId: turn.id, bubble: target.bubble } };
}

export function instructionsForReply(number: number) {
  if (number === REPLY_LIMIT) {
    return "Give a brief, respectful goodbye. State clearly that this conversation ends here. Avoid questions, invitations to talk again, or wording that implies a temporary pause.";
  }
  if (number >= RESERVED_REPLY_START) {
    return "Keep replies short and emotionally reserved. A blunt boundary or a short expression of frustration can fit an ongoing argument. Avoid follow-up questions or anything that encourages restarting the relationship.";
  }
  if (number > WARM_REPLY_LIMIT) {
    return "Normally respond in a matter-of-fact, less intimate way. Let the current exchange set the mood. Reduce reassurance, pet names, and follow-up questions as the conversation progresses.";
  }
  return "Sound conversational and familiar using the style profile. Let warmth, annoyance, or other feelings follow the exchange. Avoid romantic promises or encouraging reliance on this chat.";
}
