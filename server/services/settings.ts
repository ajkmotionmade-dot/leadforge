import { eq } from 'drizzle-orm';
import { db, schema } from '../db/index.js';
import {
  DEFAULT_HIGH_VALUE_NICHES,
  DEFAULT_NICHES,
  DEFAULT_REGIONS,
  DEFAULT_WEIGHTS,
  DEFAULT_AUTOPILOT,
  DEFAULT_GOALS,
  DEFAULT_TEAM,
  type AutopilotSettings,
  type Goals,
  type ScoringWeights,
} from '../../shared/constants.js';

export interface AppSettings {
  regions: string[];
  niches: string[];
  highValueNiches: string[];
  weights: ScoringWeights;
  senderName: string;
  openaiModel: string;
  openaiKey: string;
  pagespeedKey: string;
  autopilot: AutopilotSettings;
  goals: Goals;
  /** The two people sharing the login. Leads and tasks are given to one of them. */
  team: string[];
  /** Set once the existing open leads have been given follow-up dates. */
  autopilotBackfilled: boolean;
  /** Zapier "Catch Hook" URL. LeadForge sends events here. */
  zapierWebhookUrl: string;
  zapierEvents: ZapierEvents;
  /** Only send "new lead" events for leads scoring at least this. */
  zapierMinScore: number;
  vapiApiKey: string;
  vapiAssistantId: string;
  vapiPhoneNumberId: string;
  /** Riley calls that have started but not been logged yet. */
  vapiPendingCalls: PendingCall[];
}

export interface ZapierEvents {
  leadAdded: boolean;
  statusChanged: boolean;
  callFinished: boolean;
}

export interface PendingCall {
  callId: string;
  leadId: number;
  startedAt: string;
}

// Stage changes are usually made by AJ himself, so they're off unless switched on.
export const DEFAULT_ZAPIER_EVENTS: ZapierEvents = { leadAdded: true, statusChanged: false, callFinished: true };

const DEFAULTS: AppSettings = {
  regions: DEFAULT_REGIONS,
  niches: DEFAULT_NICHES,
  highValueNiches: DEFAULT_HIGH_VALUE_NICHES,
  weights: DEFAULT_WEIGHTS,
  senderName: 'AJ',
  openaiModel: 'gpt-4.1-mini',
  openaiKey: '',
  pagespeedKey: '',
  autopilot: DEFAULT_AUTOPILOT,
  goals: DEFAULT_GOALS,
  team: DEFAULT_TEAM,
  autopilotBackfilled: false,
  zapierWebhookUrl: '',
  zapierEvents: DEFAULT_ZAPIER_EVENTS,
  zapierMinScore: 0,
  vapiApiKey: '',
  vapiAssistantId: '',
  vapiPhoneNumberId: '',
  vapiPendingCalls: [],
};

let cache: AppSettings | null = null;

function mergeAutopilot(stored?: Partial<AutopilotSettings>): AutopilotSettings {
  return {
    ...DEFAULT_AUTOPILOT,
    ...(stored ?? {}),
    days: { ...DEFAULT_AUTOPILOT.days, ...(stored?.days ?? {}) },
  };
}

export function getSettings(): AppSettings {
  if (cache) return cache;
  const rows = db.select().from(schema.settings).all();
  const stored: Record<string, unknown> = {};
  for (const r of rows) stored[r.key] = r.value;
  cache = {
    ...DEFAULTS,
    ...(stored as Partial<AppSettings>),
    weights: { ...DEFAULT_WEIGHTS, ...((stored.weights as Partial<ScoringWeights>) ?? {}) },
    autopilot: mergeAutopilot(stored.autopilot as Partial<AutopilotSettings> | undefined),
    goals: { ...DEFAULT_GOALS, ...((stored.goals as Partial<Goals>) ?? {}) },
    zapierEvents: { ...DEFAULT_ZAPIER_EVENTS, ...((stored.zapierEvents as Partial<ZapierEvents>) ?? {}) },
  };
  return cache;
}

export function saveSettings(patch: Partial<AppSettings>) {
  db.transaction((tx) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      tx.insert(schema.settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: schema.settings.key, set: { value } })
        .run();
    }
  });
  cache = null;
  return getSettings();
}

function hint(key: string) {
  return key ? `••••${key.slice(-4)}` : '';
}

/** Safe to send to the browser: API keys are never included, only whether they are set. */
export function publicSettings() {
  const s = getSettings();
  return {
    regions: s.regions,
    niches: s.niches,
    highValueNiches: s.highValueNiches,
    weights: s.weights,
    senderName: s.senderName,
    openaiModel: s.openaiModel,
    hasOpenaiKey: Boolean(s.openaiKey),
    openaiKeyHint: hint(s.openaiKey),
    hasPagespeedKey: Boolean(s.pagespeedKey),
    pagespeedKeyHint: hint(s.pagespeedKey),
    autopilot: s.autopilot,
    goals: s.goals,
    team: s.team,
    hasZapierWebhook: Boolean(s.zapierWebhookUrl),
    zapierWebhookHint: hint(s.zapierWebhookUrl),
    zapierEvents: s.zapierEvents,
    zapierMinScore: s.zapierMinScore,
    hasVapiKey: Boolean(s.vapiApiKey),
    vapiKeyHint: hint(s.vapiApiKey),
    vapiAssistantId: s.vapiAssistantId,
    vapiPhoneNumberId: s.vapiPhoneNumberId,
    vapiReady: Boolean(s.vapiApiKey && s.vapiAssistantId && s.vapiPhoneNumberId),
    vapiPendingLeadIds: s.vapiPendingCalls.map((c) => c.leadId),
  };
}

export function matchRegion(value: string | undefined | null): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  return getSettings().regions.find((r) => r.toLowerCase() === v) ?? null;
}

export function matchNiche(value: string | undefined | null): string {
  const niches = getSettings().niches;
  const fallback = niches.find((n) => n.toLowerCase() === 'other') ?? 'Other';
  if (!value) return fallback;
  const v = value.trim().toLowerCase();
  return niches.find((n) => n.toLowerCase() === v) ?? fallback;
}

export function clearSettingsCache() {
  cache = null;
}

export function deleteSetting(key: string) {
  db.delete(schema.settings).where(eq(schema.settings.key, key)).run();
  cache = null;
}
