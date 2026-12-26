import type { ScoringWeights } from '../../shared/constants.js';
import type { ScorePart } from '../../shared/types.js';
import { isSocialUrl } from '../checker/analyze.js';

export interface ScoreInput {
  website: string | null;
  /** Latest website check, or null if it hasn't been checked yet. */
  check: { hasWebsite: boolean; score: number } | null;
  googleRating: number | null;
  reviewCount: number | null;
  niche: string;
  status: string;
  followUpDate: string | null;
  isFavourite: boolean;
}

export interface ScoreOptions {
  weights: ScoringWeights;
  highValueNiches: string[];
  /** YYYY-MM-DD */
  today: string;
}

/** Lead score 0–100: higher means call them first. Returns the score and a "why" breakdown. */
export function scoreLead(lead: ScoreInput, { weights: w, highValueNiches, today }: ScoreOptions) {
  const parts: ScorePart[] = [];
  const add = (label: string, points: number) => {
    if (points) parts.push({ label, points });
  };

  const website = lead.website?.trim() || null;
  const noWebsite = lead.check ? !lead.check.hasWebsite : !website || isSocialUrl(website);

  if (noWebsite) {
    add(website ? 'Only a social media page' : 'No website', w.noWebsite);
  } else if (lead.check) {
    if (lead.check.score < 50) add(`Website scores ${lead.check.score}/100`, w.siteBelow50);
    else if (lead.check.score < 70) add(`Website scores ${lead.check.score}/100`, w.siteBelow70);
  }

  const rating = lead.googleRating ?? 0;
  const reviews = lead.reviewCount ?? 0;
  if (rating >= 4 && reviews >= 20) add(`${rating}★ from ${reviews} reviews`, w.strongReviews);
  else if (rating >= 4 && reviews >= 5) add(`${rating}★ from ${reviews} reviews`, w.someReviews);

  const niche = lead.niche.toLowerCase();
  if (highValueNiches.some((n) => n.toLowerCase() === niche)) add(`High-value niche (${lead.niche})`, w.highValueNiche);

  if (lead.status === 'Interested') add('Interested', w.statusInterested);
  else if (lead.status === 'Proposal Sent') add('Proposal sent', w.statusProposalSent);
  else if (lead.status === 'Contacted') add('Already contacted', w.statusContacted);

  const open = lead.status !== 'Won' && lead.status !== 'Lost';
  if (open && lead.followUpDate && lead.followUpDate <= today) {
    add(lead.followUpDate === today ? 'Follow-up due today' : 'Follow-up overdue', w.followUpDue);
  }

  if (lead.isFavourite) add('Favourite', w.favourite);

  const total = parts.reduce((sum, p) => sum + p.points, 0);
  return { score: Math.max(0, Math.min(100, Math.round(total))), breakdown: parts };
}
