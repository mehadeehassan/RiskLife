'use client';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/fields';
import { apiBase } from '@/lib/identity';
import { HeartPulse, LoaderCircle, MessageCircle, RotateCcw, Send, X } from 'lucide-react';
import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import styles from './floating-donation-education-chat.module.css';

const messageLimit = 1000;

type AssistantBlock =
  | { type: 'paragraph'; lines: string[] }
  | { type: 'unordered-list'; items: string[] }
  | { type: 'ordered-list'; start: number; items: string[] };

type Message = {
  id: number;
  role: 'assistant' | 'user';
  text: string;
};

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*\n]+?\*\*|__[^_\n]+?__)/g);

  return parts.map((part, index) => {
    if (
      (part.startsWith('**') && part.endsWith('**')) ||
      (part.startsWith('__') && part.endsWith('__'))
    ) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }

    return part;
  });
}

function parseAssistantResponse(text: string): AssistantBlock[] {
  const blocks: AssistantBlock[] = [];
  let paragraphLines: string[] = [];

  let list: Extract<AssistantBlock, { type: 'unordered-list' | 'ordered-list' }> | null = null;

  function flushParagraph() {
    if (!paragraphLines.length) return;

    blocks.push({ type: 'paragraph', lines: paragraphLines });
    paragraphLines = [];
  }

  function flushList() {
    if (!list) return;

    blocks.push(list);
    list = null;
  }

  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    const unorderedItem = line.match(/^\s*(?:\\?[*+-]|•)\s+(.+?)\s*$/);
    const orderedItem = line.match(/^\s*(\d+)[.)]\s+(.+?)\s*$/);

    if (unorderedItem || orderedItem) {
      flushParagraph();

      const type = unorderedItem ? 'unordered-list' : 'ordered-list';

      if (list?.type !== type) {
        flushList();

        list = unorderedItem
          ? { type: 'unordered-list', items: [] }
          : {
              type: 'ordered-list',
              start: Number(orderedItem?.[1]),
              items: [],
            };
      }

      list.items.push(unorderedItem?.[1] ?? orderedItem?.[2] ?? '');
      continue;
    }

    flushList();
    paragraphLines.push(line.trimEnd());
  }

  flushParagraph();
  flushList();

  return blocks;
}

