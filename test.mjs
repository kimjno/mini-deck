import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { usageRows, memoryUsed, networkBytes, weatherView, kmaItems, kmaView, isNight, dustView, scene, isLocal } from './data.mjs';

const place = { latitude: 37.57, longitude: 126.98 };
const fixture = JSON.parse(await readFile(new URL('./fixtures/openusage.json', import.meta.url), 'utf8'));

test('usage rows: order, both Codex accounts, no account names', () => {
  const rows = usageRows(fixture);
  assert.deepEqual(rows.map((r) => [r.kind, r.sub, r.session?.left, r.weekly?.left]), [
    ['claude', 'Max · Fable 99%', 95, 58],
    ['codex', 'Plus', 100, 68],
    ['codex', 'Team', 100, 82],
    ['antigravity', 'Gemini', 98, 32],
    ['antigravity', '기타 모델', 100, 100],
  ]);
  assert.ok(!JSON.stringify(rows).includes('@'));
  const dated = usageRows({ schema: 'openusage.limits.v2', providers: { claude: { fetchedAt: '2026-12-31T08:00:00Z' }, 'codex@x': {} } });
  assert.deepEqual(dated.slice(0, 2).map((r) => r.fetchedAt), [Date.UTC(2026, 11, 31, 8), null]);
});

test('usage rows: no account means no row, a missing limit is not 0%', () => {
  const rows = usageRows({ schema: 'openusage.limits.v2', providers: { claude: { plan: 'Max', stale: true, resources: {} } } });
  assert.deepEqual(rows.map((r) => [r.kind, r.session, r.stale]), [['claude', null, true]]);
  assert.deepEqual(usageRows({ schema: 'openusage.limits.v2', providers: {} }), []);
});

test('usage rows: 0% means nothing is left', () => {
  const left = (remaining) => usageRows({ schema: 'openusage.limits.v2', providers: { claude: { resources: { session: { remaining, limit: 100 } } } } })[0].session.left;
  assert.deepEqual([-1, 0, 0.4, 1.4, 10].map(left), [0, 0, 1, 1, 10]);
});

test('usage rows: an unknown OpenUsage format is refused', () => {
  assert.throws(() => usageRows({ ...fixture, schema: 'openusage.limits.v3' }), /unknown OpenUsage format/);
  assert.throws(() => usageRows({ providers: fixture.providers }));
});

test('memory used from vm_stat', () => {
  const vm = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                5000.
Pages wired down:                         200000.
Pages purgeable:                           10000.
Anonymous pages:                          400000.
Pages stored in compressor:               900000.
Pages occupied by compressor:             150000.`;
  assert.equal(memoryUsed(vm), 740000 * 16384);
  assert.throws(() => memoryUsed('nope'));
});

test('network counts each en interface once', () => {
  const out = `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll
lo0        16384 <Link#1>                        100     0       9999      100     0       9999     0
en0        1500  <Link#12>   aa:bb:cc:dd:ee:ff  1000     0     500000      800     0     200000     0
en0        1500  192.168.0     192.168.0.5       1000     -     500000      800     -     200000     -
en5        1500  <Link#9>    aa:bb:cc:dd:ee:00     0     0          7        0     0          3     0`;
  assert.deepEqual(networkBytes(out), { in: 500007, out: 200003 });
});

test('weather view', () => {
  const v = weatherView({
    current: { temperature_2m: -0.4, weather_code: 0, is_day: 0 },
    daily: { weather_code: [73, 80], temperature_2m_max: [2.2, -7], temperature_2m_min: [-8, -14] },
  });
  assert.deepEqual([v.now.icon, v.today, v.tomorrow.icon], ['moon', { icon: 'snow', max: 2, min: -8 }, 'rain']);
});

