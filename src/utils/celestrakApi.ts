/**
 * Celestrak API utilities for fetching active satellite TLEs
 */

export interface CelestrakSatellite {
  name: string;
  line1: string;
  line2: string;
  noradId: string;
  constellation?: string;
  country?: string;
}

// Common constellation patterns to detect from satellite names
export const KNOWN_CONSTELLATIONS = [
  'STARLINK',
  'ONEWEB',
  'FLOCK',
  'LEMUR',
  'DOVE',
  'PLANETSCOPE',
  'SPIRE',
  'IRIDIUM',
  'GLOBALSTAR',
  'ORBCOMM',
  'COSMOS',
  'YAOGAN',
  'JILIN',
  'SKYSAT',
  'WORLDVIEW',
  'SENTINEL',
  'LANDSAT',
  'GOES',
  'NOAA',
  'METOP',
];

/**
 * Fetch active satellite TLEs from Celestrak
 */
export async function fetchActiveSatellites(): Promise<CelestrakSatellite[]> {
  const tleText = await fetchActiveTLEText();
  return parseTLEBatch(tleText);
}

/**
 * Parse batch TLE data into satellite objects
 */
function parseTLEBatch(tleText: string): CelestrakSatellite[] {
  const lines = tleText.trim().split('\n');
  const satellites: CelestrakSatellite[] = [];
  
  for (let i = 0; i < lines.length; i += 3) {
    if (i + 2 >= lines.length) break;
    
    const name = lines[i].trim();
    const line1 = lines[i + 1].trim();
    const line2 = lines[i + 2].trim();
    
    // Validate TLE format
    if (!line1.startsWith('1 ') || !line2.startsWith('2 ')) {
      continue;
    }
    
    // Extract NORAD ID from line 1
    const noradId = line1.substring(2, 7).trim();
    
    // Detect constellation from name
    const constellation = detectConstellation(name);
    
    satellites.push({
      name,
      line1,
      line2,
      noradId,
      constellation,
    });
  }
  
  return satellites;
}

/**
 * Detect constellation from satellite name
 */
function detectConstellation(name: string): string | undefined {
  const upperName = name.toUpperCase();
  
  for (const constellation of KNOWN_CONSTELLATIONS) {
    if (upperName.includes(constellation)) {
      return constellation;
    }
  }
  
  return undefined;
}

/**
 * Filter satellites by search term (searches name)
 */
export function filterSatellitesByName(
  satellites: CelestrakSatellite[],
  searchTerm: string
): CelestrakSatellite[] {
  if (!searchTerm.trim()) return satellites;
  
  const term = searchTerm.toLowerCase();
  return satellites.filter(sat => 
    sat.name.toLowerCase().includes(term)
  );
}

/**
 * Filter satellites by constellation
 */
export function filterSatellitesByConstellation(
  satellites: CelestrakSatellite[],
  constellation: string
): CelestrakSatellite[] {
  if (!constellation) return satellites;
  
  const term = constellation.toUpperCase();
  return satellites.filter(sat => 
    sat.name.toUpperCase().includes(term)
  );
}

/**
 * Get unique constellation names from satellite list
 */
export function getUniqueConstellations(satellites: CelestrakSatellite[]): string[] {
  const constellations = new Set<string>();
  
  satellites.forEach(sat => {
    if (sat.constellation) {
      constellations.add(sat.constellation);
    }
  });
  
  return Array.from(constellations).sort();
}

/**
 * Fetch satellite country from KeepTrack API
 */
export async function fetchSatelliteCountry(noradId: string): Promise<string | null> {
  try {
    const response = await fetch(
      `https://api.keeptrack.space/v2/sat/${noradId}`,
      { mode: 'cors' }
    );
    
    if (!response.ok) {
      return null;
    }
    
    const data = await response.json();
    return data.country || data.C || null;
  } catch {
    return null;
  }
}

/**
 * Batch fetch countries for multiple satellites (with rate limiting)
 */
