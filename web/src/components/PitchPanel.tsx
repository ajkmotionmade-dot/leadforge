import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Check, Copy, Mail, Sparkles, StickyNote } from 'lucide-react';
import type { LeadDetail } from '@shared/types';
import { post } from '../lib/api';
import { useSettings } from '../lib/hooks';
import { mailHref } from '../lib/format';
import { ErrorBox, Spinner } from './ui';

interface Pitch {
  call_script: string;
  email_subject: string;
  email_body: string;
}

export function PitchPanel({ lead, onLogged }: { lead: LeadDetail; onLogged: (l: LeadDetail) => void }) {
  const settings = useSettings();
  const [pitch, setPitch] = useState<Pitch | null>(null);
  const [logged, setLogged] = useState<string[]>([]);

  const write = useMutation({
    mutationFn: () => post<Pitch>(`/leads/${lead.id}/pitch`),
    onSuccess: (p) => {
      setPitch(p);
      setLogged([]);
    },
  });
  const log = useMutation({
    mutationFn: (entry: { kind: string; type: 'email' | 'note'; outcome?: string; notes: string }) =>
      post<LeadDetail>(`/leads/${lead.id}/outreach`, { type: entry.type, outcome: entry.outcome ?? null, notes: entry.notes }),
    onSuccess: (l, entry) => {
      onLogged(l);
      setLogged((k) => [...k, entry.kind]);
    },
  });

  const hasKey = settings.data?.hasOpenaiKey;
  const emailText = pitch ? `Subject: ${pitch.email_subject}\n\n${pitch.email_body}` : '';
  const mail = pitch ? mailHref(lead.email, pitch.email_subject, pitch.email_body) : undefined;

  return (
    <section className="card p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold tracking-wide text-ink-300 uppercase">
          <Sparkles className="h-4 w-4 text-forge-400" /> AI pitch
        </h2>
        {hasKey && (
          <button className={pitch ? 'btn-ghost py-1.5 text-xs' : 'btn-primary'} onClick={() => write.mutate()} disabled={write.isPending}>
            {write.isPending ? <Spinner /> : <Sparkles className="h-4 w-4" />}
            {write.isPending ? 'Writing…' : pitch ? 'Write another' : 'Write my pitch'}
          </button>
        )}
      </div>

      {settings.data && !hasKey ? (
        <p className="text-sm text-ink-400">
          Add your OpenAI API key in <Link to="/settings" className="text-forge-300 hover:underline">Settings</Link> and LeadForge will write a call script and email based on this business’s real website problems.
        </p>
      ) : !pitch ? (
        <p className="text-sm text-ink-400">
          {write.isPending ? 'Writing a call script and email from this business’s real website problems…' : 'Get a short call script and email written from this business’s real website problems.'}
        </p>
      ) : (
        <div className="space-y-4">
          <PitchBlock title="Call script" text={pitch.call_script}>
            <LogButton done={logged.includes('call')} busy={log.isPending} onClick={() => log.mutate({ kind: 'call', type: 'note', notes: `Call script:\n${pitch.call_script}` })} icon={<StickyNote className="h-3.5 w-3.5" />}>
              Save as note
            </LogButton>
          </PitchBlock>
          <PitchBlock title="Email" text={emailText}>
            {mail && (
              <a href={mail} className="btn-ghost px-2.5 py-1 text-xs">
                <Mail className="h-3.5 w-3.5" /> Open in Mail
              </a>
            )}
            <LogButton done={logged.includes('email')} busy={log.isPending} onClick={() => log.mutate({ kind: 'email', type: 'email', outcome: 'Sent', notes: emailText })} icon={<Mail className="h-3.5 w-3.5" />}>
              Log as sent
            </LogButton>
          </PitchBlock>
        </div>
      )}
      {(write.error || log.error) && <div className="mt-3"><ErrorBox error={write.error ?? log.error} /></div>}
    </section>
  );
}

function PitchBlock({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-ink-700/70 bg-ink-950/50">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700/70 px-3 py-2">
        <span className="text-xs font-medium tracking-wide text-ink-400 uppercase">{title}</span>
        <div className="flex flex-wrap gap-1.5">
          <button
            className="btn-ghost px-2.5 py-1 text-xs"
            onClick={async () => {
              await navigator.clipboard.writeText(text);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy'}
          </button>
          {children}
        </div>
      </div>
      <p className="px-3 py-3 text-sm leading-relaxed whitespace-pre-wrap">{text}</p>
    </div>
  );
}

function LogButton({ done, busy, onClick, icon, children }: { done: boolean; busy: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button className="btn-ghost px-2.5 py-1 text-xs" onClick={onClick} disabled={done || busy}>
      {done ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : icon} {done ? 'Logged' : children}
    </button>
  );
}
