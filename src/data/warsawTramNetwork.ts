/**
 * warsawTramNetwork.ts — Curated real Warsaw tram stops & trunk line corridors.
 *
 * Used by the multi-transfer transit router (`transitRouting.ts`) so tram-only
 * and multimodal routes always work reliably across Warsaw (e.g. Bielany/Młociny
 * to Mokotów/Łazienki) even when Overpass times out or returns no stop `route_ref`.
 */

import type { LatLng } from '../utils/geo';

export interface TramStop {
  id: string;
  name: string;
  coordinate: LatLng;
}

export interface TramLineCorridor {
  line: string;
  color: string;
  avgMinutesPerStop: number;
  stops: TramStop[];
}

export const WARSAW_TRAM_COLOR = '#E07A2F';

const S: Record<string, TramStop> = {
  mlociny: { id: 'tr-mlociny', name: 'Metro Młociny', coordinate: { latitude: 52.2907, longitude: 20.9293 } },
  zgrupowania_ak_kampinos: { id: 'tr-kampinos', name: 'Zgrupowania AK „Kampinos”', coordinate: { latitude: 52.2962, longitude: 20.9315 } },
  stare_swidry: { id: 'tr-stare-swidry', name: 'Stare Świdry', coordinate: { latitude: 52.3095, longitude: 20.9495 } },
  przy_agorze: { id: 'tr-przy-agorze', name: 'Przy Agorze', coordinate: { latitude: 52.2882, longitude: 20.9465 } },
  awf: { id: 'tr-awf', name: 'AWF', coordinate: { latitude: 52.2815, longitude: 20.9545 } },
  wawrzyszew: { id: 'tr-wawrzyszew', name: 'Wawrzyszew', coordinate: { latitude: 52.2861, longitude: 20.9388 } },
  aspekt: { id: 'tr-aspekt', name: 'Aspekt', coordinate: { latitude: 52.2798, longitude: 20.9495 } },
  piaski: { id: 'tr-piaski', name: 'Piaski', coordinate: { latitude: 52.2712, longitude: 20.9501 } },
  slodowiec: { id: 'tr-slodowiec', name: 'Metro Słodowiec', coordinate: { latitude: 52.2768, longitude: 20.9600 } },
  marymont: { id: 'tr-marymont', name: 'Metro Marymont', coordinate: { latitude: 52.2718, longitude: 20.9718 } },
  pl_wilsona: { id: 'tr-pl-wilsona', name: 'Plac Wilsona', coordinate: { latitude: 52.2691, longitude: 20.9852 } },
  dw_gdanski: { id: 'tr-dw-gdanski', name: 'Dworzec Gdański', coordinate: { latitude: 52.2582, longitude: 20.9945 } },
  rondo_babka: { id: 'tr-rondo-babka', name: 'Rondo Zgrupowania AK „Radosław”', coordinate: { latitude: 52.2557, longitude: 20.9817 } },
  okopowa: { id: 'tr-okopowa', name: 'Okopowa', coordinate: { latitude: 52.2449, longitude: 20.9806 } },
  femina: { id: 'tr-femina', name: 'Kino Femina', coordinate: { latitude: 52.2421, longitude: 20.9927 } },
  ratusz_arsenal: { id: 'tr-ratusz-arsenal', name: 'Ratusz Arsenał', coordinate: { latitude: 52.2449, longitude: 21.0012 } },
  krolewska: { id: 'tr-krolewska', name: 'Królewska', coordinate: { latitude: 52.2392, longitude: 21.0056 } },
  stare_miasto: { id: 'tr-stare-miasto', name: 'Stare Miasto', coordinate: { latitude: 52.2463, longitude: 21.0124 } },
  dw_wilenski: { id: 'tr-dw-wilenski', name: 'Dworzec Wileński', coordinate: { latitude: 52.2542, longitude: 21.0352 } },
  park_praski: { id: 'tr-park-praski', name: 'Park Praski', coordinate: { latitude: 52.2512, longitude: 21.0282 } },
  zeran: { id: 'tr-zeran', name: 'Żerań FSO', coordinate: { latitude: 52.2906, longitude: 21.0010 } },
  rondo_starzynskiego: { id: 'tr-rondo-starz', name: 'Rondo Starzyńskiego', coordinate: { latitude: 52.2647, longitude: 21.0176 } },
  zabkowska: { id: 'tr-zabkowska', name: 'Ząbkowska', coordinate: { latitude: 52.2535, longitude: 21.0442 } },
  dw_wschodni: { id: 'tr-dw-wschodni', name: 'Dworzec Wschodni', coordinate: { latitude: 52.2516, longitude: 21.0522 } },
  rondo_waszyngtona: { id: 'tr-rondo-wasz', name: 'Rondo Waszyngtona', coordinate: { latitude: 52.2385, longitude: 21.0510 } },
  al_zieleniecka: { id: 'tr-al-zieleniecka', name: 'Al. Zieleniecka', coordinate: { latitude: 52.2452, longitude: 21.0488 } },
  goclawek: { id: 'tr-goclawek', name: 'Gocławek', coordinate: { latitude: 52.2335, longitude: 21.1190 } },
  most_poniatowskiego: { id: 'tr-poniatowski', name: 'Most Poniatowskiego', coordinate: { latitude: 52.2341, longitude: 21.0294 } },
  muzeum_narodowe: { id: 'tr-muzeum-narodowe', name: 'Muzeum Narodowe', coordinate: { latitude: 52.2323, longitude: 21.0232 } },
  rondo_de_gaulle: { id: 'tr-de-gaulle', name: 'Rondo de Gaulle’a', coordinate: { latitude: 52.2317, longitude: 21.0209 } },
  krucza: { id: 'tr-krucza', name: 'Krucza', coordinate: { latitude: 52.2309, longitude: 21.0156 } },
  centrum: { id: 'tr-centrum', name: 'Centrum', coordinate: { latitude: 52.2304, longitude: 21.0106 } },
  hoza: { id: 'tr-hoza', name: 'Hoża', coordinate: { latitude: 52.2261, longitude: 21.0131 } },
  pl_konstytucji: { id: 'tr-pl-konstytucji', name: 'Pl. Konstytucji', coordinate: { latitude: 52.2225, longitude: 21.0157 } },
  swietokrzyska: { id: 'tr-swietokrzyska', name: 'Świętokrzyska', coordinate: { latitude: 52.2354, longitude: 21.0081 } },
  stawki: { id: 'tr-stawki', name: 'Stawki', coordinate: { latitude: 52.2512, longitude: 20.9866 } },
  anielewicza: { id: 'tr-anielewicza', name: 'Anielewicza', coordinate: { latitude: 52.2465, longitude: 20.9901 } },
  hala_mirowska: { id: 'tr-hala-mirowska', name: 'Hala Mirowska', coordinate: { latitude: 52.2385, longitude: 20.9953 } },
  rondo_onz: { id: 'tr-rondo-onz', name: 'Rondo ONZ', coordinate: { latitude: 52.2330, longitude: 20.9985 } },
  dw_centralny: { id: 'tr-dw-centralny', name: 'Dworzec Centralny', coordinate: { latitude: 52.2289, longitude: 21.0033 } },
  nowowiejska: { id: 'tr-nowowiejska', name: 'Nowowiejska', coordinate: { latitude: 52.2189, longitude: 21.0056 } },
  pl_starynkiewicza: { id: 'tr-starynkiewicza', name: 'Pl. Starynkiewicza', coordinate: { latitude: 52.2261, longitude: 20.9912 } },
  pl_zawiszy: { id: 'tr-pl-zawiszy', name: 'Pl. Zawiszy', coordinate: { latitude: 52.2248, longitude: 20.9890 } },
  pl_narutowicza: { id: 'tr-pl-narutowicza', name: 'Pl. Narutowicza', coordinate: { latitude: 52.2206, longitude: 20.9803 } },
  ochota_ratusz: { id: 'tr-ochota-ratusz', name: 'Ochota-Ratusz', coordinate: { latitude: 52.2170, longitude: 20.9794 } },
  bitwy_warszawskiej: { id: 'tr-bitwy-warszawskiej', name: 'Bitwy Warszawskiej 1920 r.', coordinate: { latitude: 52.2130, longitude: 20.9785 } },
  ochota_banacha: { id: 'tr-banacha', name: 'Banacha', coordinate: { latitude: 52.2089, longitude: 20.9776 } },
  al_krakowska: { id: 'tr-al-krakowska', name: 'P+R Al. Krakowska', coordinate: { latitude: 52.1835, longitude: 20.9551 } },
  rondo_daszynskiego: { id: 'tr-rondo-dasz', name: 'Rondo Daszyńskiego', coordinate: { latitude: 52.2301, longitude: 20.9841 } },
  wola_ratusz: { id: 'tr-wola-ratusz', name: 'Wola-Ratusz', coordinate: { latitude: 52.2408, longitude: 20.9860 } },
  plocka: { id: 'tr-plocka', name: 'Płocka', coordinate: { latitude: 52.2319, longitude: 20.9672 } },
  wolska: { id: 'tr-wolska', name: 'Wolska / Elekcyjna', coordinate: { latitude: 52.2324, longitude: 20.9462 } },
  reduta_wolska: { id: 'tr-reduta-wolska', name: 'Reduta Wolska', coordinate: { latitude: 52.2301, longitude: 20.9541 } },
  bemowo: { id: 'tr-bemowo', name: 'Bemowo', coordinate: { latitude: 52.2391, longitude: 20.9134 } },
  nowe_bemowo: { id: 'tr-nowe-bemowo', name: 'Nowe Bemowo', coordinate: { latitude: 52.2564, longitude: 20.9234 } },
  grunwaldzki: { id: 'tr-grunwaldzki', name: 'Pl. Grunwaldzki', coordinate: { latitude: 52.2610, longitude: 20.9781 } },
  pl_zbawiciela: { id: 'tr-pl-zbawiciela', name: 'Pl. Zbawiciela', coordinate: { latitude: 52.2194, longitude: 21.0182 } },
  politechnika: { id: 'tr-politechnika', name: 'Metro Politechnika', coordinate: { latitude: 52.2176, longitude: 21.0148 } },
  pl_unii_lubelskiej: { id: 'tr-pl-unii', name: 'Pl. Unii Lubelskiej', coordinate: { latitude: 52.2122, longitude: 21.0211 } },
  goworka: { id: 'tr-goworka', name: 'Goworka (Łazienki)', coordinate: { latitude: 52.2099, longitude: 21.0235 } },
  rakowiecka: { id: 'tr-rakowiecka', name: 'Rakowiecka', coordinate: { latitude: 52.2044, longitude: 21.0246 } },
  morskie_oko: { id: 'tr-morskie-oko', name: 'Morskie Oko', coordinate: { latitude: 52.2012, longitude: 21.0239 } },
  malczewskiego: { id: 'tr-malczewskiego', name: 'Malczewskiego', coordinate: { latitude: 52.1956, longitude: 21.0209 } },
  wierzbno: { id: 'tr-wierzbno', name: 'Metro Wierzbno', coordinate: { latitude: 52.1902, longitude: 21.0169 } },
  krolikarnia: { id: 'tr-krolikarnia', name: 'Królikarnia', coordinate: { latitude: 52.1862, longitude: 21.0205 } },
  woronicza: { id: 'tr-woronicza', name: 'Woronicza', coordinate: { latitude: 52.1870, longitude: 21.0064 } },
  wilanowska: { id: 'tr-wilanowska', name: 'Metro Wilanowska', coordinate: { latitude: 52.1816, longitude: 21.0229 } },
  sluzewiec: { id: 'tr-sluzewiec', name: 'PKP Służewiec', coordinate: { latitude: 52.1763, longitude: 20.9923 } },
  pole_mokotowskie: { id: 'tr-pole-mokotowskie', name: 'Metro Pole Mokotowskie', coordinate: { latitude: 52.2089, longitude: 21.0079 } },
  kielecka: { id: 'tr-kielecka', name: 'Kielecka', coordinate: { latitude: 52.2022, longitude: 21.0040 } },
  annopol: { id: 'tr-annopol', name: 'Annopol', coordinate: { latitude: 52.2995, longitude: 21.0212 } },
  tarchomin: { id: 'tr-tarchomin', name: 'Tarchomin Kościelny', coordinate: { latitude: 52.3137, longitude: 20.9557 } },
  winnica: { id: 'tr-winnica', name: 'Winnica', coordinate: { latitude: 52.3270, longitude: 20.9465 } },
};