test('KMA weather', () => {
  const now = Date.parse('2026-12-31T18:20:00+09:00');
  const f = (fcstDate, fcstTime, category, fcstValue) => ({ fcstDate, fcstTime, category, fcstValue });
  const input = {
    observed: [{ category: 'T1H', obsrValue: '-0.4' }, { category: 'PTY', obsrValue: '0' }],
    soon: [f('20261231', '1800', 'SKY', '1'), f('20261231', '1800', 'LGT', '0'), f('20261231', '1900', 'SKY', '4')],
    early: [f('20261231', '0600', 'TMN', '-8.0'), f('20261231', '1500', 'TMX', '2.2'), f('20261231', '1200', 'SKY', '4'), f('20261231', '1200', 'PTY', '3')],
    latest: [f('20270101', '0600', 'TMN', '-14.0'), f('20270101', '1500', 'TMX', '-7.0'), f('20270101', '1200', 'SKY', '3'), f('20270101', '1200', 'PTY', '0')],
  };
  assert.deepEqual(kmaView(input, place, now), {
    now: { icon: 'moon', temp: -0 }, today: { icon: 'snow', max: 2, min: -8 }, tomorrow: { icon: 'partly', max: -7, min: -14 },
  });
  assert.throws(() => kmaView({ ...input, observed: [{ category: 'T1H', obsrValue: '-998.9' }] }, place, now));
  assert.throws(() => kmaView({ ...input, early: [] }, place, now));
  assert.throws(() => kmaItems({ response: { header: { resultCode: '03', resultMsg: 'NO_DATA' } } }));
});

test('night', () => {
  const night = (t) => isNight(Date.parse(`${t}:00+09:00`), place);
  assert.deepEqual(['2026-12-31T07:20', '2026-12-31T08:10', '2026-12-31T17:00', '2026-12-31T17:50'].map(night), [true, false, false, true]);
  assert.deepEqual(['2027-06-21T04:50', '2027-06-21T05:40', '2027-06-21T19:30', '2027-06-21T20:20'].map(night), [true, false, false, true]);
});

test('scene follows the sun', () => {
  const at = (t) => scene(Date.parse(`${t}:00+09:00`), place);
  assert.deepEqual(['06:30', '07:30', '12:58', '17:00', '18:30'].map((t) => at(`2027-01-01T${t}`)), ['night', 'dawn', 'day', 'dusk', 'night']);
  assert.deepEqual(['04:00', '05:00', '18:00', '19:30', '21:00'].map((t) => at(`2027-06-21T${t}`)), ['night', 'dawn', 'day', 'dusk', 'night']);
});

test('fine dust: mean of fresh chosen stations, 미세미세 grades', () => {
  const now = Date.parse('2027-01-01T00:20:00+09:00');
  const at = '2026-12-31 24:00';
  const items = [
    { stationName: '가동', dataTime: at, pm10Value: '80', pm25Value: '36' },
    { stationName: '나동', dataTime: at, pm10Value: '-', pm25Value: '-' },
    { stationName: '다동', dataTime: '2026-12-31 12:00', pm10Value: '500', pm25Value: '500' },
    { stationName: '라동', dataTime: at, pm10Value: '500', pm25Value: '500' },
  ];
  const stations = ['가동', '나동', '다동'];
  const wrap = (i, resultCode = '00') => ({ response: { header: { resultCode }, body: { items: i } } });
  assert.deepEqual(dustView(wrap(items), stations, now), { pm10: { value: 80, grade: '상당히 나쁨' }, pm25: { value: 36, grade: '나쁨' } });
  const one = (pm10Value, pm25Value) => {
    const v = dustView(wrap([{ stationName: '나동', dataTime: at, pm10Value, pm25Value }]), stations, now);
    return [v.pm10.grade, v.pm25.grade];
  };
  assert.deepEqual([one('15', '8'), one('16', '9'), one('150', '75'), one('151', '76')],
    [['최고', '최고'], ['좋음', '좋음'], ['매우 나쁨', '매우 나쁨'], ['최악', '최악']]);
  assert.deepEqual(dustView(wrap([]), stations, now), { pm10: null, pm25: null });
  assert.throws(() => dustView(wrap([], '30'), stations, now));
});

test('only local addresses', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:192.168.0.9', '10.0.0.2', '172.20.1.1', 'fe80::1%en0']) assert.ok(isLocal(ip), ip);
  for (const ip of ['8.8.8.8', '::ffff:172.32.0.1', '2001:db8::1', undefined]) assert.ok(!isLocal(ip), ip);
});
