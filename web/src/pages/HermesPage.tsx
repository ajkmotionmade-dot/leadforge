import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, Copy, Eye, EyeOff, KeyRound, RefreshCw } from 'lucide-react';
import { get, post } from '../lib/api';
import { formatDateTime, timeAgo } from '../lib/format';
import { Badge, ErrorBox, PageHeader, Skeleton, Spinner } from '../components/ui';
import { Section } from './LeadPage';
import { FindNowButton, HuntHistory } from '../components/FindLeads';

interface Run {
  id: number;
  receivedAt: string;
  added: number;
  skipped: number;
  details: { added_names?: string[]; skipped_details?: { name: string; reason: string }[]; received?: number };
}
interface HermesInfo {
  tokenHint: string;
  tokenPath: string;
  apiBase: string;
  totalRuns: number;
  totalAdded: number;
  lastRun: Run | null;
  runs: Run[];
}

export function HermesPage() {
  const q = useQuery({ queryKey: ['hermes-admin'], queryFn: () => get<HermesInfo>('/hermes-admin'), refetchInterval: 15_000 });
  const d = q.data;
  const recent = d?.lastRun && Date.now() - new Date(d.lastRun.receivedAt).getTime() < 14 * 86400_000;

  return (
    <>
      <PageHeader
        title="Hermes"
        subtitle="Hermes Agent finds local businesses and sends them here through the API."
        actions={<FindNowButton />}
      />
      {q.error && <ErrorBox error={q.error} />}

      <div className="grid gap-6 lg:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-6">
          <Section title="Connection">
            {!d ? (
              <Skeleton className="h-24" />
            ) : (
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <span className={`flex h-10 w-10 items-center justify-center rounded-full ${d.lastRun ? 'bg-emerald-500/15 text-emerald-300' : 'bg-ink-800 text-ink-400'}`}>
                    <Bot className="h-5 w-5" />
                  </span>
                  <div>
                    <div className="font-medium">{!d.lastRun ? 'Waiting for the first run' : recent ? 'Connected' : 'Quiet lately'}</div>
                    <div className="text-sm text-ink-400">{d.lastRun ? `Last run ${timeAgo(d.lastRun.receivedAt)}` : 'Hermes hasn’t sent any leads yet.'}</div>
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-3 text-center">
                  <div className="rounded-lg bg-ink-850 py-3">
                    <dt className="text-xs text-ink-400">Leads added</dt>
                    <dd className="text-xl font-semibold tabular-nums">{d.totalAdded}</dd>
                  </div>
                  <div className="rounded-lg bg-ink-850 py-3">
                    <dt className="text-xs text-ink-400">Runs</dt>
                    <dd className="text-xl font-semibold tabular-nums">{d.totalRuns}</dd>
                  </div>
                </dl>
              </div>
            )}
          </Section>
          <TokenCard hint={d?.tokenHint} path={d?.tokenPath} />
        </div>

        <div className="space-y-6 lg:col-span-2">
          <Section title="Find now searches">
            <HuntHistory />
          </Section>

          <Section title="Run history">
            {!d ? (
              <Skeleton className="h-32" />
            ) : d.runs.length === 0 ? (
              <p className="text-sm text-ink-400">No runs yet. Press “Find leads now”, or ask Hermes in chat to “find website leads in Brisbane”.</p>
            ) : (
              <ul className="divide-y divide-ink-700/50">
                {d.runs.map((r) => (
                  <li key={r.id} className="py-2.5">
                    <details>
                      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm">
                        <span className="text-ink-300">{formatDateTime(r.receivedAt)}</span>
                        <Badge tone="good">{r.added} added</Badge>
                        {r.skipped > 0 && <Badge tone="neutral">{r.skipped} skipped</Badge>}
                        <span className="ml-auto text-xs text-ink-400">details</span>
                      </summary>
                      <div className="mt-2 space-y-2 rounded-lg bg-ink-950/50 p-3 text-sm">
                        {(r.details.added_names?.length ?? 0) > 0 && (
                          <div>
                            <div className="label">Added</div>
                            <p className="text-ink-300">{r.details.added_names!.join(', ')}</p>
                          </div>
                        )}
                        {(r.details.skipped_details?.length ?? 0) > 0 && (
                          <div>
                            <div className="label">Skipped</div>
                            <ul className="space-y-0.5 text-ink-300">
                              {r.details.skipped_details!.map((s, i) => (
                                <li key={i}><span className="text-ink-100">{s.name}</span> — {s.reason}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="API instructions">
            <ApiDocs base={d?.apiBase ?? 'http://localhost:4000'} tokenPath={d?.tokenPath ?? '~/leadforge/hermes-token.txt'} />
          </Section>
        </div>
      </div>
    </>
  );
}

function TokenCard({ hint, path }: { hint?: string; path?: string }) {
  const qc = useQueryClient();
  const [token, setToken] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const reveal = useMutation({ mutationFn: () => get<{ token: string }>('/hermes-admin/token'), onSuccess: (r) => setToken(r.token) });
  const rotate = useMutation({
    mutationFn: () => post<{ token: string }>('/hermes-admin/token/rotate'),
    onSuccess: (r) => {
      setToken(r.token);
      qc.invalidateQueries({ queryKey: ['hermes-admin'] });
    },
  });

  async function copy() {
    const t = token ?? (await get<{ token: string }>('/hermes-admin/token')).token;
    await navigator.clipboard.writeText(t);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <Section title="Hermes token">
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 font-mono text-sm break-all" aria-label="Hermes token">
          {token ?? hint ?? '••••'}
        </code>
        <button className="btn-ghost px-2.5" onClick={() => (token ? setToken(null) : reveal.mutate())} aria-label={token ? 'Hide token' : 'Show token'} title={token ? 'Hide' : 'Show'}>
          {reveal.isPending ? <Spinner /> : token ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
        <button className="btn-ghost px-2.5" onClick={copy} aria-label="Copy token" title="Copy">
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
      <p className="mt-3 text-xs text-ink-400">
        Saved in <code className="text-ink-300">{path ?? 'hermes-token.txt'}</code>. The Hermes skill reads it from there each run, so you don’t need to paste it anywhere.
      </p>
      <button
        className="btn-ghost mt-4 w-full"
        disabled={rotate.isPending}
        onClick={() => window.confirm('Make a new token? The old one stops working straight away. Hermes reads the new one from the file automatically.') && rotate.mutate()}
      >
        {rotate.isPending ? <Spinner /> : <RefreshCw className="h-4 w-4" />} Make a new token
      </button>
      {rotate.isSuccess && <p className="mt-2 flex items-center gap-1.5 text-xs text-emerald-300"><KeyRound className="h-3.5 w-3.5" /> New token saved.</p>}
      {(reveal.error || rotate.error) && <div className="mt-2"><ErrorBox error={reveal.error ?? rotate.error} /></div>}
    </Section>
  );
}

function ApiDocs({ base, tokenPath }: { base: string; tokenPath: string }) {
  const token = `TOKEN=$(cat ${tokenPath})`;
  const blocks: { title: string; text: string; code: string }[] = [
    {
      title: 'Check LeadForge is running',
      text: 'Returns { ok: true, regions, niches }.',
      code: `${token}\ncurl -s -H "X-Hub-Token: $TOKEN" ${base}/api/hermes/status`,
    },
    {
      title: 'Send leads (max 50 per request)',
      text: 'business_name and location are required. location must be one of your regions; unknown niches become Other. Duplicates (same name, phone or website) are skipped and reported.',
      code: `curl -s -X POST ${base}/api/hermes/leads \\
  -H "X-Hub-Token: $TOKEN" -H 'Content-Type: application/json' \\
  -d '{"leads":[
    {"business_name":"Example Plumbing","phone":"07 3000 0000","email":"info@example.com.au",
     "website":"example.com.au","address":"1 Main St, Chermside QLD 4032","suburb":"Chermside",
     "location":"Brisbane","niche":"Construction","rating":4.8,"review_count":90,
     "socials":["https://facebook.com/exampleplumbing"],
     "reason":"4.8 stars from 90 reviews, site is not mobile-friendly"}
  ]}'`,
    },
    {
      title: 'Reply',
      text: 'Each added lead gets its website checked in the background.',
      code: `{ "added": 1, "skipped": 0, "added_names": ["Example Plumbing"], "skipped_details": [] }`,
    },
    {
      title: 'Best new leads',
      text: 'Highest lead score first. Allow a minute for website checks to finish.',
      code: `curl -s -H "X-Hub-Token: $TOKEN" '${base}/api/hermes/top?limit=5'`,
    },
    {
      title: 'Recently added (to avoid repeats)',
      text: 'Names, suburbs and niches Hermes added in the last N days.',
      code: `curl -s -H "X-Hub-Token: $TOKEN" '${base}/api/hermes/recent?days=14'`,
    },
  ];
  return (
    <div className="space-y-5">
      <p className="text-sm text-ink-400">
        Every request sends the header <code className="text-ink-300">X-Hub-Token</code>. Hermes routes are limited to 60 requests a minute.
      </p>
      {blocks.map((b) => (
        <div key={b.title}>
          <h3 className="text-sm font-medium">{b.title}</h3>
          <p className="mb-2 text-xs text-ink-400">{b.text}</p>
          <CodeBlock code={b.code} />
        </div>
      ))}
    </div>
  );
}

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="group relative">
      <pre className="overflow-x-auto rounded-lg border border-ink-700 bg-ink-950 p-3 font-mono text-xs leading-relaxed text-ink-300">{code}</pre>
      <button
        className="absolute top-2 right-2 rounded-md border border-ink-700 bg-ink-850 p-1.5 text-ink-400 opacity-0 transition group-hover:opacity-100 hover:text-ink-100 focus:opacity-100"
        onClick={async () => {
          await navigator.clipboard.writeText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        aria-label="Copy code"
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
}
