import { MYIP_DNS_PROVIDERS, runMyIPDns, type MyIPDnsSourceResult } from './vendor/myip-dns.mjs';

type Sample = Omit<MyIPDnsSourceResult, 'status'> & { status: MyIPDnsSourceResult['status'] | 'idle' };
export function initialCrosscheck(): Sample[] {
  return MYIP_DNS_PROVIDERS.map(({ id, name }, slot) => ({ slot, sourceId: id, sourceName: name, status: 'idle', note: '等待检测' }));
}

export function summarizeCrosscheck(sources: Sample[]) {
  // Multiple fallback slots can point at a single cached probe. Count it once,
  // but keep each requested slot's attempted source trail for troubleshooting.
  const providers = new Set<string>(), addresses = new Map<string, string[]>();
  for (const source of sources) {
    if (source.status !== 'ready' || !source.address || providers.has(source.sourceId)) continue;
    providers.add(source.sourceId);
    const key = source.address.includes(':') ? new URL('https://[' + source.address + ']/').hostname.slice(1, -1) : source.address;
    const names = addresses.get(key) ?? [];
    names.push(source.sourceName);
    addresses.set(key, names);
  }
  const rows = Array.from(addresses, ([address, sources]) => ({ address, sources }));
  return { rows, distinct: providers.size, complete: providers.size === MYIP_DNS_PROVIDERS.length };
}

export async function crosscheckDns(signal: AbortSignal, publish: (sources: Sample[]) => void) {
  const sources = initialCrosscheck();
  const timeout = AbortSignal.timeout(15000);
  const combined = AbortSignal.any([signal, timeout]);
  const results = await runMyIPDns(combined, row => {
    if (combined.aborted) return;
    sources[row.slot] = row;
    publish([...sources]);
  });
  return results.map((row, index) => {
    if (sources[index].status === 'ready') return sources[index];
    if (timeout.aborted && !signal.aborted && row.status === 'cancelled')
      return { ...row, status: 'unavailable' as const, note: '达到本轮时间上限' };
    return row;
  });
}
