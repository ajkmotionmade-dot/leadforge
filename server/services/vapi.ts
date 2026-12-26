import { getSettings, saveSettings, type PendingCall } from './settings.js';
import { getLead, logOutreach, phoneDigits } from './leads.js';
import { notifyCallFinished, notifyStatusChanged } from './zapier.js';
import type { LeadDetail } from '../../shared/types.js';

/**
 * Riley (a Vapi voice agent) calls a lead when AJ presses "Call with Riley".
 * LeadForge starts the call through Vapi's API, then checks back every couple of minutes.
 * When the call has ended it is logged on the lead like any other call, and Zapier hears about it.
 * Nothing online needs to reach this Mac.
 */

const API = 'https://api.vapi.ai';

export class VapiError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Australian numbers to E.164: "07 3000 0000" → "+61730000000". Other + numbers are kept. */
export function toE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const trimmed = phone.trim();
  if (trimmed.startsWith('+') && !trimmed.startsWith('+61')) {
    const d = trimmed.replace(/\D/g, '');
    return d.length >= 8 ? `+${d}` : null;
  }
  const d = phoneDigits(trimmed);
  if (!d || !d.startsWith('0') || d.length !== 10) return null;
  return `+61${d.slice(1)}`;
}

async function vapi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { vapiApiKey } = getSettings();
  if (!vapiApiKey) throw new VapiError('Add your Vapi private API key in Settings first.');
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${vapiApiKey}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new VapiError('Could not reach Vapi. Check your internet connection and try again.', 502);
  }
  if (res.status === 401 || res.status === 403) throw new VapiError('Vapi rejected the API key. Use your private key from the Vapi dashboard.', 502);
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
    const msg = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
    throw new VapiError(`Vapi error (${res.status})${msg ? `: ${String(msg).slice(0, 200)}` : ''}`, 502);
  }
  return (await res.json()) as T;
}

/** The facts Riley gets about the business, as {{variables}} in its prompt. */
export function callVariables(lead: LeadDetail) {
  const issues = lead.check?.issues ?? [];
  const hasSite = lead.check ? lead.check.hasWebsite : Boolean(lead.website);
  return {
    business_name: lead.name,
    sender_name: getSettings().senderName,
    niche: lead.niche,
    suburb: lead.suburb ?? lead.region,
    has_website: hasSite ? 'yes' : 'no',
    website: lead.website ?? 'none',
    website_problems: hasSite ? (issues.length ? issues.join('; ') : 'none found') : 'They have no proper website (or only a social media page).',
  };
}

export async function startCall(leadId: number) {
  const s = getSettings();
  if (!s.vapiApiKey || !s.vapiAssistantId || !s.vapiPhoneNumberId) {
    throw new VapiError('Finish the Vapi setup in Settings first (API key, assistant and phone number).');
  }
  const lead = getLead(leadId);
  if (!lead) throw new VapiError('Lead not found', 404);
  if (s.vapiPendingCalls.some((c) => c.leadId === leadId)) throw new VapiError('Riley is already calling this lead.', 409);
  const number = toE164(lead.phone);
  if (!number) throw new VapiError('This lead needs a valid phone number first.');

  const call = await vapi<{ id: string; status?: string }>('/call', {
    method: 'POST',
    body: JSON.stringify({
      assistantId: s.vapiAssistantId,
      phoneNumberId: s.vapiPhoneNumberId,
      customer: { number, name: lead.name.slice(0, 40) },
      assistantOverrides: { variableValues: callVariables(lead) },
    }),
  });
  if (!call?.id) throw new VapiError('Vapi did not return a call id.', 502);

  const pending: PendingCall = { callId: call.id, leadId, startedAt: new Date().toISOString() };
  saveSettings({ vapiPendingCalls: [...getSettings().vapiPendingCalls, pending] });
  logOutreach(leadId, { type: 'note', outcome: 'Riley call started', notes: `Riley (Vapi) is calling ${number}. The call will be logged here when it ends.` });
  return { callId: call.id, number };
}

interface VapiCall {
  id: string;
  status?: string;
  endedReason?: string;
  startedAt?: string;
  endedAt?: string;
  cost?: number;
  summary?: string;
  transcript?: string;
  recordingUrl?: string;
  analysis?: { summary?: string; successEvaluation?: unknown };
  artifact?: { transcript?: string; recordingUrl?: string };
}

