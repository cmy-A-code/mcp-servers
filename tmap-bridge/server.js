#!/usr/bin/env node
// 腾讯地图直连桥（tmap-bridge）v1.0
// 背景：官方腾讯地图 MCP（mcp.map.qq.com）的 geocoder / reverseGeocoder / directionDriving
// 于 2026-10-01 实测全部返回空（key 经直调 apis.map.qq.com 验证完全正常）→ 本桥直连腾讯 WebService API 补齐能力。
// 工具: tmap_geocode / tmap_reverse_geocode / tmap_direction / tmap_distance
'use strict';
const fs = require('fs');
const path = require('path');

const VERSION = '1.0.0';
function logErr(...a) { try { console.error('[tmap-bridge]', ...a); } catch (e) {} }

// key 从 install-mcp.js 提取（单一来源）
let KEY = '';
try {
  const t = fs.readFileSync(path.join(__dirname, '..', 'install-mcp.js'), 'utf8');
  const m = t.match(/mcp\.map\.qq\.com\/mcp\?key=([A-Za-z0-9\-]+)/);
  if (m) KEY = m[1];
} catch (e) { logErr('key read fail:', e.message); }
if (!KEY) logErr('腾讯地图 key 未找到（检查 install-mcp.js）');

const BASE = 'https://apis.map.qq.com/ws';

