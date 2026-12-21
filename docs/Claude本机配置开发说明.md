# Claude Code 一键配置

默认入口位于 `claude-quick.tsx`。打开页面不会读取 Claude 配置、启动进程或访问网络。点击一次后，界面锁定重复提交，只发出一次 `claude-proxy-configure` 操作。该操作通过本机会话校验，不接受端口、路径、接入方式、预览编号或其他参数。

- `LocalApp` 复用工作台的配置操作锁并使旧预览失效。`ReadClaudeTarget` 自动查找当前会话中的 Clash Verge 及其 HTTP 或混合端口。用 Windows TCP 表核对端口是否唯一归属已识别的 Mihomo 系列进程。进程名不能证明文件的数字签名。
- 服务模式下，Windows 可能拒绝普通用户通过 `Process.StartTime` 读取启动时间。仅当读取已识别进程的启动时间被拒时，工具向本机 [Win32_Process](https://learn.microsoft.com/en-us/windows/win32/cimwin32prov/win32-process) 查询该 PID 的进程号、文件名和创建时间。按 [CIM_DATETIME](https://learn.microsoft.com/en-us/windows/win32/wmisdk/cim-datetime) 的分钟偏移换算为 UTC，然后重新核对监听表。查询最多等 2 秒，不缓存身份，不读取命令行，也不请求提权。信息不完整、进程变化或无法确认时停止写入。
- `ClaudeConfigurationService.ConfigureProxy` 在服务内部构造只修改 `HTTP_PROXY` 和 `HTTPS_PROXY` 的方案，核对原始文件、端口、PID 和进程启动时间。验证加密备份后、写入前再次核对。未改变时不写入。结果分为已应用、无需修改、已阻止、需复核或失败。界面只接收端口、状态和脱敏提示，不接收备份内容。
- 新版主流程不再需要客户端预览或勾选确认。旧版的分步命令保留兼容性。恢复操作仍要求选择备份、预览变化并单独确认。若存在旧版时区记录，桌面端可在恢复页查看和恢复。代理配置不会触及时区。
- 工作台和开发服务器不再提供图文页、脚本、图片或下载包。旧版本素材保留在源码历史中，构建时排除。桌面冒烟测试检查资源清单、失效路由和实际按钮点击。

## IP 防护

- `claude-process-check` 不接受参数。明确点击后才读取当前会话中同名 claude.exe 的已建立 TCP 连接，不采集命令行或请求内容。对照目标是 127.0.0.1 和当时核实的代理端口。数据在本机按 PID 筛选，Windows 返回的连接表在计数后清空。只返回计数、时间、当前代理端口及状态。进程或端口在采样时发生变化则丢弃，失败与无连接分别表示。不据此判断是否直连。
- `claude-ip-start` 只接受前一次读取的端口，后端复核 Clash 正在运行且端口与独立读取值相同。复用 Claude 任务编号和取消机制，结果中的 IP 仅向对应任务的首次完成查询交付。退出页面、执行配置、更新及关闭程序会请求取消。演示模式拒绝探测。
- `ClaudeExitCheck` 通过显式回环代理查询 ipify 的两个专用端点，禁止跳转，响应限制 1 KiB。同时调用隔离的 IPPure 客户端，仅取受限的结果字段。两种来源失败互不覆盖。未取得合法地址前不启动浏览器对照。
- `claude-privacy.ts` 按地址族比较。浏览器采样使用现有 /network 框架，显式选择后才执行，不更新浏览器网络页的报告或历史。采样身份包含实际 DNS 来源。当前只在页面内存保留参考和最近结果。
- `claude-ip-port` 不接收参数。用户主动开启后，页面定期确认本机监听端口和进程类别，不触发公网请求或系统修改，也不会定时调用 `claude-process-check`。[使用与限制](使用说明.md#claude-ip-防护)
- `--claude-ip-loopback` 单独运行本机回环测试。临时代理只绑定 127.0.0.1 的系统分配端口，核对两个回显域名的 CONNECT 请求后返回 502，不向上游转发。IPPure 使用模拟失败响应。这个测试与不打开套接字的 `--claude-health-offline` 分开。

## 网络体检

- `claude-health-inspect` 只返回脱敏的用户设置、进程代理分类、Windows HTTPS 代理提示、当前 Clash 监听端口、归属类别和内置页面启动参数。只读当前用户的系统代理注册表选项，不执行 PAC 脚本。WebView2 端口为正数表示已指定本机代理，0 表示系统默认，null 表示开发浏览器。
- `claude-health-start` 仅接受 clash 或 default。后端独立读取 Clash 端口，目标固定为五个官方 HTTPS 根地址。后台任务并行执行 HEAD，保留首个状态码，不跟随跳转、不使用 Cookie、不关闭 TLS 校验。状态和停止操作须携带本轮编号。演示模式拒绝联网，配置执行和更新会停止任务。
- 浏览器探测位于原有的 /network 文档。无凭据跨域 HEAD 跟随跳转，状态码不可见，工作台 CSP 不变。两类探测均不访问自定义网关或模型接口路径，不能确认 Claude 进程的实际路由。
- 终端命令由用户手动运行。页面只接受固定格式摘要，不发送到后端。一键配置与体检互相独立。
- `--claude-offline` 用临时文件模拟拒绝访问、服务身份变化、备份和恢复。Windows 下可另外运行测试程序的 `--claude-wmi-self`，用当前测试进程验证本机 WMI 查询和创建时间换算。
- 验证请运行 `--claude-health-offline`、`node tests/local-workbench.test.mjs` 及 frontend 下的 `npm run test:claude-health`。本机工作台启动后用 `npm run test:claude-health-ui` 运行网络请求均被模拟的浏览器测试。

## Claude 设置服务边界

- 不调用 HttpClient、Socket、Clash 控制器或进程启动接口，不读取登录凭据文件。
- 只修改当前用户或 CLAUDE_CONFIG_DIR 下的 settings.json。候选端口从本机 Clash 配置读取，不探测端口或检测节点。
- 保留模式不改服务地址、令牌、模型、插件或权限；官方模式只移除明确列入预览的接入覆盖。外部环境和组织限制存在冲突时停止。
- 预览和状态不展示配置值、端点或密钥；完整修改前后快照仅保存在服务内部及当前 Windows 用户的 DPAPI 加密备份中。
- 应用前比较原文件、核验加密备份，再原子写入并复读确认。恢复时拒绝覆盖后续修改，恢复本身也有备份。
- 演示服务使用独立临时目录和假数据，不读真实用户配置。测试通过 stdio 调用演示接口，不启动 HTTP 服务或桌面应用。

## 仅离线验证

依赖已安装时使用 --no-restore 构建，不调用项目的联网安装或诊断脚本。建议关闭 .NET 遥测与工作负载更新通知。

```powershell
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE = 'true'
dotnet build BehindRose.slnx --no-restore -c Release -p:NuGetAudit=false
dotnet tests/BehindRose.Tests/bin/Release/net10.0-windows/BehindRose.Tests.dll --claude-offline
dotnet tests/BehindRose.Tests/bin/Release/net10.0-windows/BehindRose.Tests.dll --claude-timezone-offline
dotnet tests/BehindRose.Tests/bin/Release/net10.0-windows/BehindRose.Tests.dll --claude-health-offline
node tests/claude-workbench.test.mjs
```

前端在 frontend 目录运行：

```powershell
node node_modules/typescript/bin/tsc --noEmit
node tests/claude-setup.test.mjs
node tests/claude-health.test.mjs
node build.mjs
```

离线测试使用临时文件、模拟状态和本机加密，不修改真实用户配置或时区。使用 `BehindRose.exe --smoke-test` 可验证打包后的 WebView2 按钮、单次备份、重复点击、恢复和资源排除。测试不验证真实账号、网络出口或模型调用。
