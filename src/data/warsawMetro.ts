import type { LatLng } from '../utils/geo';

export type MetroLineId = 'M1' | 'M2';
export type MetroDirection = 'forward' | 'backward';
export type MetroWalkMode = 'loop' | 'return';

export interface MetroStation {
  id: string;
  name: string;
  line: MetroLineId;
  index: number;
  coordinate: LatLng;
}

export interface MetroLineMeta {
  id: MetroLineId;
  name: string;
  color: string;
  forwardTerminus: string;
  backwardTerminus: string;
  avgMinutesPerStop: number;
  stations: MetroStation[];
}

export interface MetroRideSegment {
  line: MetroLineId;
  direction: MetroDirection;
  fromStation: MetroStation;
  toStation: MetroStation;
  stops: number;
  estimatedMinutes: number;
  distanceKm: number;
  stations: MetroStation[];
  coordinates: LatLng[];
}

const EARTH_RADIUS_KM = 6371;

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = degToRad(b.latitude - a.latitude);
  const dLon = degToRad(b.longitude - a.longitude);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = Math.max(
    0,
    Math.min(
      1,
      sinLat * sinLat +
        Math.cos(degToRad(a.latitude)) *
          Math.cos(degToRad(b.latitude)) *
          sinLon *
          sinLon
    )
  );
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

const M1_STATIONS: MetroStation[] = [
  { id: 'm1-kabaty', name: 'Kabaty', line: 'M1', index: 0, coordinate: { latitude: 52.1315, longitude: 21.0655 } },
  { id: 'm1-natolin', name: 'Natolin', line: 'M1', index: 1, coordinate: { latitude: 52.1400, longitude: 21.0576 } },
  { id: 'm1-imielin', name: 'Imielin', line: 'M1', index: 2, coordinate: { latitude: 52.1497, longitude: 21.0454 } },
  { id: 'm1-stoklosy', name: 'Stokłosy', line: 'M1', index: 3, coordinate: { latitude: 52.1563, longitude: 21.0347 } },
  { id: 'm1-ursynow', name: 'Ursynów', line: 'M1', index: 4, coordinate: { latitude: 52.1621, longitude: 21.0276 } },
  { id: 'm1-sluzew', name: 'Służew', line: 'M1', index: 5, coordinate: { latitude: 52.1733, longitude: 21.0262 } },
  { id: 'm1-wilanowska', name: 'Wilanowska', line: 'M1', index: 6, coordinate: { latitude: 52.1816, longitude: 21.0229 } },
  { id: 'm1-wierzbno', name: 'Wierzbno', line: 'M1', index: 7, coordinate: { latitude: 52.1902, longitude: 21.0169 } },
  { id: 'm1-raclawicka', name: 'Racławicka', line: 'M1', index: 8, coordinate: { latitude: 52.1982, longitude: 21.0124 } },
  { id: 'm1-pole-mokotowskie', name: 'Pole Mokotowskie', line: 'M1', index: 9, coordinate: { latitude: 52.2089, longitude: 21.0079 } },
  { id: 'm1-politechnika', name: 'Politechnika', line: 'M1', index: 10, coordinate: { latitude: 52.2176, longitude: 21.0148 } },
  { id: 'm1-centrum', name: 'Centrum', line: 'M1', index: 11, coordinate: { latitude: 52.2304, longitude: 21.0106 } },
  { id: 'm1-swietokrzyska', name: 'Świętokrzyska', line: 'M1', index: 12, coordinate: { latitude: 52.2354, longitude: 21.0081 } },
  { id: 'm1-ratusz-arsenal', name: 'Ratusz Arsenał', line: 'M1', index: 13, coordinate: { latitude: 52.2449, longitude: 21.0012 } },
  { id: 'm1-dworzec-gdanski', name: 'Dworzec Gdański', line: 'M1', index: 14, coordinate: { latitude: 52.2582, longitude: 20.9945 } },
  { id: 'm1-plac-wilsona', name: 'Plac Wilsona', line: 'M1', index: 15, coordinate: { latitude: 52.2691, longitude: 20.9852 } },
  { id: 'm1-marymont', name: 'Marymont', line: 'M1', index: 16, coordinate: { latitude: 52.2718, longitude: 20.9718 } },
  { id: 'm1-slodowiec', name: 'Słodowiec', line: 'M1', index: 17, coordinate: { latitude: 52.2768, longitude: 20.9600 } },
  { id: 'm1-stare-bielany', name: 'Stare Bielany', line: 'M1', index: 18, coordinate: { latitude: 52.2814, longitude: 20.9501 } },
  { id: 'm1-wawrzyszew', name: 'Wawrzyszew', line: 'M1', index: 19, coordinate: { latitude: 52.2864, longitude: 20.9395 } },
  { id: 'm1-mlociny', name: 'Młociny', line: 'M1', index: 20, coordinate: { latitude: 52.2907, longitude: 20.9293 } },
];

