// Pure helpers: turn raw command and API output into what the screen shows.

const KINDS = {
  claude: [{ session: 'session', weekly: 'weekly' }],
  codex: [{ session: 'session', weekly: 'weekly' }],
  antigravity: [
    { session: 'geminiSession', weekly: 'geminiWeekly', sub: 'Gemini' },
    { session: 'nonGeminiSession', weekly: 'nonGeminiWeekly', sub: '기타 모델' },
  ],
};

const limit = (r) =>
  typeof r?.remaining === 'number'
    ? { left: Math.max(0, Math.min(100, Math.round((r.remaining / (r.limit || 100)) * 100))), resetsAt: r.resetsAt ?? null }
    : null;

// Only named fields are copied: account ids and displayName can hold an email address.
export function usageRows(json) {
  // Another format may mean other numbers: failing keeps the last rows, and the screen dims them.
  if (json?.schema !== 'openusage.limits.v2') throw new Error(`unknown OpenUsage format: ${json?.schema}`);
  const accounts = Object.entries(json.providers ?? {}).map(([id, a]) => ({ kind: id.split('@')[0], ...a }));
  const rows = [];
  for (const [kind, groups] of Object.entries(KINDS)) {
    const mine = accounts
      .filter((a) => a.kind === kind)
      .sort((a, b) => String(a.plan ?? '').localeCompare(String(b.plan ?? '')));
    if (!mine.length) rows.push({ kind, sub: '사용량 정보 없음', session: null, weekly: null, stale: true });
    for (const a of mine)
      for (const g of groups) {
        const fable = kind === 'claude' ? limit(a.resources?.fable) : null;
        rows.push({
          kind,
          sub: g.sub ?? [a.plan, fable && `Fable ${fable.left}%`].filter(Boolean).join(' · '),
          session: limit(a.resources?.[g.session]),
          weekly: limit(a.resources?.[g.weekly]),
          stale: a.stale === true,
          fetchedAt: Date.parse(a.fetchedAt) || null,
        });
      }
  }
  return rows;
}

// Same parts as "Memory Used" in Activity Monitor: app memory + wired + compressed.
export function memoryUsed(vmStat) {
  const page = Number(vmStat.match(/page size of (\d+)/)?.[1]);
  const n = (label) => Number(vmStat.match(new RegExp(`${label}:\\s+(\\d+)`))?.[1]);
  const used = (n('Anonymous pages') - n('Pages purgeable') + n('Pages wired down') + n('Pages occupied by compressor')) * page;
  if (!Number.isFinite(used)) throw new Error('vm_stat output not understood');
  return used;
}

// `netstat -ibn`: one <Link#n> row per interface carries its byte totals.
export function networkBytes(netstat) {
  const total = { in: 0, out: 0 };
  for (const line of netstat.split('\n')) {
    const c = line.trim().split(/\s+/);
    if (!/^en\d+$/.test(c[0]) || !c[2]?.startsWith('<Link')) continue;
    total.in += Number(c.at(-5));
    total.out += Number(c.at(-2));
  }
  return total;
}

// WMO weather codes, as Open-Meteo documents them.
const icon = (code, night = false) =>
  code <= 1 ? (night ? 'moon' : 'sun')
  : code === 2 ? 'partly'
  : code <= 48 ? 'cloud'
  : code >= 95 ? 'storm'
  : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 'snow'
  : 'rain';

export function weatherView(j) {
  const day = (i) => ({
    icon: icon(j.daily.weather_code[i]),
    max: Math.round(j.daily.temperature_2m_max[i]),
    min: Math.round(j.daily.temperature_2m_min[i]),
  });
  return {
    now: { icon: icon(j.current.weather_code, j.current.is_day === 0), temp: Math.round(j.current.temperature_2m) },
    today: day(0),
    tomorrow: day(1),
  };
}

// Items of a KMA answer. Errors arrive as HTTP 200 with their own code.
export function kmaItems(j) {
  const h = j?.response?.header;
  if (h?.resultCode !== '00') throw new Error(`KMA result ${h?.resultCode} ${h?.resultMsg}`);
  return j.response.body.items.item;
}

// Korean wall-clock time as KMA's base_date and base_time.
export function kmaBase(ms) {
  const s = new Date(ms + 9 * 3600000).toISOString().replace(/\D/g, '');
  return { date: s.slice(0, 8), hour: Number(s.slice(8, 10)) };
}

