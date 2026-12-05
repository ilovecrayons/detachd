"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import type { ComponentProps, PointerEvent, ReactNode, WheelEvent } from "react";
import { formatMessageTime } from "../lib/message-date";

// Adapted from shadcn-chat. See LICENSE.shadcn-chat.
export function ChatBubble({
  variant,
  children,
  time,
  estimatedTime,
  tail = true,
  media,
  messageId,
  highlighted,
  replyKey,
  onReply,
  replyCount,
  onOpenReplies,
  arriving,
}: {
  variant: "sent" | "received";
  children: ReactNode;
  time?: string;
  estimatedTime?: boolean;
  tail?: boolean;
  media?: boolean;
  messageId?: string;
  highlighted?: boolean;
  replyKey?: string;
  onReply?: () => void;
  replyCount?: number;
  onOpenReplies?: () => void;
  arriving?: boolean;
}) {
  const bubbleRef = useRef<HTMLDivElement>(null);
  const clock = time && formatMessageTime(new Date(time));

  useLayoutEffect(() => {
    if (!arriving || variant !== "sent") return;
    const bubble = bubbleRef.current;
    const panel = bubble?.closest(".reply-focus, .chat-panel");
    const composer = panel?.querySelector(".composer-field");
    if (!bubble || !composer) return;

    const from = composer.getBoundingClientRect();
    const to = bubble.getBoundingClientRect();
    const x = Math.max(-16, Math.min(16, from.right - to.right));
    const y = Math.max(10, Math.min(44, from.top - to.bottom));
    bubble.style.setProperty("--arrival-x", `${x}px`);
    bubble.style.setProperty("--arrival-y", `${y}px`);
  }, [arriving, variant]);

  return (
    <div className={`chat-row chat-row--${variant}${arriving ? " chat-row--arriving" : ""}`} data-reply-key={replyKey}
      id={messageId ? `message-${messageId}` : undefined} data-search-match={highlighted || undefined}
      tabIndex={onReply ? 0 : highlighted ? -1 : undefined}
      onKeyDown={onReply ? (event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
          event.preventDefault();
          onReply();
        }
      } : undefined}
      onContextMenu={onReply ? (event) => {
        if (event.target instanceof Element && event.target.closest("button")) return;
        event.preventDefault();
        onReply();
      } : undefined}>
      <div ref={bubbleRef} className={`chat-bubble chat-bubble--${variant}${media ? " chat-bubble--media" : ""}${tail ? " chat-bubble--tail" : ""}`}>
        <div className="chat-bubble-message">{children}</div>
      </div>
      {Boolean(replyCount) && (
        <button className="reply-count" type="button" onClick={onOpenReplies}>
          {replyCount} {replyCount === 1 ? "Reply" : "Replies"}
        </button>
      )}
      {time && clock && (
        <time className="message-time" dateTime={time} title={estimatedTime ? "Estimated time" : undefined}
          aria-label={estimatedTime ? `Estimated ${clock}` : undefined}>
          {clock}
        </time>
      )}
    </div>
  );
}

export function ChatInput(props: ComponentProps<"textarea">) {
  return <textarea autoComplete="off" name="message" className="chat-input" {...props} />;
}

export function ChatMessageList({ children, scrollKey, scrollTarget, onReply }: {
  children: ReactNode;
  scrollKey: string;
  scrollTarget?: string;
  onReply: (key: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const wheelOffset = useRef(0);
  const wheelTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const gesture = useRef<{
    id: number; x: number; y: number; direction: "times" | "reply" | null; replyKey?: string;
    replyDistance: number; row?: HTMLElement;
  } | null>(null);

  useLayoutEffect(() => {
    const list = scrollRef.current;
    if (list && !scrollTarget) list.scrollTop = list.scrollHeight;
  }, [scrollKey, scrollTarget]);

  useLayoutEffect(() => {
    if (!scrollTarget) return;
    const list = scrollRef.current;
    const message = document.getElementById(`message-${scrollTarget}`);
    if (!list || !message || !list.contains(message)) return;
    list.scrollTop += message.getBoundingClientRect().top - list.getBoundingClientRect().top
      - (list.clientHeight - message.offsetHeight) / 2;
    message.focus({ preventScroll: true });
  }, [scrollTarget]);

  useEffect(() => () => clearTimeout(wheelTimeout.current), []);

  function startGesture(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || (event.pointerType === "mouse" && (event.button !== 0
      || (event.target instanceof Element && event.target.closest("button, a"))))) return;
    const row = event.target instanceof Element && event.target.closest<HTMLElement>("[data-reply-key]");
    gesture.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      direction: null,
      replyKey: row ? row.dataset.replyKey : undefined,
      row: row || undefined,
      replyDistance: 0,
    };
  }

  function moveGesture(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;

    const distance = start.x - event.clientX;
    const sideways = Math.abs(distance);
    const vertical = Math.abs(event.clientY - start.y);
    if (!start.direction) {
      if (Math.max(sideways, vertical) < 8) return;
      const direction = distance > 0 ? "times" : "reply";
      if (sideways <= vertical * 1.2 || (direction === "reply" && !start.replyKey)) {
        gesture.current = null;
        return;
      }
      start.direction = direction;
      event.currentTarget.setPointerCapture(event.pointerId);
      if (event.pointerType === "mouse") window.getSelection()?.removeAllRanges();
      if (direction === "times") event.currentTarget.dataset.dragging = "";
    }

    if (start.direction === "reply") {
      start.replyDistance = -distance;
      const drag = Math.max(0, -distance);
      start.row?.style.setProperty("--reply-drag", `${44 * drag / (42 + drag)}px`);
      return;
    }
    const gutter = Math.min(72, event.currentTarget.clientWidth * .22);
    const progress = Math.min(1, Math.max(0, distance / gutter));
    event.currentTarget.style.setProperty("--drag-reveal", String(progress));
  }

  function revealWithTrackpad(event: WheelEvent<HTMLDivElement>) {
    if (event.ctrlKey || gesture.current || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    const list = event.currentTarget;
    const gutter = Math.min(72, list.clientWidth * .22);
    wheelOffset.current = Math.min(gutter, Math.max(0, wheelOffset.current + event.deltaX));
    list.dataset.dragging = "";
    list.style.setProperty("--drag-reveal", String(wheelOffset.current / gutter));
    clearTimeout(wheelTimeout.current);
    wheelTimeout.current = setTimeout(() => {
      wheelOffset.current = 0;
      delete list.dataset.dragging;
      list.style.removeProperty("--drag-reveal");
    }, 160);
  }

  function endGesture(event: PointerEvent<HTMLDivElement>) {
    if (event.type === "lostpointercapture" && event.target !== event.currentTarget) return;
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    gesture.current = null;
    delete event.currentTarget.dataset.dragging;
    event.currentTarget.style.removeProperty("--drag-reveal");
    start.row?.style.removeProperty("--reply-drag");
    if (event.type === "pointerup" && start.direction === "reply" && start.replyKey && start.replyDistance >= 42) {
      onReply(start.replyKey);
    }
  }

  return (
    <div
      id="chat-transcript"
      className="chat-scroll"
      ref={scrollRef}
      role="log"
      aria-label="Conversation"
      onPointerDown={startGesture}
      onPointerMove={moveGesture}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onLostPointerCapture={endGesture}
      onWheel={revealWithTrackpad}
    >
      <div className="chat-message-list">{children}</div>
    </div>
  );
}
