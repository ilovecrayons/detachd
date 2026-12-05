import { messageCountReply, REPLY_LIMIT, RESERVED_REPLY_START, WARM_REPLY_LIMIT } from "./conversation";
import type { Conversation, Turn } from "./conversation";

export function demoConversation(): Conversation {
  const now = Date.now();
  return {
    name: "Alex",
    avatar: "/thread/alex.webp",
    closed: false,
    turns: [
      {
        id: "demo-first-turn",
        sentAt: new Date(now - 22 * 60_000).toISOString(),
        repliedAt: new Date(now - 21 * 60_000).toISOString(),
        message: "Did you find the river trail?",
        reply: ["yeah, i went after the rain."],
      },
      {
        id: "demo-photo-turn",
        sentAt: new Date(now - 19 * 60_000).toISOString(),
        repliedAt: new Date(now - 17 * 60_000).toISOString(),
        message: "Send me a photo when you can.",
        replyPhoto: "/thread/river.webp",
        reply: ["it was so quiet out there.", "had the whole trail to myself."],
      },
      {
        id: "demo-last-turn",
        sentAt: new Date(now - 15 * 60_000).toISOString(),
        repliedAt: new Date(now - 14 * 60_000).toISOString(),
        message: "It’s so green after the rain.",
        reply: ["yeah. worth getting my shoes wet."],
      },
    ],
  };
}

function demoReply(number: number, hasPhoto: boolean) {
  if (number === REPLY_LIMIT) return ["i think this is where we leave it. take care."];
  if (number >= RESERVED_REPLY_START) return ["i need some space now. take care."];
  if (number > WARM_REPLY_LIMIT) return ["yeah, i understand."];
  if (hasPhoto) return ["thanks for sharing that."];
  const replies = [
    ["i get that.", "some days just hit differently.", "the rain always does that to me"],
    ["yeah. that makes sense."],
    ["i hear you.", "take your time."],
  ];
  return replies[(number - 1) % replies.length];
}


export function completeDemoTurn(session: Conversation, draft: Omit<Turn, "reply" | "repliedAt">): Conversation {
  const number = session.turns.length + 1;
  const countReply = messageCountReply(session, draft.message, draft.messages?.length ?? 1);
  return {
    ...session,
    closed: number >= REPLY_LIMIT,
    turns: [...session.turns, {
      ...draft,
      repliedAt: new Date().toISOString(),
      reply: countReply ? [countReply] : demoReply(number, Boolean(draft.photo)),
      replyDelivery: "burst",
    }],
  };
}
