#!/usr/bin/env node
// 全球地图 MCP 服务器 v1.4（OpenStreetMap 数据，无需注册和 API Key）
// 工具: geocode / reverse_geocode / route / search_nearby
// v1.4: 附近搜索改用 Photon 类别索引（快稳），Overpass 仅作兜底；简繁兼容；地区偏好
'use strict';

const VERSION = '1.5.0';
const UA = 'chatbox-osm-mcp/1.5.0 (personal use)';
const PHOTON = 'https://photon.komoot.io';
const VALHALLA = 'https://valhalla1.openstreetmap.de';
const OVERPASS = 'https://overpass-api.de/api/interpreter';
const OVERPASS_FALLBACK = 'https://overpass.kumi.systems/api/interpreter';

function logErr(...a) { try { console.error('[osm-mcp]', ...a); } catch (e) {} }

async function fetchJSON(url, opts = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, headers: { 'User-Agent': UA, ...(opts.headers || {}) }, signal: ctrl.signal });
    if (!res.ok) throw new Error('网络请求失败 HTTP ' + res.status);
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('网络请求超时（服务暂时不可用或网络不通）');
    throw e;
  } finally { clearTimeout(t); }
}

async function overpassQuery(q, timeoutMs = 12000) {
  try {
    return await fetchJSON(`${OVERPASS}?data=${encodeURIComponent(q)}`, {}, timeoutMs);
  } catch (e) {
    logErr('overpass primary failed, trying fallback', e.message);
    return await fetchJSON(`${OVERPASS_FALLBACK}?data=${encodeURIComponent(q)}`, {}, timeoutMs);
  }
}

function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371000, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1), dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function uniqParts(arr) { return arr.filter((v, i) => v && v !== arr[i - 1]); }
function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 简体→繁体常用字（适配香港/台湾 OSM 名称）
const S2T = { '厅': '廳', '馆': '館', '楼': '樓', '园': '園', '湾': '灣', '岛': '島', '铁': '鐵', '车': '車', '马': '馬', '门': '門', '龙': '龍', '凤': '鳳', '场': '場', '广': '廣', '记': '記', '兴': '興', '发': '發', '观': '觀', '乐': '樂', '庙': '廟', '点': '點', '戏': '戲', '铺': '鋪', '环': '環', '团': '團', '购': '購', '厦': '廈', '线': '線', '桥': '橋', '头': '頭', '号': '號', '学': '學', '书': '書', '报': '報', '纸': '紙', '经': '經', '济': '濟', '贸': '貿', '银': '銀', '饭': '飯', '饮': '飲', '厨': '廚', '卖': '賣', '买': '買', '东': '東', '华': '華', '维': '維', '亚': '亞', '国': '國', '际': '際', '机': '機', '邮': '郵', '电': '電', '话': '話', '区': '區', '浅': '淺', '铜': '銅', '锣': '鑼', '兰': '蘭', '汉': '漢', '顶': '頂', '钟': '鐘', '狮': '獅', '屿': '嶼', '坛': '壇', '荃': '荃', '侨': '僑', '丽': '麗', '岩': '巖', '坝': '壩', '为': '為', '围': '圍', '升': '昇', '万': '萬', '义': '義', '乡': '鄉' };
function toTraditional(s) { return String(s).split('').map(ch => S2T[ch] || ch).join(''); }

