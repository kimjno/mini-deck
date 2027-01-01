import http from 'node:http';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { readFile, statfs } from 'node:fs/promises';
import { promisify } from 'node:util';
import { usageRows, memoryUsed, networkBytes, weatherView, kmaItems, kmaBase, kmaView, dustView, scene, isLocal } from './data.mjs';

const run = promisify(execFile);
const sh = async (cmd, ...args) => (await run(cmd, args, { timeout: 10_000, killSignal: 'SIGKILL' })).stdout;

const PORT = Number(process.env.PORT || 4810);
const OPENUSAGE = process.env.OPENUSAGE_BIN || '/usr/local/bin/openusage';
const CONFIG_DIR = `${os.homedir()}/.config/mini-deck`;
// Where the screen is and its D-day. Personal, so it is kept outside this folder.
const config = JSON.parse(await readFile(`${CONFIG_DIR}/config.json`, 'utf8').catch((e) => {
  if (e.code !== 'ENOENT') throw e;
  return readFile(new URL('config.example.json', import.meta.url), 'utf8');
}));
const WEATHER = `https://api.open-meteo.com/v1/forecast?latitude=${config.latitude}&longitude=${config.longitude}` +
  '&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min' +
  '&timezone=Asia%2FSeoul&forecast_days=2';

const KEY_FILE = `${CONFIG_DIR}/data-go-kr.key`;

const state = { usage: null, mac: null, weather: null, dust: null };

async function readUsage() {
  if (process.env.FIXTURE) return usageRows(JSON.parse(await readFile(process.env.FIXTURE, 'utf8')));
  // Exit code 4 (nothing fetched yet) rejects, which keeps the previous rows.
  return usageRows(JSON.parse(await sh(OPENUSAGE)));
}

let last = null;
async function readMac() {
  const [vm, net, disk] = await Promise.all([
    sh('/usr/bin/vm_stat'), sh('/usr/sbin/netstat', '-ibn'), statfs('/System/Volumes/Data'),
  ]);
  const cpu = os.cpus().reduce((t, c) => {
    for (const [k, v] of Object.entries(c.times)) { t.all += v; if (k === 'idle') t.idle += v; }
    return t;
  }, { all: 0, idle: 0 });
  const now = { cpu, net: networkBytes(net), at: Date.now() };
  const prev = last;
  last = now;
  if (!prev) return state.mac;
  const secs = (now.at - prev.at) / 1000;
  const kb = (a, b) => Math.max(0, (a - b) / secs / 1000);
  return {
    cpu: Math.round(100 * (1 - (cpu.idle - prev.cpu.idle) / (cpu.all - prev.cpu.all || 1))),
    memory: Math.round((100 * memoryUsed(vm)) / os.totalmem()),
    disk: Math.round(100 * (1 - disk.bavail / disk.blocks)),
    down: kb(now.net.in, prev.net.in),
    up: kb(now.net.out, prev.net.out),
  };
}

