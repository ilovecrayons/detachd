import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { addImportedMessages, closeSession, createSession, deleteSession, readSession } from "../../../lib/db";
import {
  errorResponse, generateProfile, modelError, publicSession, SESSION_COOKIE, sessionId,
} from "../../../lib/server";
import { importedMessages, MAX_SPEAKER_LENGTH, MAX_TRANSCRIPT_LENGTH, readTranscriptMessages, transcriptSpeakerStyle } from "../../../lib/transcript";

export const runtime = "nodejs";

function importTimeZone(value: unknown) {
  return typeof value === "string" && value.length <= 100 ? value : undefined;
}

export function GET(request: NextRequest) {
  const id = sessionId(request);
  const session = id ? readSession(id) : null;
  return NextResponse.json({ session: session && publicSession(session) }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  const currentId = sessionId(request);
  if (currentId && readSession(currentId)) {
    return errorResponse("Delete the current conversation before importing another.", 409);
  }

  const body = await request.json().catch(() => null);
  const transcript = body?.transcript;
  const speaker = body?.speaker;
  if (typeof transcript !== "string" || typeof speaker !== "string"
      || speaker.length > MAX_SPEAKER_LENGTH || transcript.length > MAX_TRANSCRIPT_LENGTH) {
    return errorResponse("Provide a labeled transcript of up to 200,000 characters and select a speaker.", 400);
  }

  const reference = Date.now();
  const timeZone = importTimeZone(body.timeZone);
  const history = readTranscriptMessages(transcript, timeZone, reference);
  const previousMessages = importedMessages(history, speaker, reference, timeZone);
  const { messages, runs } = transcriptSpeakerStyle(previousMessages);
  if (!messages.length) {
    return errorResponse("No messages matched the selected speaker. Check the transcript labels.", 400);
  }

  let profile: string;
  try {
    profile = await generateProfile(messages, runs);
  } catch (error) {
    return modelError(error);
  }

  const id = randomUUID();
  createSession(id, speaker, profile, previousMessages);
  const response = NextResponse.json({
    session: { name: speaker, turns: [], importedMessages: previousMessages, closed: false },
  }, { status: 201 });
  response.cookies.set(SESSION_COOKIE, id, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "strict",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}

export async function PUT(request: NextRequest) {
  const id = sessionId(request);
  const session = id ? readSession(id) : null;
  if (!id || !session) return errorResponse("Conversation not found.", 404);
  if (session.importedMessages?.length) return errorResponse("This conversation already has imported history.", 409);

  const body = await request.json().catch(() => null);
  const transcript = body?.transcript;
  if (typeof transcript !== "string" || transcript.length > MAX_TRANSCRIPT_LENGTH) {
    return errorResponse("Provide a labeled transcript of up to 200,000 characters.", 400);
  }
  const reference = Date.now();
  const timeZone = importTimeZone(body.timeZone);
  const history = readTranscriptMessages(transcript, timeZone, reference);
  const name = history.find(({ speaker }) => speaker.toLowerCase() === session.name.toLowerCase())?.speaker;
  if (!name) return errorResponse("The transcript must include the contact in this conversation.", 400);
  const firstTurn = Date.parse(session.turns[0]?.sentAt ?? session.turns[0]?.repliedAt ?? "");
  const previousMessages = importedMessages(history, name, Number.isFinite(firstTurn) ? Math.min(firstTurn, reference) : reference, timeZone);
  const { messages, runs } = transcriptSpeakerStyle(previousMessages);
  const profile = await generateProfile(messages, runs, true);
  if (!addImportedMessages(id, previousMessages, profile)) {
    return errorResponse("This conversation already has imported history.", 409);
  }

  const updated = readSession(id);
  if (!updated) return errorResponse("Conversation not found.", 404);
  return NextResponse.json({ session: publicSession(updated) });
}

export function PATCH(request: NextRequest) {
  const id = sessionId(request);
  if (!id) return errorResponse("Conversation not found.", 404);
  closeSession(id);
  const session = readSession(id);
  if (!session) return errorResponse("Conversation not found.", 404);
  return NextResponse.json({ session: publicSession(session) });
}

export function DELETE(request: NextRequest) {
  const id = sessionId(request);
  if (id) deleteSession(id);
  const response = NextResponse.json({ session: null });
  response.cookies.delete(SESSION_COOKIE);
  return response;
}
