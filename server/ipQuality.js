import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Multi-source IP Quality & Purity Inspector API (/api/ip-check)
 * - Aggregates 4 free zero-key public intelligence sources in parallel:
 *   1. api.ipquery.io   (ASN/ISP/Org + is_vpn / is_tor / is_proxy / is_datacenter / is_mobile / risk_score)
 *   2. proxycheck.io/v2 (ASN/CIDR range/PTR + proxy / type / risk 0-100)
 *   3. ip-api.com       (zh-CN geo + reverse PTR + mobile / proxy / hosting)
 *   4. api.ipapi.is     (is_bogon + company + cross-source country check)
 * - Strictly blocks private, loopback, link-local, and cloud metadata IP ranges (SSRF protection).
 */

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function isPrivateOrReservedIpv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true; // Multicast / Reserved
  return false;
}

function isPrivateOrReservedIpv6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // ULA
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // Link-local
  }
  if (lower.startsWith('ff')) return true; // Multicast
  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIPv4(mapped)) return isPrivateOrReservedIpv4(mapped);
  }
  return false;
}

function isPublicIp(ip) {
  const v = net.isIP(ip);
  if (v === 4) return !isPrivateOrReservedIpv4(ip);
  if (v === 6) return !isPrivateOrReservedIpv6(ip);
  return false;
}

function extractClientIp(req) {
  const candidates = [
    req.headers['cf-connecting-ip'],
    req.headers['true-client-ip'],
    req.headers['x-real-ip'],
    ...(String(req.headers['x-forwarded-for'] || '')
      .split(',')
      .map((s) => s.trim())),
    req.socket?.remoteAddress,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    let ip = String(raw).trim();
    if (ip.startsWith('::ffff:')) ip = ip.slice(7);
    if (isPublicIp(ip)) return ip;
  }
  return '';
}

function normalizeTargetInput(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) {
    try {
      s = new URL(s).hostname;
    } catch {
      // keep raw
    }
  } else {
    s = s.split('/')[0].trim();
  }
  // Strip IPv6 brackets and optional :port
  if (s.startsWith('[') && s.includes(']')) {
    s = s.slice(1, s.indexOf(']'));
  } else if (net.isIP(s) === 0 && s.includes(':')) {
    const colonCount = (s.match(/:/g) || []).length;
    if (colonCount === 1) s = s.split(':')[0];
  }
  return s.trim();
}

