"use client";

import { ChevronRight, Search, X } from "lucide-react";
import { useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { replyKey } from "../lib/conversation";
import type { Conversation, ImportedMessage } from "../lib/conversation";
import { formatMessageTime, messageDayLabel } from "../lib/message-date";

type MessagePreview = ImportedMessage & { key: string };

function messagePreviews(session: Conversation): MessagePreview[] {
  const messages = (session.importedMessages ?? []).map((message, index) => ({
    ...message, key: `imported-${index}`,
  }));
  const liveMessages = session.turns.flatMap((turn) => {
    const outgoing = turn.initiated ? [] : (turn.messages ?? [turn.message]).map((text, index) => ({
      key: replyKey({ turnId: turn.id, sentIndex: turn.messages ? index : undefined }),
      author: "user" as const,
      text: text || (turn.photo ? "Photo" : ""),
      time: turn.sentAt,
    }));
    const replies = Array.isArray(turn.reply) ? turn.reply : [turn.reply];
    return [
      ...outgoing,
      ...(turn.replyPhoto ? [{ key: `${turn.id}:photo`, author: "assistant" as const, text: "Photo", time: turn.repliedAt }] : []),
      ...replies.map((text, index) => ({
        key: `${turn.id}:${index}`, author: "assistant" as const, text, time: turn.repliedAt,
      })),
    ];
  });
  return [...messages, ...liveMessages];
}

function PreviewTime({ value, estimated }: { value?: string; estimated?: boolean }) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return <time className="inbox-time" dateTime={value} title={estimated ? "Estimated date and time" : undefined}>
    {date.toDateString() === new Date().toDateString() ? formatMessageTime(date) : messageDayLabel(date)}
  </time>;
}

function SearchExcerpt({ text, index, length }: { text: string; index: number; length: number }) {
  const start = Math.max(0, index - 25);
  const end = index + length;
  const excerptEnd = end + 75;
  return <>
    {start > 0 ? "…" : ""}{text.slice(start, index)}
    <mark>{text.slice(index, end)}</mark>{text.slice(end, excerptEnd)}{excerptEnd < text.length ? "…" : ""}
  </>;
}

export function ConversationInbox({ session, initials, query, onQuery, onOpen, actions }: {
  session: Conversation;
  initials: string;
  query: string;
  onQuery: (query: string) => void;
  onOpen: (messageKey?: string) => void;
  actions: ReactNode;
}) {
  const searchInput = useRef<HTMLInputElement>(null);
  const messages = useMemo(() => messagePreviews(session), [session]);
  const last = messages.at(-1);
  const term = query.trim();
  const matcher = term ? new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu") : undefined;
  const showConversation = !matcher || matcher.test(session.name);
  const matches = matcher ? messages.flatMap((message) => {
    const match = matcher.exec(message.text);
    return match ? [{ ...message, index: match.index, length: match[0].length }] : [];
  }).slice(-25).reverse() : [];

  return (
    <section className="conversation-list" aria-labelledby="inbox-title">
      <header className="conversation-list-header">
        <h1 id="inbox-title">Messages</h1>
        <div className="inbox-actions">{actions}</div>
      </header>

      <div className="inbox-search">
        <Search size={19} aria-hidden="true" />
        <input ref={searchInput} type="search" aria-label="Search conversations and messages" placeholder="Search"
          autoComplete="off" value={query} onChange={(event) => onQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Escape") onQuery(""); }} />
        {query && <button type="button" aria-label="Clear search" onClick={() => {
          onQuery("");
          searchInput.current?.focus();
        }}><X size={17} aria-hidden="true" /></button>}
      </div>

      <div className="inbox-content">
        {showConversation && (
          <button type="button" className="conversation-list-row" onClick={() => onOpen()}
            aria-label={`Open conversation with ${session.name}`} aria-describedby={last ? "inbox-last-message" : undefined}>
            <span className="avatar" aria-hidden="true">{session.avatar ? <img src={session.avatar} alt="" /> : initials}</span>
            <span className="inbox-details">
              <span className="inbox-row-meta">
                <strong>{session.name}</strong>
                <PreviewTime value={last?.time} estimated={last?.estimatedTime} />
              </span>
              {last && <span id="inbox-last-message" className="inbox-preview">{last.author === "user" ? "You: " : ""}{last.text}</span>}
            </span>
            <ChevronRight className="inbox-chevron" size={17} aria-hidden="true" />
          </button>
        )}

        {matches.length > 0 && (
          <ul className="inbox-results" aria-label="Matching messages">
            {matches.map((message) => (
              <li key={message.key}>
                <button type="button" className="inbox-result" onClick={() => onOpen(message.key)}>
                  <span className="inbox-details">
                    <span className="inbox-row-meta">
                      <strong>{message.author === "user" ? "You" : session.name}</strong>
                      <PreviewTime value={message.time} estimated={message.estimatedTime} />
                    </span>
                    <span className="inbox-preview"><SearchExcerpt text={message.text} index={message.index} length={message.length} /></span>
                  </span>
                  <ChevronRight className="inbox-chevron" size={16} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        {!showConversation && !matches.length && <p className="inbox-empty" role="status">No matches</p>}
      </div>
    </section>
  );
}