// 常见类别词 → 英文类别（用于 Photon 类别索引搜索）
const CATEGORY_MAP = {
  '餐厅': ['restaurant', 'fast_food'], '食肆': ['restaurant', 'fast_food'], '美食': ['restaurant', 'fast_food'], '小吃': ['fast_food'], '快餐': ['fast_food'],
  '咖啡': ['cafe'], '咖啡馆': ['cafe'], '奶茶': ['cafe'],
  '酒吧': ['bar', 'pub', 'biergarten'], '酒馆': ['bar', 'pub'],
  '酒店': ['hotel'], '宾馆': ['hotel'], '旅馆': ['hotel', 'guest_house', 'hostel'], '民宿': ['guest_house', 'hostel'],
  '超市': ['supermarket'], '便利店': ['convenience'], '商场': ['mall', 'department_store'], '市场': ['marketplace'],
  '药店': ['pharmacy'], '银行': ['bank'], 'atm': ['atm'],
  '公园': ['park'], '景点': ['attraction', 'viewpoint'], '博物馆': ['museum'], '美术馆': ['gallery'], '图书馆': ['library'], '剧院': ['theatre'], '电影院': ['cinema'],
  '医院': ['hospital', 'clinic'], '学校': ['school'], '大学': ['university', 'college'],
  '地铁站': ['station', 'halt', 'subway_entrance', 'train_station'], '火车站': ['station', 'halt', 'train_station'], '车站': ['station', 'halt', 'bus_stop', 'bus_station', 'subway_entrance'], '巴士站': ['bus_stop', 'bus_station'], '公交站': ['bus_stop', 'bus_station'],
  '卫生间': ['toilets'], '厕所': ['toilets'], '停车场': ['parking'], '加油站': ['fuel'], '充电站': ['charging_station'],
  '邮局': ['post_office'], '警察局': ['police'], '泳池': ['swimming_pool'], '游泳池': ['swimming_pool'],
  '海滩': ['beach'], '码头': ['ferry_terminal'], '渡轮': ['ferry_terminal'], '教堂': ['place_of_worship'], '寺庙': ['place_of_worship']
};

const regionCache = new Map();
async function resolveRegionBias(region) {
  if (!region) return null;
  const key = String(region).trim();
  if (!key) return null;
  if (regionCache.has(key)) return regionCache.get(key);
  let bias = null;
  try {
    const rd = await fetchJSON(`${PHOTON}/api/?q=${encodeURIComponent(key)}&limit=1`);
    const rf = (rd.features || [])[0];
    if (rf) { const [rlon, rlat] = rf.geometry.coordinates; bias = { lat: rlat, lon: rlon }; }
  } catch (e) { logErr('region resolve failed', key, e.message); }
  regionCache.set(key, bias);
  return bias;
}

