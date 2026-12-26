import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircleMarker, MapContainer, Popup, TileLayer, Tooltip } from 'react-leaflet';
import { MapPin } from 'lucide-react';
import type { LeadSummary } from '@shared/types';
import { useLeads, useSettings } from '../lib/hooks';
import { plural } from '../lib/format';
import { EmptyState, ErrorBox, PageHeader, Skeleton, Spinner } from '../components/ui';
import { StatusBadge, WebsiteBadge } from '../components/LeadBits';

// One hue, light → dark as the lead score rises (sequential scale).
const BINS = [
  { min: 60, color: '#c2410c', label: 'Call first (60+)' },
  { min: 35, color: '#f97316', label: 'Worth a call (35–59)' },
  { min: 0, color: '#fdba74', label: 'Lower (under 35)' },
];
const colorFor = (score: number) => BINS.find((b) => score >= b.min)!.color;

const CENTER: [number, number] = [-27.2, 153.05]; // South-East Queensland

export function MapPage() {
  const q = useLeads();
  const settings = useSettings();
  const [openOnly, setOpenOnly] = useState(true);
  const [niche, setNiche] = useState('');

  const leads = q.data?.leads ?? [];
  const shown = useMemo(
    () =>
      leads
        .filter((l) => l.lat != null && l.lng != null)
        .filter((l) => !openOnly || (l.status !== 'Won' && l.status !== 'Lost'))
        .filter((l) => !niche || l.niche === niche)
        // Draw best leads last so they sit on top.
        .sort((a, b) => a.score - b.score),
    [leads, openOnly, niche],
  );
  const pending = q.data?.meta.geocodePending ?? 0;
  const noLocation = leads.filter((l) => l.lat == null && !l.address && !l.suburb).length;

  return (
    <>
      <PageHeader
        title="Map"
        subtitle={
          q.data && (
            <>
              {plural(shown.length, 'lead')} on the map
              {pending > 0 && (
                <span className="ml-2 inline-flex items-center gap-1.5 text-forge-300">
                  <Spinner className="h-3 w-3" /> finding {pending} more (1 per second)
                </span>
              )}
              {noLocation > 0 && <span className="ml-2 text-ink-400">· {noLocation} with no address</span>}
            </>
          )
        }
        actions={
          <>
            <select className="input w-auto" value={niche} onChange={(e) => setNiche(e.target.value)} aria-label="Niche">
              <option value="">All niches</option>
              {settings.data?.niches.map((n) => <option key={n}>{n}</option>)}
            </select>
            <label className="btn-ghost cursor-pointer">
              <input type="checkbox" className="accent-forge-500" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Open leads only
            </label>
          </>
        }
      />
      {q.isLoading ? (
        <Skeleton className="h-[65vh] rounded-xl" />
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : leads.length === 0 ? (
        <EmptyState icon={<MapPin className="h-6 w-6" />} title="No leads yet — ask Hermes to find some">
          Leads with an address or suburb appear here as pins, coloured by lead score.
        </EmptyState>
      ) : (
        <div className="card relative overflow-hidden">
          <MapContainer center={CENTER} zoom={8} scrollWheelZoom className="h-[65vh] min-h-96 w-full">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              // The app sends no Referer anywhere (helmet), but OpenStreetMap blocks tile requests without one.
              // Tiles alone send just the site address, e.g. http://localhost:4000/.
              referrerPolicy="strict-origin-when-cross-origin"
              maxZoom={19}
            />
            {shown.map((l) => <Pin key={l.id} lead={l} />)}
          </MapContainer>
          <div className="pointer-events-none absolute top-3 right-3 z-[500] rounded-lg border border-ink-700 bg-ink-900/95 px-3 py-2 text-xs shadow-lg">
            <div className="mb-1.5 font-medium text-ink-300">Lead score</div>
            {BINS.map((b) => (
              <div key={b.min} className="flex items-center gap-2 py-0.5 text-ink-100">
                <span className="h-3 w-3 rounded-full ring-2 ring-white" style={{ background: b.color }} /> {b.label}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Pin({ lead: l }: { lead: LeadSummary }) {
  return (
    <CircleMarker
      center={[l.lat!, l.lng!]}
      radius={l.score >= 60 ? 9 : 7}
      pathOptions={{ color: '#ffffff', weight: 2, fillColor: colorFor(l.score), fillOpacity: 1 }}
    >
      <Tooltip direction="top" offset={[0, -8]}>
        {l.name} · {l.score}
      </Tooltip>
      <Popup>
        <div className="min-w-48 space-y-1.5">
          <Link to={`/leads/${l.id}`} className="block text-sm font-semibold">{l.name}</Link>
          <div className="text-xs text-ink-400">{l.niche} · {l.suburb ?? l.region}</div>
          <div className="flex flex-wrap gap-1">
            <StatusBadge status={l.status} />
            <WebsiteBadge lead={l} />
          </div>
          <div className="text-xs">Lead score <b>{l.score}</b></div>
        </div>
      </Popup>
    </CircleMarker>
  );
}
