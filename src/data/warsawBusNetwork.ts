/**
 * warsawBusNetwork.ts — Curated real Warsaw trunk bus corridors connecting
 * Metro M1/M2 hubs with major destinations lacking direct Metro access
 * (Łazienki Królewskie, Wilanów, Stare Miasto, Lotnisko Chopina, Saska Kępa).
 */

import type { LatLng } from '../utils/geo';

export interface BusStop {
  id: string;
  name: string;
  coordinate: LatLng;
}

export interface BusLineCorridor {
  line: string;
  color: string;
  avgMinutesPerStop: number;
  stops: BusStop[];
}

export const WARSAW_BUS_COLOR = '#2B7A9E';

const B: Record<string, BusStop> = {
  mlociny_uksw: { id: 'bus-mlociny-uksw', name: 'Młociny-UKSW', coordinate: { latitude: 52.3042, longitude: 20.9205 } },
  heroldow: { id: 'bus-heroldow', name: 'Heroldów', coordinate: { latitude: 52.2995, longitude: 20.9235 } },
  metro_mlociny: { id: 'bus-metro-mlociny', name: 'Metro Młociny', coordinate: { latitude: 52.2907, longitude: 20.9293 } },
  metro_wawrzyszew: { id: 'bus-metro-wawrzyszew', name: 'Metro Wawrzyszew', coordinate: { latitude: 52.2862, longitude: 20.9394 } },
  metro_slodowiec: { id: 'bus-metro-slodowiec', name: 'Metro Słodowiec', coordinate: { latitude: 52.2768, longitude: 20.9600 } },
  metro_marymont: { id: 'bus-metro-marymont', name: 'Metro Marymont', coordinate: { latitude: 52.2718, longitude: 20.9718 } },
  pl_wilsona: { id: 'bus-pl-wilsona', name: 'Pl. Wilsona', coordinate: { latitude: 52.2691, longitude: 20.9852 } },
  dw_gdanski: { id: 'bus-dw-gdanski', name: 'Dworzec Gdański', coordinate: { latitude: 52.2582, longitude: 20.9945 } },
  muranowska: { id: 'bus-muranowska', name: 'Muranowska', coordinate: { latitude: 52.2537, longitude: 20.9996 } },
  stare_miasto: { id: 'bus-stare-miasto', name: 'Pl. Zamkowy (Stare Miasto)', coordinate: { latitude: 52.2476, longitude: 21.0138 } },
  uniwersytet: { id: 'bus-uniwersytet', name: 'Uniwersytet', coordinate: { latitude: 52.2400, longitude: 21.0170 } },
  nowy_swiat: { id: 'bus-nowy-swiat', name: 'Nowy Świat (Metro)', coordinate: { latitude: 52.2367, longitude: 21.0175 } },
  foksal: { id: 'bus-foksal', name: 'Foksal', coordinate: { latitude: 52.2333, longitude: 21.0195 } },
  pl_trzech_krzyzy: { id: 'bus-pl-trzech-krzyzy', name: 'Pl. Trzech Krzyży', coordinate: { latitude: 52.2289, longitude: 21.0225 } },
  pl_na_rozdrozu: { id: 'bus-pl-na-rozdrozu', name: 'Pl. Na Rozdrożu', coordinate: { latitude: 52.2202, longitude: 21.0247 } },
  lazienki_krolewskie: { id: 'bus-lazienki', name: 'Łazienki Królewskie', coordinate: { latitude: 52.2146, longitude: 21.0294 } },
  gagarina: { id: 'bus-gagarina', name: 'Spacerowa / Gagarina', coordinate: { latitude: 52.2096, longitude: 21.0315 } },
  belwederska: { id: 'bus-belwederska', name: 'Dolna (Belwederska)', coordinate: { latitude: 52.2016, longitude: 21.0357 } },
  czarnomorska: { id: 'bus-czarnomorska', name: 'Mangalia / Sobieskiego', coordinate: { latitude: 52.1870, longitude: 21.0528 } },
  wilanow: { id: 'bus-wilanow', name: 'Wilanów', coordinate: { latitude: 52.1652, longitude: 21.0870 } },
  metro_politechnika: { id: 'bus-politechnika', name: 'Metro Politechnika', coordinate: { latitude: 52.2176, longitude: 21.0148 } },
  rozbrat: { id: 'bus-rozbrat', name: 'Rozbrat (Łazienki)', coordinate: { latitude: 52.2225, longitude: 21.0342 } },
  saska: { id: 'bus-saska', name: 'Saska', coordinate: { latitude: 52.2279, longitude: 21.0620 } },
  rondo_waszyngtona: { id: 'bus-rondo-wasz', name: 'Rondo Waszyngtona', coordinate: { latitude: 52.2385, longitude: 21.0510 } },
  dw_wschodni: { id: 'bus-dw-wschodni', name: 'Dworzec Wschodni', coordinate: { latitude: 52.2516, longitude: 21.0522 } },
  centrum: { id: 'bus-centrum', name: 'Centrum', coordinate: { latitude: 52.2304, longitude: 21.0106 } },
  dw_centralny: { id: 'bus-dw-centralny', name: 'Dworzec Centralny', coordinate: { latitude: 52.2289, longitude: 21.0033 } },
  pl_zawiszy: { id: 'bus-pl-zawiszy', name: 'Pl. Zawiszy', coordinate: { latitude: 52.2248, longitude: 20.9890 } },
  pomnik_lotnika: { id: 'bus-pomnik-lotnika', name: 'Pomnik Lotnika', coordinate: { latitude: 52.2159, longitude: 20.9854 } },
  lotnisko: { id: 'bus-lotnisko', name: 'Lotnisko Chopina', coordinate: { latitude: 52.1672, longitude: 20.9679 } },
  metro_wierzbno: { id: 'bus-wierzbno', name: 'Metro Wierzbno', coordinate: { latitude: 52.1902, longitude: 21.0169 } },
  metro_imielin: { id: 'bus-imielin', name: 'Metro Imielin', coordinate: { latitude: 52.1497, longitude: 21.0454 } },
  metro_natolin: { id: 'bus-natolin', name: 'Metro Natolin', coordinate: { latitude: 52.1404, longitude: 21.0575 } },
};