function parseLatLon(s) {
  const m = String(s).trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

async function queryPhoton(q, bias, limit = 8, zoom = 12) {
  let url = `${PHOTON}/api/?q=${encodeURIComponent(q)}&limit=${limit}`;
  if (bias) url += `&lat=${bias.lat}&lon=${bias.lon}&zoom=${zoom}`;
  const data = await fetchJSON(url);
  return data.features || [];
}

function minDistToBias(feats, bias) {
  if (!feats.length || !bias) return Infinity;
  return Math.min(...feats.map(f => haversine(bias.lat, bias.lon, f.geometry.coordinates[1], f.geometry.coordinates[0])));
}

// Overpass 本地名称检索（region 附近，快速失败）
async function searchOverpassLocal(nameVariants, bias, radiusM = 30000, limit = 5) {
  const nameRe = nameVariants.map(escapeRegex).join('|');
  const q = `[out:json][timeout:8];(node(around:${radiusM},${bias.lat},${bias.lon})[name~"${nameRe}",i];way(around:${radiusM},${bias.lat},${bias.lon})[name~"${nameRe}",i];);out center ${limit};`;
  const d = await overpassQuery(q, 9000);
  return (d.elements || []).map(e => {
    const elat = e.lat != null ? e.lat : (e.center && e.center.lat);
    const elon = e.lon != null ? e.lon : (e.center && e.center.lon);
    if (elat == null) return null;
    const tags = e.tags || {};
    return {
      name: tags.name || tags['name:zh'] || tags['name:en'] || '?',
      lat: elat, lon: elon,
      kind: tags.tourism || tags.amenity || tags.leisure || tags.natural || tags.place || tags.railway || tags.historic || ''
    };
  }).filter(Boolean);
}

// 统一地点搜索：原词 → 繁体 → 截断尾字（Photon）→ 本地Overpass（限30km最后一次）
async function searchPlace(query, region, limit = 8) {
  const bias = region ? await resolveRegionBias(region) : null;
  let best = null; // { feats, dist, used }
  const tryQuery = async (v) => {
    if (!v || v.length < 1) return;
    const feats = await queryPhoton(v, bias, limit);
    if (!feats.length) return;
    const dist = bias ? minDistToBias(feats, bias) : 0;
    if (!best || dist < best.dist) best = { feats, dist, used: v };
  };

  for (const v of [...new Set([query, toTraditional(query)])]) {
    await tryQuery(v);
    if (best && best.dist <= 20000) break;
    if (!bias) break;
  }
  if (bias && (!best || best.dist > 20000)) {
    for (let cut = 1; cut <= 2; cut++) {
      const stem = query.slice(0, query.length - cut);
      if (stem.length < 2) break;
      await tryQuery(stem);
      const stemT = toTraditional(stem);
      if (stemT !== stem) await tryQuery(stemT);
      if (best && best.dist <= 20000) break;
    }
  }
  if (bias && (!best || best.dist > 20000)) {
    for (const cand of [...new Set([query, toTraditional(query)])]) {
      try {
        const found = await searchOverpassLocal([cand], bias, 30000, 5);
        if (found.length) return { source: 'overpass', items: found, bias, used: cand };
      } catch (e) { logErr('overpass local fallback failed', e.message); }
    }
  }
  return { source: 'photon', feats: (best && best.feats) || [], bias, used: (best && best.used) || query };
}

// ---------- 工具实现 ----------

async function toolGeocode(args) {
  const q = String(args.query || '').trim();
  if (!q) throw new Error('请输入要搜索的地点名称（query）');
  const limit = Math.min(Math.max(parseInt(args.limit, 10) || 8, 1), 12);
  const regionLabel = String(args.region || '').trim();
  const r = await searchPlace(q, regionLabel, limit);

  if (r.source === 'overpass') {
    const lines = r.items.map((it, i) => {
      const dkm = haversine(r.bias.lat, r.bias.lon, it.lat, it.lon) / 1000;
      return `${i + 1}. ${it.name}${it.kind ? '（' + it.kind + '）' : ''}（距「${regionLabel}」中心约 ${dkm.toFixed(1)} 公里）\n   坐标: ${it.lat.toFixed(5)}, ${it.lon.toFixed(5)}`;
    });
    return `在「${regionLabel}」附近本地检索到 ${r.items.length} 个与「${q}」相关的地点（OpenStreetMap）：\n` + lines.join('\n');
  }

  const feats = r.feats;
  if (!feats.length) return `没有找到与「${q}」匹配的地点。可以试试别名、繁体或英文名（如「維多利亞港」「Victoria Harbour」）。`;

  let nearAll = true;
  const lines = feats.map((f, i) => {
    const p = f.properties || {};
    const [lon, lat] = f.geometry.coordinates;
    const parts = uniqParts([p.name, p.street, p.district, p.city, p.state, p.country]);
    const kind = p.type || p.osm_value || '';
    let distStr = '';
    if (r.bias) {
      const dkm = haversine(r.bias.lat, r.bias.lon, lat, lon) / 1000;
      if (dkm > 300) nearAll = false;
      distStr = dkm < 3 ? '（地区中心附近）' : `（距「${regionLabel}」约 ${dkm < 300 ? dkm.toFixed(1) : Math.round(dkm)} 公里）`;
    }
    return `${i + 1}. ${parts.join('，')}${kind ? '（' + kind + '）' : ''}${distStr}\n   坐标: ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  });

  let note = '';
  if (r.bias && !nearAll) note = `\n⚠ 以上结果可能都在「${regionLabel}」以外——该名称在目标地区可能不存在。试试繁体或英文写法。`;
  return `找到 ${feats.length} 个结果（OpenStreetMap 数据${r.used !== q ? '，已按繁体「' + r.used + '」匹配' : ''}）：\n` + lines.join('\n') + note;
}

async function toolReverse(args) {
  const lat = parseFloat(args.lat), lon = parseFloat(args.lon);
  if (!isFinite(lat) || !isFinite(lon)) throw new Error('需要有效的 lat / lon 参数');
  const data = await fetchJSON(`${PHOTON}/reverse?lat=${lat}&lon=${lon}&limit=1`);
  const f = (data.features || [])[0];
  if (!f) return `坐标 ${lat}, ${lon} 附近没有找到地址信息。`;
  const p = f.properties || {};
  const parts = uniqParts([p.name, p.street, p.locality, p.district, p.city, p.state, p.country, p.postcode]);
  return `地址: ${parts.join('，')}\n坐标: ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

async function resolvePlace(s, label, region) {
  const ll = parseLatLon(s);
  if (ll) return { lat: ll.lat, lon: ll.lon, name: `${ll.lat.toFixed(4)}, ${ll.lon.toFixed(4)}` };
  const q = String(s || '').trim();
  if (!q) throw new Error(`缺少${label}`);
  const r = await searchPlace(q, region, 5);
  if (r.source === 'overpass') {
    const it = r.items[0];
    if (!it) throw new Error(`找不到地点「${q}」（${label}）`);
    return { lat: it.lat, lon: it.lon, name: it.name };
  }
  const f = (r.feats || [])[0];
  if (!f) throw new Error(`找不到地点「${q}」（${label}）${region ? '（地区：' + region + '）' : ''}`);
  const [lon, lat] = f.geometry.coordinates;
  const p = f.properties || {};
  const name = uniqParts([p.name, p.district, p.city]).join('，') || q;
  return { lat, lon, name };
}

async function toolRoute(args) {
  const modeMap = {
    driving: 'auto', auto: 'auto', car: 'auto', 驾车: 'auto',
    walking: 'pedestrian', walk: 'pedestrian', pedestrian: 'pedestrian', 步行: 'pedestrian',
    cycling: 'bicycle', bicycle: 'bicycle', bike: 'bicycle', 骑行: 'bicycle', 自行车: 'bicycle'
  };
  const mode = modeMap[String(args.mode || 'driving').toLowerCase()] || 'auto';
  const region = String(args.region || '').trim();
  const from = await resolvePlace(args.from, '起点', region);
  const to = await resolvePlace(args.to, '终点', region);
  const body = {
    locations: [{ lat: from.lat, lon: from.lon }, { lat: to.lat, lon: to.lon }],
    costing: mode,
    directions_options: { units: 'kilometers', language: 'en-US' }
  };
  const data = await fetchJSON(`${VALHALLA}/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, 30000);
  const trip = data.trip;
  if (!trip || !trip.summary) throw new Error('路线服务没有返回结果，请稍后再试');
  const km = trip.summary.length, mins = Math.round(trip.summary.time / 60);
  const modeName = mode === 'auto' ? '驾车' : (mode === 'pedestrian' ? '步行' : '骑行');
  let out = `${modeName}路线：${from.name} → ${to.name}\n距离约 ${km.toFixed(2)} 公里，预计 ${mins >= 60 ? Math.floor(mins / 60) + ' 小时 ' + (mins % 60) + ' 分钟' : mins + ' 分钟'}\n`;
  const maneuvers = (trip.legs && trip.legs[0] && trip.legs[0].maneuvers) || [];
  if (maneuvers.length) {
    out += '途经指引（节选）：\n';
    out += maneuvers.slice(0, 12).map((m, i) => `${i + 1}. ${m.instruction || ''}（${(m.length || 0).toFixed(2)} km）`).join('\n');
    if (maneuvers.length > 12) out += `\n…共 ${maneuvers.length} 条指引（仅显示前 12 条）`;
  }
  return out;
}

async function toolNearby(args) {
  const lat = parseFloat(args.lat), lon = parseFloat(args.lon);
  if (!isFinite(lat) || !isFinite(lon)) throw new Error('需要有效的 lat / lon 参数（中心点坐标）');
  const kw = String(args.keyword || '').trim();
  const radius = Math.min(Math.max(parseInt(args.radius, 10) || 800, 100), 5000);

  if (!kw) {
    // 无关键词：Overpass 快速扫 amenity（失败则提示补关键词）
    try {
      const q = `[out:json][timeout:8];(node(around:${radius},${lat},${lon})[amenity];way(around:${radius},${lat},${lon})[amenity];);out center 30;`;
      const data = await overpassQuery(q, 12000);
      const els = data.elements || [];
      if (!els.length) return `${lat}, ${lon} 周边 ${radius} 米内没有找到地点。`;
      const items = els.map(e => {
        const elat = e.lat != null ? e.lat : (e.center && e.center.lat);
        const elon = e.lon != null ? e.lon : (e.center && e.center.lon);
        if (elat == null) return null;
        const tags = e.tags || {};
        return { name: tags.name || '(未命名)', cat: tags.amenity || '', dist: haversine(lat, lon, elat, elon), lat: elat, lon: elon };
      }).filter(Boolean).sort((a, b) => a.dist - b.dist).slice(0, 20);
      const lines = items.map((it, i) => `${i + 1}. ${it.name}${it.cat ? '（' + it.cat + '）' : ''} — ${it.dist < 1000 ? Math.round(it.dist) + ' 米' : (it.dist / 1000).toFixed(1) + ' 公里'}\n   坐标: ${it.lat.toFixed(5)}, ${it.lon.toFixed(5)}`);
      return `附近 ${radius} 米内找到 ${items.length} 个地点（OpenStreetMap，按距离排序）：\n` + lines.join('\n');
    } catch (e) {
      return `请提供搜索关键词（如「餐厅」「咖啡」「酒店」「地铁站」「超市」等）。`;
    }
  }

  const cats = CATEGORY_MAP[kw] || CATEGORY_MAP[kw.toLowerCase()];

  if (cats) {
    // 类别检索：Photon 英文类别索引（快且稳）
    let feats = [];
    for (const term of cats.slice(0, 3)) {
      try {
        const part = await queryPhoton(term, { lat, lon }, 20, 16);
        feats = feats.concat(part);
      } catch (e) { logErr('cat search failed', term, e.message); }
    }
    const seen = new Set();
    const items = feats.map(f => {
      const p = f.properties || {};
      const [flon, flat] = f.geometry.coordinates;
      return {
        name: p.name || p['name:zh'] || '(未命名)',
        v: p.osm_value || p.type || '',
        dist: haversine(lat, lon, flat, flon),
        lat: flat, lon: flon
      };
    }).filter(it => {
      if (!cats.includes(it.v) && !cats.some(c => String(it.v).includes(c))) return false;
      const k = it.name + '@' + it.lat.toFixed(4);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).sort((a, b) => a.dist - b.dist);

    let within = items.filter(it => it.dist <= radius);
    let note = '';
    if (within.length < 3 && items.length > 0) { within = items.slice(0, 15); note = '（半径内结果较少，已适当放宽范围）'; }
    const top = within.slice(0, 20);
    if (!top.length) return `附近没有找到「${kw}」相关的地点。可以换个关键词或扩大搜索半径。`;
    const lines = top.map((it, i) => `${i + 1}. ${it.name}${it.v ? '（' + it.v + '）' : ''} — ${it.dist < 1000 ? Math.round(it.dist) + ' 米' : (it.dist / 1000).toFixed(1) + ' 公里'}\n   坐标: ${it.lat.toFixed(5)}, ${it.lon.toFixed(5)}`);
    return `附近找到 ${top.length} 个「${kw}」相关地点${note}（OpenStreetMap，按距离排序）：\n` + lines.join('\n');
  }

  // 具体店名：Photon 名称检索（含繁体变体）
  let feats = [];
  for (const v of [...new Set([kw, toTraditional(kw)])]) {
    try {
      const part = await queryPhoton(v, { lat, lon }, 15, 16);
      feats = feats.concat(part.map(f => ({ f, v })));
      if (feats.length >= 3) break;
    } catch (e) { logErr('name search failed', v, e.message); }
  }
  const seen = new Set();
  const items = feats.map(({ f }) => {
    const p = f.properties || {};
    const [flon, flat] = f.geometry.coordinates;
    return {
      name: p.name || p['name:zh'] || '(未命名)',
      cat: p.osm_value || p.type || '',
      dist: haversine(lat, lon, flat, flon),
      lat: flat, lon: flon
    };
  }).filter(it => {
    const k = it.name + '@' + it.lat.toFixed(4);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  }).sort((a, b) => a.dist - b.dist);

  let within = items.filter(it => it.dist <= radius);
  let note = '';
  if (within.length < 3 && items.length > 0) { within = items.slice(0, 10); note = '（半径内结果较少，已适当放宽范围）'; }
  const top = within.slice(0, 15);
  if (!top.length) return `附近没有找到「${kw}」。可以试试繁体名、别名或扩大半径。`;
  const lines = top.map((it, i) => `${i + 1}. ${it.name}${it.cat ? '（' + it.cat + '）' : ''} — ${it.dist < 1000 ? Math.round(it.dist) + ' 米' : (it.dist / 1000).toFixed(1) + ' 公里'}\n   坐标: ${it.lat.toFixed(5)}, ${it.lon.toFixed(5)}`);
  return `附近找到 ${top.length} 个与「${kw}」相关的地点${note}（OpenStreetMap，按距离排序）：\n` + lines.join('\n');
}

// ---------- 天气（Open-Meteo，免费无 Key） ----------
const WMO_TEXT = {
  0: '晴', 1: '基本晴朗', 2: '少云', 3: '多云', 45: '有雾', 48: '雾凅',
  51: '毛毛雨（轻）', 53: '毛毛雨', 55: '毛毛雨（重）', 56: '冻毛毛雨', 57: '冻毛毛雨（重）',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨（重）',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '阵雨（轻）', 81: '阵雨', 82: '阵雨（强）', 85: '阵雪', 86: '阵雪（强）',
  95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '雷阵雨伴强冰雹'
};
function wmo(code) { return WMO_TEXT[code] || ('天气码' + code); }

async function resolveWeatherLocation(loc) {
  const ll = parseLatLon(loc);
  if (ll) return { lat: ll.lat, lon: ll.lon, name: ll.lat.toFixed(4) + ', ' + ll.lon.toFixed(4) };
  const g = await fetchJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(loc)}&count=1&language=zh&format=json`);
  const it = (g.results || [])[0];
  if (!it) throw new Error(`找不到地点「${loc}」，试试更完整的名称（如「深圳」「Hong Kong」）`);
  const name = [it.name, it.admin1, it.country].filter(Boolean).join('，');
  return { lat: it.latitude, lon: it.longitude, name };
}

async function toolWeather(args) {
  const loc = String(args.location || '').trim();
  if (!loc) throw new Error('请提供地点（城市名或「纬度,经度」）');
  const days = Math.min(Math.max(parseInt(args.days, 10) || 1, 1), 7);
  const { lat, lon, name } = await resolveWeatherLocation(loc);
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset` +
    `&timezone=auto&forecast_days=${days}`;
  const d = await fetchJSON(url);
  const cur = d.current || {};
  const daily = d.daily || {};
  let out = `${name} 天气（Open-Meteo 数据）\n`;
  out += `【当前】${wmo(cur.weather_code)}，气温 ${cur.temperature_2m}°C（体感 ${cur.apparent_temperature}°C），湿度 ${cur.relative_humidity_2m}%，风速 ${cur.wind_speed_10m} km/h，降水 ${cur.precipitation} mm\n`;
  const n = (daily.time || []).length;
  if (n > 0) {
    out += '【预报】\n';
    for (let i = 0; i < n; i++) {
      const t = daily.time[i];
      const label = i === 0 ? '今天' : (i === 1 ? '明天' : t);
      out += `- ${label}（${t}）：${wmo(daily.weather_code[i])}，${daily.temperature_2m_min[i]} ~ ${daily.temperature_2m_max[i]}°C，降水概率 ${daily.precipitation_probability_max[i]}%，总降水 ${daily.precipitation_sum[i]} mm，日出 ${String(daily.sunrise[i] || '').slice(11)} 日落 ${String(daily.sunset[i] || '').slice(11)}\n`;
    }
  }
  return out;
}

// ---------- MCP 协议层 ----------

const TOOLS = [
  {
    name: 'geocode',
    description: '在地图上搜索地点、地址或地标，返回坐标。全球覆盖（OpenStreetMap 数据），支持中文和英文。重名地点（如「维多利亚港」「太平山顶」）请传入 region 参数限定地区；港澳台地区建议用繁体或英文名（如「維多利亞港」「Victoria Harbour」）更精确。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '地点名称或地址' },
        region: { type: 'string', description: '限定地区（如「香港」「上海」），可选；当目标地点可能与其他地区重名时强烈建议传入' },
        limit: { type: 'number', description: '返回结果数量，默认 8，最多 12' }
      },
      required: ['query']
    }
  },
  {
    name: 'reverse_geocode',
    description: '根据经纬度坐标查询对应的地址（反向地理编码）。',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: '纬度' },
        lon: { type: 'number', description: '经度' }
      },
      required: ['lat', 'lon']
    }
  },
  {
    name: 'route',
    description: '规划两个地点之间的路线（驾车/步行/骑行），返回距离、预计时间和途经指引。地名或「纬度,经度」坐标均可；起点或终点是城市内的地点时，建议传入 region（如「香港」）避免解析到其他城市的同名地点。',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'string', description: '起点：地名或「纬度,经度」' },
        to: { type: 'string', description: '终点：地名或「纬度,经度」' },
        mode: { type: 'string', description: '出行方式：driving（驾车，默认）/ walking（步行）/ cycling（骑行）' },
        region: { type: 'string', description: '起点终点的所在地区（如「香港」），可选但推荐' }
      },
      required: ['from', 'to']
    }
  },
  {
    name: 'search_nearby',
    description: '搜索指定坐标附近的地点。关键词支持类别词（餐厅、咖啡、酒店、地铁站、超市、药店、酒吧、公园、博物馆、停车场等——中英文均可）或具体店名（简体繁体均可）。先用 geocode 拿到中心点坐标再搜索。',
    inputSchema: {
      type: 'object',
      properties: {
        lat: { type: 'number', description: '中心点纬度' },
        lon: { type: 'number', description: '中心点经度' },
        keyword: { type: 'string', description: '类别词或店名（如「餐厅」「咖啡」「hotel」）' },
        radius: { type: 'number', description: '搜索半径（米），默认 800，最大 5000' }
      },
      required: ['lat', 'lon']
    }
  },
  {
    name: 'weather',
    description: '查询任意地点的当前天气和未来 1-7 天预报（全球覆盖，Open-Meteo 数据）。location 支持城市名（中英文，如「深圳」「Tokyo」）或坐标。',
    inputSchema: {
      type: 'object',
      properties: {
        location: { type: 'string', description: '城市名或「纬度,经度」' },
        days: { type: 'number', description: '预报天数 1-7，默认 1（今天）' }
      },
      required: ['location']
    }
  }
];

const HANDLERS = { geocode: toolGeocode, reverse_geocode: toolReverse, route: toolRoute, search_nearby: toolNearby, weather: toolWeather };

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
        serverInfo: { name: 'global-map-osm', version: VERSION }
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
    Promise.resolve(handleMessage(msg)).catch(e => logErr('handler crash', e));
  }
});
process.stdin.on('end', () => process.exit(0));
process.on('uncaughtException', e => logErr('uncaught', e));