/** Vapi's ended reasons, in AJ's words. */
export function outcomeFor(reason: string | undefined): string {
  const r = (reason ?? '').toLowerCase();
  if (r.includes('voicemail')) return 'Voicemail';
  if (r.includes('did-not-answer') || r.includes('no-answer')) return 'No answer';
  if (r.includes('busy')) return 'Busy';
  if (r.includes('ended-call') || r.includes('hangup') || r.includes('end-call') || r.includes('silence')) return 'Answered (Riley)';
  if (r.includes('error') || r.includes('failed') || r.includes('fault')) return 'Call failed';
  return reason ? `Ended: ${reason}`.slice(0, 200) : 'Ended';
}

function callNotes(call: VapiCall): string {
  const summary = call.analysis?.summary || call.summary;
  const transcript = call.artifact?.transcript || call.transcript;
  const recording = call.artifact?.recordingUrl || call.recordingUrl;
  const secs = call.startedAt && call.endedAt ? Math.round((Date.parse(call.endedAt) - Date.parse(call.startedAt)) / 1000) : null;
  return [
    'Call by Riley (Vapi).',
    secs != null ? `Length: ${Math.floor(secs / 60)}m ${secs % 60}s.` : null,
    summary ? `\nSummary:\n${summary}` : null,
    transcript ? `\nTranscript:\n${transcript.slice(0, 7000)}` : null,
    recording ? `\nRecording: ${recording}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

const GIVE_UP_MS = 24 * 60 * 60_000;
let polling = false;

/** Checks Vapi for calls that have ended and logs them. Runs every 2 minutes. */
export async function pollCalls(now = Date.now()) {
  if (polling) return { logged: 0 };
  polling = true;
  let logged = 0;
  try {
    const pending = getSettings().vapiPendingCalls;
    if (!pending.length || !getSettings().vapiApiKey) return { logged };
    const done = new Set<string>();
    for (const p of pending) {
      let call: VapiCall;
      try {
        call = await vapi<VapiCall>(`/call/${encodeURIComponent(p.callId)}`);
      } catch (err) {
        if (now - Date.parse(p.startedAt) > GIVE_UP_MS) done.add(p.callId);
        if (err instanceof VapiError) console.warn(`Vapi: ${err.message}`);
        continue;
      }
      if (call.status !== 'ended') {
        if (now - Date.parse(p.startedAt) > GIVE_UP_MS) done.add(p.callId);
        continue;
      }
      done.add(p.callId);
      const outcome = outcomeFor(call.endedReason);
      const answered = outcome === 'Answered (Riley)';
      const change = logOutreach(p.leadId, { type: answered ? 'call' : 'note', outcome, notes: callNotes(call) });
      if (!change) continue; // lead was deleted
      logged++;
      if (change.from !== change.to) notifyStatusChanged(p.leadId, change.from, change.to);
      notifyCallFinished(p.leadId, {
        id: call.id,
        outcome,
        ended_reason: call.endedReason ?? null,
        summary: call.analysis?.summary || call.summary || null,
        recording_url: call.artifact?.recordingUrl || call.recordingUrl || null,
        started_at: call.startedAt ?? null,
        ended_at: call.endedAt ?? null,
      });
    }
    if (done.size) {
      // Re-read: a new call may have started while we were checking.
      saveSettings({ vapiPendingCalls: getSettings().vapiPendingCalls.filter((c) => !done.has(c.callId)) });
    }
  } finally {
    polling = false;
  }
  return { logged };
}

export async function listVapiOptions() {
  const [assistants, numbers] = await Promise.all([
    vapi<{ id: string; name?: string }[]>('/assistant?limit=100'),
    vapi<{ id: string; number?: string; name?: string; provider?: string }[]>('/phone-number?limit=100'),
  ]);
  return {
    assistants: assistants.map((a) => ({ id: a.id, name: a.name ?? 'Unnamed assistant' })),
    phoneNumbers: numbers.map((n) => ({ id: n.id, label: [n.name, n.number].filter(Boolean).join(' · ') || n.id })),
  };
}