function renderAssistantResponse(text: string) {
  return (
    <div className="space-y-3">
      {parseAssistantResponse(text).map((block, blockIndex) => {
        if (block.type === 'paragraph') {
          return (
            <p key={blockIndex} className="leading-relaxed">
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 && <br />}
                  {renderInlineMarkdown(line)}
                </Fragment>
              ))}
            </p>
          );
        }

        if (block.type === 'unordered-list') {
          return (
            <ul key={blockIndex} className="list-disc space-y-1 pl-5 leading-relaxed">
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{renderInlineMarkdown(item)}</li>
              ))}
            </ul>
          );
        }

        return (
          <ol
            key={blockIndex}
            start={block.start}
            className="list-decimal space-y-1 pl-5 leading-relaxed"
          >
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{renderInlineMarkdown(item)}</li>
            ))}
          </ol>
        );
      })}
    </div>
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function DonationEducationChat() {
  const [open, setOpen] = useState(false);

  const [messages, setMessages] = useState<Message[]>([
    {
      id: 0,
      role: 'assistant',
      text: 'Hello! I can share general information about blood donation preparation, the donation process, and aftercare. What would you like to know?',
    },
  ]);

  const [draft, setDraft] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [pending, setPending] = useState(false);
  const [lastFailedMessage, setLastFailedMessage] = useState('');

  const pendingRef = useRef(false);
  const shouldFollowConversation = useRef(true);
  const wasOpen = useRef(false);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const messageId = useRef(1);
  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const conversation = conversationRef.current;

    if (conversation && shouldFollowConversation.current) {
      conversation.scrollTop = conversation.scrollHeight;
    }
  }, [messages, pending, open]);

  useEffect(() => {
    if (open) {
      textareaRef.current?.focus();
    } else if (wasOpen.current) {
      launcherRef.current?.focus();
    }

    wasOpen.current = open;
  }, [open]);

  async function submitMessage(text: string, addUserMessage: boolean) {
    const message = text.trim();

    if (pendingRef.current) return;

    if (!message) {
      setFieldError('Enter a question before sending.');
      textareaRef.current?.focus();
      return;
    }

    if (message.length > messageLimit) {
      setFieldError('Keep your question to 1,000 characters or fewer.');
      textareaRef.current?.focus();
      return;
    }

    if (addUserMessage && conversationRef.current) {
      const { scrollHeight, scrollTop, clientHeight } = conversationRef.current;

      shouldFollowConversation.current = scrollHeight - clientHeight - scrollTop <= 32;
    }

    pendingRef.current = true;
    setPending(true);
    setRequestError('');
    setFieldError('');

    if (addUserMessage) {
      const userMessage = {
        id: messageId.current++,
        role: 'user' as const,
        text: message,
      };

      setMessages((current) => [...current, userMessage]);
      setDraft('');
    }

    const controller = new AbortController();

    const timeout = window.setTimeout(() => controller.abort(), 14_000);

    try {
      const response = await fetch(`${apiBase}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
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
          isRecord(payload) && typeof payload.fallback === 'string'
            ? payload.fallback
            : isRecord(payload) && typeof payload.error === 'string'
              ? payload.error
              : "The assistant couldn't reply. Please try again.";

        throw new Error(explanation);
      }

      if (!isRecord(payload) || typeof payload.answer !== 'string' || !payload.answer.trim()) {
        throw new Error('The assistant returned an unavailable response. Please try again.');
      }

      const assistantMessage = {
        id: messageId.current++,
        role: 'assistant' as const,
        text: payload.answer,
      };

      setMessages((current) => [...current, assistantMessage]);
      setLastFailedMessage('');
    } catch (error) {
      setRequestError(
        error instanceof Error && error.name === 'AbortError'
          ? 'The reply took too long. Please try again.'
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
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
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
            </div>

            <Button
              variant="ghost"
              aria-label="Minimize donation education chat"
              className="size-11 min-h-11 rounded-full bg-white/15 hover:bg-white/25 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
              onClick={() => setOpen(false)}
            >
              <X
                aria-hidden="true"
                className="!size-6 !text-white"
                stroke="white"
                strokeWidth={3}
              />
            </Button>
          </header>

          {/* <p
            role="note"
            className="shrink-0 border-b bg-blush/40 px-3 py-2 text-xs leading-snug text-muted-foreground"
          >
            General education only — not medical advice. For personal eligibility or health concerns,
            contact a qualified healthcare professional or your local blood donation service.
          </p> */}

          {/* Conversation area */}
          <div
            ref={conversationRef}
            role="log"
            aria-label="Donation education conversation"
            aria-live="polite"
            aria-relevant="additions text"
            aria-busy={pending}
            onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;

              shouldFollowConversation.current = scrollHeight - clientHeight - scrollTop <= 32;
            }}
            className="min-h-[13rem] flex-1 space-y-3 overflow-y-auto p-3 sm:space-y-4 sm:p-4"
            data-testid="chat-conversation"
          >
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[88%] break-words whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    message.role === 'user'
                      ? 'rounded-br-md bg-primary text-primary-foreground'
                      : 'rounded-bl-md bg-muted text-card-foreground'
                  }`}
                  data-message-role={message.role}
                >
                  <span className="sr-only">
                    {message.role === 'user' ? 'You: ' : 'Donation education assistant: '}
                  </span>

                  {message.role === 'assistant'
                    ? renderAssistantResponse(message.text)
                    : message.text}
                </div>
              </div>
            ))}

            {/* Typing indicator */}
            {pending && (
              <div className="flex justify-start" data-testid="chat-typing-indicator">
                <div
                  className="flex items-center gap-2 rounded-2xl rounded-bl-md bg-muted px-4 py-3"
                  role="status"
                  aria-label="AI is typing"
                >
                  <span className="sr-only">AI is typing…</span>

                  <span aria-hidden="true" className={styles.typingDots}>
                    <span className={styles.typingDot} data-typing-dot />
                    <span className={styles.typingDot} data-typing-dot />
                    <span className={styles.typingDot} data-typing-dot />
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Compact input footer */}
          <div className="max-h-[36%] shrink-0 overflow-y-auto overscroll-contain border-t bg-background/70 px-3 py-2">
            {requestError && (
              <div
                className="mb-2 rounded-xl border border-destructive/40 bg-destructive/5 p-2"
                role="alert"
              >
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

            <form
              ref={formRef}
              onSubmit={onSubmit}
              className="shrink-0 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="donation-education-question" className="shrink-0 text-xs font-medium">
                  Your question
                </label>
                <p className="text-right text-xs leading-tight text-muted-foreground">
                  Avoid sharing personal details.
                </p>
              </div>

              <Textarea
                ref={textareaRef}
                id="donation-education-question"
                name="message"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setFieldError('');
                }}
                onKeyDown={onKeyDown}
                maxLength={messageLimit}
                rows={1}
                placeholder="Type your question..."
                aria-describedby="chat-character-count chat-field-error"
                aria-invalid={Boolean(fieldError)}
                disabled={pending}
                data-testid="chat-input"
                className="min-h-9 resize-none"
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

              <p id="chat-field-error" className="min-h-0 text-xs text-destructive" role="status">
                {fieldError}
              </p>
            </form>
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