export async function fetchSatelliteCountries(
  noradIds: string[],
  onProgress?: (loaded: number, total: number) => void
): Promise<Map<string, string>> {
  const countries = new Map<string, string>();
  const batchSize = 10;
  
  for (let i = 0; i < noradIds.length; i += batchSize) {
    const batch = noradIds.slice(i, i + batchSize);
    
    const promises = batch.map(async (id) => {
      const country = await fetchSatelliteCountry(id);
      if (country) {
        countries.set(id, country);
      }
    });
    
    await Promise.all(promises);
    onProgress?.(Math.min(i + batchSize, noradIds.length), noradIds.length);
    
    // Rate limit: wait 100ms between batches
    if (i + batchSize < noradIds.length) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  
  return countries;
}

/** Celestrak mirror (OMM JSON) used when celestrak.org is unreachable */
export const CELESTRAK_MIRROR_URL =
  'https://raw.githubusercontent.com/satvisorcom/satvisor-data/master/celestrak/json/active.json';

export interface OMMRecord {
  OBJECT_NAME: string; OBJECT_ID?: string; EPOCH: string; MEAN_MOTION: number;
  ECCENTRICITY: number; INCLINATION: number; RA_OF_ASC_NODE: number;
  ARG_OF_PERICENTER: number; MEAN_ANOMALY: number; EPHEMERIS_TYPE?: number;
  CLASSIFICATION_TYPE?: string; NORAD_CAT_ID: number; ELEMENT_SET_NO?: number;
  REV_AT_EPOCH?: number; BSTAR: number; MEAN_MOTION_DOT: number; MEAN_MOTION_DDOT: number;
}

function tleChecksum(line: string): number {
  let s = 0;
  for (const c of line) { if (c >= '0' && c <= '9') s += +c; else if (c === '-') s += 1; }
  return s % 10;
}

/** TLE "assumed decimal" exponent field, e.g. 0.00055859 -> " 55859-3" */
function expField(v: number): string {
  if (!v) return ' 00000+0';
  const sign = v < 0 ? '-' : ' ';
  let a = Math.abs(v), e = Math.floor(Math.log10(a)) + 1;
  let m = Math.round(a / Math.pow(10, e) * 1e5);
  if (m >= 1e5) { m = Math.round(m / 10); e += 1; }
  return `${sign}${String(m).padStart(5, '0')}${e < 0 ? '-' : '+'}${Math.abs(e)}`;
}

function alpha5(id: number): string {
  if (id < 100000) return String(id).padStart(5, '0');
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return letters[Math.floor(id / 10000) - 10] + String(id % 10000).padStart(4, '0');
}

/** Exact epoch conversion from ISO string (keeps microsecond precision) */
function epochField(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?/);
  if (!m) throw new Error('Bad epoch ' + iso);
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const frac = m[7] ? parseFloat(m[7]) : 0;
  const doy = (Date.UTC(y, mo - 1, d) - Date.UTC(y, 0, 1)) / 86400000 + 1;
  const day = doy + (h * 3600 + mi * 60 + s + frac) / 86400;
  return `${String(y % 100).padStart(2, '0')}${day.toFixed(8).padStart(12, '0')}`;
}

export function ommToTLE(o: OMMRecord): { line1: string; line2: string } {
  const id = alpha5(o.NORAD_CAT_ID);
  const intl = (o.OBJECT_ID || '').match(/^\d{2}(\d{2})-(\d{3})(\w*)/);
  const intlStr = (intl ? `${intl[1]}${intl[2]}${intl[3]}` : '').padEnd(8, ' ');
  const nd = o.MEAN_MOTION_DOT || 0;
  const ndot = (nd < 0 ? '-' : ' ') + Math.abs(nd).toFixed(8).replace(/^0/, '');
  const l1 = `1 ${id}${o.CLASSIFICATION_TYPE || 'U'} ${intlStr} ${epochField(o.EPOCH)} ${ndot} ${expField(o.MEAN_MOTION_DDOT || 0)} ${expField(o.BSTAR || 0)} ${o.EPHEMERIS_TYPE ?? 0} ${String((o.ELEMENT_SET_NO ?? 999) % 10000).padStart(4, ' ')}`;
  const ecc = Math.round(o.ECCENTRICITY * 1e7).toString().padStart(7, '0');
  const f = (v: number) => v.toFixed(4).padStart(8, ' ');
  const l2 = `2 ${id} ${f(o.INCLINATION)} ${f(o.RA_OF_ASC_NODE)} ${ecc} ${f(o.ARG_OF_PERICENTER)} ${f(o.MEAN_ANOMALY)} ${o.MEAN_MOTION.toFixed(8).padStart(11, ' ')}${String((o.REV_AT_EPOCH ?? 0) % 100000).padStart(5, ' ')}`;
  return { line1: l1 + tleChecksum(l1), line2: l2 + tleChecksum(l2) };
}

/** Fetch active TLE text from Celestrak, falling back to the GitHub mirror */
export async function fetchActiveTLEText(onStage?: (s: string) => void): Promise<string> {
  try {
    const r = await fetch('https://celestrak.org/NORAD/elements/gp.php?GROUP=active&FORMAT=tle',
      { mode: 'cors', signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`Celestrak ${r.status}`);
    const t = await r.text();
    if (!/^1 /m.test(t)) throw new Error('Celestrak returned no TLEs');
    return t;
  } catch (e) {
    console.warn('Celestrak unavailable, using mirror:', e);
    onStage?.('Celestrak unavailable — using mirror...');
    const r = await fetch(CELESTRAK_MIRROR_URL);
    if (!r.ok) throw new Error(`Failed to fetch TLEs from Celestrak and mirror (${r.status})`);
    const data: OMMRecord[] = await r.json();
    return data.map(o => { const { line1, line2 } = ommToTLE(o); return `${o.OBJECT_NAME}\n${line1}\n${line2}`; }).join('\n');
  }
}
