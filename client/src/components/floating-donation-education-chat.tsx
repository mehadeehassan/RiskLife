"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { HeartPulse, LoaderCircle, MessageCircle, RotateCcw, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/fields";
import styles from "./floating-donation-education-chat.module.css";

const messageLimit = 1000;
const quickQuestions = [
  "What affects donor eligibility?",
  "How can I prepare to donate?",
  "What happens during a donation?",
  "What should I know about aftercare?",
];
const clinicianNotice =
  "General education only — not medical advice. For personal eligibility or health concerns, contact a qualified healthcare professional or your local blood donation service.";

type Message = {
  id: number;
  role: "assistant" | "user";
  text: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function DonationEducationChat() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([
    {
      id: 0,
      role: "assistant",
      text: "Hello! I can share general information about blood donation preparation, the donation process, and aftercare. What would you like to know?",
    },
  ]);
  const [draft, setDraft] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [pending, setPending] = useState(false);
  const [lastFailedMessage, setLastFailedMessage] = useState("");
  const pendingRef = useRef(false);
  const wasOpen = useRef(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const messageId = useRef(1);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const conversation = conversationRef.current;
    if (conversation) conversation.scrollTop = conversation.scrollHeight;
  }, [messages, pending, open]);

  useEffect(() => {
    if (open) textareaRef.current?.focus();
    else if (wasOpen.current) launcherRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  async function submitMessage(text: string, addUserMessage: boolean) {
    const message = text.trim();
    if (pendingRef.current) return;
    if (!message) {
      setFieldError("Enter a question before sending.");
      textareaRef.current?.focus();
      return;
    }
    if (message.length > messageLimit) {
      setFieldError("Keep your question to 1,000 characters or fewer.");
      textareaRef.current?.focus();
      return;
    }

    pendingRef.current = true;
    setPending(true);
    setRequestError("");
    setFieldError("");
    if (addUserMessage) {
      const userMessage = { id: messageId.current++, role: "user" as const, text: message };
      setMessages((current) => [...current, userMessage]);
      setDraft("");
    }
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 14_000);
    try {
      const base = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api").replace(/\/+$/, "");
      const response = await fetch(`${base}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      });
      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      if (!response.ok) {
        const explanation =
          isRecord(payload) && typeof payload.fallback === "string"
            ? payload.fallback
            : isRecord(payload) && typeof payload.error === "string"
              ? payload.error
              : "The assistant couldn't reply. Please try again.";
        throw new Error(explanation);
      }
      if (!isRecord(payload) || typeof payload.answer !== "string" || !payload.answer.trim())
        throw new Error("The assistant returned an unavailable response. Please try again.");
      const answer = payload.answer;
      const assistantMessage = { id: messageId.current++, role: "assistant" as const, text: answer };
      setMessages((current) => [...current, assistantMessage]);
      setLastFailedMessage("");
    } catch (error) {
      setRequestError(
        error instanceof Error && error.name === "AbortError"
          ? "The reply took too long. Please try again."
          : error instanceof Error
            ? error.message
            : "The assistant couldn't reply. Please try again.",
      );
      setLastFailedMessage(message);
    } finally {
      window.clearTimeout(timeout);
      pendingRef.current = false;
      setPending(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitMessage(draft, true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      formRef.current?.requestSubmit();
    }
  }

  return (
    <div className={styles.root} data-testid="global-donation-education-chat">
      <section
        id="donation-education-chat-panel"
        role="dialog"
        aria-labelledby="education-chat-heading"
        aria-modal="false"
        hidden={!open}
        className={styles.panel}
        data-testid="chat-panel"
      >
        <Card className="flex h-full min-h-0 flex-col overflow-hidden p-0 shadow-floating sm:p-0">
          <header className="flex shrink-0 items-center gap-3 bg-wine px-4 py-3 text-white">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-blush text-primary">
              <HeartPulse aria-hidden="true" size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="education-chat-heading" className="font-semibold">
                Donation education
              </h2>
              <p className="text-xs text-white/75">General information, not medical advice</p>
            </div>
            <Button
              variant="ghost"
              aria-label="Minimize donation education chat"
              className="size-11 min-h-11 rounded-full text-white hover:bg-white/15 focus-visible:outline-blush"
              onClick={() => setOpen(false)}
            >
              <X aria-hidden="true" />
            </Button>
          </header>

          <div
            ref={conversationRef}
            role="log"
            aria-label="Donation education conversation"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={pending}
            className="min-h-24 flex-1 space-y-3 overflow-y-auto p-3 sm:space-y-4 sm:p-4"
            data-testid="chat-conversation"
          >
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <p
                  className={`max-w-[88%] break-words whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    message.role === "user"
                      ? "rounded-br-md bg-primary text-primary-foreground"
                      : "rounded-bl-md bg-muted text-card-foreground"
                  }`}
                  data-message-role={message.role}
                >
                  <span className="sr-only">
                    {message.role === "user" ? "You: " : "Donation education assistant: "}
                  </span>
                  {message.text}
                </p>
              </div>
            ))}
            {pending && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <LoaderCircle aria-hidden="true" className="size-4 animate-spin" />
                Preparing a response…
              </p>
            )}
          </div>

          <div className="max-h-[62%] shrink-0 overflow-y-auto border-t bg-background/70 p-3 sm:p-4">
            <p className="mb-3 text-xs leading-relaxed text-muted-foreground">{clinicianNotice}</p>
            {!messages.some((message) => message.role === "user") && (
              <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Suggested questions">
                {quickQuestions.map((question) => (
                  <Button
                    key={question}
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => void submitMessage(question, true)}
                    className="h-auto min-h-11 whitespace-normal text-left text-xs"
                  >
                    {question}
                  </Button>
                ))}
              </div>
            )}
            {requestError && (
              <div className="mb-3 rounded-xl border border-destructive/40 bg-destructive/5 p-3" role="alert">
                <p className="text-sm leading-relaxed">{requestError}</p>
                {lastFailedMessage && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    className="mt-2"
                    onClick={() => void submitMessage(lastFailedMessage, false)}
                  >
                    <RotateCcw aria-hidden="true" />
                    Retry
                  </Button>
                )}
              </div>
            )}
            <form ref={formRef} onSubmit={onSubmit} className="space-y-2">
              <label htmlFor="donation-education-question" className="text-sm font-semibold">
                Your question
              </label>
              <Textarea
                ref={textareaRef}
                id="donation-education-question"
                name="message"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setFieldError("");
                }}
                onKeyDown={onKeyDown}
                maxLength={messageLimit}
                rows={2}
                placeholder="Ask a general question about donating blood…"
                aria-describedby="chat-character-count chat-field-error"
                aria-invalid={Boolean(fieldError)}
                disabled={pending}
                data-testid="chat-input"
              />
              <div className="flex items-center justify-between gap-3">
                <p id="chat-character-count" className="text-xs text-muted-foreground">
                  {draft.length}/{messageLimit}
                </p>
                <Button type="submit" disabled={pending} data-testid="chat-send">
                  {pending ? (
                    <>
                      <LoaderCircle aria-hidden="true" className="animate-spin" />
                      Sending…
                    </>
                  ) : (
                    <>
                      <Send aria-hidden="true" />
                      Send question
                    </>
                  )}
                </Button>
              </div>
              <p id="chat-field-error" className="min-h-5 text-sm text-destructive" role="status">
                {fieldError}
              </p>
            </form>
            <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <MessageCircle aria-hidden="true" size={14} />
              Avoid sharing personal details.
            </p>
          </div>
        </Card>
      </section>

      <Button
        ref={launcherRef}
        variant="primary"
        aria-label="Open donation education chat"
        aria-controls="donation-education-chat-panel"
        aria-expanded={open}
        hidden={open}
        className={`${styles.launcher} size-14 rounded-full shadow-floating focus-visible:outline-offset-4`}
        onClick={() => setOpen(true)}
      >
        <MessageCircle aria-hidden="true" className="size-6" />
      </Button>
    </div>
  );
}
