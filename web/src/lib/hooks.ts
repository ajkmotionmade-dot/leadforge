import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import type { LeadDetail, LeadsResponse, PublicSettings } from '@shared/types';

export function useLeads() {
  return useQuery({
    queryKey: ['leads'],
    queryFn: () => get<LeadsResponse>('/leads'),
    // Keep refreshing while website checks are running in the background.
    refetchInterval: (q) => ((q.state.data?.meta.checking ?? 0) > 0 ? 3000 : 30_000),
  });
}

export function useLead(id: number) {
  return useQuery({
    queryKey: ['lead', id],
    queryFn: () => get<LeadDetail>(`/leads/${id}`),
    refetchInterval: (q) => (q.state.data?.checking ? 2000 : false),
  });
}

export function useSettings() {
  return useQuery({ queryKey: ['settings'], queryFn: () => get<PublicSettings>('/settings'), staleTime: 60_000 });
}
