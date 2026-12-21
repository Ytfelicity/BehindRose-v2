# BehindRose 工作台交互改版

[原帖](https://x.com/bytes032/status/2132069587533361465) 推荐用小红书 UED 的[《52 个设计原则》](https://rpdc.xiaohongshu.com/52-design-principles)审视应用。我们用三个问题逐页检查工作台。用户进来后，能否选对任务？执行过程中，能否看出进度并随时停下？操作结束后，能否判断结果适用于哪个出口、接下来该做什么？

## 从问题到改动

| 旧版遇到的问题 | 采用的原则 | 新版行为 |
| --- | --- | --- |
| 还没选代理端口，首屏就出现禁用的体检按钮。顶部入口只能把长页滚到另一段。 | [席克定律](https://rpdc.xiaohongshu.com/52-design-principles/hicks-law) | 默认显示浏览器网络，主操作无需填写端口。IP 质量与网站连通性可直接切换，三个工具各自保留状态。 |
| 浏览器选项在另外两项检测上也能打开，用户难以判断设置控制谁。 | [映射关系](https://rpdc.xiaohongshu.com/52-design-principles/mapping) | 浏览器检测项、代理出口和网站分组分别放在对应视图中。单独重测 IP、DNS 或 WebRTC 时保留其他结果及采样时间。 |
| 长时间 DNS 采样过程中，离开结果区后难找回当前任务。 | [反馈环](https://rpdc.xiaohongshu.com/52-design-principles/feedback-loop) | 默认 DNS 只采 5 次，最长 6 秒。单项按次数显示进度，整组同时显示 DNS 进度和任务数。标签标出运行中的检测，底栏可返回任务。网站检测接替浏览器采样前会在按钮上说明。 |
| 未检测和未取得结果都显示成空白格。 | [渐进呈现](https://rpdc.xiaohongshu.com/52-design-principles/progressive-disclosure) | 首次打开仅显示操作与请求范围。有数据后才显示结果、地址变化和复制操作。未选项目与缺失证据分开标示。 |
| 具体异常和修改范围被详细参数淹没。 | [倒金字塔结构](https://rpdc.xiaohongshu.com/52-design-principles/inverted-pyramid) | 浏览器结果先给结论与待核对项。网站支持筛选未响应或中止的目标。系统预览先显示退出提醒与改动对照，TUN 参数可展开。 |
| 清空浏览器报告会连带删除网站结果，换了出口后容易误读之前的分数。 | [宽容性](https://rpdc.xiaohongshu.com/52-design-principles/forgiveness) | 清空、停止和复制按检测范围处理。IP 质量明确区分指定代理和系统网络，输入错误即时提示，切换出口后标出上次报告。 |
| 窄窗口中的操作区被挤压。 | [菲茨定律](https://rpdc.xiaohongshu.com/52-design-principles/fittss-law) | 主操作保留在首屏。窄窗口里线路图改为三个状态格，按钮加宽。可用键盘打开检测选项、查看来源，按 Escape 后焦点回到入口。 |

## 为什么两种配置的确认方式不同

Claude Code 的主按钮只处理当前用户的两项代理变量。自动核对本机端口、备份和复核仍由原配置服务负责。成功后可以选择核对出口，查看这一步不会发出探测请求。代理出口、内置浏览器和进程连接分别说明观测范围。IP 风险分值无法预测账号状态。

系统 DNS 可能改动 Clash 文件和浏览器策略。工作台先显示差异，确认后才提交。完整恢复、撤销单次防护和 Claude Code 恢复分开进入，避免误选覆盖范围。

## 可复测的验收依据

- [工作台首屏](images/screenshots/network.png)、[Claude Code](images/screenshots/claude.png)、[系统配置](images/screenshots/configuration.png)、[配置预览](images/screenshots/configuration-preview.png)和[恢复记录](images/screenshots/restore.png)使用当前源码与内存演示服务生成。[拍摄记录](images/screenshots/provenance.json)包含源码摘要和外部请求计数。
- [布局与路径测试](../frontend/tests/ux.test.mjs)覆盖 9 个页面、18 种宽度，共 162 组，包括 320、393、768、1280 和 1920 像素。检查主按钮、文字截断、横向溢出、焦点、历史返回、单测 IP 和进行中任务的状态保留。
- [检测回归](../frontend/tests/console.test.mjs)、[网站](../frontend/tests/connectivity-ui.test.mjs)、[IP 质量](../frontend/tests/quality-ui.test.mjs)和[Claude](../frontend/tests/claude-health-ui.test.mjs)用本地模拟数据覆盖失败、停止、出口差异和隐私选项。[桌面测试](../src/BehindRose.Desktop/WorkbenchWindow.Smoke.cs)通过 WebView2 检查资源、视图、演示写入与恢复。

以上验证针对界面和操作行为。未进行真人可用性研究，也未据此推断任务耗时或转化率。
