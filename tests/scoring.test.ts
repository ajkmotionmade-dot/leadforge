import { describe, it, expect } from 'vitest';
import { scoreLead, type ScoreInput } from '../server/services/scoring';
import { DEFAULT_HIGH_VALUE_NICHES, DEFAULT_WEIGHTS } from '../shared/constants';

const opts = { weights: DEFAULT_WEIGHTS, highValueNiches: DEFAULT_HIGH_VALUE_NICHES, today: '2026-12-10' };

const base: ScoreInput = {
  website: 'https://good.example.com',
  check: { hasWebsite: true, score: 90 },
  googleRating: null,
  reviewCount: null,
  niche: 'Retail',
  status: 'New',
  followUpDate: null,
  isFavourite: false,
};

const score = (patch: Partial<ScoreInput>) => scoreLead({ ...base, ...patch }, opts);

describe('lead score', () => {
  it('gives 0 to a business with a good website and nothing else going for it', () => {
    expect(score({}).score).toBe(0);
    expect(score({}).breakdown).toEqual([]);
  });

  it('adds 40 for no website', () => {
    expect(score({ website: null, check: null }).score).toBe(40);
    expect(score({ website: null, check: { hasWebsite: false, score: 0 } }).score).toBe(40);
  });

  it('treats a social-only page as no website, even before it is checked', () => {
    const r = score({ website: 'https://www.facebook.com/joesbarber', check: null });
    expect(r.score).toBe(40);
    expect(r.breakdown[0].label).toBe('Only a social media page');
  });

  it('gives no website points while a real website is waiting to be checked', () => {
    expect(score({ website: 'joes.com.au', check: null }).score).toBe(0);
  });

  it('adds 30 for a website under 50, 15 for under 70', () => {
    expect(score({ check: { hasWebsite: true, score: 49 } }).score).toBe(30);
    expect(score({ check: { hasWebsite: true, score: 50 } }).score).toBe(15);
    expect(score({ check: { hasWebsite: true, score: 69 } }).score).toBe(15);
    expect(score({ check: { hasWebsite: true, score: 70 } }).score).toBe(0);
  });

  it('rewards well-reviewed businesses', () => {
    expect(score({ googleRating: 4.8, reviewCount: 90 }).score).toBe(10);
    expect(score({ googleRating: 4.0, reviewCount: 20 }).score).toBe(10);
    expect(score({ googleRating: 4.5, reviewCount: 6 }).score).toBe(5);
    expect(score({ googleRating: 4.5, reviewCount: 4 }).score).toBe(0);
    expect(score({ googleRating: 3.9, reviewCount: 200 }).score).toBe(0);
  });

  it('adds 10 for high-value niches (case-insensitive)', () => {
    expect(score({ niche: 'Construction' }).score).toBe(10);
    expect(score({ niche: 'medical & health' }).score).toBe(10);
    expect(score({ niche: 'Cash Flow' }).score).toBe(10);
    expect(score({ niche: 'Barbers & Hair' }).score).toBe(0);
  });

  it('adds points for pipeline status', () => {
    expect(score({ status: 'Interested' }).score).toBe(15);
    expect(score({ status: 'Proposal Sent' }).score).toBe(10);
    expect(score({ status: 'Contacted' }).score).toBe(5);
    expect(score({ status: 'Won' }).score).toBe(0);
  });

  it('adds 10 when a follow-up is due today or overdue, but not in the future or once closed', () => {
    expect(score({ followUpDate: '2026-12-10' }).score).toBe(10);
    expect(score({ followUpDate: '2026-11-01' }).score).toBe(10);
    expect(score({ followUpDate: '2026-12-11' }).score).toBe(0);
    expect(score({ followUpDate: '2026-11-01', status: 'Lost' }).score).toBe(0);
  });

  it('adds 5 for favourites', () => {
    expect(score({ isFavourite: true }).score).toBe(5);
  });

  it('caps the total at 100 and explains every point', () => {
    const r = score({
      website: null,
      check: null,
      googleRating: 4.9,
      reviewCount: 150,
      niche: 'Construction',
      status: 'Interested',
      followUpDate: '2026-12-01',
      isFavourite: true,
    });
    expect(r.breakdown.reduce((s, p) => s + p.points, 0)).toBe(40 + 10 + 10 + 15 + 10 + 5);
    expect(r.score).toBe(90);
    const maxed = scoreLead({ ...base, website: null, check: null, googleRating: 5, reviewCount: 99, niche: 'Construction', status: 'Interested', followUpDate: '2026-01-01', isFavourite: true }, { ...opts, weights: { ...DEFAULT_WEIGHTS, noWebsite: 80 } });
    expect(maxed.score).toBe(100);
  });

  it('uses custom weights from Settings', () => {
    const r = scoreLead({ ...base, website: null, check: null }, { ...opts, weights: { ...DEFAULT_WEIGHTS, noWebsite: 25 } });
    expect(r.score).toBe(25);
  });
});
