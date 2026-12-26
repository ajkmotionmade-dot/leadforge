import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PhoneCall } from 'lucide-react';
import type { LeadDetail, PublicSettings } from '@shared/types';
import { post } from '../lib/api';
import { useSettings } from '../lib/hooks';
import { ErrorBox, Spinner } from './ui';
import { Section } from '../pages/LeadPage';

/** "Call with Riley": a Vapi voice agent rings this lead. Only ever starts when AJ presses the button. */
export function RileyPanel({ lead, onChange }: { lead: LeadDetail; onChange: (l: LeadDetail) => void }) {
  const settings = useSettings();
  const qc = useQueryClient();
  const call = useMutation({
    mutationFn: () => post<{ callId: string; number: string; lead: LeadDetail }>(`/leads/${lead.id}/vapi-call`),
    onSuccess: (r) => {
      onChange(r.lead);
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
  });
  const s: PublicSettings | undefined = settings.data;
  if (!s) return null;
  const calling = s.vapiPendingLeadIds.includes(lead.id) || call.isSuccess;

  return (
    <Section title="Riley (AI caller)">
      {!s.vapiReady ? (
        <p className="text-sm text-ink-400">
          Connect Vapi in <Link to="/settings#integrations" className="text-forge-300 hover:underline">Settings</Link> and Riley can ring this business for you, then log the call here.
        </p>
      ) : calling ? (
        <p className="text-sm text-ink-300">
          <Spinner /> Riley is on it. The call will show in the outreach log a few minutes after it ends.
        </p>
      ) : (
        <>
          <p className="mb-3 text-sm text-ink-400">Riley calls {lead.phone || 'this lead'}, says it’s an AI calling for you, and pitches using this business’s real website problems.</p>
          <button
            className="btn-primary"
            disabled={!lead.phone || call.isPending}
            onClick={() => window.confirm(`Have Riley call ${lead.name} on ${lead.phone} now? This is a real phone call.`) && call.mutate()}
          >
            {call.isPending ? <Spinner /> : <PhoneCall className="h-4 w-4" />} Call with Riley
          </button>
        </>
      )}
      {call.error && <div className="mt-3"><ErrorBox error={call.error} /></div>}
    </Section>
  );
}
