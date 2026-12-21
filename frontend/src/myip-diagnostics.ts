import { IPLEAK_DNS_MODES, IPLEAK_DNS_PROVIDERS, runIpLeakDns } from './ipleak-dns';
import { crosscheckDns, initialCrosscheck, summarizeCrosscheck } from './dns-crosscheck';
import { createBrowserHistory } from './browser-history';
import { MYIP_STUN_PROVIDERS, probeMyIPRtc } from './vendor/myip-webrtc.mjs';

const bridge = {
  dnsModes: IPLEAK_DNS_MODES,
  dnsProviders: IPLEAK_DNS_PROVIDERS,
  stunProviders: MYIP_STUN_PROVIDERS,
  probeDns: runIpLeakDns,
  crosscheckDns, initialCrosscheck, summarizeCrosscheck,
  history: createBrowserHistory(),
  probeRtc: probeMyIPRtc,
};

declare global { interface Window { RoseMyIP: typeof bridge; } }
window.RoseMyIP = bridge;