function parseLatLon(s) {
  const m = String(s).trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

async function tmapFetch(pathname, params, timeoutMs = 15000) {
  if (!KEY) throw new Error('腾讯地图 key 未配置（检查 install-mcp.js）');
  const qs = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  const url = `${BASE}${pathname}?${qs}&key=${KEY}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const data = await res.json();
    if (data.status !== 0) throw new Error(`腾讯接口错误 ${data.status}: ${data.message}`);
    return data.result;
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('腾讯地图请求超时');
    throw e;
  } finally { clearTimeout(t); }
}

// ---------- 工具实现 ----------

async function toolGeocode(args) {
  const address = String(args.address || '').trim();
  if (!address) throw new Error('请提供 address（地址或地点名）');
  const r = await tmapFetch('/geocoder/v1/', { address, region: args.city ? String(args.city) : '' });
  const ac = r.address_components || {};
  let out = `「${r.title}」\n`;
  out += `坐标（GCJ-02，纬度,经度）: ${r.location.lat}, ${r.location.lng}\n`;
  out += `地址: ${[ac.province, ac.city, ac.district, ac.street, ac.street_number].filter(Boolean).join('') || '（无）'}\n`;
  if (r.similarity !== undefined) out += `相似度: ${r.similarity}；可信度: ${r.reliability !== undefined ? r.reliability : '—'}（>=7 较稳）\n`;
  return out;
}

async function toolReverse(args) {
  const lat = parseFloat(args.lat), lng = parseFloat(args.lng);
  if (isNaN(lat) || isNaN(lng)) throw new Error('请提供 lat / lng（数字）');
  const r = await tmapFetch('/geocoder/v1/', { location: `${lat},${lng}`, get_poi: 1 });
  const c = r.address_component || {};
  let out = `地址: ${r.address}\n`;
  out += `行政区: ${[c.nation, c.province, c.city, c.district].filter(Boolean).join(' ')}\n`;
  const pois = (r.pois || []).slice(0, 3).map(p => `${p.title}${p._distance !== undefined ? '（约' + p._distance + '米）' : ''}`);
  if (pois.length) out += `最近地标: ${pois.join('；')}\n`;
  return out;
}

async function toolDirection(args) {
  const mode = (args.mode && ['driving', 'walking', 'bicycling'].includes(args.mode)) ? args.mode : 'driving';
  const from = parseLatLon(args.from), to = parseLatLon(args.to);
  if (!from || !to) throw new Error('from / to 需要「纬度,经度」格式（先用 tmap_geocode 取坐标）');
  const modeText = { driving: '驾车', walking: '步行', bicycling: '骑行' }[mode];
  const r = await tmapFetch(`/direction/v1/${mode}/`, { from: `${from.lat},${from.lon}`, to: `${to.lat},${to.lon}` });
  const route = (r.routes || [])[0];
  if (!route) throw new Error('无路线信息');
  let out = `腾讯·${modeText}路线：距离 ${route.distance >= 1000 ? (route.distance / 1000).toFixed(1) + ' 公里' : route.distance + ' 米'}`;
  if (route.duration) out += `，预计 ${Math.round(route.duration / 60)} 分钟`;
  if (route.traffic_light_count !== undefined) out += `，红绿灯 ${route.traffic_light_count} 个`;
  if (route.toll) out += `，过路费 ${route.toll} 元`;
  out += '\n';
  const steps = (route.steps || []);
  const head = steps.slice(0, 10);
  if (head.length) {
    out += '主要步骤:\n';
    head.forEach((s, i) => {
      const d = s.distance >= 1000 ? (s.distance / 1000).toFixed(1) + 'km' : (s.distance || 0) + 'm';
      out += `${i + 1}. ${s.instruction || ''}（${d}）\n`;
    });
    if (steps.length > 10) out += `…共 ${steps.length} 步（已截断）\n`;
  }
  return out;
}

async function toolDistance(args) {
  const mode = (args.mode === 'walking') ? 'walking' : 'driving';
  const froms = String(args.from || '').split(';').map(s => s.trim()).filter(Boolean);
  const tos = String(args.to || '').split(';').map(s => s.trim()).filter(Boolean);
  if (!froms.length || !tos.length) throw new Error('from / to 需要「纬度,经度」（多个用分号分隔）');
  const validate = arr => arr.map(s => { const ll = parseLatLon(s); if (!ll) throw new Error('坐标格式错误: ' + s); return `${ll.lat},${ll.lon}`; });
  const r = await tmapFetch('/distance/v1/matrix/', { mode, from: validate(froms).join(';'), to: validate(tos).join(';') });
  let out = `腾讯·距离矩阵（${mode === 'walking' ? '步行' : '驾车'}）\n`;
  (r.rows || []).forEach((row, i) => {
    (row.elements || []).forEach((el, j) => {
      out += `${i + 1} → ${j + 1}: ${el.distance >= 1000 ? (el.distance / 1000).toFixed(1) + ' km' : el.distance + ' m'}${el.duration ? '，约 ' + Math.round(el.duration / 60) + ' 分钟' : ''}\n`;
    });
  });
  return out;
}

// ---------- MCP 协议层 ----------

const TOOLS = [
  {
    name: 'tmap_geocode',
    description: '腾讯地图·地址解析：地址/地点名 → 坐标（GCJ-02）。用于对官方腾讯 MCP 的补充/交叉源（后者 geocoder 工具当前故障）。可与高德/百度坐标对拍。',
    inputSchema: {
      type: 'object',
      properties: {
        address: { type: 'string', description: '地址或地点名（如「深圳市深圳北站」）' },
        city: { type: 'string', description: '限定城市（可选，如「深圳市」）' }
      },
      required: ['address']
    }
  },
  {
    name: 'tmap_reverse_geocode',
    description: '腾讯地图·逆地址解析：坐标（GCJ-02）→ 地址与最近地标。',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: '纬度' },
        lng: { type: 'number', description: '经度' }
      },
      required: ['lat', 'lng']
    }
  },
  {
    name: 'tmap_direction',
    description: '腾讯地图·路线规划（驾车/步行/骑行）：返回距离、预计时间、红绿灯数、过路费与前 10 步指引。from/to 用「纬度,经度」。',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '起点「纬度,经度」' },
        to: { type: 'string', description: '终点「纬度,经度」' },
        mode: { type: 'string', description: 'driving（默认）/ walking / bicycling' }
      },
      required: ['from', 'to']
    }
  },
  {
    name: 'tmap_distance',
    description: '腾讯地图·距离矩阵：多点到多点的驾车/步行距离与用时（from/to 支持分号分隔多点，「纬度,经度」）。',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '起点坐标，多个用分号分隔' },
        to: { type: 'string', description: '终点坐标，多个用分号分隔' },
        mode: { type: 'string', description: 'driving（默认）/ walking' }
      },
      required: ['from', 'to']
    }
  }
];

const HANDLERS = { tmap_geocode: toolGeocode, tmap_reverse_geocode: toolReverse, tmap_direction: toolDirection, tmap_distance: toolDistance };

function send(obj) {
  try { process.stdout.write(JSON.stringify(obj) + '\n'); } catch (e) { logErr('write error', e); }
}

async function handleMessage(msg) {
  const { id, method, params } = msg || {};
  if (method === 'initialize') {
    const requested = params && params.protocolVersion;
    send({
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: requested || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'tmap-bridge', version: VERSION }
      }
    });
    return;
  }
  if (!method || method.startsWith('notifications/')) return;
  if (method === 'ping') { send({ jsonrpc: '2.0', id, result: {} }); return; }
  if (method === 'logging/setLevel') { send({ jsonrpc: '2.0', id, result: {} }); return; }
  if (method === 'tools/list') { send({ jsonrpc: '2.0', id, result: { tools: TOOLS } }); return; }
  if (method === 'tools/call') {
    const name = params && params.name;
    const args = (params && params.arguments) || {};
    const fn = HANDLERS[name];
    if (!fn) {
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '未知工具: ' + name }], isError: true } });
      return;
    }
    try {
      const text = await fn(args);
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: String(text) }] } });
    } catch (e) {
      logErr('tool error', name, e && e.message);
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: '出错了: ' + (e && e.message ? e.message : e) }], isError: true } });
    }
    return;
  }
  if (id !== undefined) {
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + method } });
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch (e) { logErr('bad json line'); continue; }
    Promise.resolve(handleMessage(msg)).catch(e => logErr('handler crash', e && e.message));
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('uncaughtException', e => logErr('uncaught', e && e.message));
