import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowUp, Compass, KeyRound, Square, Trash2 } from 'lucide-react';
import type { LeadsResponse } from '@shared/types';
import { queryClient } from '../lib/api';
import { useLeads } from '../lib/hooks';

interface Msg {
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
}

const STORE = 'leadforge.atlasChat';
const KEEP = 40;

function loadChat(): Msg[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return Array.isArray(v) ? v.filter((m) => m && typeof m.content === 'string').slice(-KEEP) : [];
  } catch {
    return [];
  }
}

const SUGGESTIONS = [
  'Who should I call first today, and why?',
  "What's overdue, and who's on it?",
  'Which leads are closest to saying yes?',
  'Which new leads have the worst websites?',
];

/** Asks Atlas and calls onPiece with each bit of the answer as it arrives. */
async function ask(messages: Msg[], onPiece: (text: string) => void, signal: AbortSignal) {
  const res = await fetch('/api/atlas/chat', {
    method: 'POST',
    headers: { 'X-LeadForge': '1', 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ messages: messages.filter((m) => !m.error).map(({ role, content }) => ({ role, content })) }),
    signal,
  });
  if (!res.ok) {
    if (res.status === 401) queryClient.invalidateQueries({ queryKey: ['auth'] });
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? `Atlas couldn't answer (${res.status}). Try again.`);
  }
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onPiece(decoder.decode(value, { stream: true }));
  }
}

export function AtlasChat({ aiReady }: { aiReady: boolean }) {
  const [msgs, setMsgs] = useState<Msg[]>(loadChat);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const stopRef = useRef<AbortController | null>(null);
  const sentAt = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const qc = useQueryClient();
  const leads = useLeads().data;

  useEffect(() => {
    if (!busy) localStorage.setItem(STORE, JSON.stringify(msgs.slice(-KEEP)));
  }, [msgs, busy]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs]);
  useEffect(() => () => stopRef.current?.abort(), []);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const history: Msg[] = [...msgs, { role: 'user', content: question }];
    setMsgs([...history, { role: 'assistant', content: '' }]);
    setDraft('');
    setBusy(true);
    const stop = new AbortController();
    stopRef.current = stop;
    sentAt.current = Date.now();
    const update = (fn: (last: Msg) => Msg) => setMsgs((m) => [...m.slice(0, -1), fn(m[m.length - 1])]);
    try {
      await ask(history, (piece) => update((last) => ({ ...last, content: last.content + piece })), stop.signal);
    } catch (err) {
      if (stop.signal.aborted)
        update((last) =>
          last.content
            ? { ...last, content: `${last.content} …(stopped)` }
            : { role: 'assistant', content: 'Stopped before Atlas answered. Ask again whenever you’re ready.', error: true },
        );
      else update(() => ({ role: 'assistant', content: err instanceof Error ? err.message : 'Atlas could not answer. Try again.', error: true }));
    } finally {
      setBusy(false);
      stopRef.current = null;
      qc.invalidateQueries({ queryKey: ['atlas'] });
      inputRef.current?.focus();
    }
  }

  return (
    <section className="card flex flex-col" aria-label="Chat with Atlas">
      <div className="flex items-center justify-between gap-3 border-b border-ink-700/70 px-5 py-3.5">
        <div>
          <h2 className="flex items-center gap-2 font-semibold">
            <Compass className="h-4 w-4 text-violet-300" /> Ask Atlas anything
          </h2>
          <p className="text-xs text-ink-400">Atlas can see every lead, checklist, note and task in LeadForge. It answers, but never calls, emails or changes anything.</p>
        </div>
        {msgs.length > 0 && (
          <button
            className="btn shrink-0 px-2 py-1 text-xs text-ink-400 hover:text-ink-100"
            onClick={() => window.confirm('Clear this chat?') && setMsgs([])}
            disabled={busy}
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        )}
      </div>

      <div ref={listRef} className="max-h-[28rem] min-h-40 space-y-3 overflow-y-auto px-5 py-4" aria-live="polite">
        {msgs.length === 0 ? (
          aiReady ? (
            <div>
              <p className="mb-3 text-sm text-ink-400">Ask a question the way you’d ask a colleague. For example:</p>
              <div className="flex flex-wrap gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} className="rounded-full border border-ink-700 px-3 py-1.5 text-left text-sm text-ink-300 hover:border-violet-500/50 hover:text-ink-100" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <p className="flex items-start gap-2 text-sm text-ink-300">
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-forge-300" />
              <span>
                To chat with Atlas, add your OpenAI key in{' '}
                <Link to="/settings" className="font-medium text-forge-300 hover:underline">Settings → API keys &amp; pitch</Link>. It’s the same key the AI pitch uses.
              </span>
            </p>
          )
        ) : (
          msgs.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-md bg-forge-500/15 px-3.5 py-2 text-sm whitespace-pre-wrap text-ink-100">{m.content}</div>
              </div>
            ) : (
              <div key={i} className="flex gap-2.5">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-violet-500/15 text-violet-300" aria-hidden>
                  <Compass className="h-3.5 w-3.5" />
                </span>
                <div className={`min-w-0 flex-1 text-sm ${m.error ? 'text-red-300' : 'text-ink-100'}`}>
                  {m.content ? <Answer text={m.content} leads={leads} /> : <Thinking />}
                </div>
              </div>
            ),
          )
        )}
      </div>

      <form
        className="flex items-end gap-2 border-t border-ink-700/70 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <textarea
          ref={inputRef}
          rows={1}
          className="input max-h-40 min-h-10 flex-1 resize-none py-2"
          placeholder={aiReady ? 'Ask Atlas a question…' : 'Add your OpenAI key in Settings to chat'}
          value={draft}
          disabled={!aiReady}
          maxLength={4000}
          aria-label="Your question for Atlas"
          onChange={(e) => {
            setDraft(e.target.value);
            e.target.style.height = 'auto';
            e.target.style.height = `${Math.min(e.target.scrollHeight, 160)}px`;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send(draft);
            }
          }}
        />
        <button className="btn-primary h-10 w-10 justify-center p-0" disabled={busy || !aiReady || !draft.trim()} aria-label="Send" title="Send">
          <ArrowUp className="h-4 w-4" />
        </button>
      </form>
      {busy && (
        <div className="flex justify-center border-t border-ink-700/70 px-3 py-2">
          <button
            type="button"
            className="btn-ghost py-1 text-xs"
            onClick={() => {
              // A quick second click on Send shouldn't cancel the question it just sent.
              if (Date.now() - sentAt.current > 1500) stopRef.current?.abort();
            }}
          >
            <Square className="h-3 w-3" fill="currentColor" /> Stop answering
          </button>
        </div>
      )}
    </section>
  );
}