// Korean time of day, and sunrise and sunset at the place, in hours. Good to about a quarter of an hour.
function daylight(ms, { latitude, longitude }) {
  const d = new Date(ms + 9 * 3600000);
  const tilt = -0.409 * Math.cos((2 * Math.PI * ((ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000 + 10)) / 365);
  const half = (Math.acos(-Math.tan(latitude * Math.PI / 180) * Math.tan(tilt)) * 12) / Math.PI;
  const noon = 12 + (135 - longitude) / 15; // Korean time follows the 135th meridian.
  return { hour: d.getUTCHours() + d.getUTCMinutes() / 60, rise: noon - half, set: noon + half };
}

export function isNight(ms, place) {
  const { hour, rise, set } = daylight(ms, place);
  return hour < rise || hour > set;
}

// The picture behind the clock: dawn and dusk run from about 40 minutes of darkness to an hour of sun.
export function scene(ms, place) {
  const { hour, rise, set } = daylight(ms, place);
  return hour < rise - 0.7 || hour > set + 0.7 ? 'night' : hour < rise + 1 ? 'dawn' : hour > set - 1 ? 'dusk' : 'day';
}

const kmaIcon = (pty, sky, night = false) =>
  ['3', '7', '2', '6'].includes(pty) ? 'snow'
  : pty !== '0' ? 'rain'
  : sky === '1' ? (night ? 'moon' : 'sun')
  : sky === '3' ? 'partly'
  : 'cloud';

// observed: this hour's measurements; soon: next hours, for sky and lightning; early: today's 02:00
// forecast, the only one that always has today's low; latest: the newest forecast.
export function kmaView({ observed, soon, early, latest }, place, now = Date.now()) {
  const seen = Object.fromEntries(observed.map((i) => [i.category, i.obsrValue]));
  const temp = parseFloat(seen.T1H);
  if (!(temp > -50)) throw new Error('KMA has no temperature now'); // -900 and below mean missing
  const first = soon[0].fcstDate + soon[0].fcstTime;
  const next = Object.fromEntries(soon.filter((i) => i.fcstDate + i.fcstTime === first).map((i) => [i.category, i.fcstValue]));
  const day = (ms) => {
    const { date } = kmaBase(ms);
    const at = new Map(); // the newest forecast wins for each hour
    for (const i of [...early, ...latest]) if (i.fcstDate === date) at.set(i.category + i.fcstTime, i.fcstValue);
    const of = (c) => [...at].filter(([k]) => k.startsWith(c)).map(([k, v]) => [Number(k.slice(3, 5)), v]);
    const wet = of('PTY').map(([, v]) => v).filter((v) => v !== '0');
    const sky = of('SKY').filter(([h]) => h >= 6 && h <= 18).map(([, v]) => Number(v));
    const [max] = of('TMX'), [min] = of('TMN');
    if (!max || !min) throw new Error(`KMA has no high or low for ${date}`);
    const mean = sky.reduce((a, b) => a + b, 0) / sky.length;
    return {
      icon: kmaIcon(wet.find((v) => kmaIcon(v) === 'snow') ?? wet[0] ?? '0', mean < 2 ? '1' : mean < 3.5 ? '3' : '4'),
      max: Math.round(max[1]),
      min: Math.round(min[1]),
    };
  };
  return {
    now: { icon: Number(next.LGT) > 0 ? 'storm' : kmaIcon(seen.PTY, next.SKY, isNight(now, place)), temp: Math.round(temp) },
    today: day(now),
    tomorrow: day(now + 24 * 3600000),
  };
}

// The eight steps of the 미세미세 app.
const GRADES = ['최고', '좋음', '양호', '보통', '나쁨', '상당히 나쁨', '매우 나쁨', '최악'];
const grade = (v, limits) => (v === null ? null : { value: v, grade: GRADES[limits.filter((l) => v > l).length] });

// Mean of the named AirKorea stations. '-' means the station is being checked.
export function dustView(j, stations, now = Date.now()) {
  const code = j?.response?.header?.resultCode;
  if (code !== '00') throw new Error(`AirKorea result ${code}`);
  // dataTime is Korean time and calls midnight 24:00 of the day before.
  const fresh = (t) => {
    const [day, hm] = String(t).split(' ');
    return now - (Date.parse(`${day}T00:00:00+09:00`) + parseInt(hm, 10) * 3600000) < 3 * 3600000;
  };
  const items = j.response.body.items.filter((i) => stations.includes(i.stationName) && fresh(i.dataTime));
  const mean = (key) => {
    const v = items.map((i) => parseFloat(i[key])).filter(Number.isFinite);
    return v.length ? Math.round(v.reduce((a, b) => a + b) / v.length) : null;
  };
  return { pm10: grade(mean('pm10Value'), [15, 30, 40, 50, 75, 100, 150]), pm25: grade(mean('pm25Value'), [8, 15, 20, 25, 37, 50, 75]) };
}

// The dashboard shows usage data, so only devices on the home network may read it.
export const isLocal = (ip = '') =>
  /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip.replace(/^::ffff:/, '')) ||
  ip === '::1' || /^f[cd]|^fe[89ab]/i.test(ip);
