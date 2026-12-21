# MyIP 检测接入

源码固定为 `jason5ng32/MyIP@a185d1844d28e7535ea3ec5c0277280a77435609`，遵循 MIT 许可并保留作者版权。原文件保存在 `vendor/MyIP/`，生成器逐字提取检测函数，来源及生成内容的 SHA-256 随模块记录。

## 普通 DNS 检测

默认使用 [IPLeak 快速采样](IPLeak-DNS接入.md)，5 次请求和归属查询共用 6 秒上限。手动选择 **多来源快查** 后，下一次 DNS 检测使用下述 MIT 版 MyIP 普通探针，不使用需要密钥的增强服务。

默认四个采样项：ip-api.com、surfsharkdns.com、dns.myipstack.com、fastly.com。失败后按上游顺序尝试 bash.ws、browserleaks、ipleak 和其它采样项的服务。同一轮共享各服务的两次尝试预算；每次生成新子域，四项错峰 200 ms。

每个服务返回一个代表解析器地址，不能据此列出全部系统解析器。卡片显示实际回答的服务以及回退来源。先按实际服务去重，再按 IP 汇总，IPv6 地址规范化后比较。四个采样项可能共用同一个备用服务，因此独立服务数不足四个时标记为未完成。快查不调用额外的归属服务。

单次请求有上游计时限制。宿主适配器对解码后的响应正文设置 256 KiB 上限，快查整轮上限 15 秒。请求不带 Cookie 和 Referrer。停止会取消等待及请求，保留已取得的地址。浏览器网络页只用完整的同来源采样更新地址对比，原始响应不进入历史。

## WebRTC

官方来源与顺序为 Google (`stun.l.google.com:19302`)、BlackBerry (`stun.voip.blackberry.com:3478`)、Twilio (`global.stun.twilio.com`)、Cloudflare (`stun.cloudflare.com`)。四项并行，每源最长五秒，取得第一个 srflx/prflx 映射候选后结束。停止、失败和超时都会关闭 PeerConnection 并清理计时器。

保留候选类型，不能据此把设备判为对称或 Full Cone NAT。不请求摄像头或麦克风。普通复制报告包含来源、出口地址、候选类型及对照结论，不包含完整 SDP 和临时 ICE 凭据。

## 归属与边界

国家和地区仍使用随包 DB-IP 本地库。未调用上游在线 MaxMind 后端，未查询到的机构和 ASN 保持未知。单个代表出口、地址不一致或超时都不是全局安全结论。

此次接入普通 DNS 和 WebRTC，不启用另一个需要 Firebase 用户 Token、服务端 API Key 和额度的增强 DNS 服务。检测保留点击后才采样的现有流程，不自动上传遥测，不修改 Windows DNS、Clash、浏览器策略或路由。

## 验证

- `npm run check`、`npm run build` 验证类型与打包。
- `npm run test:myip-diagnostics` 验证原源码一致性、七个来源的请求及解析、共享重试和回退、五秒超时、取消、四个官方 STUN 配置、首候选和连接关闭。
- `npm test` 验证页面展示、代表地址去重、报告、失败保持未知、停止及迟到响应隔离、八项状态和手机布局。
- 这些自动化检查使用模拟 HTTPS 和 STUN，不将模拟结果当作实际网络通过。
