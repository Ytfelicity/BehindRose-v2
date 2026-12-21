/* BehindRose diagnostics. Local source assets, bounded status messages, no privileged bridge or automatic probes. */
'use strict';
(() => {
  const R = window.RoseCheck;
  const $ = id => document.getElementById(id);
  const providers = window.RoseMyIP.stunProviders;
  const { dnsProviders, dnsModes } = window.RoseMyIP;
  const dnsHints = {
    quick: 'IPLeak 采样 5 次，可能遗漏偶尔出现的解析器。',
    continuous: 'IPLeak 最多采样 300 次。完整采样至少 3 分 20 秒，可随时停止并保留结果。',
    cross: '每路取一个代表地址。可能访问 IP-API、Surfshark、MyIPStack、Fastly、Bash.ws、BrowserLeaks 和 IPLeak。',
  };
  const labels = { idle: '未检测', running: '检测中', ready: '已取得结果', failed: '检测失败', cancelled: '已停止', unavailable: '无法确认', skipped: '未选择' };
  const tones = { idle: 'neutral', running: 'active', ready: 'ok', failed: 'error', cancelled: 'warning', unavailable: 'warning', skipped: 'neutral' };
  const blank = () => ({ status: 'idle', address: '', note: '等待检测', geo: '未查询', onlineGeo:'unqueried', timestamp: '', country: null, city: '', network: '' });
  let ip4, ip6, dns, rtc;
  let active = null;
  let websiteRun = null;
  let hostEpoch = '';
  function tellHost(kind, epoch, statuses) {
    // Legacy hosts consume sampling summaries; the current workbench disables
    // web messages and uses the loopback API for commands.
    try { window.chrome?.webview?.postMessage({ kind, epoch, statuses }); } catch { }
  }
  let lastTime = '';
  let lastScope = '', combinedReport = '', outcome = 'idle', sampleId = 0;
  let copyFeedbackTimer;
  const countryCache = new Map(), countryTasks = new Map();
  const qualityReports = new Map();
  async function localCountry(address) {
    if (countryCache.has(address)) return countryCache.get(address);
    if (!countryTasks.has(address)) countryTasks.set(address, window.RoseCountryLookup.lookup(address).then(country => { countryCache.set(address,country); return country; }).catch(() => null).finally(() => countryTasks.delete(address)));
    return countryTasks.get(address);
  }
  async function localCountries(addresses, signal) {
    if (signal.aborted) return new Map();
    let stop;
    const cancelled = new Promise(resolve => {
      stop = () => resolve([]);
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
    });
    try {
      const rows = await Promise.race([Promise.all(addresses.map(async address => [address, await localCountry(address)])), cancelled]);
      return new Map(rows);
    } finally { signal.removeEventListener('abort', stop); }
  }

  function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    return el;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '/icons.svg#' + name); svg.append(use); return svg;
  }
  function flag(country) {
    if (!country || !country.code) return icon('globe');
    const image = element('img', undefined, 'country-flag');
    image.src = '/flags/' + country.code.toLowerCase() + '.svg'; image.alt = country.name + '旗帜';
    image.width = 32; image.height = 24; return image;
  }
  function badge(id, status, override) {
    $(id).replaceChildren(icon(status === 'ready' ? 'check' : ['failed', 'unavailable', 'cancelled'].includes(status) ? 'alert' : status === 'running' ? 'radar' : 'clock'), element('span', override || labels[status]));
    $(id).className = 'badge ' + tones[status];
    $(id).dataset.state = status;
  }
  function freshDns() {
    const mode = $('dns-mode').value;
    if (mode === 'cross') return { mode, cross: true, status: 'idle', note: '多来源快查', rows: [], timestamp: '', sources: window.RoseMyIP.initialCrosscheck() };
    const plan = dnsModes[mode];
    return { mode, status: 'idle', note: plan.label, rows: [], timestamp: '', sources: dnsProviders.map((p, slot) => ({
      slot, sourceId: p.id, sourceName: p.name, status: 'idle', note: '等待检测',
      completedQueries: 0, totalQueries: plan.queries,
    })) };
  }
  function dnsProgress() {
    if (dns.cross) {
      const done = dns.sources.filter(row => !['idle', 'running'].includes(row.status)).length;
      return { done, total: dns.sources.length, unit: '路', details: false };
    }
    const { completedQueries: done, totalQueries: total } = dns.sources[0];
    const details = done === total && dns.rows.some(row => row.metadataStatus === 'loading');
    return { done, total, unit: '次', details };
  }
  function freshRtc() {
    return providers.map(p => ({ ...p, status: 'idle', addresses: [], note: '等待检测' }));
  }
  function reset() {
    ip4 = blank(); ip6 = blank(); dns = freshDns(); rtc = freshRtc();
  }
  function now() { return new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
  function renderIp(prefix, data) {
    const section = $(prefix + '-address').closest('.ip-card');
    section.dataset.state = data.status;
    section.dataset.geo = data.onlineGeo === 'failed' ? 'partial' : data.country ? 'known' : data.geo.startsWith('未查询') ? 'unqueried' : 'unknown';
    badge(prefix + '-status', data.status);
    $(prefix + '-address').textContent = data.address || '—';
    $(prefix + '-note').textContent = data.note;
    $(prefix + '-note').hidden = data.status === 'ready';
    $(prefix + '-copy').disabled = !data.address;
    const place = $(prefix + '-place'); place.replaceChildren();
    place.className = 'ip-place' + (data.country ? '' : ' unknown');
    if (data.country) {
      place.append(flag(data.country), element('span', data.country.name + (data.city ? ' · ' + data.city : '')));
    } else place.append(icon('globe'), element('span', data.geo === '未查询' || data.geo.startsWith('未查询') ? '地区未查询' : data.geo.includes('查询中') ? '正在查询地区' : '地区信息未取得'));
    $(prefix + '-network').textContent = data.network || (data.status === 'idle' ? '等待检测' : data.onlineGeo === 'unqueried' ? '未查询' : data.onlineGeo === 'running' ? '查询中' : '归属未取得');
    $(prefix + '-network').hidden = false;
    $(prefix + '-geo').textContent = data.status === 'idle' ? '开始检测后显示出口地址' : data.onlineGeo === 'failed' ? data.geo : data.country ? '国家 / 地区来自本地数据库，为估计值' : data.geo;
    $(prefix + '-time').textContent = data.timestamp;
  }
  function renderDns() {
    const selected = $('dns-mode').value;
    const method = dns.cross ? '多来源快查 · 代表地址' : dnsModes[dns.mode].label + ' · IPLeak';
    $('dns-method-description').textContent = method;
    $('dns-mode-hint').textContent = (dns.mode !== selected ? '下次检测生效。' : '') + dnsHints[selected];
    if (active?.selected.dns && dns.status === 'running') progress(active);
    const sourceRoot = $('dns-source-list');
    if (sourceRoot) {
      sourceRoot.replaceChildren();
      if (dns.cross) {
        const card = element('div', undefined, 'dns-source');
        card.dataset.state = dns.status;
        card.append(element('span', '多来源快查', 'dns-source-label'), element('span', dns.note, 'dns-source-method'));
        sourceRoot.append(card);
        const slots = element('div', undefined, 'dns-cross-slots');
        const originalSources = window.RoseMyIP.initialCrosscheck();
        for (const source of dns.sources) {
          const slot = element('div');
          slot.dataset.state = source.status;
          const original = originalSources[source.slot];
          const fallback = original.sourceId !== source.sourceId;
          slot.append(element('strong', (fallback ? original.sourceName + ' → ' : '') + source.sourceName),
            element('span', source.address || labels[source.status]));
          slots.append(slot);
        }
        sourceRoot.append(slots);
      } else dns.sources.forEach(source => {
        const card = element('div', undefined, 'dns-source');
        card.dataset.state = source.status;
        card.append(element('span', 'DNS 检测', 'dns-source-label'), element('span', method, 'dns-source-method'));
        if (source.status !== 'idle') card.append(element('span', (source.completedQueries || 0) + ' / ' + source.totalQueries + ' 次请求' + (typeof source.serverCount === 'number' ? ' · ' + source.serverCount + ' 个服务器' : '') + (source.failedQueries ? ' · ' + source.failedQueries + ' 次失败' : ''), 'dns-source-progress'));
        sourceRoot.append(card);
      });
    }
    // The summary is optional so the desktop and standalone engine remain compatible.
    const summary = $('dns-overview-count');
    if (summary) {
      summary.closest('.dashboard-metric').dataset.state = dns.status;
      summary.replaceChildren(document.createTextNode(dns.rows.length ? String(dns.rows.length) : '—'), element('span', '个解析器'));
      $('dns-overview-state').textContent = dns.status === 'idle' ? '等待检测' : dns.status === 'running' ? '正在采样' : dns.rows.length ? '已取得解析来源' : dns.status === 'skipped' ? '本次未选择 DNS' : dns.status === 'cancelled' ? '采样已停止' : '未取得解析数据';
    }
    badge('dns-status', dns.status);
    $('dns-status').closest('.dns-card').dataset.state = dns.status;
    $('dns-note').textContent = dns.note;
    $('dns-note').hidden = dns.cross || ['idle', 'ready', 'running', 'skipped'].includes(dns.status);
    $('dns-time').textContent = dns.timestamp;
    const root = $('dns-rows'); root.replaceChildren();
    $('dns-metrics').hidden = !dns.rows.length;
    if (!dns.rows.length) {
      root.append(element('li', dns.status === 'idle' ? '点击“检测 DNS”，查看本次解析器列表。' : dns.status === 'running' ? '正在查询 DNS 解析器…' : dns.status === 'skipped' ? '本次未选择 DNS 检测。' : dns.status === 'cancelled' ? '检测已停止，尚未取得解析器记录。' : '尚未取得可确认的解析器记录。', 'dns-cards-empty'));
      renderObservation();
      return;
    }
    $('dns-count').textContent = dns.rows.length;
    $('dns-note').textContent = dns.note;
    for (const resolver of dns.rows) {
      const card = element('li', undefined, 'dns-resolver-card');
      if (dns.cross) {
        card.append(element('strong', resolver.address, 'dns-result-ip mono'), element('p', resolver.sources.join(' · '), 'dns-cross-names'));
        root.append(card);
        continue;
      }
      // Change presentation only. Do not translate/enrich country data,
      // canonicalize IP strings, regroup, sort or deduplicate upstream rows.
      const hostname = String(resolver.hostname ?? '');
      const host = element('p', hostname, 'dns-result-host');
      host.title = hostname;
      const country = String(resolver.country ?? '');
      const place = [country, resolver.region].filter(Boolean).join(' - ');
      const body = element('div', undefined, 'dns-resolver-body');
      // Use the supplied code solely to select the corresponding local flag;
      // it must never replace, translate or infer the returned location text.
      if (/^[a-z]{2}$/i.test(resolver.country_code)) body.append(flag({ code: resolver.country_code, name: country }));
      const details = element('div', undefined, 'dns-resolver-details');
      details.append(element('p', place, 'dns-result-region'), element('p', String(resolver.isp ?? ''), 'dns-result-isp'));
      if (resolver.metadataStatus !== 'ready') details.append(element('p', resolver.metadataStatus === 'loading' ? '正在查询归属…' : '归属信息未取得', 'dns-result-lookup'));
      body.append(details);
      card.append(element('strong', resolver.address, 'dns-result-ip mono'), body);
      const footer = element('div', undefined, 'dns-result-footer');
      if (hostname) footer.append(host);
      if (Number.isSafeInteger(resolver.hits)) footer.append(element('span', resolver.hits + ' 次命中', 'dns-result-hits'));
      card.append(footer);
      root.append(card);
    }
    renderObservation();
  }
  function renderRtc() {
    const root = $('rtc-list'); root.replaceChildren();
    const baseline = [ip4.address, ip6.address].filter(Boolean);
    const isDifferent = row => row.addresses.some(address => R.compare(address, baseline).tone === 'warning');
    [...rtc].sort((a, b) => Number(isDifferent(b)) - Number(isDifferent(a))).forEach(row => {
      const different = isDifferent(row);
      const box = element('article', undefined, 'rtc-item' + (different ? ' different' : ''));
      box.dataset.state = row.status;
      box.append(element('strong', row.name, 'rtc-provider'));
      const compared = row.addresses.map(address => R.compare(address, baseline));
      const matched = compared.length > 0 && compared.every(x => x.tone === 'ok');
      const state = different ? '出口不同' : matched ? '与公网 IP 一致' : row.status === 'ready' ? '缺少对照基准' : labels[row.status];
      const status = element('span', undefined, 'badge ' + (different ? 'warning' : matched ? 'ok' : tones[row.status]));
      status.classList.add('rtc-comparison');
      status.append(icon(different ? 'alert' : matched ? 'check' : 'clock'), element('span', state));
      const addresses = element('div', undefined, 'rtc-addresses');
      if (!row.addresses.length) addresses.append(element('p', '—', 'rtc-address mono'));
      row.addresses.forEach(address => {
        const line = element('div', undefined, 'rtc-address-line');
        const known = [ip4, ip6].find(sample => sample.address === address && sample.country?.code)?.country || countryCache.get(address);
        if (known?.code) line.append(flag(known));
        line.append(element('p', address, 'rtc-address mono'));
        addresses.append(line);
      });
      box.append(addresses, status);
      if (different) box.append(element('p', '建议核对分流、节点或多网卡设置', 'rtc-state'));
      else if (row.status !== 'ready') box.append(element('p', row.note, 'rtc-state'));
      const detail = element('details', undefined, 'rtc-host'); detail.append(element('summary', '连接详情'), element('p', row.host + ' · ' + row.note + (row.candidateType ? ' · 候选类型 ' + row.candidateType : ''))); box.append(detail); root.append(box);
    });
    const successes = rtc.filter(row => row.status === 'ready').length;
    const running = rtc.some(row => row.status === 'running');
    const settled = rtc.every(row => row.status !== 'running' && row.status !== 'idle');
    const overview = $('rtc-overview-count');
    const skipped = rtc.every(row => row.status === 'skipped');
    if (overview) {
      overview.textContent = skipped || !running && !settled ? '—' : String(successes);
      $('rtc-overview-state').textContent = skipped ? '本次未选择 WebRTC' : running ? '正在采样 · ' + successes + ' / ' + providers.length + ' 个来源有结果' : settled ? successes + ' / ' + providers.length + ' 个来源有结果' : '等待检测';
      overview.closest('.dashboard-metric')?.setAttribute('data-state', running ? 'running' : skipped ? 'skipped' : settled ? successes === providers.length ? 'ready' : 'unavailable' : 'idle');
    }
    $('rtc-status').closest('.rtc-card').dataset.state = running ? 'running' : skipped ? 'skipped' : settled ? 'complete' : 'idle';
    if (running) badge('rtc-status', 'running', successes + ' / ' + providers.length + ' 个来源有结果');
    else if (rtc.every(row => row.status === 'skipped')) badge('rtc-status', 'skipped');
    else if (settled) badge('rtc-status', successes === providers.length ? 'ready' : 'unavailable', successes + ' / ' + providers.length + ' 个来源有结果');
    else badge('rtc-status', 'idle');
    renderObservation();
  }
  const probes = ['ip', 'dns', 'rtc'];
  const names = { ip: '公网 IP', dns: 'DNS 解析来源', rtc: 'WebRTC 出口对照' };
  function dnsProgressLabel() {
    const { done, total, details } = dnsProgress();
    return details ? '查询归属' : done + ' / ' + total;
  }
  function dnsRunDescription() {
    if (dns.cross) return 'DNS 多来源快查最长 15 秒。';
    return dns.mode === 'quick' ? 'DNS 采样 5 次，最长 6 秒。' : 'DNS 连续采样最多 300 次，最长 8 分钟，可随时停止。';
  }
  function presentSample() {
    const selected = probes.filter(key => $('select-' + key).checked);
    const readyToRun = selected.length || $('select-connect').checked;
    const browser = $('browser-network');
    const website = window.RoseConnectivity?.isRunning();
    browser.dataset.stage = active ? 'running' : lastTime ? 'complete' : 'idle';
    $('website-running').hidden = !website || Boolean(active);
    $('start').disabled = !!active || !!website || !readyToRun;
    $('scope-label').textContent = active?.scope && active.scope !== 'all' ? '单项 · ' + names[active.scope]
      : selected.length ? '已选 ' + selected.length + ' 项' : '未选检测项';
    $('network-actions').querySelector('.network-secondary-actions').hidden = Boolean(active) || !lastTime;
    $('sample-title').textContent = lastTime ? '检测结果' : '单项检测';
    const preserved = [ip4, ip6, dns, ...rtc].some(row => row.sampleId && row.sampleId !== sampleId);
    $('sample-hint').textContent = !lastTime ? '单独运行，不影响其他项目' : preserved ? '其他项目保留原采样' : '仅代表当前环境';
    $('scan-description').textContent = !readyToRun && !active
      ? '请在检测项中至少选择一项，或单独检测下方项目。'
      : active && active.selected.dns && dns.status === 'running'
      ? dnsProgress().details ? 'DNS 采样已结束，正在补充归属信息。' : dnsRunDescription()
      : active ? '各项完成后会实时显示结果，可随时停止。'
      : lastTime ? $('overall').textContent : selected.length === 3
      ? '对照公网 IP、DNS 解析来源与 WebRTC 出口，查看哪些连接需要核对。'
      : '本次将检测' + selected.map(key => names[key]).join('、') + '。';
    if (!lastTime && selected.includes('dns')) {
      $('scan-description').textContent = (selected.length === 3 ? '对照公网 IP、DNS 解析来源与 WebRTC 出口。' : $('scan-description').textContent)
        + dnsRunDescription();
    }
    const base = [ip4.address, ip6.address].filter(Boolean);
    const mismatch = rtc.some(row => row.addresses.some(address => R.compare(address, base).tone === 'warning'));
    function branch(key, rows, result, different = false) {
      const pending = rows.some(row => row.status === 'running');
      const cancelled = rows.some(row => row.status === 'cancelled');
      const called = rows.some(row => !['idle', 'skipped'].includes(row.status));
      const complete = rows.every(row => row.status === 'ready');
      const chosen = active ? active.selected[key] : selected.includes(key);
      const state = pending ? 'running' : different ? 'warning' : complete ? 'ready' : called ? 'partial' : chosen ? 'idle' : 'skipped';
      $('probe-' + key).dataset.state = state;
      $('probe-' + key + '-value').textContent = pending
        ? key === 'dns' ? dnsProgressLabel() : '检测中'
        : different ? '出口不同' : cancelled ? '已停止' : called ? result : chosen ? '待检测' : '未选';
    }
    const stopped = outcome === 'stopped';
    const timedOut = outcome === 'timeout';
    const dnsTimeout = timedOut && dns.sampleId === sampleId && dns.sources[0]?.timedOut;
    const incomplete = [ip4, ip6, dns, ...rtc].some(row => ['failed', 'unavailable', 'cancelled'].includes(row.status));
    $('browser-network-title').textContent = active ? active.scope === 'all' ? '正在检测浏览器网络' : '正在检测' + names[active.scope]
      : !lastTime ? '检查浏览器出口' : stopped ? '已停止检测' : dnsTimeout ? 'DNS 采样超时' : timedOut ? '部分检测超时'
      : mismatch ? 'WebRTC 出口不同' : incomplete || outcome === 'error' ? '部分结果待核对' : '本次检测已结束';
    if (lastTime && !active && readyToRun) {
      $('scan-description').textContent = dnsTimeout
        ? (dns.rows.length ? '已保留 ' + dns.rows.length + ' 个解析器。' : '未取得解析器记录。') + '可重新检测 DNS，或切换到多来源快查。'
        : stopped || timedOut ? '保留了已取得的结果。可以单独重测未完成的项目。'
        : mismatch ? '映射地址与同协议公网 IP 不同，请核对分流、节点和网卡设置。'
        : incomplete ? '未获得完整数据的项目不能判定为通过。可在下方单独重测。'
        : lastScope === '所选检测项目' ? '可复制本次报告，或再次检测以比较出口地址的变化。'
        : lastScope + '已更新。' + (preserved ? '其他项目保留各自上次采样。' : '可再次检测以比较出口变化。');
    }
    const ipTarget = [ip4, ip6].some(row => row.sampleId) ? '#ipv4-title' : '#ip-task';
    if ($('probe-ip').hash !== ipTarget) $('probe-ip').href = ipTarget;
    branch('ip', [ip4, ip6], base.length + ' / 2 个地址');
    branch('dns', [dns], dns.rows.length ? dns.rows.length + ' 个解析器' : '待确认');
    branch('rtc', rtc, rtc.filter(row => row.status === 'ready').length + ' / ' + rtc.length + ' 个来源', mismatch);
  }
  function renderObservation() {
    presentSample();
    const baseline = [ip4.address, ip6.address].filter(Boolean);
    const different = rtc.filter(row => row.addresses.some(address => R.compare(address, baseline).tone === 'warning'));
    const incomplete = [ip4, ip6, dns, ...rtc].filter(row => ['failed', 'unavailable', 'cancelled'].includes(row.status));
    $('observation').hidden = !different.length && !incomplete.length;
    $('observation').dataset.tone = different.length ? 'warning' : 'neutral';
    $('observation-icon').replaceChildren(icon(different.length ? 'alert' : 'info'));
    const gaps = [[ip4, 'IPv4'], [ip6, 'IPv6'], [dns, 'DNS']].filter(([row]) => incomplete.includes(row)).map(([,name]) => name);
    const missingRtc = rtc.filter(row => incomplete.includes(row));
    if (missingRtc.length) gaps.push('WebRTC（' + missingRtc.length + ' 个来源）');
    $('observation-title').textContent = different.length ? '出口不一致' : '数据不完整';
    $('observation-note').textContent = different.length ? different.map(x => x.name).join('、') : gaps.join('、');
    const link = $('observation-link');
    link.href = different.length || missingRtc.length ? '#rtc-title' : incomplete.includes(dns) ? '#dns-title'
      : incomplete.includes(ip4) ? '#ipv4-title' : '#ipv6-title';
    link.replaceChildren(document.createTextNode('查看详情'), icon('chevron'));
  }
  function render() {
    renderIp('ip4', ip4); renderIp('ip6', ip6); renderDns(); renderRtc();
    $('geo-retry').hidden = ![ip4,ip6].some(data => data.address && data.onlineGeo !== 'ready');
  }

  // Browser fetches are deliberate: native/server-side probes would measure a different path.
  async function request(url, ctx, { timeout = 8000, mode = 'cors', json = true } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    ctx.controller.signal.addEventListener('abort', abort, { once: true });
    if (ctx.controller.signal.aborted) abort();
    const timer = setTimeout(abort, timeout);
    try {
      const response = await fetch(url, { ...R.requestPolicy(mode), signal: controller.signal });
      if (mode === 'no-cors') return null;
      if (!response.ok) throw new Error('服务返回 HTTP ' + response.status);
      const max = 262144;
      if (Number(response.headers.get('content-length')) > max) throw new Error('服务响应过大');
      if (!response.body) throw new Error('服务未返回内容');
      const reader = response.body.getReader();
      const decoder = new TextDecoder(); let text = '', size = 0;
      try {
        while (true) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength;
          if (size > max) { await reader.cancel(); throw new Error('服务响应过大'); }
          text += decoder.decode(part.value, { stream: true });
        }
        text += decoder.decode();
      } finally { reader.releaseLock(); }
      if (!json) return text;
      try { return JSON.parse(text); } catch (_) { throw new Error('服务返回的内容不是有效 JSON'); }
    } finally {
      clearTimeout(timer); ctx.controller.signal.removeEventListener('abort', abort);
    }
  }

  async function echoIp(family, ctx) {
    const url = family === 4 ? 'https://api.ipify.org?format=json' : 'https://api6.ipify.org?format=json';
    const result = await request(url, ctx);
    const parsed = R.ip(result && result.ip);
    if (!parsed || parsed.family !== family) throw new Error('服务没有返回预期协议的有效 IP');
    return parsed;
  }
  window.RoseEchoIp = async (family, signal) => {
    if (signal.aborted || ![4, 6].includes(family)) return null;
    try { return (await echoIp(family, { controller: { signal } })).address; }
    catch { return null; }
  };
  async function probeIp(family, ctx) {
    const data = family === 4 ? ip4 : ip6;
    data.status = 'running'; data.note = '正在请求 ipify IPv' + family + ' 接口…'; render();
    try {
      const parsed = await echoIp(family, ctx);
      data.address = parsed.address; data.status = 'ready'; data.timestamp = now();
      data.note = '本次浏览器访问 ipify 时显示的公网地址';
      data.geo = '本地国家查询中…'; render();
      const country = (await localCountries([parsed.address], ctx.controller.signal)).get(parsed.address);
      if (ctx.controller.signal.aborted) return;
      data.country = country;
      data.geo = country ? country.name + '（本地 DB-IP 国家库，估计值）' : '本地国家信息未取得';
      render();
      enrichFromQuality(data);
    } catch (error) {
      data.status = ctx.controller.signal.aborted ? 'cancelled' : 'failed';
      data.note = R.failure(error, ctx.controller.signal.aborted) + (family === 6 ? '；也可能未配置 IPv6。' : '。');
      data.timestamp = now();
    }
    render();
  }

  function enrichFromQuality(data) {
    const report=qualityReports.get(data.address), geo=report?.Source === 'IPPure' ? report.Data : null;
    if(!geo || ![geo.countryCode,geo.city,geo.asOrganization,geo.asn].some(Boolean))return;
    const country=R.country(geo.countryCode,geo.country);if(country.code)data.country=country;
    data.city=R.text(geo.city,80);
    const asn=R.text(geo.asn == null ? '' : String(geo.asn),30).replace(/^AS/i,'');
    data.network=[R.text(geo.asOrganization,160),asn?'AS'+asn:''].filter(Boolean).join(' · ');
    data.onlineGeo='ready';data.geo=[data.country?.name,data.city,data.network].filter(Boolean).join(' / ')+'（估计值）';
  }
  window.addEventListener('quality-report',event=>{
    const report=event.detail, parsed=R.ip(report?.Head?.IP);if(!parsed||report.Source!=='IPPure'||R.ip(report.Data?.ip)?.address!==parsed.address)return;
    qualityReports.set(parsed.address,report);
    [ip4,ip6].filter(data=>data.address===parsed.address).forEach(enrichFromQuality);render();
  });

  async function probeCrosscheck(ctx) {
    const signal = ctx.controller.signal;
    const update = (sources, finished) => {
      if (active !== ctx) return;
      const { rows, distinct, complete } = window.RoseMyIP.summarizeCrosscheck(sources);
      dns.sources = sources;
      dns.rows = rows;
      dns.status = !finished ? 'running' : signal.aborted ? 'cancelled' : complete ? 'ready' : 'unavailable';
      dns.note = (signal.aborted ? '已停止 · ' : '') + distinct + ' 个独立来源返回结果（共 4 路）' +
        (finished && !complete ? ' · 采样不完整，不能视为无泄漏' : ' · 同一备用来源只计一次');
      if (finished) dns.timestamp = now();
      renderDns();
    };
    update(dns.sources, false);
    try {
      const sources = await window.RoseMyIP.crosscheckDns(signal, rows => update(rows, false));
      update(sources, true);
    } catch {
      dns.status = signal.aborted ? 'cancelled' : 'unavailable';
      dns.note = '未完成快查，请重试。没有结果不能视为无泄漏。';
      dns.timestamp = now();
      renderDns();
    }
  }
  async function probeDns(ctx) {
    if (dns.cross) return probeCrosscheck(ctx);
    dns.status = 'running'; dns.note = '正在开始 DNS ' + dnsModes[dns.mode].label + '…'; renderDns();
    try {
      const sources = await window.RoseMyIP.probeDns(ctx.controller.signal, source => {
        if (active !== ctx || ctx.controller.signal.aborted) return;
        dns.sources[source.slot] = source;
        dns.rows = (source.rows || []).map(resolver => ({ ...resolver, sources: [source.sourceName] }));
        dns.note = source.note;
        renderDns();
      }, dns.mode);
      if (active !== ctx) return;
      ctx.dnsTimedOut = sources[0]?.timedOut;
      dns.sources = sources;
      dns.rows = sources.flatMap(source => (source.rows || []).map(resolver => ({ ...resolver, address: resolver.ip_address, sources: [source.sourceName] })));
      const complete = sources.length === 1 && sources[0].status === 'ready';
      dns.status = ctx.controller.signal.aborted ? 'cancelled' : complete && dns.rows.length ? 'ready' : 'unavailable';
      dns.note = ctx.controller.signal.aborted ? '已停止 DNS 采样，保留已取得的解析器。' : (sources[0]?.note || '未返回有效解析器').replace(/[。.!]+\s*$/, '') + (dns.status === 'ready' ? '。' : '。未取得完整数据不能视为无泄漏。');
      dns.timestamp = now();
    } catch (error) {
      dns.status = ctx.controller.signal.aborted ? 'cancelled' : 'unavailable';
      dns.note = R.failure(error, ctx.controller.signal.aborted) + '。这不是“无泄漏”的证据。'; dns.timestamp = now();
    }
    renderDns();
  }

  function pause(milliseconds, ctx) {
    return new Promise(resolve => {
      let timer;
      const done = () => { clearTimeout(timer); ctx.controller.signal.removeEventListener('abort', done); resolve(); };
      ctx.controller.signal.addEventListener('abort', done, { once: true });
      timer = setTimeout(done, milliseconds);
      if (ctx.controller.signal.aborted) done();
    });
  }

  function probeRtc(row, ctx) {
    row.status = 'running'; row.note = '等待首个 STUN 映射候选，最长 5 秒…'; renderRtc();
    return window.RoseMyIP.probeRtc(row.host, ctx.controller.signal).then(async result => {
      if (active !== ctx) return;
      row.addresses = result.addresses.map(address => R.ip(address)?.address).filter(Boolean);
      row.status = ctx.controller.signal.aborted ? 'cancelled' : result.status === 'ready' && !row.addresses.length ? 'unavailable' : result.status;
      row.note = result.note;
      row.candidateType = result.candidateType;
      await localCountries(row.addresses, ctx.controller.signal);
      if (active === ctx) renderRtc();
    });
  }

  function toggleControls(running) {
    const busy = running || Boolean(window.RoseConnectivity?.isRunning());
    if ($('dns-mode')) $('dns-mode').disabled = busy;
    const swapFocus = document.activeElement === $(running ? 'start' : 'stop');
    $('stop').disabled = !running; $('clear').disabled = busy || !lastTime;
    presentSample();
    if (swapFocus) $(running ? 'stop' : 'start').focus({ preventScroll: true });
    ['select-ip', 'select-dns', 'select-rtc', 'select-connect'].forEach(id => { $(id).disabled = busy; });
    $('copy').disabled = busy || !lastTime;
    for (const scope of probes) {
      const button = $(scope + '-run');
      if (!button) continue;
      const stopping = running && active?.scope === scope;
      const name = scope === 'ip' ? 'IP' : scope === 'dns' ? 'DNS' : 'WebRTC';
      button.disabled = busy && !stopping;
      button.dataset.running = String(stopping);
      button.setAttribute('aria-label', stopping ? '停止 ' + name + ' 检测' : '检测 ' + name);
      $(scope + '-run-label').textContent = stopping ? '停止检测' : '检测 ' + name;
    }
    window.dispatchEvent(new CustomEvent('browser-sampling-state', { detail: { running: Boolean(active) } }));
  }
  function progress(ctx) {
    let completed = ctx.done;
    let text = ctx.done + ' / ' + ctx.total;
    if (ctx.selected.dns && dns.status === 'running') {
      const { done, total, unit, details } = dnsProgress();
      completed += done / total;
      const part = done + ' / ' + total + ' ' + unit;
      text = ctx.total === 1 ? part : text + ' 项 · DNS ' + part;
      if (details) text += ' · 查询归属';
    }
    const percent = ctx.total ? Math.round(completed / ctx.total * 10000) / 100 : 0;
    $('progress-fill').style.width = percent + '%';
    $('progress').setAttribute('aria-valuenow', String(percent));
    $('progress').setAttribute('aria-valuetext', text);
    $('progress-text').textContent = text;
  }
  // Share the execution lock and native lifecycle, but keep each section's
  // visible progress and report metadata scoped to its own probes.
  window.addEventListener('connectivity-state', event => {
    if (active) { toggleControls(true); return; }
    const snapshot = window.RoseConnectivity?.snapshot();
    if (!snapshot) return;
    if (event.detail?.running && !websiteRun) {
      const ctx = { epoch: hostEpoch };
      websiteRun = ctx;
      tellHost('started', ctx.epoch);
    } else if (!event.detail?.running && websiteRun) {
      const ctx = websiteRun; websiteRun = null;
      tellHost('completed', ctx.epoch, [...Array(7).fill('skipped'), event.detail?.cancelled ? 'cancelled' : snapshot.incomplete ? 'unavailable' : 'ready']);
    }
    toggleControls(false);
  });
  function compareSampling(ctx) {
    const root = $('browser-history');
    if (!root || ctx.controller.signal.aborted) return;
    const rows = window.RoseMyIP.history.record(lastTime, { selected: ctx.selected, ip4, ip6, dns, rtc });
    if (!rows.length) return;
    const changed = rows.filter(row => row.state === 'changed').length;
    const compared = changed + rows.filter(row => row.state === 'same').length;
    $('history-title').textContent = '本次对比 · ' + (compared ? compared + ' 项可对比，' + changed + ' 项地址变化' : '暂无可比较的地址') +
      (compared && rows.length > compared ? '，' + (rows.length - compared) + ' 项未比较' : '');
    $('history-rows').replaceChildren(...rows.map(row => {
      const item = element('div');
      item.dataset.state = row.state;
      item.append(element('strong', row.name), element('span', row.previous ? '对比 ' + row.previous : '—'), element('span', row.detail));
      return item;
    }));
    root.hidden = !compared && rows.every(row => ['first','unknown'].includes(row.state));
    root.open = changed > 0;
  }
  async function start(scope) {
    if (active || window.RoseConnectivity?.isRunning()) return;
    const single = probes.includes(scope);
    const selected = single ? { ip: scope === 'ip', dns: scope === 'dns', rtc: scope === 'rtc', connect: false } : { ip: $('select-ip').checked, dns: $('select-dns').checked, rtc: $('select-rtc').checked, connect: $('select-connect').checked };
    if (!selected.ip && !selected.dns && !selected.rtc && !selected.connect) { $('overall').textContent = '请至少选择一个检测项目'; return; }
    if ($('browser-history')) $('browser-history').hidden = true;
    clearTimeout(copyFeedbackTimer); $('copy-label').textContent = '复制报告';
    if (single) {
      if (selected.ip) { ip4 = blank(); ip6 = blank(); }
      if (selected.dns) dns = freshDns();
      if (selected.rtc) rtc = freshRtc();
    } else {
      reset();
      if (!selected.ip) { ip4.status = ip6.status = 'skipped'; ip4.note = ip6.note = '本次未选择 IP 检测'; }
      if (!selected.dns) { dns.status = 'skipped'; dns.note = '本次未选择 DNS 检测'; }
      if (!selected.rtc) rtc.forEach(row => { row.status = 'skipped'; row.note = '本次未选择 WebRTC 检测'; });
    }
    const currentRows = [...(selected.ip ? [ip4, ip6] : []), ...(selected.dns ? [dns] : []), ...(selected.rtc ? rtc : [])];
    const ctx = { controller: new AbortController(), epoch: hostEpoch, scope: single ? scope : 'all', selected, start: performance.now(), done: 0, total: (selected.ip ? 2 : 0) + (selected.dns ? 1 : 0) + (selected.rtc ? providers.length : 0) + (selected.connect ? 1 : 0) };
    ctx.finished = new Promise(resolve => { ctx.finish = resolve; });
    tellHost('started', ctx.epoch);
    active = ctx; lastTime = new Date().toLocaleString('zh-CN', { hour12: false });
    lastScope = single ? names[scope] : '所选检测项目';
    sampleId++;
    outcome = 'running';
    currentRows.forEach(row => { row.sampledAt = lastTime; row.sampleId = sampleId; });
    $('run-time').textContent = '本次开始于 ' + lastTime;
    $('overall').textContent = selected.dns && ctx.total === 1 ? dnsRunDescription()
      : single ? '正在单独检测 ' + names[scope] + '…' : '正在采样，接口失败会单独标出';
    $('browser-progress').dataset.state = 'running';
    $('elapsed').textContent = '已用时 0.0 秒';
    $('progress').classList.add('running'); toggleControls(true); progress(ctx); render();
    const ticker = setInterval(() => { $('elapsed').textContent = '已用时 ' + ((performance.now() - ctx.start) / 1000).toFixed(1) + ' 秒'; }, 200);
    // Each DNS runner owns its deadline. Only an explicit continuous run
    // needs a longer outer limit than the rest of the browser probes.
    const coreLimit = selected.dns && dns.mode === 'continuous' ? dnsModes.continuous.timeoutMs + 1000 : 55000;
    let deadline = setTimeout(() => { ctx.timedOut = true; ctx.controller.abort(); }, coreLimit);
    const jobs = [];
    if (selected.ip) { jobs.push(() => probeIp(4, ctx)); jobs.push(() => probeIp(6, ctx)); }
    if (selected.dns) jobs.push(() => probeDns(ctx));
    if (selected.rtc) rtc.forEach(row => jobs.push(() => probeRtc(row, ctx)));
    let websiteIncomplete = selected.connect ? 1 : 0;
    combinedReport = '';
    if (selected.connect) window.RoseConnectivity.clear();
    try {
      const runJob = job => Promise.resolve().then(job).finally(() => { ctx.done++; progress(ctx); });
      const outcomes = await Promise.allSettled(jobs.map(runJob));
      // Website batches can produce 150 requests. Finish the public-IP, DNS and
      // ICE observations first so those probes do not compete with site traffic.
      if (selected.connect) {
        if (ctx.controller.signal.aborted) { ctx.done++; progress(ctx); }
        else {
          clearTimeout(deadline);
          deadline = setTimeout(() => { ctx.timedOut = true; ctx.controller.abort(); }, 55000);
          $('overall').textContent = '出口采样已结束，正在检测网站连通性…';
          outcomes.push(...await Promise.allSettled([runJob(async () => { websiteIncomplete = await window.RoseConnectivity.run(ctx.controller.signal); })]));
        }
      }
      const incomplete = currentRows.filter(row => ['failed', 'unavailable', 'cancelled'].includes(row.status)).length + (websiteIncomplete ? 1 : 0);
      const crashed = outcomes.some(result => result.status === 'rejected');
      if (!crashed) compareSampling(ctx);
      outcome = ctx.timedOut ? 'timeout' : ctx.controller.signal.aborted ? 'stopped' : ctx.dnsTimedOut ? 'timeout' : crashed ? 'error' : 'complete';
      $('overall').textContent = ctx.timedOut ? '检测超时，保留已取得的结果' : ctx.controller.signal.aborted ? '已停止 · 采样可能不完整' : ctx.dnsTimedOut ? 'DNS 采样超时 · ' + (dns.rows.length ? '已保留部分结果' : '未取得解析器记录') : crashed ? '部分任务异常，请查看结果' : incomplete ? '检测结束 · ' + incomplete + ' 项待确认' : '检测结束 · 已取得本次采样';
    } finally {
      clearInterval(ticker); clearTimeout(deadline);
      currentRows.forEach(row => { if (row.status === 'running') { row.status = 'unavailable'; row.note = '任务未正常结束，请重新检测'; } });
      $('elapsed').textContent = '本次用时 ' + ((performance.now() - ctx.start) / 1000).toFixed(1) + ' 秒';
      active = null; $('browser-progress').dataset.state = 'complete'; $('progress').classList.remove('running'); $('start-label').textContent = '重新检测浏览器网络'; toggleControls(false); render();
      if (selected.connect) combinedReport = window.RoseConnectivity.report();
      const websiteStatus = !selected.connect ? 'skipped' : ctx.controller.signal.aborted ? 'cancelled' : websiteIncomplete ? 'unavailable' : 'ready';
      tellHost('completed', ctx.epoch, [selected.ip ? ip4.status : 'skipped', selected.ip ? ip6.status : 'skipped', selected.dns ? dns.status : 'skipped', ...rtc.map(row => selected.rtc ? row.status : 'skipped'), websiteStatus]);
      ctx.finish();
    }
  }

  window.RoseBrowserSampling = {
    isRunning: () => Boolean(active),
    stop: () => {
      const ctx = active;
      if (!ctx) return Promise.resolve();
      $('overall').textContent = '正在停止…';
      ctx.controller.abort();
      return ctx.finished;
    },
  };

  function report() {
    const environment = window.chrome && window.chrome.webview ? '桌面版 WebView2' : '当前浏览器（本地开发页面）';
    const lines = ['Rose in my wake · 网络检测报告', '开始时间：' + lastTime, '本次范围：' + lastScope + (lastScope === '所选检测项目' ? '' : '；其他项目保留各自的已有结果，请参考各项采样时间。'), '环境：' + environment + '；不代表所有外部浏览器。', $('overall').textContent, ''];
    [['IPv4', ip4], ['IPv6', ip6]].forEach(([name, data]) => lines.push(name + '：' + (data.address || labels[data.status]) + '；' + data.note, '采样时间：' + (data.sampledAt || '未采样'), '地区：' + data.geo, '来源：ipify' + (qualityReports.has(data.address) ? ' / IPPure' : '')));
    lines.push('', 'DNS：' + labels[dns.status] + '；' + dns.note, '采样时间：' + (dns.sampledAt || '未采样'));
    if (dns.cross) {
      lines.push('多来源快查 · 每路只取代表地址，重复的备用来源只计一次。');
      dns.sources.forEach(source => lines.push([source.sourceName, labels[source.status], source.address, source.attemptedSources?.join(' → ')].filter(Boolean).join(' | ')));
      dns.rows.forEach(row => lines.push(row.address + ' | 采样来源 ' + row.sources.join('、')));
    } else {
      lines.push('来源：https://ipleak.net/ · ' + dnsModes[dns.mode].label + '，最多 ' + dnsModes[dns.mode].queries + ' 次。归属来自 IPLeak 公开 JSON 接口。');
      if (dns.mode === 'quick') lines.push('短时采样可能遗漏偶尔出现的解析器。');
      dns.sources.forEach(source => lines.push(source.sourceName + '：' + labels[source.status] + ' | ' + (source.completedQueries || 0) + ' / ' + source.totalQueries + ' 次请求 | ' + (source.failedQueries || 0) + ' 次失败' + (typeof source.serverCount === 'number' ? ' | 服务器数 ' + source.serverCount : '') + ' | ' + source.note));
      dns.rows.forEach(row => {
        lines.push([row.address, Number.isSafeInteger(row.hits) ? row.hits + ' 次命中' : '', row.hostname, row.isp, [row.country, row.region, row.city].filter(Boolean).join(' / '), row.metadataStatus === 'ready' ? '' : '归属未取得', '采样来源 ' + row.sources.join('、')].filter(value => value !== undefined && value !== null && value !== '').join(' | '));
        if (row.details) lines.push('IPLeak 原始归属：' + JSON.stringify(row.details));
      });
    }
    lines.push('', 'WebRTC：IPCheck.ing / MyIP，4 个 STUN 来源并行、每源最长 5 秒、首个映射候选；候选类型不等于完整 NAT 类型。');
    rtc.forEach(row => { lines.push(row.name + ' / ' + row.host + '：' + labels[row.status] + '；' + row.note + (row.candidateType ? '；候选类型 ' + row.candidateType : '') + '；采样时间：' + (row.sampledAt || '未采样')); row.addresses.forEach(ip => lines.push(ip + ' — ' + R.compare(ip, [ip4.address, ip6.address]).text)); });
    if (combinedReport) lines.push('', combinedReport);
    lines.push('', '超时或未取得地址不等于无泄漏。DNS 解析器与网站出口 IP 不同属于常见情况。');
    return lines.join('\n');
  }
  $('dns-mode')?.addEventListener('change', () => {
    if (!dns.sampledAt && !active) dns = freshDns();
    renderDns();
  });
  for (const key of [...probes, 'connect']) $('select-' + key).addEventListener('change', presentSample);
  $('start').addEventListener('click', () => start());
  for (const scope of probes) $(scope + '-run')?.addEventListener('click', () => {
    if (active?.scope === scope) { $('overall').textContent = '正在停止…'; active.controller.abort(); }
    else if (!active) start(scope);
  });
  $('stop').addEventListener('click', () => window.RoseBrowserSampling.stop());
  $('clear').addEventListener('click', () => {
    if (active || window.RoseConnectivity?.isRunning()) return; reset(); lastTime = ''; lastScope = ''; combinedReport = ''; outcome = 'idle'; render(); toggleControls(false);
    window.RoseMyIP.history.clear();
    $('browser-history').hidden = true;
    $('history-rows').replaceChildren();
    $('browser-progress').dataset.state = 'idle';
    $('overall').textContent = '请选择要检测的项目'; $('start-label').textContent = '检测浏览器网络';
    $('progress-fill').style.width = '0%'; $('progress').setAttribute('aria-valuenow', '0');
    $('progress').removeAttribute('aria-valuetext'); $('progress-text').textContent = '0 / 0'; $('elapsed').textContent = '等待开始'; $('run-time').textContent = '结果不会自动保存';
  });
  $('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(report()); $('copy-label').textContent = '已复制'; }
    catch (_) { $('copy-label').textContent = '复制失败'; }
    clearTimeout(copyFeedbackTimer); copyFeedbackTimer = setTimeout(() => { $('copy-label').textContent = '复制报告'; }, 1800);
  });
  let toastTimer;
  document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', async () => {
    const data = button.dataset.copy === 'ip4' ? ip4 : ip6;
    if (!data.address) return;
    try { await navigator.clipboard.writeText(data.address); $('copy-feedback').textContent = '已复制 IP 地址'; }
    catch (_) { $('copy-feedback').textContent = '复制失败，请手动选择地址'; }
    $('copy-feedback').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('copy-feedback').hidden = true; }, 1800);
  }));
  window.addEventListener('pagehide', () => { if (active) active.controller.abort(); });
  if (window.chrome && window.chrome.webview) window.chrome.webview.addEventListener('message', event => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.kind === 'theme') { document.documentElement.dataset.theme = message.light ? 'light' : 'dark'; return; }
    if (typeof message.epoch !== 'string' || !/^[a-f0-9]{32}$/.test(message.epoch)) return;
    if (message.kind === 'epoch') hostEpoch = message.epoch;
    if (message.kind === 'stop') { window.RoseConnectivity.stop(); if (active) active.controller.abort(); hostEpoch = message.epoch; }
    if (message.kind === 'start') { hostEpoch = message.epoch; start(); }
  });
  reset(); render(); toggleControls(false); // No request is made until the user clicks Start.
})();
