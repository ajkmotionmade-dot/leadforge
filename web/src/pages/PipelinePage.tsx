import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DndContext, DragOverlay, PointerSensor, TouchSensor, KeyboardSensor, useDraggable, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragStartEvent,
} from '@dnd-kit/core';
import { Bot } from 'lucide-react';
import { STATUSES, type Status } from '@shared/constants';
import type { LeadSummary, LeadsResponse } from '@shared/types';
import { patch } from '../lib/api';
import { useLeads } from '../lib/hooks';
import { EmptyState, ErrorBox, PageHeader, Skeleton } from '../components/ui';
import { FollowUpChip, HermesBadge, STATUS_DOT, ScorePill, WebsiteBadge } from '../components/LeadBits';
import { localDate } from '@shared/dates';

const PER_COLUMN = 50;

/** Soonest follow-up first; leads with no date go last, best score first. Won/Lost: most recent first. */
function byDate(leads: LeadSummary[]) {
  return [...leads].sort((a, b) => {
    if (a.followUpDate && b.followUpDate) return a.followUpDate.localeCompare(b.followUpDate) || b.score - a.score;
    if (a.followUpDate || b.followUpDate) return a.followUpDate ? -1 : 1;
    if (a.status === 'Won' || a.status === 'Lost') return b.statusChangedAt.localeCompare(a.statusChangedAt);
    return b.score - a.score;
  });
}

function daysSince(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000));
}

export function PipelinePage() {
  const q = useLeads();
  const qc = useQueryClient();
  const [dragging, setDragging] = useState<LeadSummary | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const move = useMutation({
    mutationFn: ({ id, status }: { id: number; status: Status }) => patch(`/leads/${id}`, { status }),
    onMutate: async ({ id, status }) => {
      await qc.cancelQueries({ queryKey: ['leads'] });
      const prev = qc.getQueryData<LeadsResponse>(['leads']);
      if (prev) qc.setQueryData<LeadsResponse>(['leads'], { ...prev, leads: prev.leads.map((l) => (l.id === id ? { ...l, status } : l)) });
      return { prev };
    },
    onError: (_e, _v, ctx) => ctx?.prev && qc.setQueryData(['leads'], ctx.prev),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['leads'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['lead'] });
    },
  });

  const leads = q.data?.leads ?? [];

  function onDragStart(e: DragStartEvent) {
    setDragging(leads.find((l) => l.id === e.active.id) ?? null);
  }
  function onDragEnd(e: DragEndEvent) {
    setDragging(null);
    const status = e.over?.id as Status | undefined;
    const lead = leads.find((l) => l.id === e.active.id);
    if (lead && status && status !== lead.status) move.mutate({ id: lead.id, status });
  }

  return (
    <>
      <PageHeader title="Pipeline" subtitle="Drag a card to the next stage. Each column is in date order, so the next follow-up is always on top." />
      {move.error && <div className="mb-4"><ErrorBox error={move.error} /></div>}
      {q.isLoading ? (
        <div className="flex gap-4 overflow-hidden">{STATUSES.map((s) => <Skeleton key={s} className="h-96 w-64 shrink-0 rounded-xl" />)}</div>
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : leads.length === 0 ? (
        <EmptyState icon={<Bot className="h-6 w-6" />} title="No leads yet — ask Hermes to find some" />
      ) : (
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
          <div className="-mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-4 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:-mx-8 lg:scroll-px-8 lg:px-8">
            {STATUSES.map((status) => (
              <Column key={status} status={status} leads={byDate(leads.filter((l) => l.status === status))} />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>{dragging && <Card lead={dragging} overlay />}</DragOverlay>
        </DndContext>
      )}
    </>
  );
}

function Column({ status, leads }: { status: Status; leads: LeadSummary[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: status });
  const today = localDate();
  const due = leads.filter((l) => l.followUpDate && l.followUpDate <= today).length;
  return (
    <div
      ref={setNodeRef}
      className={`flex w-64 shrink-0 snap-start flex-col rounded-xl border bg-ink-900 transition ${isOver ? 'border-forge-500/60 bg-forge-500/5' : 'border-ink-700/70'}`}
    >
      <div className="flex items-center justify-between px-3 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span className={`h-2 w-2 rounded-full ${STATUS_DOT[status]}`} /> {status}
        </h2>
        <span className="flex items-center gap-1.5">
          {due > 0 && <span className="rounded-full bg-forge-500/15 px-2 py-0.5 text-xs text-forge-300 tabular-nums" title="Follow-ups due today or overdue">{due} due</span>}
          <span className="rounded-full bg-ink-800 px-2 py-0.5 text-xs text-ink-300 tabular-nums">{leads.length}</span>
        </span>
      </div>
      <div className="flex min-h-32 flex-1 flex-col gap-2 px-2 pb-2">
        {leads.slice(0, PER_COLUMN).map((l) => <DraggableCard key={l.id} lead={l} />)}
        {leads.length > PER_COLUMN && (
          <Link to={`/leads?status=${encodeURIComponent(status)}`} className="py-2 text-center text-xs text-ink-400 hover:text-ink-100">
            + {leads.length - PER_COLUMN} more
          </Link>
        )}
        {leads.length === 0 && <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-ink-700 py-6 text-xs text-ink-600">Drop here</div>}
      </div>
    </div>
  );
}

function DraggableCard({ lead }: { lead: LeadSummary }) {
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({ id: lead.id });
  return (
    <div ref={setNodeRef} {...listeners} {...attributes} className={`touch-manipulation ${isDragging ? 'opacity-30' : ''}`} aria-label={`${lead.name}, ${lead.status}. Press space to pick up.`}>
      <Card lead={lead} />
    </div>
  );
}

function Card({ lead: l, overlay }: { lead: LeadSummary; overlay?: boolean }) {
  const navigate = useNavigate();
  return (
    <div
      onClick={() => !overlay && navigate(`/leads/${l.id}`)}
      className={`cursor-grab rounded-lg border border-ink-700 bg-ink-850 p-3 select-none active:cursor-grabbing ${overlay ? 'rotate-2 shadow-2xl ring-1 ring-forge-500/50' : 'hover:border-ink-600'}`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-medium">{l.name}</span>
            {l.source === 'hermes' && <HermesBadge />}
          </div>
          <div className="truncate text-xs text-ink-400">{l.niche} · {l.suburb ?? l.region}</div>
        </div>
        <ScorePill score={l.score} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <WebsiteBadge lead={l} />
        <FollowUpChip date={l.followUpDate} today={localDate()} />
      </div>
      <div className="mt-1.5 text-[11px] text-ink-400">
        {l.status === 'Won' || l.status === 'Lost' ? `${l.status} ${daysSince(l.statusChangedAt)}d ago` : `In ${l.status} for ${daysSince(l.statusChangedAt)}d`}
      </div>
    </div>
  );
}
