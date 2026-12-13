import type { LatLng } from './geo';

/**
 * Escapes XML special characters (`&`, `<`, `>`, `"`, `'`).
 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface GpxRouteInput {
  name: string;
  coordinates: LatLng[];
  activity?: 'foot' | 'bicycle';
  distanceKm?: number;
  durationMin?: number;
  elevationGainM?: number | null;
  createdAt?: number;
}

function getValidCoordinates(coordinates: LatLng[]): LatLng[] {
  if (!Array.isArray(coordinates)) {
    return [];
  }
  return coordinates.filter(
    (c) =>
      c &&
      typeof c.latitude === 'number' &&
      typeof c.longitude === 'number' &&
      Number.isFinite(c.latitude) &&
      Number.isFinite(c.longitude) &&
      c.latitude >= -90 &&
      c.latitude <= 90 &&
      c.longitude >= -180 &&
      c.longitude <= 180
  );
}

/**
 * Generates a GPX 1.1 XML track document for a route.
 */
export function buildGpxString(input: GpxRouteInput): string {
  const safeName = escapeXml((input.name ?? '').trim() || 'LocalWalkApp Route');
  const trkType = input.activity === 'bicycle' ? 'cycling' : 'walking';
  const timestamp =
    typeof input.createdAt === 'number' && Number.isFinite(input.createdAt)
      ? new Date(input.createdAt).toISOString()
      : new Date().toISOString();

  const validCoords = getValidCoordinates(input.coordinates);
  const trkpts = validCoords
    .map(
      (c) =>
        `      <trkpt lat="${c.latitude.toFixed(6)}" lon="${c.longitude.toFixed(6)}" />`
    )
    .join('\n');

  const trksegBlock = trkpts
    ? `    <trkseg>\n${trkpts}\n    </trkseg>`
    : '    <trkseg />';

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="LocalWalkApp" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    `    <name>${safeName}</name>`,
    `    <time>${timestamp}</time>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${safeName}</name>`,
    `    <type>${trkType}</type>`,
    trksegBlock,
    '  </trk>',
    '</gpx>',
  ].join('\n');
}

function formatSummaryDuration(durationMin: number): string {
  const mins = Math.max(0, Math.round(durationMin));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m} min` : `${h}h`;
  }
  return `${mins} min`;
}

/**
 * Builds a shareable route summary (metrics + OpenStreetMap start link) followed
 * by the full GPX 1.1 XML document.
 */
export function buildShareRouteText(
  input: GpxRouteInput,
  labels: {
    distance: string;
    duration: string;
    elevation?: string;
    startPoint: string;
    gpxHeader: string;
  }
): string {
  const title = (input.name ?? '').trim() || 'LocalWalkApp Route';
  const lines: string[] = [title];

  if (typeof input.distanceKm === 'number' && Number.isFinite(input.distanceKm)) {
    const formattedDist =
      input.distanceKm < 1
        ? `${Math.round(input.distanceKm * 1000)} m`
        : `${input.distanceKm.toFixed(1)} km`;
    lines.push(`${labels.distance}: ${formattedDist}`);
  }

  if (typeof input.durationMin === 'number' && Number.isFinite(input.durationMin)) {
    lines.push(`${labels.duration}: ${formatSummaryDuration(input.durationMin)}`);
  }

  if (
    labels.elevation &&
    typeof input.elevationGainM === 'number' &&
    Number.isFinite(input.elevationGainM)
  ) {
    lines.push(`${labels.elevation}: +${Math.round(input.elevationGainM)} m`);
  }

  const validCoords = getValidCoordinates(input.coordinates);
  if (validCoords.length > 0) {
    const first = validCoords[0];
    const latStr = first.latitude.toFixed(5);
    const lonStr = first.longitude.toFixed(5);
    lines.push(
      `${labels.startPoint}: https://www.openstreetmap.org/?mlat=${latStr}&mlon=${lonStr}#map=15/${latStr}/${lonStr}`
    );
  }

  lines.push('', `${labels.gpxHeader}:`, buildGpxString(input));
  return lines.join('\n');
}
