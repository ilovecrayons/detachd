"use client";

import { ArrowUp, AudioLines, Camera, ChevronLeft, ChevronRight, CircleHelp, Ellipsis, FileText, FileUp, Image as PhotoIcon, Mic, Moon, Paperclip, Plus, Sun, Video, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ChangeEvent, FormEvent } from "react";
import { findQuote, MAX_MESSAGE_LENGTH, MAX_PHOTO_LENGTH, replyKey } from "../lib/conversation";
import type { Conversation, ReplyTarget, Turn } from "../lib/conversation";
import { completeDemoTurn, demoConversation } from "../lib/demo";
import { formatMessageTime, messageDayLabel, showMessageDivider } from "../lib/message-date";
import { burstPause, pauseBeforeNextBubble, readingPause, typingPause, waitForReply } from "../lib/reply-pacing";
import { MAX_TRANSCRIPT_LENGTH, parseTranscript } from "../lib/transcript";
import { ChatBubble, ChatInput, ChatMessageList } from "./chat-primitives";
import { ConversationInbox } from "./conversation-inbox";
import { useDictation } from "./use-dictation";

function encodePhoto(source: CanvasImageSource, width: number, height: number) {
  const scale = Math.min(1, 1024 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("This photo couldn’t be opened.");
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  let data = canvas.toDataURL("image/jpeg", .8);
  if (data.length > MAX_PHOTO_LENGTH) data = canvas.toDataURL("image/jpeg", .55);
  if (data.length > MAX_PHOTO_LENGTH) throw new Error("Choose a smaller photo and try again.");
  return data;
}

function DayDivider({ timestamp, estimated }: { timestamp: string; estimated?: boolean }) {
  const date = new Date(timestamp);
  const label = `${messageDayLabel(date)} ${formatMessageTime(date)}`;
  return <time className="date-divider" dateTime={timestamp} title={estimated ? "Estimated date and time" : undefined}
    aria-label={estimated ? `Estimated ${label}` : undefined}>{label}</time>;
}

async function requestSession(path: string, method: string, body?: object, signal?: AbortSignal) {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(result?.error ?? "Couldn’t complete that request. Try again.");
  }
  return result.session as Conversation | null;
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

function dismissDialog(dialog: HTMLDialogElement | null) {
  if (!dialog?.open || dialog.hasAttribute("data-closing")) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    dialog.close();
    return;
  }
  dialog.dataset.closing = "";
  const exit = dialog.getAnimations().find((animation) => "animationName" in animation
    && animation.animationName === "dialog-leave");
  if (!exit) {
    delete dialog.dataset.closing;
    dialog.close();
    return;
  }
  void exit.finished.catch(() => {}).then(() => {
    delete dialog.dataset.closing;
    if (dialog.open) dialog.close();
  });
}

function toggleTheme() {
  const current = document.documentElement.dataset.theme
    ?? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const next = current === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try {
    window.localStorage.setItem("detachd-theme", next);
  } catch {}
}

