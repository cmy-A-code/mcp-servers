#!/usr/bin/env node
// 旅行助手 MCP 服务器 v1.0（货币汇率 / 插头电压 / 紧急电话）—— 全部免费无 Key
'use strict';

const VERSION = '1.0.0';
const UA = 'chatbox-travel-helper/1.0';

function logErr(...a) { try { console.error('[travel]', ...a); } catch (e) {} }

async function fetchJSON(url, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('网络超时，请稍后再试');
    throw e;
  } finally { clearTimeout(t); }
}

// ---------- 货币 ----------
const CURRENCY = {
  '人民币': 'CNY', '元': 'CNY', 'rmb': 'CNY', 'cny': 'CNY',
  '港币': 'HKD', '港元': 'HKD', 'hkd': 'HKD',
  '美元': 'USD', '美金': 'USD', 'usd': 'USD',
  '日元': 'JPY', '日币': 'JPY', 'jpy': 'JPY',
  '欧元': 'EUR', 'eur': 'EUR',
  '英镑': 'GBP', 'gbp': 'GBP',
  '泰铢': 'THB', 'thb': 'THB',
  '韩元': 'KRW', 'krw': 'KRW',
  '新加坡元': 'SGD', '新币': 'SGD', 'sgd': 'SGD',
  '新台币': 'TWD', 'twd': 'TWD',
  '澳元': 'AUD', 'aud': 'AUD', '澳门元': 'MOP', 'mop': 'MOP',
  '马币': 'MYR', '林吉特': 'MYR', 'myr': 'MYR',
  '越南盾': 'VND', 'vnd': 'VND', '印尼盾': 'IDR', 'idr': 'IDR', '印尼卢比': 'IDR',
  '菲律宾比索': 'PHP', 'php': 'PHP', '印度卢比': 'INR', 'inr': 'INR',
  '加元': 'CAD', '加拿大元': 'CAD', 'cad': 'CAD', '瑞士法郎': 'CHF', 'chf': 'CHF',
  '迪拉姆': 'AED', 'aed': 'AED', '里拉': 'TRY', 'try': 'TRY'
};
function toCode(s) {
  const k = String(s || '').trim();
  if (/^[A-Za-z]{3}$/.test(k)) return k.toUpperCase();
  return CURRENCY[k] || CURRENCY[k.toLowerCase()] || null;
}

async function toolCurrency(args) {
  const amount = parseFloat(args.amount);
  if (!isFinite(amount)) throw new Error('请提供金额（amount）');
  const from = toCode(args.from), to = toCode(args.to);
  if (!from) throw new Error('无法识别货币「' + args.from + '」，请用三字母代码（CNY、HKD）或常见名称（人民币、港币）');
  if (!to) throw new Error('无法识别货币「' + args.to + '」');
  if (from === to) return `${amount} ${from} = ${amount} ${to}（同种货币）`;
  const d = await fetchJSON(`https://open.er-api.com/v6/latest/${from}`);
  if (d.result !== 'success' || !d.rates) throw new Error('汇率服务暂时不可用，请稍后再试');
  const rate = d.rates[to];
  if (!rate) throw new Error(`暂无 ${from} → ${to} 的汇率数据`);
  const result = amount * rate;
  const time = d.time_last_update_utc ? '（数据更新于 ' + String(d.time_last_update_utc).slice(0, 16) + ' UTC）' : '';
  return `${amount} ${from} ≈ ${result.toFixed(2)} ${to}\n汇率：1 ${from} = ${rate.toFixed(4)} ${to}${time}`;
}

// ---------- 插头 / 电压 ----------
const PLUGS = {
  '中国内地': 'A/C/I 型 | 220V / 50Hz', '香港': 'G 型（英标三脚）| 220V / 50Hz', '澳门': 'D/G 型 | 220V / 50Hz', '台湾': 'A/B 型（美标两脚）| 110V / 60Hz',
  '日本': 'A/B 型（美标两脚、无地线）| 100V / 50-60Hz', '韩国': 'C/F 型（欧标两脚圆头）| 220V / 60Hz',
  '新加坡': 'G 型（英标三脚）| 230V / 50Hz', '马来西亚': 'G 型 | 240V / 50Hz', '泰国': 'A/B/C/O 型 | 220V / 50Hz',
  '越南': 'A/C/D 型 | 220V / 50Hz', '菲律宾': 'A/B/C 型 | 220V / 60Hz', '印尼': 'C/F 型 | 220V / 50Hz',
  '印度': 'C/D/M 型 | 230V / 50Hz', '阿联酋': 'G 型 | 220V / 50Hz', '土耳其': 'C/F 型 | 230V / 50Hz',
  '英国': 'G 型（英标三脚）| 230V / 50Hz', '法国': 'C/E 型 | 230V / 50Hz', '德国': 'C/F 型 | 230V / 50Hz',
  '意大利': 'C/F/L 型 | 230V / 50Hz', '西班牙': 'C/F 型 | 230V / 50Hz', '瑞士': 'C/J 型 | 230V / 50Hz',
  '美国': 'A/B 型（美标）| 120V / 60Hz', '加拿大': 'A/B 型 | 120V / 60Hz', '墨西哥': 'A/B 型 | 127V / 60Hz',
  '巴西': 'C/N 型 | 127-220V / 60Hz', '澳大利亚': 'I 型（斜三脚）| 230V / 50Hz', '新西兰': 'I 型 | 230V / 50Hz',
  '俄罗斯': 'C/F 型 | 220V / 50Hz', '埃及': 'C/F 型 | 220V / 50Hz', '南非': 'C/M/N 型 | 230V / 50Hz'
};