function seq(...keys: (keyof typeof S)[]): TramStop[] {
  return keys.map((k) => S[k]);
}

/**
 * Curated major Warsaw tram trunk lines with ordered stop sequences.
 */
export const WARSAW_TRAM_LINES: readonly TramLineCorridor[] = [
  {
    line: '1',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.1,
    stops: seq('annopol', 'zeran', 'rondo_starzynskiego', 'dw_gdanski', 'rondo_babka', 'okopowa', 'rondo_daszynskiego', 'pl_zawiszy', 'pl_narutowicza', 'ochota_ratusz', 'bitwy_warszawskiej', 'ochota_banacha'),
  },
  {
    line: '2',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.2,
    stops: seq('winnica', 'tarchomin', 'stare_swidry', 'zgrupowania_ak_kampinos', 'mlociny'),
  },
  {
    line: '6',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.2,
    stops: seq('mlociny', 'zgrupowania_ak_kampinos', 'przy_agorze', 'awf', 'slodowiec', 'marymont', 'pl_wilsona', 'rondo_starzynskiego', 'dw_wilenski', 'al_zieleniecka', 'rondo_waszyngtona', 'goclawek'),
  },
  {
    line: '4',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('zeran', 'rondo_starzynskiego', 'dw_wilenski', 'park_praski', 'stare_miasto', 'ratusz_arsenal', 'krolewska', 'swietokrzyska', 'centrum', 'hoza', 'pl_konstytucji', 'pl_zbawiciela', 'pl_unii_lubelskiej', 'goworka', 'rakowiecka', 'morskie_oko', 'malczewskiego', 'wierzbno', 'krolikarnia', 'wilanowska'),
  },
  {
    line: '7',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('dw_wschodni', 'al_zieleniecka', 'rondo_waszyngtona', 'most_poniatowskiego', 'muzeum_narodowe', 'rondo_de_gaulle', 'krucza', 'centrum', 'dw_centralny', 'pl_starynkiewicza', 'pl_zawiszy', 'pl_narutowicza', 'ochota_ratusz', 'bitwy_warszawskiej', 'ochota_banacha', 'al_krakowska'),
  },
  {
    line: '9',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('goclawek', 'rondo_waszyngtona', 'most_poniatowskiego', 'muzeum_narodowe', 'rondo_de_gaulle', 'krucza', 'centrum', 'dw_centralny', 'pl_starynkiewicza', 'pl_zawiszy', 'pl_narutowicza', 'ochota_ratusz', 'bitwy_warszawskiej', 'ochota_banacha', 'al_krakowska'),
  },
  {
    line: '10',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('nowe_bemowo', 'bemowo', 'wolska', 'reduta_wolska', 'plocka', 'rondo_daszynskiego', 'rondo_onz', 'dw_centralny', 'nowowiejska', 'politechnika', 'pl_zbawiciela', 'pl_unii_lubelskiej', 'goworka', 'rakowiecka', 'morskie_oko', 'malczewskiego', 'wierzbno', 'krolikarnia', 'wilanowska'),
  },
  {
    line: '15',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('marymont', 'pl_wilsona', 'dw_gdanski', 'ratusz_arsenal', 'krolewska', 'swietokrzyska', 'centrum', 'hoza', 'pl_konstytucji', 'politechnika', 'pl_narutowicza', 'ochota_ratusz', 'bitwy_warszawskiej', 'ochota_banacha', 'al_krakowska'),
  },
  {
    line: '17',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('tarchomin', 'stare_swidry', 'zgrupowania_ak_kampinos', 'mlociny', 'przy_agorze', 'awf', 'slodowiec', 'marymont', 'grunwaldzki', 'rondo_babka', 'stawki', 'anielewicza', 'femina', 'hala_mirowska', 'rondo_onz', 'dw_centralny', 'nowowiejska', 'pole_mokotowskie', 'kielecka', 'woronicza', 'sluzewiec'),
  },
  {
    line: '18',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('zeran', 'rondo_starzynskiego', 'dw_gdanski', 'ratusz_arsenal', 'krolewska', 'swietokrzyska', 'centrum', 'hoza', 'pl_konstytucji', 'pl_zbawiciela', 'pl_unii_lubelskiej', 'goworka', 'rakowiecka', 'morskie_oko', 'malczewskiego', 'wierzbno', 'woronicza', 'sluzewiec'),
  },
  {
    line: '22',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.1,
    stops: seq('piaski', 'rondo_babka', 'okopowa', 'rondo_daszynskiego', 'pl_zawiszy', 'pl_starynkiewicza', 'dw_centralny', 'centrum', 'krucza', 'rondo_de_gaulle', 'muzeum_narodowe', 'most_poniatowskiego', 'rondo_waszyngtona', 'al_zieleniecka', 'dw_wschodni'),
  },
  {
    line: '24',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('nowe_bemowo', 'wolska', 'reduta_wolska', 'plocka', 'rondo_daszynskiego', 'rondo_onz', 'dw_centralny', 'centrum', 'krucza', 'rondo_de_gaulle', 'muzeum_narodowe', 'most_poniatowskiego', 'rondo_waszyngtona', 'goclawek'),
  },
  {
    line: '25',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('annopol', 'zeran', 'rondo_starzynskiego', 'dw_wilenski', 'al_zieleniecka', 'rondo_waszyngtona', 'most_poniatowskiego', 'muzeum_narodowe', 'rondo_de_gaulle', 'krucza', 'centrum', 'dw_centralny', 'pl_starynkiewicza', 'pl_zawiszy', 'pl_narutowicza', 'ochota_ratusz', 'bitwy_warszawskiej', 'ochota_banacha'),
  },
  {
    line: '26',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.1,
    stops: seq('bemowo', 'wolska', 'reduta_wolska', 'okopowa', 'wola_ratusz', 'femina', 'ratusz_arsenal', 'stare_miasto', 'park_praski', 'dw_wilenski', 'zabkowska', 'dw_wschodni'),
  },
  {
    line: '33',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('mlociny', 'wawrzyszew', 'aspekt', 'piaski', 'grunwaldzki', 'rondo_babka', 'stawki', 'anielewicza', 'femina', 'hala_mirowska', 'rondo_onz', 'dw_centralny', 'nowowiejska', 'pole_mokotowskie', 'kielecka', 'rakowiecka'),
  },
  {
    line: '35',
    color: WARSAW_TRAM_COLOR,
    avgMinutesPerStop: 2.0,
    stops: seq('nowe_bemowo', 'piaski', 'grunwaldzki', 'rondo_babka', 'stawki', 'anielewicza', 'ratusz_arsenal', 'krolewska', 'swietokrzyska', 'centrum', 'hoza', 'pl_konstytucji', 'pl_zbawiciela', 'pl_unii_lubelskiej', 'goworka', 'rakowiecka', 'morskie_oko', 'malczewskiego', 'wierzbno', 'krolikarnia', 'wilanowska'),
  },
];