function seq(...keys: (keyof typeof B)[]): BusStop[] {
  return keys.map((k) => B[k]);
}

export const WARSAW_BUS_LINES: readonly BusLineCorridor[] = [
  {
    line: '114',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.2,
    stops: seq(
      'mlociny_uksw',
      'heroldow',
      'metro_mlociny',
      'metro_wawrzyszew',
      'metro_slodowiec',
      'metro_marymont',
      'pl_wilsona'
    ),
  },
  {
    line: '181',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.2,
    stops: seq(
      'mlociny_uksw',
      'heroldow',
      'metro_mlociny',
      'pl_wilsona'
    ),
  },
  {
    line: '116',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.4,
    stops: seq(
      'pl_wilsona',
      'dw_gdanski',
      'muranowska',
      'stare_miasto',
      'uniwersytet',
      'nowy_swiat',
      'foksal',
      'pl_trzech_krzyzy',
      'pl_na_rozdrozu',
      'lazienki_krolewskie',
      'gagarina',
      'belwederska',
      'czarnomorska',
      'wilanow'
    ),
  },
  {
    line: '180',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.4,
    stops: seq(
      'stare_miasto',
      'uniwersytet',
      'nowy_swiat',
      'foksal',
      'pl_trzech_krzyzy',
      'pl_na_rozdrozu',
      'lazienki_krolewskie',
      'gagarina',
      'wilanow'
    ),
  },
  {
    line: '188',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.2,
    stops: seq(
      'lotnisko',
      'pomnik_lotnika',
      'metro_politechnika',
      'pl_na_rozdrozu',
      'rozbrat',
      'saska'
    ),
  },
  {
    line: '138',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.3,
    stops: seq(
      'metro_wierzbno',
      'gagarina',
      'lazienki_krolewskie',
      'pl_na_rozdrozu',
      'metro_politechnika',
      'rozbrat',
      'rondo_waszyngtona',
      'dw_wschodni'
    ),
  },
  {
    line: '503',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.2,
    stops: seq(
      'stare_miasto',
      'nowy_swiat',
      'pl_trzech_krzyzy',
      'pl_na_rozdrozu',
      'lazienki_krolewskie',
      'belwederska',
      'metro_imielin',
      'metro_natolin'
    ),
  },
  {
    line: '175',
    color: WARSAW_BUS_COLOR,
    avgMinutesPerStop: 2.5,
    stops: seq(
      'centrum',
      'dw_centralny',
      'pl_zawiszy',
      'pomnik_lotnika',
      'lotnisko'
    ),
  },
];
