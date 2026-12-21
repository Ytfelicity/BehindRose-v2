# Claude IP 防护的判断依据

整理于 2026-12-13。

## 社区讨论提出了哪些问题

[V2EX 的桌面登录求助](https://www.v2ex.com/t/1257363) 描述了电脑与手机的出口检测看似一致、桌面登录仍然失败的经历。这说明用户需要把出口观测和服务连通性分开排查，单个案例不能说明登录失败的原因。

[V2EX 上另一篇 IP 排查复盘](https://www.v2ex.com/t/1207240) 讨论了 IP 分类、WebRTC 和 DNS。该帖发布在推广分区，只用于了解用户关心哪些问题。文中的评分、产品推荐和账号归因均未作为本工具的判定规则。

[Claude Code 的 Windows 用户报告 #15212](https://github.com/anthropics/claude-code/issues/15212) 提到启动时观察到与代理配置不一致的流量。该问题已关闭。这是一份用户报告，无法证明当前版本普遍存在该行为。因此本工具区分终端环境、配置、浏览器和测量请求，未看到进程级证据时不声称已验证 Claude 的实际路由。

## 从 Claude-Guardian 借鉴的设计

参考 [Claude-Guardian 的网络证据与修复指南](https://github.com/Claude-Guardian/Claude-Guardian/blob/636ab9fac5dffcb63c9962cd16fb22ed3b5a0c88/skills/claude-guardian/references/network-and-remedies.md)，在 BehindRose 现有 Windows 服务、配置规划和加密备份上独立实现。程序不依赖或执行该项目的脚本。

- 分别展示保存的配置、端口归属、特定进程的瞬时 TCP 连接、工具箱出口和浏览器样本。来自不同程序、时间和协议的信号不能相互替代。
- 当端口存在歧义、进程归属不明或本机设置无法读取时，暂停代理设置流程。提醒用户先排查具体冲突，合并多个来源重复出现的同一问题。
- 点击一键配置后，本机服务将两项代理变量的修改绑定到原文件、端口和监听进程，复核后再提交。调整后清除旧的检测结论，公网复测由用户主动触发。
- Windows 上使用 [GetExtendedTcpTable](https://learn.microsoft.com/en-us/windows/win32/api/iphlpapi/nf-iphlpapi-getextendedtcptable) 及[按进程归属分类的 TCP 表](https://learn.microsoft.com/en-us/windows/win32/api/iprtrmib/ne-iprtrmib-tcp_table_class)。TCP 表只反映采样时刻的对端关系，无法判定哪个请求对应模型服务或哪个 IP 到达服务端。

## 能够核实的技术边界

| 信号 | 可核实的事实 | 产品如何处理 |
| --- | --- | --- |
| 代理设置 | [Claude Code 网络文档](https://code.claude.com/docs/en/network-config) 说明了代理变量、例外列表、认证和不同接入方式的适用范围。 | 只显示代理类别、本机端口与部分冲突提示。终端摘要由用户主动生成。 |
| IPv4 与 IPv6 | [ipify 文档](https://www.ipify.org/) 区分 IPv4、IPv6 和双栈端点。 | 分别请求专用端点，仅同协议比较。未取得结果显示未知。 |
| IP 质量 | [IPPure 查询接口](https://ippure.com/MyIP-Info-API) 提供针对其所见地址的数据。 | 只展示本次来源资料，不把评分换算成 Claude 账号风险。 |
| WebRTC | [RFC 8828 第 3 节](https://www.rfc-editor.org/rfc/rfc8828.html#section-3) 描述多网卡、分流和应用代理下可能出现额外地址。 | 探测默认关闭。启用后与同协议浏览器出口比较，标出差异。未获取候选地址不会显示已通过。 |
| DNS | [RFC 9076](https://datatracker.ietf.org/doc/html/rfc9076) 解释客户端、递归解析器、权威服务之间的请求链及隐私影响。 | 展示独立采样来源和代表地址，不用解析器数量或与出口的地理差异单独判定泄漏。 |

## 哪些结论不在证据范围内

外部回显服务只能描述访问该服务的请求。即使通过同一代理端口，用户设置的分流仍可能让不同域名走不同出口。相同地址也不保证今后一直相同。服务连通性、账号状态、使用资格和订阅权益需要分别确认。工具不会主动关闭代理去获取所谓真实 IP，也不会自动更改时区、浏览器指纹、账号或操作系统设置。
