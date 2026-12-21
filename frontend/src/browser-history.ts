type Sample = { status: string };
type Input = {
  selected: { ip: boolean; dns: boolean; rtc: boolean };
  ip4: Sample & { address: string }; ip6: Sample & { address: string };
  dns: Sample & { cross?: boolean; mode?: 'quick' | 'continuous' | 'cross'; sources: { sourceId: string }[]; rows: { address: string; sources: string[] }[] };
  rtc: (Sample & { name: string; addresses: string[] })[];
};
type Baseline = { time: string; path: string; values: string[] };
type Delta = { name: string; previous?: string; state: 'first' | 'changed' | 'same' | 'unknown' | 'different'; detail: string };

function list(values: string[]) {
  return values.slice(0, 5).join('、') + (values.length > 5 ? ' 等 ' + values.length + ' 项' : '');
}

// Keep a single successful reference per measurement type. Do not store raw
// network responses, SDP, session identifiers, or unselected sections.
export function createBrowserHistory() {
  const baseline = new Map<string, Baseline>();
  return {
    clear: () => baseline.clear(),
    record(time: string, input: Input) {
      const { selected, ip4, ip6, dns, rtc } = input;
      const rows: Delta[] = [];
      function compare(name: string, path: string, ready: boolean, values: string[]) {
        const before = baseline.get(name);
        const unique = [...new Set(values.filter(Boolean))].sort();
        if (!ready || !unique.length) {
          rows.push({ name, state: 'unknown', detail: '本次数据不完整，保留上一次有效记录。' });
          return;
        }
        baseline.set(name, { time, path, values: unique });
        if (!before) { rows.push({ name, state: 'first', detail: '已记录，下次检测时对比。' }); return; }
        if (before.path !== path) {
          rows.push({ name, state: 'different', detail: '采样方式或实际来源已变化，本次重新记录。' });
          return;
        }
        const added = unique.filter(value => !before.values.includes(value));
        const removed = before.values.filter(value => !unique.includes(value));
        const detail = [added.length && '新增 ' + list(added), removed.length && '本次未观察到 ' + list(removed)].filter(Boolean).join('。');
        rows.push({ name, previous: before.time, state: detail ? 'changed' : 'same', detail: detail || '地址未变化' });
      }
      if (selected.ip) {
        compare('IPv4', 'ipify', ip4.status === 'ready', [ip4.address]);
        compare('IPv6', 'ipify', ip6.status === 'ready', [ip6.address]);
      }
      if (selected.dns) {
        const path = (dns.mode ?? (dns.cross ? 'cross' : 'continuous')) + ':' + dns.sources.map(source => source.sourceId).sort().join(',');
        compare('DNS', path, dns.status === 'ready', dns.rows.map(row => row.address));
      }
      if (selected.rtc) {
        for (const row of rtc) compare('WebRTC · ' + row.name, row.name, row.status === 'ready', row.addresses);
      }
      return rows;
    },
  };
}
