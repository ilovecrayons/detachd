import { NextRequest, NextResponse } from "next/server";
import { canStartCheckIn, findQuote, isJpegPhoto, MAX_MESSAGE_LENGTH, REPLY_LIMIT } from "../../../lib/conversation";
import type { QuotedMessage, Turn } from "../../../lib/conversation";
import { readSession, saveTurn } from "../../../lib/db";
import { errorResponse, generateReply, modelError, publicSession, sessionId } from "../../../lib/server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const id = sessionId(request);
  const session = id ? readSession(id) : null;
  if (!id || !session) return errorResponse("Conversation not found.", 404);

  const body = await request.json().catch(() => null);
  const initiated = body?.initiated === true;
  const messages = Array.isArray(body?.messages) && body.messages.length >= 2 && body.messages.length <= 5
    && body.messages.every((text: unknown) => typeof text === "string" && text.trim())
    ? body.messages.map((text: string) => text.trim()) as string[]
    : undefined;
  const message = messages?.join("\n") ?? (typeof body?.message === "string" ? body.message.trim() : "");
  const photo = body?.photo;
  if (photo !== undefined && !isJpegPhoto(photo)) {
    return errorResponse("Choose a smaller photo and try again.", 400);
  }
  const turnId = body?.id;
  if ((body?.messages !== undefined && !messages) || (!initiated && !message && !photo) || message.length > MAX_MESSAGE_LENGTH || typeof turnId !== "string"
      || !/^[0-9a-f-]{36}$/.test(turnId)) {
    return errorResponse("Enter a message of up to 4,000 characters.", 400);
  }
  if (initiated && (message || photo || body?.replyTo || body?.nativeQuote !== undefined)) return errorResponse("Invalid check-in.", 400);

  if (session.turns.some((turn) => turn.id === turnId)) {
    return NextResponse.json({ session: publicSession(session) });
  }
  if (session.closed || session.turns.length >= REPLY_LIMIT) {
    return errorResponse("This conversation has ended.", 409);
  }
  if (initiated && (!canStartCheckIn(session) || body.afterTurns !== session.turns.length)) {
    return errorResponse("This conversation is no longer ready for a check-in.", 409);
  }
  const nativeQuote = body?.nativeQuote;
  let quote: QuotedMessage | undefined;
  if (nativeQuote !== undefined) {
    if (body?.replyTo || (nativeQuote?.author !== "user" && nativeQuote?.author !== "assistant")
        || typeof nativeQuote.text !== "string" || !nativeQuote.text.trim() || nativeQuote.text.length > MAX_MESSAGE_LENGTH) {
      return errorResponse("Invalid quoted iMessage.", 400);
    }
    quote = { author: nativeQuote.author, text: nativeQuote.text.trim() };
  } else if (body?.replyTo) {
    quote = findQuote(session.turns, body.replyTo);
    if (!quote) return errorResponse("That message couldn’t be found.", 400);
  }

  const sentAt = new Date().toISOString();
  let generated: Awaited<ReturnType<typeof generateReply>>;
  try {
    generated = await generateReply(session, {
      message, quote, outgoingCount: initiated ? 0 : (messages?.length ?? 1), photo, initiated,
      tapbacks: body.tapbacks === true && !initiated && session.turns.length + 1 < REPLY_LIMIT,
    });
  } catch (error) {
    return modelError(error);
  }

  const turn: Turn = {
    id: turnId, message, messages, photo, reply: generated.bubbles, replyDelivery: generated.delivery,
    replyPhoto: generated.replyPhoto, replyReaction: generated.reaction,
    ...(initiated ? { initiated: true } : { sentAt }), repliedAt: new Date().toISOString(), quote,
  };
  const closed = session.turns.length + 1 === REPLY_LIMIT;
  if (saveTurn(id, session.turns, turn, closed)) {
    return NextResponse.json({
      session: publicSession({ ...session, turns: [...session.turns, turn], closed }),
    });
  }

  const latest = readSession(id);
  if (latest?.turns.some((saved) => saved.id === turnId)) {
    return NextResponse.json({ session: publicSession(latest) });
  }
  if (!initiated && latest && !latest.closed && latest.turns.length === session.turns.length + 1
      && latest.turns.at(-1)?.initiated && saveTurn(id, latest.turns, turn, false)) {
    return NextResponse.json({ session: publicSession({ ...latest, turns: [...latest.turns, turn] }) });
  }
  return errorResponse("The conversation changed. Refresh it before sending another message.", 409);
}