async function reversePtrWithTimeout(ip, timeoutMs = 1500) {
  let timer;
  try {
    return await Promise.race([
      dns.reverse(ip),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('PTR timeout')), timeoutMs);
      }),
    ]);
  } catch {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchJsonWithTimeout(url, timeoutMs = 4000) {
  const res = await fetch(url, {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'LumenWorkbench-IPCheck/1.0',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

async function detectServerEgressIp() {
  const probes = [
    async () => {
      const data = await fetchJsonWithTimeout('https://api.ipquery.io/?format=json', 4500);
      return data?.ip || '';
    },
    async () => {
      const res = await fetch('https://api.ip.sb/ip', {
        headers: { 'User-Agent': 'curl/8.5.0' },
        signal: AbortSignal.timeout(4500),
      });
      return res.ok ? (await res.text()).trim() : '';
    },
    async () => {
      const data = await fetchJsonWithTimeout('https://api.ipapi.is/', 4500);
      return data?.ip || '';
    },
  ];
  for (const fn of probes) {
    try {
      const ip = await fn();
      if (isPublicIp(ip)) return ip;
    } catch {
      // try next probe
    }
  }
  return '';
}

async function runIpInspection({ target = '', mode = 'target', req }) {
  const t0 = Date.now();
  const cleanTarget = normalizeTargetInput(target);

  let ip = '';
  let resolvedFrom = '';
  let allResolvedIps = [];
  let lookupMode = mode;

  if (mode === 'server') {
    ip = await detectServerEgressIp();
    if (!ip) {
      return { ok: false, statusCode: 502, message: '无法探测服务器公网出口 IP，请稍后重试' };
    }
  } else if (mode === 'client' || !cleanTarget) {
    lookupMode = 'client';
    ip = extractClientIp(req);
    if (!ip) {
      // Localhost dev fallback -> query current machine public egress IP
      ip = await detectServerEgressIp();
      lookupMode = 'egress-fallback';
    }
    if (!ip) {
      return { ok: false, statusCode: 502, message: '无法获取当前公网 IP，请手动输入 IP 或域名查询' };
    }
  } else if (net.isIP(cleanTarget)) {
    ip = cleanTarget;
    if (!isPublicIp(ip)) {
      return {
        ok: false,
        statusCode: 400,
        message: `禁止查询内网 / 保留 / 元数据地址：${ip}`,
      };
    }
  } else {
    // Hostname -> DNS resolve A / AAAA
    const host = cleanTarget.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      !/^[a-z0-9.-]+$/i.test(host)
    ) {
      return {
        ok: false,
        statusCode: 400,
        message: `无效或受限的域名格式：${cleanTarget}`,
      };
    }
    const [v4Res, v6Res] = await Promise.allSettled([
      dns.resolve4(host),
      dns.resolve6(host),
    ]);
    const v4List = v4Res.status === 'fulfilled' ? v4Res.value : [];
    const v6List = v6Res.status === 'fulfilled' ? v6Res.value : [];
    allResolvedIps = [...v4List, ...v6List].filter(isPublicIp);
    if (!allResolvedIps.length) {
      return {
        ok: false,
        statusCode: 400,
        message: `无法解析域名「${cleanTarget}」的公网 IP 记录`,
      };
    }
    ip = allResolvedIps[0];
    resolvedFrom = cleanTarget;
  }

  const encodedIp = encodeURIComponent(ip);
  const [ipqueryRes, proxycheckRes, ipApiRes, ipapiIsRes, ptrRes] = await Promise.allSettled([
    fetchJsonWithTimeout(`https://api.ipquery.io/${encodedIp}`, 4000),
    fetchJsonWithTimeout(`https://proxycheck.io/v2/${encodedIp}?vpn=1&asn=1&risk=1`, 4000),
    fetchJsonWithTimeout(
      `http://ip-api.com/json/${encodedIp}?fields=status,message,continent,country,countryCode,regionName,city,lat,lon,timezone,isp,org,as,asname,reverse,mobile,proxy,hosting,query&lang=zh-CN`,
      4000
    ),
    fetchJsonWithTimeout(`https://api.ipapi.is/?q=${encodedIp}`, 4000),
    reversePtrWithTimeout(ip, 1500),
  ]);

  const iq = ipqueryRes.status === 'fulfilled' && ipqueryRes.value?.ip ? ipqueryRes.value : null;
  const pcWrap =
    proxycheckRes.status === 'fulfilled' && proxycheckRes.value?.status === 'ok'
      ? proxycheckRes.value
      : null;
  const pc = pcWrap ? pcWrap[ip] || Object.values(pcWrap).find((v) => v && typeof v === 'object' && v.asn) : null;
  const ia =
    ipApiRes.status === 'fulfilled' && ipApiRes.value?.status === 'success' ? ipApiRes.value : null;
  const iis = ipapiIsRes.status === 'fulfilled' && ipapiIsRes.value?.ip ? ipapiIsRes.value : null;
  const ptrList = ptrRes.status === 'fulfilled' && Array.isArray(ptrRes.value) ? ptrRes.value : [];

  if (!iq && !pc && !ia && !iis) {
    return {
      ok: false,
      statusCode: 502,
      message: '所有公开 IP 情报源请求均超时或失败，请稍后重试',
    };
  }

  // Merge geo + cross-source country consistency check (detects broadcast / announced IPs)
  const sourceCountries = [];
  if (ia?.countryCode) sourceCountries.push({ source: 'ip-api', code: ia.countryCode.toUpperCase(), name: ia.country });
  if (iq?.location?.country_code) {
    sourceCountries.push({ source: 'ipquery', code: iq.location.country_code.toUpperCase(), name: iq.location.country });
  }
  if (pc?.isocode) sourceCountries.push({ source: 'proxycheck', code: pc.isocode.toUpperCase(), name: pc.country });
  if (iis?.country) {
    sourceCountries.push({ source: 'ipapi.is', code: '', name: iis.country });
  }
  const uniqueCodes = Array.from(new Set(sourceCountries.map((c) => c.code).filter(Boolean)));
  const crossCheckConsistent = uniqueCodes.length <= 1;

  const country = ia?.country || iq?.location?.country || pc?.country || iis?.country || '未知';
  const countryCode =
    ia?.countryCode || iq?.location?.country_code || pc?.isocode || '';
  const region = ia?.regionName || iq?.location?.state || pc?.region || iis?.region || '';
  const city = ia?.city || iq?.location?.city || pc?.city || iis?.city || '';
  const timezone = ia?.timezone || iq?.location?.timezone || pc?.timezone || iis?.timezone || '';

  // Network / ASN / PTR
  const rawAsn =
    iq?.isp?.asn ||
    pc?.asn ||
    (ia?.as ? ia.as.split(' ')[0] : '') ||
    (typeof iis?.asn === 'string' ? iis.asn.split(' ')[0] : '');
  const org =
    iq?.isp?.org ||
    pc?.organisation ||
    ia?.org ||
    (typeof iis?.company === 'string' ? iis.company : iis?.company?.name) ||
    '';
  const isp = iq?.isp?.isp || ia?.isp || pc?.provider || org || '';
  const company =
    (typeof iis?.company === 'string' ? iis.company : iis?.company?.name) ||
    pc?.provider ||
    org ||
    '';
  const cidr = pc?.range || '';
  const ptr = ptrList[0] || ia?.reverse || pc?.hostname || '';

  // Risk & IP Type Fusion
  const datacenter = Boolean(
    iq?.risk?.is_datacenter ||
      ia?.hosting ||
      (pc?.type && /hosting|datacenter/i.test(pc.type))
  );
  const vpn = Boolean(iq?.risk?.is_vpn || (pc?.type && /vpn/i.test(pc.type)));
  const tor = Boolean(iq?.risk?.is_tor || (pc?.type && /tor/i.test(pc.type)));
  const proxy = Boolean(
    iq?.risk?.is_proxy ||
      pc?.proxy === 'yes' ||
      ia?.proxy
  );
  const mobile = Boolean(iq?.risk?.is_mobile || ia?.mobile);
  const bogon = Boolean(iis?.is_bogon);

  const ipqueryScore =
    typeof iq?.risk?.risk_score === 'number' ? Math.max(0, Math.min(100, iq.risk.risk_score)) : null;
  const proxycheckScore =
    typeof pc?.risk === 'number' ? Math.max(0, Math.min(100, pc.risk)) : null;

  const numericScores = [ipqueryScore, proxycheckScore].filter((x) => typeof x === 'number');
  let compositeScore = numericScores.length
    ? Math.round(numericScores.reduce((a, b) => a + b, 0) / numericScores.length)
    : 0;
  // Blend structural risk signals conservatively when upstream numeric scores are 0
  if (tor) compositeScore = Math.max(compositeScore, 85);
  else if (vpn) compositeScore = Math.max(compositeScore, 45);
  else if (proxy && !datacenter) compositeScore = Math.max(compositeScore, 40);
  else if (datacenter && compositeScore < 15) compositeScore = Math.max(compositeScore, 15);

  let grade = '极净';
  let gradeColor = '#10B981';
  if (compositeScore >= 70 || tor) {
    grade = '高风险';
    gradeColor = '#EF4444';
  } else if (compositeScore >= 40 || vpn || proxy) {
    grade = '中等风险';
    gradeColor = '#F59E0B';
  } else if (compositeScore >= 15 || datacenter) {
    grade = '良好 · 机房';
    gradeColor = '#0EA5E9';
  }

  let ipTypeLabel = '住宅 / 宽带 (ISP)';
  if (tor) ipTypeLabel = 'Tor 匿名出口';
  else if (vpn) ipTypeLabel = 'VPN / 商业代理节点';
  else if (mobile) ipTypeLabel = '移动蜂窝网络 (Mobile)';
  else if (datacenter) ipTypeLabel = '机房 / 数据中心 (Hosting)';
  else if (pc?.type) ipTypeLabel = `${pc.type} (${pc.proxy === 'yes' ? 'Proxy' : 'Clean'})`;

  const sources = [
    {
      name: 'ipquery.io',
      ok: Boolean(iq),
      detail: iq
        ? `风险分 ${iq.risk?.risk_score ?? 0} · ${iq.risk?.is_datacenter ? '机房' : '非机房'}${iq.risk?.is_vpn ? ' · VPN' : ''}${iq.risk?.is_proxy ? ' · Proxy' : ''}`
        : ipqueryRes.reason?.message || '不可用',
    },
    {
      name: 'proxycheck.io',
      ok: Boolean(pc),
      detail: pc
        ? `风险分 ${pc.risk ?? 0} · 类型 ${pc.type || 'Unknown'} · Proxy=${pc.proxy || 'no'}`
        : proxycheckRes.reason?.message || '不可用',
    },
    {
      name: 'ip-api.com',
      ok: Boolean(ia),
      detail: ia
        ? `${ia.country} ${ia.city || ''} · ${ia.hosting ? 'Hosting' : 'ISP'}${ia.proxy ? ' · Proxy' : ''}`
        : ipApiRes.reason?.message || '不可用',
    },
    {
      name: 'ipapi.is',
      ok: Boolean(iis),
      detail: iis
        ? `${iis.country || ''} · ${typeof iis.company === 'string' ? iis.company : iis.company?.name || iis.asn || 'OK'}`
        : ipapiIsRes.reason?.message || '不可用',
    },
  ];

  return {
    ok: true,
    statusCode: 200,
    ip,
    ipVersion: net.isIP(ip),
    lookupMode,
    resolvedFrom,
    allResolvedIps,
    elapsedMs: Date.now() - t0,
    checkedAt: new Date().toISOString(),
    geo: {
      country,
      countryCode,
      region,
      city,
      timezone,
      crossCheckConsistent,
      uniqueCodes,
      sourceCountries,
    },
    network: {
      asn: rawAsn,
      asName: ia?.asname || '',
      org,
      isp,
      company,
      cidr,
      ptr,
    },
    classification: {
      ipTypeLabel,
      proxycheckType: pc?.type || '',
    },
    risk: {
      compositeScore,
      grade,
      gradeColor,
      ipqueryScore,
      proxycheckScore,
      flags: { datacenter, proxy, vpn, tor, mobile, bogon },
    },
    sources,
  };
}

export async function handleIpQualityApi(req, res, pathname, parsedUrl) {
  if (pathname !== '/api/ip-check') return false;

  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'POST') {
    sendJson(res, 405, { ok: false, message: 'Method Not Allowed' });
    return true;
  }

  try {
    let target = '';
    let mode = 'target';
    if (method === 'POST') {
      const body = await readJsonBody(req);
      target = String(body?.target || body?.ip || body?.q || '').trim();
      mode = String(body?.mode || (target ? 'target' : 'client')).trim();
    } else {
      target = String(parsedUrl.searchParams.get('q') || parsedUrl.searchParams.get('ip') || '').trim();
      mode = String(parsedUrl.searchParams.get('mode') || (target ? 'target' : 'client')).trim();
    }

    const result = await runIpInspection({ target, mode, req });
    sendJson(res, result.statusCode || 200, result);
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      message: `IP 质量检测异常：${err?.message || String(err)}`,
    });
  }
  return true;
}
