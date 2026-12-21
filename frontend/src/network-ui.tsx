import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Copy, Globe2, Monitor, Network, Play, RotateCcw, Square, Waypoints } from 'lucide-react';
import { Button } from '@/components/motion/button';
import { SparkActions } from './reactbits-integration';
import { Connectivity } from './connectivity-ui';
import { IpQuality } from './quality-ui';
import './myip-diagnostics';
import './claude-browser';
import './network-views';

// Render before diagnostics.js binds its established control IDs. Sampling and
// cancellation continue to belong to the existing diagnostics engine.
document.body.dataset.embedded = window.parent !== window ? 'true' : 'false';
// Each branch links to the corresponding evidence. Only the engine updates
// the readouts and the destination of the IP link after a sample.
function ProbeMap() {
  return <div className="probe-map">
    <div className="probe-origin" aria-hidden="true"><Monitor size={25} strokeWidth={1.6}/></div>
    <svg className="probe-paths" viewBox="0 0 122 160" fill="none" aria-hidden="true" preserveAspectRatio="none">
      <path d="M0 80 H33 C75 80 47 24 89 24 H122"/>
      <path d="M0 80 H122"/>
      <path d="M0 80 H33 C75 80 47 136 89 136 H122"/>
    </svg>
    <div className="probe-readings">
      {([['ip', '公网 IP', Globe2], ['dns', 'DNS', Network], ['rtc', 'WebRTC', Waypoints]] as const).map(([id, label, Icon]) =>
        <a key={id} id={'probe-' + id} className="probe-branch" data-state="idle" href={id === 'ip' ? '#ip-task' : '#' + id + '-title'} title={'查看' + label + '详情'}>
          <Icon size={16}/><strong>{label}</strong><span id={'probe-' + id + '-value'}>待检测</span>
        </a>)}
    </div>
  </div>;
}
flushSync(() => createRoot(document.getElementById('network-map')!).render(<ProbeMap/>));
flushSync(() => createRoot(document.getElementById('network-actions')!).render(<SparkActions>
  <Button data-beui id="start" className="detection-primary-action" ripple><Play size={18} fill="currentColor"/><span id="start-label">检测浏览器网络</span></Button>
  <Button data-beui id="stop" className="detection-stop-action" variant="ghost" disabled><Square size={16} fill="currentColor"/>停止检测</Button>
  <div className="network-secondary-actions">
    <Button data-beui id="copy" variant="outline" size="sm" disabled><Copy size={14}/><span id="copy-label">复制报告</span></Button>
    <Button data-beui id="clear" title="仅清空浏览器检测结果" variant="ghost" size="sm"><RotateCcw size={14}/>清空</Button>
  </div>
</SparkActions>));
for (const [section, label] of [['ip', '检测 IP'], ['dns', '检测 DNS'], ['rtc', '检测 WebRTC']] as const) {
  // Render this control once. diagnostics.js owns its label, running state,
  // disabled state and click behavior for independent section sampling.
  flushSync(() => createRoot(document.getElementById(`${section}-actions`)!).render(
    <Button data-beui id={`${section}-run`} variant="outline" size="sm" className="section-run" aria-label={label} data-running="false">
      <Play size={14} className="section-run-play" aria-hidden="true"/>
      <Square size={14} className="section-run-stop" aria-hidden="true"/>
      <span id={`${section}-run-label`}>{label}</span>
    </Button>,
  ));
}
flushSync(() => createRoot(document.getElementById('connectivity-root')!).render(<Connectivity/>));
flushSync(() => createRoot(document.getElementById('quality-root')!).render(<IpQuality/>));