function toolPlug(args) {
  const q = String(args.country || '').trim();
  if (!q) throw new Error('请提供国家或地区名（如「香港」「日本」）');
  const key = Object.keys(PLUGS).find(k => k === q) || Object.keys(PLUGS).find(k => k.includes(q) || q.includes(k));
  if (!key) return `暂无「${q}」的数据。快速参考：中国内地 A/C/I 220V；香港 G 220V；日本 A/B 100V；美国 A/B 120V；欧洲大陆 C/F 230V；英国 G 230V；澳大利亚 I 230V。`;
  const isUK = /G 型/.test(PLUGS[key]);
  const tip = isUK
    ? '提示：英标（G 型）三脚插座——中国内地插头无法直插，需要转换插头。'
    : (/中国内地/.test(key) ? '' : '提示：中国内地插头（A/C 型扁脚）在该地多数情况可用或仅需简单转换，出发前建议备一个万能转换头。');
  return `${key}：插座 ${PLUGS[key]}${tip ? '\n' + tip : ''}`;
}

// ---------- 紧急电话 ----------
const EMERGENCY = {
  '中国内地': '报警 110 / 火警 119 / 急救 120 / 交通事故 122', '香港': '999（警察、消防、救护统一号码）', '澳门': '999 / 110 / 112',
  '台湾': '110（警察）/ 119（消防急救）', '日本': '110（警察）/ 119（火警急救）', '韩国': '112（警察）/ 119（火警急救）',
  '新加坡': '999（警察）/ 995（消防救护）', '马来西亚': '999 / 112（手机）', '泰国': '191（警察）/ 1669（急救）/ 1155（旅游警察）',
  '越南': '113（警察）/ 115（急救）/ 114（火警）', '菲律宾': '911', '印尼': '110（警察）/ 118（急救）/ 113（火警）',
  '印度': '112（全国统一）/ 100（警察）', '英国': '999 / 112', '法国': '112（欧盟统一）/ 15（急救）/ 17（警察）/ 18（消防）',
  '德国': '112（火警急救）/ 110（警察）', '意大利': '112（欧盟统一）/ 113（警察）/ 118（急救）', '西班牙': '112',
  '瑞士': '112 / 117（警察）/ 144（急救）', '美国': '911', '加拿大': '911', '墨西哥': '911',
  '澳大利亚': '000（警察/消防/急救统一）', '新西兰': '111', '阿联酋': '999（警察）/ 998（急救）',
  '土耳其': '112', '埃及': '122（警察）/ 123（急救）', '南非': '10111（警察）/ 10177（急救）/ 112（手机）', '俄罗斯': '112（统一）/ 102（警察）/ 103（急救）'
};

function toolEmergency(args) {
  const q = String(args.country || '').trim();
  if (!q) {
    return '常用紧急电话速查：\n- 中国内地：110 / 119 / 120\n- 香港、澳门：999\n- 日本：110 / 119\n- 美国、加拿大：911\n- 欧盟多数国家通用：112\n告诉我具体国家或地区，可查详细号码。';
  }
  const key = Object.keys(EMERGENCY).find(k => k === q) || Object.keys(EMERGENCY).find(k => k.includes(q) || q.includes(k));
  if (!key) return `暂无「${q}」的数据。参考：欧盟通用 112；多数国家警察为 1xx 系列；中国外交部全球领保应急热线（24h）：+86-10-12308。`;
  return `${key} 紧急电话：${EMERGENCY[key]}\n补充：中国外交部全球领事保护与服务应急热线（24小时）：+86-10-12308。`;
}

// ---------- 工具表 ----------
const TOOLS = [
  {
    name: 'convert_currency',
    description: '货币汇率换算（全球 160+ 货币、免费实时汇率）。货币可用三字母代码（CNY、HKD、USD）或常见名称（人民币、港币、日元、泰铢）。',
    inputSchema: {
      type: 'object',
      properties: {
        amount: { type: 'number', description: '金额' },
        from: { type: 'string', description: '源货币（如「人民币」或 CNY）' },
        to: { type: 'string', description: '目标货币（如「港币」或 HKD）' }
      },
      required: ['amount', 'from', 'to']
    }
  },
  {
    name: 'power_plug',
    description: '查询各国/地区的插座类型与电压频率（出行前确认是否需要转换插头）。',
    inputSchema: {
      type: 'object',
      properties: { country: { type: 'string', description: '国家或地区（如「香港」「日本」「英国」）' } },
      required: ['country']
    }
  },
  {
    name: 'emergency_numbers',
    description: '查询各国/地区的紧急电话号码（报警/急救/火警）。country 可留空获取常用速查。',
    inputSchema: {
      type: 'object',
      properties: { country: { type: 'string', description: '国家或地区（可留空）' } }
    }
  }
];

const HANDLERS = { convert_currency: toolCurrency, power_plug: toolPlug, emergency_numbers: toolEmergency };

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
        serverInfo: { name: 'travel-helper', version: VERSION }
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