export default function Detachd() {
  const [session, setSession] = useState<Conversation | null>(null);
  const [demo, setDemo] = useState(demoConversation);
  const [importing, setImporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let active = true;
    requestSession("/api/session", "GET")
      .then((value) => { if (active) setSession(value); })
      .catch((error: unknown) => { if (active) setLoadError(errorText(error)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return (
    <div className={importing ? "site" : "site site--thread"}>
      {importing && <header className="site-header">
        <div className="site-header-inner">
          <button className="back-to-thread" type="button" onClick={() => setImporting(false)}>Back to thread</button>
        </div>
      </header>}

      {loading ? (
        <main className="site-status" role="status">
          Loading thread…
        </main>
      ) : importing ? (
        <ImportView contact={session?.name} onImport={(conversation) => { setSession(conversation); setImporting(false); }} />
      ) : (
        <ConversationView
          key={session ? "live" : demo.turns[0]?.id ?? "demo"}
          session={session ?? demo}
          setSession={session ? setSession : (value) => setDemo(value ?? demoConversation())}
          isDemo={!session}
          onImport={loadError ? undefined : () => setImporting(true)}
          loadError={loadError}
        />
      )}
    </div>
  );
}

function ImportView({ contact, onImport }: { contact?: string; onImport: (session: Conversation) => void }) {
  const [transcript, setTranscript] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [filename, setFilename] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const speakers = useMemo(() => parseTranscript(transcript), [transcript]);
  const selected = contact
    ? [...speakers.keys()].find((name) => name.toLowerCase() === contact.toLowerCase()) ?? ""
    : speakers.has(speaker) ? speaker : "";

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setReading(true);
    setError("");
    try {
      if (!file.name.toLowerCase().endsWith(".txt")) throw new Error("Choose a .txt file.");
      if (file.size > MAX_TRANSCRIPT_LENGTH * 4) throw new Error("The file is too large.");
      const text = await file.text();
      if (text.length > MAX_TRANSCRIPT_LENGTH) throw new Error("Use up to 200,000 characters.");
      if (!text.trim()) throw new Error("This file is empty.");
      setTranscript(text);
      setSpeaker("");
      setFilename(file.name);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setReading(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || reading) return;

    setBusy(true);
    setError("");
    try {
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const imported = await requestSession("/api/session", contact ? "PUT" : "POST", { transcript, speaker: selected, timeZone });
      if (imported) onImport(imported);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="onboarding">
      <div className="intro">
        {contact ? (
          <><h1>Add previous messages</h1><p>Put the original messages before your current conversation with {contact}.</p></>
        ) : (
          <><h1>A little space<br className="desktop-break" /> to let go<span>.</span></h1>
            <p>Import a transcript to personalize the simulated conversation.</p></>
        )}
      </div>

      <form className="import-card" onSubmit={submit}>
        <div className="import-heading">
          <div className="import-icon"><FileText size={23} strokeWidth={1.8} /></div>
          <div>
            <h2>Import your messages</h2>
            <p>Paste a transcript or upload a text file.</p>
          </div>
        </div>

        <label className="field-label" htmlFor="transcript">Transcript</label>
        <textarea
          id="transcript"
          className="transcript"
          maxLength={MAX_TRANSCRIPT_LENGTH}
          value={transcript}
          onChange={(event) => { setTranscript(event.target.value); setFilename(""); setError(""); }}
          placeholder={"Sam: hey, did you get home okay?\nYou: yeah, just got in"}
          aria-describedby="transcript-help"
          disabled={busy || reading}
        />
        <div className="import-file">
          <label className="upload">
            <input type="file" accept=".txt,text/plain" onChange={readFile} disabled={busy || reading} />
            <Paperclip size={16} aria-hidden="true" />
            <span>{reading ? "Reading file…" : "Upload .txt"}</span>
          </label>
          {filename && <span className="filename" title={filename}>{filename}</span>}
        </div>
        <p className="field-help" id="transcript-help">
          {contact && transcript.trim() && speakers.size > 0 && !selected
            ? `Include messages labeled ${contact}:`
            : transcript.trim() && !speakers.size
            ? "Add a name and colon before each message, like Sam: hey."
            : "Use a name before each message, like Sam: hey."}
        </p>

        {!contact && <><label className="field-label speaker-label" htmlFor="speaker">Which person is your ex?</label>
        <select
          id="speaker"
          value={selected}
          onChange={(event) => { setSpeaker(event.target.value); setError(""); }}
          disabled={!speakers.size || busy || reading}
        >
          <option value="">Select a speaker</option>
          {Array.from(speakers, ([name]) => <option key={name} value={name}>{name}</option>)}
        </select></>}

        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="primary import-submit" disabled={!selected || busy || reading}>
          {contact ? busy ? "Adding messages…" : "Add to conversation" : busy ? "Learning their writing style…" : "Start conversation"}
        </button>

        <p className="privacy"><CircleHelp size={16} aria-hidden="true" /><span>The conversation history is saved with your chat.{!contact && " Messages from the selected speaker are used to learn their writing style."}</span></p>
      </form>
    </main>
  );
}

type Outgoing = { id: string; message: string; photo: string; sentAt: string; replyTo?: ReplyTarget };

function ConversationView({
  session,
  setSession,
  isDemo,
  onImport,
  loadError,
}: {
  session: Conversation;
  setSession: (session: Conversation | null) => void;
  isDemo: boolean;
  onImport?: () => void;
  loadError: string;
}) {
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<{ outgoing: Outgoing[]; bubbles: string[]; typing: boolean; replyPhoto?: string } | null>(null);
  const [queued, setQueued] = useState<Outgoing[]>([]);
  const [lastArrival, setLastArrival] = useState<string>();
  const outbox = useRef<Outgoing[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showConversations, setShowConversations] = useState(false);
  const [inboxQuery, setInboxQuery] = useState("");
  const [searchTarget, setSearchTarget] = useState<string>();
  const [callAddress, setCallAddress] = useState("");
  const callSheet = useRef<HTMLDialogElement>(null);
  const contactSheet = useRef<HTMLDialogElement>(null);
  const [scrollRevision, setScrollRevision] = useState(0);
  const [replyTo, setReplyTo] = useState<ReplyTarget>();
  const [photo, setPhoto] = useState("");
  const [readingPhoto, setReadingPhoto] = useState(false);
  const photoPicker = useRef<HTMLInputElement>(null);
  const cameraViewer = useRef<HTMLDialogElement>(null);
  const cameraVideo = useRef<HTMLVideoElement>(null);
  const cameraStream = useRef<MediaStream | null>(null);
  const cameraRequest = useRef(0);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const attachmentsMenu = useRef<HTMLDetailsElement>(null);
  const dictation = useDictation(setDraft, setError);
  const [openPhoto, setOpenPhoto] = useState("");
  const photoViewer = useRef<HTMLDialogElement>(null);
  const replyViewer = useRef<HTMLDialogElement>(null);
  const replyHistory = useRef<HTMLDivElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const mainDraft = useRef({ text: "", photo: "" });
  const threadDrafts = useRef(new Map<string, { text: string; photo: string }>());
  const turnsWhenReplyOpened = useRef(0);
  const options = useRef<HTMLDetailsElement>(null);
  const sendController = useRef<AbortController | null>(null);
  const submittedSession = useRef<Conversation | null>(null);
  const transmitting = useRef(false);
  const playback = useRef<Promise<void>>(Promise.resolve());
  const quote = replyTo && findQuote(session.turns, replyTo);
  const activeReplyKey = replyTo && replyKey(replyTo);
  const linkedReplies = new Map<string, Conversation["turns"]>();
  for (const turn of session.turns) {
    if (!turn.quote?.target) continue;
    const key = replyKey(turn.quote.target);
    const replies = linkedReplies.get(key);
    if (replies) replies.push(turn);
    else linkedReplies.set(key, [turn]);
  }
  const focusedReplies = activeReplyKey ? linkedReplies.get(activeReplyKey) : undefined;
  const original = replyTo && session.turns.find((turn) => turn.id === replyTo.turnId);
  const originalPhoto = replyTo?.bubble === "photo" ? original?.replyPhoto
    : replyTo?.bubble === undefined && !original?.message ? original?.photo : undefined;
  const count = session.turns.length;
  const lastOutgoingTurn = session.turns.findLast((turn) => !turn.initiated);
  const imported = session.importedMessages ?? [];
  const closed = session.closed;
  const initials = session.name.trim().split(/\s+/).slice(0, 2)
    .map((word) => Array.from(word)[0]).join("").toUpperCase();
  const sharedPhotos = session.turns.slice().reverse().flatMap((turn) => [
    ...(turn.replyPhoto ? [{ id: `${turn.id}:received`, src: turn.replyPhoto }] : []),
    ...(turn.photo ? [{ id: `${turn.id}:sent`, src: turn.photo }] : []),
  ]);

  useLayoutEffect(() => {
    const history = replyHistory.current;
    if (history) history.scrollTop = history.scrollHeight;
  }, [activeReplyKey, focusedReplies?.length, pending, queued.length]);

  useEffect(() => () => sendController.current?.abort(), []);
  useEffect(() => () => {
    cameraRequest.current++;
    cameraStream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if ((!message && !photo) || closed || readingPhoto || dictation.listening || submittedSession.current?.closed) return;
    const outgoing = { id: crypto.randomUUID(), message, photo, sentAt: new Date().toISOString(), replyTo };
    outbox.current.push(outgoing);
    setQueued((items) => [...items, outgoing]);
    setSearchTarget(undefined);
    setDraft("");
    setPhoto("");
    setError("");
    composerInput.current?.focus({ preventScroll: true });
    if (!transmitting.current) void deliver(submittedSession.current ?? session);
  }

  function playReply(updated: Conversation, generated: Turn, outgoing: Outgoing[], signal: AbortSignal) {
    playback.current = playback.current.then(async () => {
      signal.throwIfAborted();
      const ids = new Set(outgoing.map(({ id }) => id));
      setQueued((items) => items.filter(({ id }) => !ids.has(id)));
      setPending({ outgoing, bubbles: [], typing: false });

      const elapsed = Date.now() - new Date(outgoing[0].sentAt).getTime();
      await waitForReply(Math.max(400, readingPause(generated.message) - elapsed), signal);
      if (generated.replyPhoto) {
        setPending((current) => current && { ...current, replyPhoto: generated.replyPhoto });
        await waitForReply(burstPause(), signal);
      }
      setPending((current) => current && { ...current, typing: true });
      const bubbles = Array.isArray(generated.reply) ? generated.reply : [generated.reply];
      const burst = generated.replyDelivery === "burst";
      for (const [index, bubble] of bubbles.entries()) {
        if (index > 0 && !burst) {
          await waitForReply(pauseBeforeNextBubble(), signal);
          setPending((current) => current && { ...current, typing: true });
        }
        const pause = burst
          ? index === 0 ? typingPause(bubbles.join(" ")) : burstPause()
          : typingPause(bubble);
        await waitForReply(pause, signal);
        if (index < bubbles.length - 1) {
          setPending((current) => current && { ...current, bubbles: [...current.bubbles, bubble], typing: false });
        }
      }

      setSession(updated);
      setLastArrival(generated.id);
      setPending(null);
    });
    void playback.current.catch(() => {});
  }

  async function deliver(currentSession: Conversation) {
    const controller = sendController.current ?? new AbortController();
    sendController.current = controller;
    transmitting.current = true;
    const { signal } = controller;
    let active: Outgoing[] = [];
    setBusy(true);

    try {
      while (outbox.current.length && !currentSession.closed) {
        await waitForReply(1_050, signal);
        const first = outbox.current.shift()!;
        active = [first];
        let size = first.message.length;
        while (!first.photo && active.length < 5) {
          const next = outbox.current[0];
          if (!next || next.photo || next.replyTo !== first.replyTo || size + next.message.length + 1 > MAX_MESSAGE_LENGTH) break;
          active.push(outbox.current.shift()!);
          size += next.message.length + 1;
        }
        const messages = active.map(({ message }) => message);
        const message = messages.join("\n");
        const batch = messages.length > 1 ? messages : undefined;

        const updated = isDemo
          ? completeDemoTurn(currentSession, {
            id: first.id, message, messages: batch, sentAt: first.sentAt,
            quote: first.replyTo && findQuote(currentSession.turns, first.replyTo), photo: first.photo || undefined,
          })
          : await requestSession("/api/chat", "POST", {
            id: first.id, message, messages: batch, replyTo: first.replyTo, photo: first.photo || undefined,
          }, signal);
        const generated = updated?.turns.find((turn) => turn.id === first.id);
        if (!updated || !generated) throw new Error("The reply couldn't be loaded. Try again.");
        signal.throwIfAborted();
        currentSession = updated;
        submittedSession.current = updated;
        playReply(updated, generated, active, signal);
        active = [];
      }
      if (outbox.current.length) {
        const unsent = outbox.current.splice(0);
        const unsentIds = new Set(unsent.map(({ id }) => id));
        setQueued((items) => items.filter(({ id }) => !unsentIds.has(id)));
        setDraft((text) => [...unsent.map((item) => item.message), text].filter(Boolean).join("\n"));
        setError("The conversation ended before the remaining messages could be sent.");
      }
    } catch (error) {
      if (signal.aborted) return;
      setError(errorText(error));
      try {
        if (!isDemo) {
          const latest = await requestSession("/api/session", "GET", undefined, signal);
          const generated = latest?.turns.find((turn) => turn.id === active[0]?.id);
          if (latest && generated) {
            submittedSession.current = latest;
            playReply(latest, generated, active, signal);
            active = [];
          } else if (latest && (latest.turns.length !== currentSession.turns.length || latest.closed !== currentSession.closed)) {
            submittedSession.current = latest;
            playback.current = playback.current.then(() => {
              if (!signal.aborted) setSession(latest);
            });
            void playback.current.catch(() => {});
          }
        }
      } catch {}
      if (!signal.aborted) {
        const unsent = [...active, ...outbox.current.splice(0)];
        const unsentIds = new Set(unsent.map(({ id }) => id));
        setQueued((items) => items.filter(({ id }) => !unsentIds.has(id)));
        setDraft((text) => [...unsent.map((item) => item.message), text].filter(Boolean).join("\n"));
        const restoredPhoto = unsent.find((item) => item.photo)?.photo;
        if (restoredPhoto) setPhoto(restoredPhoto);
      }
    } finally {
      transmitting.current = false;
      const currentPlayback = playback.current;
      void currentPlayback.catch(() => {}).then(() => {
        if (signal.aborted || transmitting.current || playback.current !== currentPlayback) return;
        submittedSession.current = null;
        sendController.current = null;
        playback.current = Promise.resolve();
        setBusy(false);
      });
    }
  }

  async function manage(action: "PATCH" | "DELETE") {
    if (isDemo) {
      threadDrafts.current.clear();
      mainDraft.current = { text: "", photo: "" };
      setSession(action === "PATCH" ? { ...session, closed: true } : null);
      setLastArrival(undefined);
      setDraft("");
      setPhoto("");
      setReplyTo(undefined);
      setError("");
      return;
    }
    const confirmed = window.confirm(action === "PATCH"
      ? "End this conversation? You’ll still be able to read it."
      : "Delete this conversation and its style profile?");
    if (!confirmed || busy) return;

    setBusy(true);
    setError("");
    try {
      setSession(await requestSession("/api/session", action));
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function choosePhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type) || file.size > 5 * 1024 * 1024) {
      setError("Choose a JPEG, PNG, WebP, GIF, or AVIF photo up to 5 MB.");
      return;
    }

    setReadingPhoto(true);
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      setPhoto(encodePhoto(image, image.naturalWidth, image.naturalHeight));
    } catch (error) {
      setError(error instanceof Error ? error.message : "This photo couldn’t be opened.");
    } finally {
      URL.revokeObjectURL(url);
      setReadingPhoto(false);
    }
  }

  function selectReply(key: string, focusComposer = true) {
    if (busy || readingPhoto || dictation.listening || replyViewer.current?.open || (closed && focusComposer)) return;
    const [turnId, bubble] = key.split(":");
    const target: ReplyTarget = bubble?.startsWith("out-")
      ? { turnId, sentIndex: Number(bubble.slice(4)) }
      : { turnId, bubble: bubble === "photo" || bubble === undefined ? bubble : Number(bubble) };
    if (!findQuote(session.turns, target)) return;

    mainDraft.current = { text: draft, photo };
    turnsWhenReplyOpened.current = count;
    const saved = threadDrafts.current.get(key);
    flushSync(() => {
      setReplyTo(target);
      setDraft(saved?.text ?? "");
      setPhoto(saved?.photo ?? "");
      setError("");
    });
    replyViewer.current?.showModal();
    if (focusComposer) composerInput.current?.focus({ preventScroll: true });
    else replyViewer.current?.querySelector("button")?.focus();
  }

  function dismissReply() {
    if (!busy && !readingPhoto && !dictation.listening) dismissDialog(replyViewer.current);
  }

  function restoreDraft() {
    if (activeReplyKey) {
      if (draft || photo) threadDrafts.current.set(activeReplyKey, { text: draft, photo });
      else threadDrafts.current.delete(activeReplyKey);
    }
    setReplyTo(undefined);
    setDraft(mainDraft.current.text);
    setPhoto(mainDraft.current.photo);
    setError("");
    if (count > turnsWhenReplyOpened.current) setScrollRevision((revision) => revision + 1);
  }

  function viewPhoto(photo: string) {
    setOpenPhoto(photo);
    photoViewer.current?.showModal();
  }

  function runOption(action: () => void) {
    if (options.current) options.current.open = false;
    action();
  }

  function openAttachment(camera: boolean) {
    if (attachmentsMenu.current) attachmentsMenu.current.open = false;
    if (camera) void openCamera();
    else photoPicker.current?.click();
  }

  async function openCamera() {
    const dialog = cameraViewer.current;
    if (!dialog || dialog.open) return;
    const request = ++cameraRequest.current;
    setCameraError("");
    setCameraReady(false);
    dialog.showModal();
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Camera access requires HTTPS or localhost and a supported browser.");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: "environment" } },
      });
      if (request !== cameraRequest.current || !dialog.open || !cameraVideo.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStream.current = stream;
      cameraVideo.current.srcObject = stream;
    } catch (error) {
      if (request !== cameraRequest.current || !dialog.open) return;
      setCameraError(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Allow camera access in your browser to take a photo."
        : "The camera couldn’t open. Check that a camera is connected and available.");
    }
  }

  function stopCamera() {
    cameraRequest.current++;
    cameraStream.current?.getTracks().forEach((track) => track.stop());
    cameraStream.current = null;
    if (cameraVideo.current) cameraVideo.current.srcObject = null;
    setCameraReady(false);
  }

  function dismissCamera() {
    stopCamera();
    dismissDialog(cameraViewer.current);
  }

  function capturePhoto() {
    const video = cameraVideo.current;
    if (!cameraReady || !video?.videoWidth) return;
    try {
      setPhoto(encodePhoto(video, video.videoWidth, video.videoHeight));
      setError("");
      dismissCamera();
    } catch (error) {
      setCameraError(errorText(error));
    }
  }

  function messageAnchor(key: string) {
    return { messageId: key, highlighted: searchTarget === key };
  }

  function replyControls(key: string) {
    return {
      ...messageAnchor(key),
      replyKey: closed || busy ? undefined : key,
      onReply: closed || busy ? undefined : () => selectReply(key),
      replyCount: linkedReplies.get(key)?.length,
      onOpenReplies: () => selectReply(key, false),
    };
  }

  function outgoingPhoto(photo: string, caption: string) {
    return <>
      <button className="photo-message outgoing-photo" type="button" aria-label="Open sent photo" onClick={() => viewPhoto(photo)}>
        <img src={photo} alt="" />
      </button>
      {caption && <span className="photo-caption">{caption}</span>}
    </>;
  }

  function receivedImage(photo: string) {
    const generated = photo.startsWith("data:image/jpeg;");
    return (
      <button type="button" className={`photo-message thread-photo${generated ? " generated-photo" : ""}`}
        aria-label={generated ? "Open AI-generated image" : `Open photo from ${session.name}`}
        onClick={() => viewPhoto(photo)}>
        <img src={photo} alt={generated ? "AI-generated image" : "A green river flowing past forested cliffs"} />
        {generated && <span className="generated-photo-label" aria-hidden="true">AI-generated</span>}
      </button>
    );
  }

  function outgoingBubbles(items: Outgoing[], arriving = false) {
    return <div className="reply-burst">
      {items.map((item, index) => (
        <ChatBubble key={item.id} variant="sent" media={Boolean(item.photo)}
          tail={!item.photo && index === items.length - 1} arriving={arriving}>
          <span className="sr-only">You: </span>
          {item.photo ? outgoingPhoto(item.photo, item.message) : item.message}
        </ChatBubble>
      ))}
    </div>;
  }

  function savedOutgoing(turn: Turn, allowReply = true) {
    const parts = turn.messages ?? [turn.message];
    return <div className="reply-burst">
      {parts.map((part, index) => {
        const photo = index === parts.length - 1 ? turn.photo : undefined;
        return <ChatBubble key={index} variant="sent" time={allowReply ? turn.sentAt : undefined}
          tail={!photo && index === parts.length - 1} media={Boolean(photo)}
          {...(allowReply ? replyControls(replyKey({
            turnId: turn.id, sentIndex: turn.messages ? index : undefined,
          })) : {})}>
          <span className="sr-only">You: </span>
          {photo ? outgoingPhoto(photo, part) : part}
        </ChatBubble>;
      })}
    </div>;
  }

  const pendingBubbles = (pending || queued.length > 0) && (
    <div className="chat-turn">
      {pending && outgoingBubbles(pending.outgoing)}
      {pending && !queued.length && <p className="delivery-receipt">Delivered</p>}
      {pending && (pending.replyPhoto || pending.bubbles.length > 0) ? <div className="reply-burst">
        {pending.replyPhoto && <ChatBubble variant="received" media tail={false} arriving>
          {receivedImage(pending.replyPhoto)}
        </ChatBubble>}
        {pending.bubbles.map((bubble, index) => (
          <ChatBubble key={index} variant="received" tail={false} arriving>
            <span className="sr-only">{session.name}: </span>{bubble}
          </ChatBubble>
        ))}
      </div> : null}
      {queued.length > 0 && <>
        {outgoingBubbles(queued, true)}
        <p className="delivery-receipt">Delivered</p>
      </>}
      {pending?.typing && <ChatBubble variant="received" arriving>
        <span className="sr-only">{session.name} is typing</span>
        <span className="typing" aria-hidden="true"><i /><i /><i /></span>
      </ChatBubble>}
    </div>
  );

  const composer = closed ? (
    <>
      <p className="closed" role="status">This conversation has ended.</p>
      {draft && <div className="composer"><div className="composer-field">
        <ChatInput readOnly value={draft} aria-label="Unsent draft" />
      </div></div>}
    </>
  ) : (
    <form className="composer" onSubmit={send}>
      {photo && (
        <div className="draft-preview photo-preview">
          <img src={photo} alt="Selected photo" />
          <button type="button" className="preview-remove" aria-label="Remove selected photo" onClick={() => setPhoto("")} disabled={busy}><X size={16} /></button>
        </div>
      )}
      {dictation.listening && (
        <p className="dictation-preview" role="status">{dictation.preview || "Listening…"}</p>
      )}
      <input ref={photoPicker} type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={choosePhoto} hidden />
      <div className="composer-row">
        <details ref={attachmentsMenu} className="composer-attachments"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && event.currentTarget.open) {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }
          }}>
          <summary className="add-photo" aria-label="Add attachment" title="Add attachment">
            <Plus size={22} aria-hidden="true" />
          </summary>
          <div className="attachment-options">
            <button type="button" disabled={readingPhoto} onClick={() => openAttachment(false)}>
              <PhotoIcon size={20} aria-hidden="true" /> Photos
            </button>
            <button type="button" disabled={readingPhoto} onClick={() => openAttachment(true)}>
              <Camera size={20} aria-hidden="true" /> Camera
            </button>
          </div>
        </details>
        <div className="composer-field">
          <ChatInput
            ref={composerInput}
            rows={1}
            value={draft}
            maxLength={MAX_MESSAGE_LENGTH}
            aria-label={quote ? "Reply" : "Message"}
            placeholder={quote ? "Reply" : "iMessage"}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <button
            className="dictate"
            type="button"
            aria-label={dictation.listening ? "Stop dictation" : "Start dictation"}
            aria-pressed={dictation.listening}
            onClick={dictation.toggle}
          >
            {dictation.listening ? <AudioLines size={19} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </button>
          {(draft.trim() || photo) && <button
            className="send"
            type="submit"
            aria-label="Send message"
            disabled={readingPhoto || dictation.listening}
            onMouseDown={(event) => event.preventDefault()}
          >
            <ArrowUp size={20} strokeWidth={2.5} aria-hidden="true" />
          </button>}
        </div>
      </div>
    </form>
  );

  return (
    <main className="conversation">
      <section className="chat-panel" aria-label="Conversation thread">
        <dialog
          className="reply-focus"
          ref={replyViewer}
          aria-label="Message replies"
          onClose={restoreDraft}
          onCancel={(event) => { event.preventDefault(); dismissReply(); }}
          onClick={(event) => { if (event.target === event.currentTarget) dismissReply(); }}
        >
          {quote && (
            <>
              <header className="reply-focus-header">
                <h2>Replies</h2>
                <button type="button" onClick={dismissReply} disabled={busy || readingPhoto || dictation.listening}>Done</button>
              </header>
              <div className="reply-focus-history" ref={replyHistory} onClick={(event) => {
                if (event.target === event.currentTarget) dismissReply();
              }}>
                <ChatBubble
                  variant={quote.author === "user" ? "sent" : "received"}
                  media={Boolean(originalPhoto)}
                  tail={!originalPhoto}
                >
                  <span className="sr-only">{quote.author === "user" ? "You" : session.name}: </span>
                  {originalPhoto
                    ? <button className="photo-message thread-photo" type="button" onClick={() => viewPhoto(originalPhoto)}><img src={originalPhoto} alt="Original photo" /></button>
                    : quote.text}
                </ChatBubble>
                {(focusedReplies || pending || queued.length > 0) && <div className="reply-focus-chain">
                  {focusedReplies?.map((turn) => (
                    <div className="chat-turn" key={turn.id}>
                      {savedOutgoing(turn, false)}
                      {!pending && !queued.length && focusedReplies?.at(-1)?.id === turn.id && <p className="delivery-receipt">Delivered</p>}
                      <div className="reply-burst">
                        {turn.replyPhoto && <ChatBubble variant="received" media tail={false}>
                          {receivedImage(turn.replyPhoto)}
                        </ChatBubble>}
                        {(Array.isArray(turn.reply) ? turn.reply : [turn.reply]).map((reply, index, replies) => (
                          <ChatBubble key={index} variant="received" tail={index === replies.length - 1}
                            arriving={turn.id === lastArrival && index === replies.length - 1}>
                            <span className="sr-only">{session.name}: </span>{reply}
                          </ChatBubble>
                        ))}
                      </div>
                    </div>
                  ))}
                  {pendingBubbles}
                </div>}
              </div>
              {error && <p className="error chat-error" role="alert">{error}</p>}
              {composer}
            </>
          )}
        </dialog>
        {showConversations ? (
          <ConversationInbox session={session} initials={initials} query={inboxQuery} onQuery={setInboxQuery}
            onOpen={(key) => {
              setSearchTarget(key);
              setShowConversations(false);
            }} actions={<>
              <details className="thread-options" ref={options}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && options.current?.open) {
                    options.current.open = false;
                    options.current.querySelector("summary")?.focus();
                  }
                }}>
                <summary className="thread-control" aria-label="Thread options" title="Thread options">
                  <Ellipsis size={21} aria-hidden="true" />
                </summary>
                <div className="thread-menu">
                  <button type="button" onClick={() => runOption(toggleTheme)}>
                    <Sun className="sun" size={16} aria-hidden="true" />
                    <Moon className="moon" size={16} aria-hidden="true" />
                    Switch appearance
                  </button>
                  {!closed && <button type="button" disabled={busy} onClick={() => runOption(() => manage("PATCH"))}>End thread</button>}
                  <button type="button" disabled={busy} onClick={() => runOption(() => manage("DELETE"))}>
                    {isDemo ? "Restart conversation" : "Delete conversation"}
                  </button>
                </div>
              </details>
              {onImport && !imported.length && (
                <button className="thread-control inbox-import" type="button" disabled={busy} onClick={() => runOption(onImport)}
                  aria-label={isDemo ? "Import transcript" : "Add previous messages"}
                  title={isDemo ? "Import transcript" : "Add previous messages"}>
                  <FileUp size={19} aria-hidden="true" />
                </button>
              )}
            </>} />
        ) : <>
        <header className="chat-header">
          <button type="button" className="thread-control thread-back" aria-label="Back to conversations"
            onClick={() => setShowConversations(true)} disabled={dictation.listening || readingPhoto}>
            <ChevronLeft size={26} aria-hidden="true" />
          </button>
          <div className="person">
            <div className="avatar" aria-hidden="true">
              {session.avatar ? <img src={session.avatar} width={54} height={54} alt="" /> : initials}
            </div>
            <h1>
              <button className="contact-name" type="button" aria-label={`View ${session.name}'s profile`}
                onClick={() => contactSheet.current?.showModal()}>
                <span>{session.name}</span><ChevronRight size={13} aria-hidden="true" />
              </button>
            </h1>
          </div>
          <button type="button" className="thread-control thread-video" aria-label="FaceTime"
            onClick={() => callSheet.current?.showModal()}>
            <Video size={22} aria-hidden="true" />
          </button>
        </header>

        <ChatMessageList
          scrollKey={`${imported.length}:${count}:${pending?.bubbles.length ?? 0}:${Boolean(pending?.replyPhoto)}:${Boolean(pending)}:${Boolean(pending?.typing)}:${queued.length}:${scrollRevision}`}
          scrollTarget={searchTarget}
          onReply={selectReply}
        >
          {!imported.length && !count && !pending && !queued.length && !closed && (
            <div className="chat-empty">
              <h2>Start whenever you’re ready</h2>
              <p>Send a message to begin.</p>
            </div>
          )}
          {imported.length > 0 && (
            <section className="imported-history" aria-label="Imported messages">
              {imported.map((entry, index) => (
                <Fragment key={index}>
                  {entry.time && showMessageDivider(entry.time, imported[index - 1]?.time) && (
                    <DayDivider timestamp={entry.time} estimated={entry.estimatedTime} />
                  )}
                  <ChatBubble variant={entry.author === "user" ? "sent" : "received"} time={entry.time} estimatedTime={entry.estimatedTime}
                    tail={entry.author !== imported[index + 1]?.author || showMessageDivider(imported[index + 1]?.time, entry.time)}
                    {...messageAnchor(`imported-${index}`)}>
                    <span className="sr-only">{entry.author === "user" ? "You" : session.name}: </span>{entry.text}
                  </ChatBubble>
                </Fragment>
              ))}
            </section>
          )}
          {session.turns.map((turn, index) => {
            const previousTurn = session.turns[index - 1];
            const previousTime = previousTurn?.repliedAt ?? previousTurn?.sentAt ?? imported.at(-1)?.time;
            const replies = Array.isArray(turn.reply) ? turn.reply : [turn.reply];
            const receivedPhoto = turn.replyPhoto;
            const quoteTarget = turn.quote?.target;

            return (
              <div className="chat-turn" key={turn.id}>
                {turn.sentAt && showMessageDivider(turn.sentAt, previousTime) && (
                  <DayDivider timestamp={turn.sentAt} />
                )}
                {turn.quote && (
                  <div className="inline-reply-context">
                    {quoteTarget ? (
                      <button type="button" onClick={() => selectReply(replyKey(quoteTarget), false)}>
                        <span className="sr-only">{turn.quote.author === "user" ? "You: " : `${session.name}: `}</span>
                        {turn.quote.text}
                      </button>
                    ) : <span>{turn.quote.text}</span>}
                  </div>
                )}
                {!turn.initiated && savedOutgoing(turn)}
                {!pending && !queued.length && turn === lastOutgoingTurn && <p className="delivery-receipt">Delivered</p>}
                {turn.repliedAt && showMessageDivider(turn.repliedAt, turn.sentAt ?? previousTime) && <DayDivider timestamp={turn.repliedAt} />}
                <div className="reply-burst">
                  {receivedPhoto && (
                    <ChatBubble variant="received" time={turn.repliedAt}  media tail={false}
                      {...replyControls(`${turn.id}:photo`)}>
                      {receivedImage(receivedPhoto)}
                    </ChatBubble>
                  )}
                  {replies.map((reply, bubbleIndex) => (
                    <ChatBubble
                      key={bubbleIndex}
                      variant="received"
                      time={turn.repliedAt}
                      tail={bubbleIndex === replies.length - 1}
                      arriving={turn.id === lastArrival && bubbleIndex === replies.length - 1}
                      {...replyControls(`${turn.id}:${bubbleIndex}`)}
                    >
                      <span className="sr-only">{session.name}: </span>{reply}
                    </ChatBubble>
                  ))}
                </div>
              </div>
            );
          })}
          {!quote && pendingBubbles}
        </ChatMessageList>

        {!quote && (
          <>
            {(error || loadError) && <p className="error chat-error" role="alert">{error || loadError}</p>}
            {composer}
          </>
        )}

        </>}
      </section>
      <dialog className="photo-viewer contact-sheet" ref={contactSheet} aria-label={`${session.name}'s profile`}
        onCancel={(event) => { event.preventDefault(); dismissDialog(contactSheet.current); }}
        onClick={(event) => { if (event.target === event.currentTarget) dismissDialog(contactSheet.current); }}>
        <header className="contact-sheet-header">
          <button type="button" aria-label="Close profile" onClick={() => dismissDialog(contactSheet.current)}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <div className="contact-identity">
          <div className="avatar" aria-hidden="true">
            {session.avatar ? <img src={session.avatar} width={80} height={80} alt="" /> : initials}
          </div>
          <h2>{session.name}</h2>
        </div>
        {sharedPhotos.length > 0 && (
          <section className="contact-photos" aria-label="Shared photos">
            <h3>Photos</h3>
            <div className="contact-photo-grid">
              {sharedPhotos.map(({ id, src }, index) => (
                <button key={id} type="button" aria-label={`Open shared photo ${index + 1}`} onClick={() => viewPhoto(src)}>
                  <img src={src} alt="" loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        )}
      </dialog>
      <dialog className="photo-viewer image-viewer" ref={photoViewer} aria-label="Attached photo"
        onCancel={(event) => { event.preventDefault(); dismissDialog(photoViewer.current); }}
        onClick={(event) => { if (event.target === event.currentTarget) dismissDialog(photoViewer.current); }}
        onClose={() => setOpenPhoto("")}>
        <form onSubmit={(event) => { event.preventDefault(); dismissDialog(photoViewer.current); }}>
          <button type="submit" aria-label="Close photo"><X size={22} /></button>
        </form>
        <div className="image-viewer-stage">{openPhoto && <img src={openPhoto} alt="Attached photo" />}</div>
      </dialog>
      <dialog className="photo-viewer call-sheet" ref={callSheet} aria-label="FaceTime"
        onCancel={(event) => { event.preventDefault(); dismissDialog(callSheet.current); }}
        onClose={() => setCallAddress("")}>
        <div className="camera-title"><h2>FaceTime</h2>
          <button type="button" aria-label="Close FaceTime" onClick={() => dismissDialog(callSheet.current)}><X size={22} /></button>
        </div>
        <label htmlFor="call-address">Phone number or email</label>
        <input id="call-address" value={callAddress} onChange={(event) => setCallAddress(event.target.value)} autoComplete="off" />
        {/^(?:\+?[0-9]{5,18}|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})$/.test(callAddress.trim()) && (
          <a className="call-link" href={`facetime:${encodeURIComponent(callAddress.trim())}`}>Open FaceTime</a>
        )}
      </dialog>
      <dialog className="photo-viewer camera-viewer" ref={cameraViewer} aria-label="Camera"
        onCancel={(event) => { event.preventDefault(); dismissCamera(); }}
        onClose={stopCamera}>
        <div className="camera-title">
          <h2>Camera</h2>
          <button type="button" aria-label="Close camera" onClick={dismissCamera}><X size={22} /></button>
        </div>
        <video ref={cameraVideo} autoPlay muted playsInline onCanPlay={() => setCameraReady(true)} />
        {cameraError && <p className="error" role="alert">{cameraError}</p>}
        <button className="camera-capture" type="button" onClick={capturePhoto} disabled={!cameraReady}>
          Capture photo
        </button>
      </dialog>
    </main>
  );
}
