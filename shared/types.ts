import type { AutopilotSettings, Goals, OutreachType, PreferredContact, Source, Status, ScoringWeights } from './constants';

export type WebsiteBucket = 'none' | 'poor' | 'good' | 'pending';

export interface ScorePart {
  label: string;
  points: number;
}

export interface LeadSummary {
  id: number;
  name: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  suburb: string | null;
  region: string;
  niche: string;
  lat: number | null;
  lng: number | null;
  googleRating: number | null;
  reviewCount: number | null;
  socials: string[];
  source: Source;
  hermesReason: string | null;
  status: Status;
  assignedTo: string | null;
  followUpDate: string | null;
  isFavourite: boolean;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
  statusChangedAt: string;
  score: number;
  siteScore: number | null;
  hasWebsite: boolean | null;
  siteIssues: string[];
  checkedAt: string | null;
  checking: boolean;
  websiteBucket: WebsiteBucket;
}

export interface SiteCheckInfo {
  id: number;
  checkedAt: string;
  score: number;
  hasWebsite: boolean;
  issues: string[];
  loadMs: number | null;
  isHttps: boolean | null;
  isMobileFriendly: boolean | null;
  copyrightYear: number | null;
  pagespeedMobile: number | null;
  hasScreenshot: boolean;
}

export interface OutreachEntry {
  id: number;
  businessId: number;
  type: OutreachType;
  outcome: string | null;
  notes: string | null;
  createdAt: string;
}

export interface LeadDetail extends LeadSummary {
  breakdown: ScorePart[];
  check: SiteCheckInfo | null;
  outreach: OutreachEntry[];
  checklist: ChecklistItem[];
  clientNotes: ClientNote[];
  clientLinks: ClientLink[];
  contactName: string | null;
  contactRole: string | null;
  bestTimeToCall: string | null;
  preferredContact: PreferredContact | null;
  tasks: Task[];
  nextStep: NextStep;
}

export interface ChecklistItem {
  id: number;
  /** Set for the six built-in items; null for ones you added. */
  key: string | null;
  label: string;
  hint?: string;
  doneAt: string | null;
}

export interface ClientNote {
  id: number;
  body: string;
  createdAt: string;
}

export interface ClientLink {
  id: number;
  label: string;
  url: string;
}

export interface Task {
  id: number;
  businessId: number | null;
  leadName: string | null;
  title: string;
  assignee: string | null;
  dueDate: string | null;
  doneAt: string | null;
  createdBy: 'you' | 'atlas';
  createdAt: string;
}

/** Atlas's suggestion for what to do next with one lead. */
export interface NextStep {
  action: 'call' | 'email' | 'book' | 'quote' | 'chase' | 'build' | 'wait' | 'none';
  text: string;
  why: string;
}

export interface AtlasLeadRow {
  id: number;
  name: string;
  status: Status;
  phone: string | null;
  email: string | null;
  followUpDate: string | null;
  assignedTo: string | null;
  score: number;
  checklistDone: number;
  checklistTotal: number;
  nextStep: NextStep;
}

export interface AtlasToday {
  today: string;
  aiReady: boolean;
  call: AtlasLeadRow[];
  email: AtlasLeadRow[];
  overdue: AtlasLeadRow[];
  tasks: { overdue: Task[]; today: Task[]; upcoming: Task[]; noDate: Task[] };
  /** Every open lead with its next step, best first. */
  nextSteps: AtlasLeadRow[];
}

export interface AtlasAdvice {
  summary: string;
  steps: { leadId: number | null; text: string; assignee: string | null }[];
}

export interface PublicSettings {
  regions: string[];
  niches: string[];
  highValueNiches: string[];
  weights: ScoringWeights;
  senderName: string;
  openaiModel: string;
  hasOpenaiKey: boolean;
  openaiKeyHint: string;
  hasPagespeedKey: boolean;
  pagespeedKeyHint: string;
  autopilot: AutopilotSettings;
  goals: Goals;
  team: string[];
  hasZapierWebhook: boolean;
  zapierWebhookHint: string;
  zapierEvents: { leadAdded: boolean; statusChanged: boolean; callFinished: boolean };
  zapierMinScore: number;
  hasVapiKey: boolean;
  vapiKeyHint: string;
  vapiAssistantId: string;
  vapiPhoneNumberId: string;
  /** Key, assistant and phone number are all set. */
  vapiReady: boolean;
  /** Leads with a Riley call in progress (not logged yet). */
  vapiPendingLeadIds: number[];
}

export interface LeadsResponse {
  leads: LeadSummary[];
  meta: { checking: number; geocodePending: number };
}

export interface DashboardData {
  totals: { all: number; open: number; noWebsite: number; fromHermes: number };
  newThisWeek: number;
  wonThisMonth: number;
  followUpsDue: number;
  best: LeadSummary[];
  dueLeads: LeadSummary[];
  byNiche: { name: string; count: number }[];
  byRegion: { name: string; count: number }[];
  byStatus: { name: string; count: number }[];
  addedByDay: { day: string; count: number }[];
  lastHermesRun: { receivedAt: string; added: number; skipped: number } | null;
}

export type HuntStatus = 'running' | 'done' | 'failed' | 'cancelled';

/** A "Find now" run, where LeadForge starts Hermes itself. */
export interface Hunt {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  status: HuntStatus;
  region: string | null;
  niche: string | null;
  maxLeads: number;
  added: number;
  summary: string | null;
  error: string | null;
}

export interface HuntInfo {
  available: boolean;
  running: boolean;
  hunts: Hunt[];
  /** Online only: the helper on your Mac that runs Hermes. null when LeadForge runs on the Mac itself. */
  helper: { connected: boolean; lastSeenAt: string | null; waiting: boolean } | null;
}

/** Something that happened on a day: a call, email, visit or note logged against a lead. */
export interface CalendarActivity {
  id: number;
  businessId: number;
  name: string;
  status: Status;
  type: OutreachType;
  outcome: string | null;
  notes: string | null;
  date: string; // YYYY-MM-DD, local time
  createdAt: string;
}

export interface CalendarHunt {
  id: number;
  date: string;
  status: string;
  added: number;
  region: string | null;
  niche: string | null;
}

export interface CalendarData {
  from: string;
  to: string;
  activity: CalendarActivity[];
  hunts: CalendarHunt[];
  tasks: Task[];
}

export type ScorecardPeriod = 'week' | 'month' | 'quarter';

export interface ScorecardKpi {
  key: string;
  label: string;
  value: number;
  prior: number;
  /** Shown instead of the bare number, e.g. an average. */
  display?: string;
  higherIsBetter: boolean;
  hint: string;
}

export interface ScorecardGoal {
  key: string;
  label: string;
  actual: number;
  target: number;
  /** e.g. "this week", "this month" */
  span: string;
  /** Where you'd need to be by today to hit the target on time. */
  expected: number;
}

export interface ScorecardTrend {
  key: string;
  title: string;
  kind: 'area' | 'line';
  /** Total (or average) for the whole period, shown beside the title. */
  total: number | null;
  priorTotal: number | null;
  unit?: string;
  points: { label: string; current: number | null; prior: number | null }[];
}

export interface ScorecardCallout {
  tone: 'good' | 'warning' | 'info';
  title: string;
  detail: string;
  link?: string;
}

export interface ScorecardData {
  period: ScorecardPeriod;
  days: number;
  range: { from: string; to: string; priorFrom: string; priorTo: string };
  kpis: ScorecardKpi[];
  goals: ScorecardGoal[];
  trends: ScorecardTrend[];
  callouts: ScorecardCallout[];
}
