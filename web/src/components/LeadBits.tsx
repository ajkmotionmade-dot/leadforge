import { useEffect, type ReactNode } from 'react';
import { CalendarClock, Star, X } from 'lucide-react';
import { STATUSES, type Status } from '@shared/constants';
import type { LeadSummary } from '@shared/types';
import { Badge, Spinner } from './ui';

/** Lead score: higher = call first. */
export function ScorePill({ score, size = 'sm' }: { score: number; size?: 'sm' | 'lg' }) {
  const tone =
    score >= 60
      ? 'bg-forge-500 text-ink-950'
      : score >= 35
        ? 'bg-forge-500/20 text-forge-300 ring-1 ring-forge-500/40'
        : 'bg-ink-800 text-ink-300 ring-1 ring-ink-600';
  const dims = size === 'lg' ? 'h-14 w-14 text-xl' : 'h-8 w-8 text-xs';
  return (
    <span title="Lead score (higher = call first)" className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums ${dims} ${tone}`}>
      {score}
    </span>
  );
}

export function siteTone(score: number | null) {
  if (score === null) return 'text-ink-400';
  if (score < 50) return 'text-red-400';
  if (score < 70) return 'text-amber-300';
  return 'text-emerald-400';
}

export function WebsiteBadge({ lead }: { lead: Pick<LeadSummary, 'websiteBucket' | 'siteScore' | 'checking' | 'siteIssues'> }) {
  if (lead.checking && lead.websiteBucket === 'pending') {
    return (
      <Badge tone="neutral">
        <Spinner className="h-3 w-3" /> Checking
      </Badge>
    );
  }
  switch (lead.websiteBucket) {
    case 'none':
      return <Badge tone="bad">{lead.siteIssues[0] === 'Only a social media page' ? 'Social only' : 'No website'}</Badge>;
    case 'poor':
      return <Badge tone={lead.siteScore! < 50 ? 'bad' : 'warn'} title={lead.siteIssues.join('\n')}>Poor · {lead.siteScore}</Badge>;
    case 'good':
      return <Badge tone="good">Good · {lead.siteScore}</Badge>;
    default:
      return <Badge tone="neutral">Not checked</Badge>;
  }
}

const STATUS_TONES: Record<Status, Parameters<typeof Badge>[0]['tone']> = {
  New: 'info',
  Contacted: 'neutral',
  Interested: 'forge',
  'Proposal Sent': 'violet',
  Won: 'good',
  Lost: 'bad',
};

export const STATUS_DOT: Record<Status, string> = {
  New: 'bg-sky-400',
  Contacted: 'bg-ink-300',
  Interested: 'bg-forge-400',
  'Proposal Sent': 'bg-violet-400',
  Won: 'bg-emerald-400',
  Lost: 'bg-red-400',
};

export function StatusBadge({ status }: { status: Status }) {
  return <Badge tone={STATUS_TONES[status]}>{status}</Badge>;
}

export function HermesBadge() {
  return (
    <span title="Found by Hermes" role="img" aria-label="Found by Hermes" className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-violet-500/15 text-xs leading-none">
      🤖
    </span>
  );
}

export function StatusSelect({ value, onChange, disabled }: { value: Status; onChange: (s: Status) => void; disabled?: boolean }) {
  return (
    <select className="input w-auto py-1.5" value={value} onChange={(e) => onChange(e.target.value as Status)} disabled={disabled}>
      {STATUSES.map((s) => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}

export function FavouriteButton({ on, onToggle, className = '' }: { on: boolean; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggle();
      }}
      className={`rounded p-1 transition hover:bg-ink-800 ${on ? 'text-forge-400' : 'text-ink-600 hover:text-ink-300'} ${className}`}
      aria-label={on ? 'Remove from favourites' : 'Add to favourites'}
      title={on ? 'Favourite' : 'Mark as favourite'}
    >
      <Star className="h-4 w-4" fill={on ? 'currentColor' : 'none'} />
    </button>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[1200] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className={`card max-h-[92vh] w-full overflow-y-auto rounded-b-none sm:rounded-xl ${wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'}`}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-ink-700/70 bg-ink-900 px-5 py-3.5">
          <h2 className="font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1.5 text-ink-400 hover:bg-ink-800" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

const weekdayFmt = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });

/** "Overdue 3d" / "Today" / "Tomorrow" / "Thu 18 Dec" for a follow-up date. */
export function followUpLabel(date: string, today: string): { text: string; tone: 'bad' | 'forge' | 'neutral' } {
  const [y, m, d] = date.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  const diff = Math.round((new Date(y, m - 1, d).getTime() - new Date(ty, tm - 1, td).getTime()) / 86400_000);
  if (diff < 0) return { text: `Overdue ${-diff}d`, tone: 'bad' };
  if (diff === 0) return { text: 'Today', tone: 'forge' };
  if (diff === 1) return { text: 'Tomorrow', tone: 'neutral' };
  return { text: weekdayFmt.format(new Date(y, m - 1, d)), tone: 'neutral' };
}

export function FollowUpChip({ date, today }: { date: string | null; today: string }) {
  if (!date) return null;
  const { text, tone } = followUpLabel(date, today);
  return (
    <Badge tone={tone} title={`Next follow-up: ${date}`}>
      <CalendarClock className="h-3 w-3" /> {text}
    </Badge>
  );
}