function Thinking() {
  return (
    <span className="inline-flex items-center gap-1 py-1.5" aria-label="Atlas is thinking">
      {[0, 150, 300].map((d) => (
        <span key={d} className="h-1.5 w-1.5 animate-pulse rounded-full bg-violet-300" style={{ animationDelay: `${d}ms` }} />
      ))}
    </span>
  );
}

// ---------- Showing the answer ----------

/** Short paragraphs and "- " / "1." lists, with **bold** and business names turned into links. */
function Answer({ text, leads }: { text: string; leads?: LeadsResponse }) {
  const names = useMemo(
    () => (leads?.leads ?? []).filter((l) => l.name.length >= 4).map((l) => ({ id: l.id, name: l.name })).sort((a, b) => b.name.length - a.name.length),
    [leads],
  );
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const Tag = list.ordered ? 'ol' : 'ul';
    blocks.push(
      <Tag key={blocks.length} className={`space-y-1 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'} marker:text-ink-400`}>
        {list.items.map((it, i) => <li key={i}>{inline(it, names)}</li>)}
      </Tag>,
    );
    list = null;
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const num = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || num) {
      const ordered = Boolean(num);
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? num)![1]);
      continue;
    }
    flush();
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line.replace(/^#+\s*/, ''), names)}</p>);
  }
  flush();
  return <div className="space-y-2 leading-relaxed">{blocks}</div>;
}

function inline(text: string, names: { id: number; name: string }[]): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(part);
    const content = linkNames(bold ? bold[1] : part, names);
    return bold ? <strong key={i} className="font-semibold">{content}</strong> : <Fragment key={i}>{content}</Fragment>;
  });
}

function linkNames(text: string, names: { id: number; name: string }[]): ReactNode {
  if (!names.length) return text;
  const lower = text.toLowerCase();
  let best: { at: number; id: number; len: number } | null = null;
  for (const n of names) {
    const at = lower.indexOf(n.name.toLowerCase());
    if (at >= 0 && (!best || at < best.at)) best = { at, id: n.id, len: n.name.length };
  }
  if (!best) return text;
  return (
    <>
      {text.slice(0, best.at)}
      <Link to={`/leads/${best.id}`} className="font-medium text-forge-300 hover:underline">{text.slice(best.at, best.at + best.len)}</Link>
      {linkNames(text.slice(best.at + best.len), names)}
    </>
  );
}