async function readWeather() {
  const key = await readKey();
  if (key) {
    try {
      return await readKma(key);
    } catch (e) {
      // A short KMA outage keeps its last value; Open-Meteo steps in when there is none or it is old.
      if (state.weather?.data.source === 'kma' && Date.now() - state.weather.readAt < 3 * 3600000) throw e;
      console.error(new Date().toISOString(), 'weather', e.message);
    }
  }
  const r = await fetch(WEATHER, { signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`weather HTTP ${r.status}`);
  return weatherView(await r.json());
}

async function readKey() {
  const key = (await readFile(KEY_FILE, 'utf8').catch(() => '')).trim();
  // data.go.kr hands out the key both plain and already URL-encoded.
  return key.includes('%') ? key : encodeURIComponent(key);
}

async function kma(key, op, base, time) {
  // The rows cover at least today and tomorrow, which is all the screen shows.
  const r = await fetch(`https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/${op}?serviceKey=${key}` +
    `&dataType=JSON&numOfRows=1000&pageNo=1&base_date=${base.date}&base_time=${time}&nx=${config.nx}&ny=${config.ny}`,
  { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`KMA HTTP ${r.status}`);
  const text = await r.text();
  if (!text.startsWith('{')) throw new Error('KMA refused the request (applied for the forecast service?)');
  return kmaItems(JSON.parse(text));
}

// The forecast runs behind the last good weather. A run never changes, so it is fetched only once.
let runs = {};

async function readKma(key) {
  const now = Date.now(), min = 60_000;
  const hh = (h) => String(h).padStart(2, '0');
  // Each run is published a little after its base time.
  const obs = kmaBase(now - 15 * min);
  const soon = kmaBase(now - 50 * min);
  const run = kmaBase(now - 135 * min);
  // Between 00:00 and 02:15 yesterday's 23:00 run covers all of today.
  const past2 = obs.date === kmaBase(now).date && obs.hour >= 2;
  const base = kmaBase(past2 ? now : now - 24 * 60 * min);
  const forecast = (b, time) => runs[b.date + time] ?? kma(key, 'getVilageFcst', b, time);
  const earlyTime = past2 ? '0200' : '2300', runTime = `${hh(run.hour - (run.hour % 3) + 2)}00`;
  const [observed, near, early, latest] = await Promise.all([
    kma(key, 'getUltraSrtNcst', obs, `${hh(obs.hour)}00`),
    kma(key, 'getUltraSrtFcst', soon, `${hh(soon.hour)}30`),
    forecast(base, earlyTime),
    forecast(run, runTime),
  ]);
  const view = kmaView({ observed, soon: near, early, latest }, config, now);
  // Kept only once the view worked, so a run the view could not use is fetched again.
  runs = { [base.date + earlyTime]: early, [run.date + runTime]: latest };
  return { ...view, source: 'kma' };
}

async function readDust() {
  const key = await readKey();
  if (!key) return null;
  const r = await fetch('https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getCtprvnRltmMesureDnsty' +
    `?serviceKey=${key}&returnType=json&numOfRows=300&pageNo=1` +
    `&sidoName=${encodeURIComponent(config.sido)}&ver=1.0`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`AirKorea HTTP ${r.status}`);
  const text = await r.text();
  if (!text.startsWith('{')) throw new Error('AirKorea refused the request (is the key active yet?)');
  return dustView(JSON.parse(text), config.stations);
}

// A failed read keeps the last good value; readAt tells the screen how old it is.
async function poll(key, read, every, retry = every) {
  let wait = every;
  try {
    const data = await read();
    if (data) state[key] = { data, readAt: Date.now() };
  } catch (e) {
    wait = retry;
    console.error(new Date().toISOString(), key, e.message);
  }
  setTimeout(poll, wait, key, read, every, retry);
}

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  ...Object.fromEntries(['R', 'B', 'EB'].map((w) => [`/fonts/NanumSquareRound${w}.woff2`, [`fonts/NanumSquareRound${w}.woff2`, 'font/woff2']])),
};

http.createServer(async (req, res) => {
  if (!isLocal(req.socket.remoteAddress)) return req.socket.destroy();
  const path = req.url.split('?')[0];
  if (path === '/api/status') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ now: Date.now(), scene: scene(Date.now(), config), dday: config.dday, ...state }));
  }
  const file = FILES[path];
  if (!file) return res.writeHead(404).end();
  try {
    const body = await readFile(new URL(`public/${file[0]}`, import.meta.url));
    res.writeHead(200, { 'content-type': file[1], 'cache-control': path === '/' ? 'no-store' : 'max-age=604800' });
    res.end(body);
  } catch (e) {
    console.error(e.message);
    res.writeHead(500).end();
  }
}).listen(PORT, () => console.log(`mini-deck on port ${PORT}`));

poll('usage', readUsage, 60_000, 15_000);
poll('mac', readMac, 5_000);
poll('weather', readWeather, 15 * 60_000, 60_000);
poll('dust', readDust, 10 * 60_000, 60_000);
