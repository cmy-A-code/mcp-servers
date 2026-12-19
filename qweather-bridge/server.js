#!/usr/bin/env node
// 和风天气直连桥（qweather-bridge）v1.1
// 2026-10-02：控制台项目「Chatbox」专属 API Host + API KEY（X-QW-Api-Key 认证）。
// v1.1：适配新版 API —— 空气质量 /airquality/v1/current/{lat}/{lon}、预警 /weatheralert/v1/current/{lat}/{lon}（v7 旧端点已弃用）；
//       minutely 需「经度,纬度」；统一 resolve() 支持 城市名/ID/「经度,纬度」输入。
'use strict';
const fs = require('fs');
const path = require('path');

const VERSION = '1.1.0';
function logErr(...a) { try { console.error('[qweather-bridge]', ...a); } catch (e) {} }

let CRED = { host: '', key: '' };
try {
  CRED = JSON.parse(fs.readFileSync(path.join(__dirname, 'credentials.json'), 'utf8'));
} catch (e) { logErr('读取凭据失败:', e.message); }

async function qw(pathname, params = {}) {
  if (!CRED.host || !CRED.key) throw new Error('和风凭据未配置（qweather-bridge/credentials.json）');
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const url = `https://${CRED.host}${pathname}${qs ? '?' + qs : ''}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: { 'X-QW-Api-Key': CRED.key }, signal: ctrl.signal });
    const d = await r.json();
    if (d.code && d.code !== '200') throw new Error(`和风接口错误 ${d.code}`);
    return d;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('和风请求超时');
    throw e;
  } finally { clearTimeout(t); }
}

// 统一解析：城市名 / LocationID / 「经度,纬度」-> { loc, lon, lat, name?, adm? }
async function resolve(loc) {
  const s = String(loc || '').trim();
  if (!s) throw new Error('请提供 location（城市名 / LocationID / 「经度,纬度」）');
  const m = s.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
  if (m) return { loc: s, lon: m[1], lat: m[2] };
  const g = await qw('/geo/v2/city/lookup', { location: s });
  const c = g.location && g.location[0];
  if (!c) throw new Error('无法解析地点: ' + s);
  return { loc: c.id, lon: c.lon, lat: c.lat, name: c.name, adm: [c.adm1, c.adm2].filter(Boolean).join(' ') };
}
function title(r0, fallback) { return r0.name ? `${r0.name}${r0.adm ? '（' + r0.adm + '）' : ''}` : String(fallback); }

// ================= 工具实现 =================

async function toolNow({ location }) {
  const r0 = await resolve(location);
  const d = await qw('/v7/weather/now', { location: r0.loc });
  const n = d.now;
  return `${title(r0, location)} 实时天气（${n.obsTime}）：\n` +
    `${n.text} · ${n.temp}℃（体感 ${n.feelsLike}℃）\n` +
    `风：${n.windDir} ${n.windScale}级（${n.windSpeed}km/h）· 湿度 ${n.humidity}% · 气压 ${n.pressure}hPa · 降水 ${n.precip}mm\n` +
    (n.vis ? `能见度 ${n.vis}km · 云量 ${n.cloud}%\n` : '');
}

async function toolDaily({ location, days }) {
  const r0 = await resolve(location);
  const d = Number(days) || 3;
  const allow = [3, 7, 10, 15, 30];
  const dd = allow.includes(d) ? d : 3;
  const r = await qw(`/v7/weather/${dd}d`, { location: r0.loc });
  const lines = r.daily.map(x =>
    `${x.fxDate}：${x.textDay}${x.textDay !== x.textNight ? '转' + x.textNight : ''} · ${x.tempMin}~${x.tempMax}℃` +
    ` · 白天${x.windDirDay}${x.windScaleDay}级 · 降水量${x.precip}mm · 湿度${x.humidity}%`
  );
  return `${title(r0, location)} 未来 ${dd} 天预报：\n` + lines.join('\n');
}

async function toolHourly({ location, hours }) {
  const r0 = await resolve(location);
  const r = await qw('/v7/weather/24h', { location: r0.loc });
  const n = Number(hours) || 12;
  const lines = r.hourly.slice(0, n).map(x =>
    `${x.fxTime.slice(5, 16)} ${x.text} ${x.temp}℃ ${x.windDir}${x.windScale}级${x.pop && x.pop !== '0' ? ' 降水概率' + x.pop + '%' : ''}`
  );
  return `${title(r0, location)} 未来 ${n} 小时（逐小时）：\n` + lines.join('\n');
}

async function toolMinutely({ location }) {
  const r0 = await resolve(location);
  const r = await qw('/v7/minutely/5m', { location: `${r0.lon},${r0.lat}` });
  const s = r.summary || '';
  if (!s || /无降水/.test(s)) return `${title(r0, location)} 分钟级降水：${s || '未来两小时无降水'}`;
  const lines = (r.minutely || []).slice(0, 12).map(x => `${x.fxTime.slice(11, 16)} 降水 ${x.precip}mm`);
  return `${title(r0, location)} 分钟级降水：${s}\n（前 12 个 5 分钟段）\n` + lines.join('\n');
}

async function toolWarning({ location }) {
  const r0 = await resolve(location);
  const d = await qw(`/weatheralert/v1/current/${r0.lat}/${r0.lon}`);
  const alerts = d.alerts || [];
  if (!alerts.length) return `${title(r0, location)} 当前无气象预警。`;
  return `${title(r0, location)} 气象预警 ${alerts.length} 条：\n` + alerts.map(a => {
    const nm = (a.eventType && a.eventType.name) || '';
    return `【${a.headline || nm}】${a.senderName || ''} · ${a.issuedTime} 发布 · 有效至 ${a.expireTime || '-'}\n${(a.description || '').slice(0, 260)}`;
  }).join('\n---\n');
}

async function toolAir({ location }) {
  const r0 = await resolve(location);
  const d = await qw(`/airquality/v1/current/${r0.lat}/${r0.lon}`);
  const idx = (d.indexes || []).find(x => x.code === 'cn-mee') || (d.indexes || [])[0] || {};
  const getP = code => { const p = (d.pollutants || []).find(x => x.code === code); return p && p.concentration ? p.concentration.value : '-'; };
  let out = `${title(r0, location)} 空气质量：AQI ${idx.aqiDisplay ?? idx.aqi ?? '-'} · ${idx.category || ''}\n`;
  out += `PM2.5 ${getP('pm2p5')} · PM10 ${getP('pm10')} · NO2 ${getP('no2')} · SO2 ${getP('so2')} · CO ${getP('co')} · O3 ${getP('o3')}（μg/m³）\n`;
  if (idx.health && idx.health.advice && idx.health.advice.generalPopulation) out += `建议：${idx.health.advice.generalPopulation}`;
  return out;
}

async function toolIndices({ location, type }) {
  const r0 = await resolve(location);
  const r = await qw('/v7/indices/1d', { location: r0.loc, type: type || 0 });
  return `${title(r0, location)} 生活指数（${r.daily && r.daily[0] ? r.daily[0].date : ''}）：\n` + (r.daily || []).map(x =>
    `【${x.name}】${x.category}：${(x.text || '').slice(0, 80)}`
  ).join('\n');
}

async function toolGeo({ location, adm }) {
  const r = await qw('/geo/v2/city/lookup', { location, adm });
  if (!r.location || !r.location.length) return '未找到匹配地点。';
  return '地点匹配（前 10）：\n' + r.location.slice(0, 10).map(x =>
    `${x.name}（${x.adm1}${x.adm2 && x.adm2 !== x.name ? ' ' + x.adm2 : ''}）· ID ${x.id} · ${x.lat},${x.lon}`
  ).join('\n');
}

// ================= 工具定义 =================

const LOC_DESC = '地点：中文城市名（如「深圳」「香港」）、LocationID 或「经度,纬度」';
const TOOLS = [
  { name: 'qw_now', description: '和风天气·实时天气（温度/体感/现象/风/湿度/气压/降水）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC } }, required: ['location'] } },
  { name: 'qw_daily', description: '和风天气·多天预报（3/7/10/15/30 天，默认 3）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC }, days: { type: 'number', description: '天数：3/7/10/15/30，默认 3' } }, required: ['location'] } },
  { name: 'qw_hourly', description: '和风天气·逐小时预报（未来 24 小时，默认展示 12 条）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC }, hours: { type: 'number', description: '条数（1-24），默认 12' } }, required: ['location'] } },
  { name: 'qw_minutely', description: '和风天气·分钟级降水（未来两小时，中国区域）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC } }, required: ['location'] } },
  { name: 'qw_warning', description: '和风天气·气象灾害预警（国家预警中心数据）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC } }, required: ['location'] } },
  { name: 'qw_air', description: '和风天气·实时空气质量（AQI/污染物/健康建议）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC } }, required: ['location'] } },
  { name: 'qw_indices', description: '和风天气·生活指数（穿衣/紫外线/洗车/运动等）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: LOC_DESC }, type: { type: 'number', description: '指数类型编号，0=全部（默认）' } }, required: ['location'] } },
  { name: 'qw_geo', description: '和风天气·城市搜索（名称→LocationID/坐标）', inputSchema: { type: 'object', properties: { location: { type: 'string', description: '城市/区县关键字' }, adm: { type: 'string', description: '上级行政区（可选）' } }, required: ['location'] } }
];

const HANDLERS = {
  qw_now: toolNow, qw_daily: toolDaily, qw_hourly: toolHourly, qw_minutely: toolMinutely,
  qw_warning: toolWarning, qw_air: toolAir, qw_indices: toolIndices, qw_geo: toolGeo
};

// ================= stdio MCP 协议 =================

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (line) handle(line);
  }
});
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

async function handle(line) {
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  const { id, method, params } = msg;
  if (method === 'initialize') {
    return send({ jsonrpc: '2.0', id, result: { protocolVersion: (params && params.protocolVersion) || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'qweather-bridge', version: VERSION } } });
  }
  if (method === 'notifications/initialized') return;
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    const h = HANDLERS[name];
    try {
      if (!h) throw new Error('未知工具: ' + name);
      const text = await h(args);
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
    } catch (e) {
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '错误: ' + (e.message || e) }], isError: true } });
    }
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, result: {} });
}

logErr('started v' + VERSION);