const M2_STATIONS: MetroStation[] = [
  { id: 'm2-bemowo', name: 'Bemowo', line: 'M2', index: 0, coordinate: { latitude: 52.2391, longitude: 20.9134 } },
  { id: 'm2-ulrychow', name: 'Ulrychów', line: 'M2', index: 1, coordinate: { latitude: 52.2400, longitude: 20.9290 } },
  { id: 'm2-ksiecia-janusza', name: 'Księcia Janusza', line: 'M2', index: 2, coordinate: { latitude: 52.2392, longitude: 20.9437 } },
  { id: 'm2-mlynow', name: 'Młynów', line: 'M2', index: 3, coordinate: { latitude: 52.2377, longitude: 20.9602 } },
  { id: 'm2-plocka', name: 'Płocka', line: 'M2', index: 4, coordinate: { latitude: 52.2319, longitude: 20.9672 } },
  { id: 'm2-rondo-daszynskiego', name: 'Rondo Daszyńskiego', line: 'M2', index: 5, coordinate: { latitude: 52.2301, longitude: 20.9841 } },
  { id: 'm2-rondo-onz', name: 'Rondo ONZ', line: 'M2', index: 6, coordinate: { latitude: 52.2330, longitude: 20.9985 } },
  { id: 'm2-swietokrzyska', name: 'Świętokrzyska', line: 'M2', index: 7, coordinate: { latitude: 52.2354, longitude: 21.0081 } },
  { id: 'm2-nowy-swiat', name: 'Nowy Świat-Uniwersytet', line: 'M2', index: 8, coordinate: { latitude: 52.2369, longitude: 21.0173 } },
  { id: 'm2-cnk', name: 'Centrum Nauki Kopernik', line: 'M2', index: 9, coordinate: { latitude: 52.2399, longitude: 21.0315 } },
  { id: 'm2-stadion-narodowy', name: 'Stadion Narodowy', line: 'M2', index: 10, coordinate: { latitude: 52.2464, longitude: 21.0434 } },
  { id: 'm2-dworzec-wilenski', name: 'Dworzec Wileński', line: 'M2', index: 11, coordinate: { latitude: 52.2542, longitude: 21.0352 } },
  { id: 'm2-szwedzka', name: 'Szwedzka', line: 'M2', index: 12, coordinate: { latitude: 52.2633, longitude: 21.0454 } },
  { id: 'm2-targowek-mieszkaniowy', name: 'Targówek Mieszkaniowy', line: 'M2', index: 13, coordinate: { latitude: 52.2693, longitude: 21.0507 } },
  { id: 'm2-trocka', name: 'Trocka', line: 'M2', index: 14, coordinate: { latitude: 52.2756, longitude: 21.0558 } },
  { id: 'm2-zacisze', name: 'Zacisze', line: 'M2', index: 15, coordinate: { latitude: 52.2837, longitude: 21.0622 } },
  { id: 'm2-kondratowicza', name: 'Kondratowicza', line: 'M2', index: 16, coordinate: { latitude: 52.2921, longitude: 21.0493 } },
  { id: 'm2-brodno', name: 'Bródno', line: 'M2', index: 17, coordinate: { latitude: 52.2939, longitude: 21.0289 } },
];

const METRO_LINES: Record<MetroLineId, MetroLineMeta> = {
  M1: {
    id: 'M1',
    name: 'Linia M1',
    color: '#0052A5',
    forwardTerminus: 'Młociny',
    backwardTerminus: 'Kabaty',
    avgMinutesPerStop: 1.9,
    stations: M1_STATIONS,
  },
  M2: {
    id: 'M2',
    name: 'Linia M2',
    color: '#D52B1E',
    forwardTerminus: 'Bródno',
    backwardTerminus: 'Bemowo',
    avgMinutesPerStop: 1.85,
    stations: M2_STATIONS,
  },
};

export function getMetroLine(line: MetroLineId): MetroLineMeta {
  return METRO_LINES[line];
}

export function findNearestMetroStation(
  point: LatLng,
  line?: MetroLineId
): { station: MetroStation; distanceKm: number } {
  const candidates = line
    ? METRO_LINES[line].stations
    : [...M1_STATIONS, ...M2_STATIONS];

  let bestStation = candidates[0];
  let minDistanceKm = Infinity;

  for (const station of candidates) {
    const dist = haversineKm(point, station.coordinate);
    if (dist < minDistanceKm) {
      minDistanceKm = dist;
      bestStation = station;
    }
  }

  return {
    station: bestStation,
    distanceKm: minDistanceKm,
  };
}

export function getMaxStopsInDirection(
  line: MetroLineId,
  fromStationId: string,
  direction: MetroDirection
): number {
  const stations = METRO_LINES[line].stations;
  const station = stations.find((s) => s.id === fromStationId);
  if (!station) {
    return 0;
  }
  return direction === 'forward'
    ? stations.length - 1 - station.index
    : station.index;
}

export function computeMetroRide(
  line: MetroLineId,
  fromStationId: string,
  direction: MetroDirection,
  stops: number
): MetroRideSegment | null {
  const meta = METRO_LINES[line];
  const fromStation = meta.stations.find((s) => s.id === fromStationId);
  if (!fromStation) {
    return null;
  }

  const maxStops = getMaxStopsInDirection(line, fromStationId, direction);
  if (maxStops <= 0) {
    return null;
  }

  const clampedStops = Math.max(
    1,
    Math.min(maxStops, Math.round(Number.isFinite(stops) ? stops : 1))
  );

  const toIndex =
    direction === 'forward'
      ? fromStation.index + clampedStops
      : fromStation.index - clampedStops;

  const segmentStations =
    direction === 'forward'
      ? meta.stations.slice(fromStation.index, toIndex + 1)
      : meta.stations.slice(toIndex, fromStation.index + 1).reverse();

  const coordinates = segmentStations.map((s) => s.coordinate);
  let distanceKm = 0;
  for (let i = 1; i < coordinates.length; i++) {
    distanceKm += haversineKm(coordinates[i - 1], coordinates[i]);
  }

  return {
    line,
    direction,
    fromStation,
    toStation: segmentStations[segmentStations.length - 1],
    stops: clampedStops,
    estimatedMinutes: Math.max(
      1,
      Math.round(clampedStops * meta.avgMinutesPerStop)
    ),
    distanceKm,
    stations: segmentStations,
    coordinates,
  };
}
