export const STATUSES = ['New', 'Contacted', 'Interested', 'Proposal Sent', 'Won', 'Lost'] as const;
export type Status = (typeof STATUSES)[number];

export const SOURCES = ['hermes', 'manual', 'import'] as const;
export type Source = (typeof SOURCES)[number];

export const OUTREACH_TYPES = ['call', 'email', 'visit', 'note'] as const;
export type OutreachType = (typeof OUTREACH_TYPES)[number];

export const DEFAULT_REGIONS = ['Brisbane', 'Gold Coast', 'Sunshine Coast'];

export const DEFAULT_NICHES = [
  'Construction',
  'Barbers & Hair',
  'Restaurants & Cafes',
  'Cash Flow',
  'Medical & Health',
  'Automotive',
  'Retail',
  'Other',
];

export const DEFAULT_HIGH_VALUE_NICHES = ['Construction', 'Medical & Health', 'Cash Flow'];

export interface ScoringWeights {
  noWebsite: number;
  siteBelow50: number;
  siteBelow70: number;
  strongReviews: number;
  someReviews: number;
  highValueNiche: number;
  statusInterested: number;
  statusProposalSent: number;
  statusContacted: number;
  followUpDue: number;
  favourite: number;
}

export const DEFAULT_WEIGHTS: ScoringWeights = {
  noWebsite: 40,
  siteBelow50: 30,
  siteBelow70: 15,
  strongReviews: 10,
  someReviews: 5,
  highValueNiche: 10,
  statusInterested: 15,
  statusProposalSent: 10,
  statusContacted: 5,
  followUpDue: 10,
  favourite: 5,
};

export const WEIGHT_LABELS: Record<keyof ScoringWeights, string> = {
  noWebsite: 'No website, or social page only',
  siteBelow50: 'Website score under 50',
  siteBelow70: 'Website score under 70',
  strongReviews: 'Rating 4+ with 20+ reviews',
  someReviews: 'Rating 4+ with 5+ reviews',
  highValueNiche: 'High-value niche',
  statusInterested: 'Status: Interested',
  statusProposalSent: 'Status: Proposal Sent',
  statusContacted: 'Status: Contacted',
  followUpDue: 'Follow-up due today or overdue',
  favourite: 'Favourite',
};

/** Statuses that still need chasing. Won and Lost are finished. */
export const OPEN_STATUSES: Status[] = ['New', 'Contacted', 'Interested', 'Proposal Sent'];

/**
 * Autopilot: LeadForge sets the next follow-up date by itself.
 * `days[status]` is how many days after a lead enters that stage, or after you log a call, email or visit,
 * the next follow-up lands. `closeAfterDays` moves a lead to Lost when nobody has heard from it in that long
 * (0 = never).
 */
export interface AutopilotSettings {
  enabled: boolean;
  days: Record<'New' | 'Contacted' | 'Interested' | 'Proposal Sent', number>;
  closeAfterDays: number;
}

export const DEFAULT_AUTOPILOT: AutopilotSettings = {
  enabled: true,
  days: { New: 1, Contacted: 3, Interested: 2, 'Proposal Sent': 4 },
  closeAfterDays: 30,
};

/** Targets shown under "Goals" on the Dashboard. Weekly goals count from Monday; monthly from the 1st. */
export interface Goals {
  leadsPerWeek: number;
  contactsPerWeek: number;
  winsPerMonth: number;
}

export const DEFAULT_GOALS: Goals = { leadsPerWeek: 30, contactsPerWeek: 20, winsPerMonth: 2 };

/** The two people sharing the account. Renamable in Settings. */
export const DEFAULT_TEAM = ['AJ', 'Kade'];

/** The built-in checklist on every lead, in order. You can add your own items too. */
export const DEFAULT_CHECKLIST: { key: string; label: string; hint?: string }[] = [
  { key: 'cold_email', label: 'Cold email sent' },
  { key: 'cold_call', label: 'Cold call made' },
  { key: 'discovery_call', label: 'Discovery call booked', hint: 'Find out what they need and their budget' },
  { key: 'quote_sent', label: 'Quote sent' },
  { key: 'deposit', label: 'Deposit received' },
  { key: 'website_ready', label: 'Website ready' },
];

export const PREFERRED_CONTACT = ['phone', 'email', 'text'] as const;
export type PreferredContact = (typeof PREFERRED_CONTACT)[number];
