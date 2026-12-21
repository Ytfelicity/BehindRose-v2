using System.Diagnostics;
using System.Net;
using System.Net.Http;

namespace BehindRose.Windows;

// The only environment data that can cross the workbench bridge. Do not return
// raw URLs, bypass lists, provider names, paths, exceptions or credentials.
public sealed record ClaudeProxySummary(string Kind, int? Port, bool Split, bool BypassApi, bool Override)
{
    public bool LocalPair { get; init; }

    internal static ClaudeProxySummary Read(Func<string, string?> read)
    {
        string? https = read("HTTPS_PROXY")?.Trim(), http = read("HTTP_PROXY")?.Trim();
        string? proxy = string.IsNullOrEmpty(https) ? http : https;
        bool split = !string.IsNullOrEmpty(https) && !string.IsNullOrEmpty(http) && https != http;
        bool bypass = (read("NO_PROXY") ?? "").Split([',', ' ', '\t', '\r', '\n'], StringSplitOptions.RemoveEmptyEntries)
            .Any(MatchesApi);
        bool custom = new[] { "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY" }
            .Any(key => read(key)?.Trim().ToLowerInvariant() is "true" or "1");
        if (read("ANTHROPIC_BASE_URL")?.Trim() is { Length: > 0 } url)
            custom |= !Uri.TryCreate(url, UriKind.Absolute, out var endpoint) || endpoint.Scheme != "https"
                || endpoint.Host != "api.anthropic.com" || !endpoint.IsDefaultPort || endpoint.PathAndQuery != "/";
        ClaudeProxySummary Summary(string kind, int? port = null) => new(kind, port, split, bypass, custom);

        if (string.IsNullOrEmpty(proxy)) return Summary("none");
        if (!Uri.TryCreate(proxy, UriKind.Absolute, out var uri) || string.IsNullOrEmpty(uri.Host)) return Summary("invalid");
        if (uri.Scheme.StartsWith("socks", StringComparison.OrdinalIgnoreCase)) return Summary("socks");
        if (uri.Scheme is not ("http" or "https") || uri.Port < 1) return Summary("invalid");
        if (!uri.IsLoopback) return Summary("remote");
        return Summary("local", uri.Port) with { LocalPair = http == https && https == $"http://127.0.0.1:{uri.Port}" };
    }

    private static bool MatchesApi(string pattern)
    {
        const string host = "api.anthropic.com";
        if (pattern == "*") return true;
        if (pattern.EndsWith(":443", StringComparison.Ordinal)) pattern = pattern[..^4];
        if (pattern.StartsWith("*.", StringComparison.Ordinal)) pattern = pattern[1..];
        return pattern.StartsWith('.') ? host.EndsWith(pattern, StringComparison.OrdinalIgnoreCase)
            : host.Equals(pattern, StringComparison.OrdinalIgnoreCase);
    }
}

public sealed record ClaudeHealthContext(bool Demo, ClaudeProxySummary? Settings, ClaudeProxySummary? Process, int? ClashPort,
    int? WebViewProxyPort, string ListenerState, SystemProxyHint? SystemProxy)
{
    public static ClaudeHealthContext Inspect(bool demo, ClaudeConfigurationService settings, int? webViewProxyPort = null)
    {
        var port = demo ? null : DetectionProxy.ReadPort();
        return new(demo, settings.InspectProxy(), demo ? null : ClaudeProxySummary.Read(Environment.GetEnvironmentVariable),
            port, webViewProxyPort, demo ? "demo" : ClaudeProxyTarget.Read(port).State, demo ? null : SystemProxyHint.Read());
    }
}
public sealed record ClaudeEndpointResult(string Host, string State, int? Status, long Milliseconds);
public sealed record ClaudeHealthRun(string RunId, string State, int? ProxyPort, ClaudeEndpointResult[] Results, ClaudeExitReport? Exit = null);

/// <summary>Bounded anonymous service and egress checks. Never accepts URLs or proxy
/// addresses from the renderer. A selected Clash route cannot retry direct.</summary>
public sealed class ClaudeHealthRunner
{
    private static readonly string[] Hosts = ["claude.com", "claude.ai", "platform.claude.com", "api.anthropic.com", "downloads.claude.ai"];
    private readonly object gate = new();
    private readonly Func<int?, HttpMessageHandler> handler;
    private Task? pending;
    private CancellationTokenSource? cancellation;
    private ClaudeHealthRun? run;

    public ClaudeHealthRunner() : this(CreateHandler) { }
    internal ClaudeHealthRunner(Func<int?, HttpMessageHandler> handler) => this.handler = handler;
    internal static HttpClientHandler CreateHandler(int? port) => new()
    {
        AllowAutoRedirect = false, UseCookies = false, UseDefaultCredentials = false,
        Proxy = port is int p ? new WebProxy(IPAddress.Loopback.ToString(), p) : null,
        MaxResponseHeadersLength = 32
    };

    public bool Running { get { lock (gate) return run?.State == "running"; } }

    public ClaudeHealthRun Start(string mode, int? clashPort) => Begin(mode, clashPort, null);

    public ClaudeHealthRun StartExit(int expectedPort, int? detectedPort, Func<int, CancellationToken, Task<byte[]>> quality)
    {
        if (expectedPort != detectedPort || expectedPort is < 1 or > 65535)
            throw new InvalidOperationException("Clash 监听端口不可用或已变化，请重新检查。");
        return Begin("clash", detectedPort, quality);
    }

    private ClaudeHealthRun Begin(string mode, int? clashPort, Func<int, CancellationToken, Task<byte[]>>? quality)
    {
        if (mode is not ("clash" or "default")) throw new InvalidDataException("请选择检测路径。");
        if (mode == "clash" && clashPort is not (>= 1 and <= 65535))
            throw new InvalidOperationException("未找到可用的 Clash HTTP 或混合端口。请启动 Clash 后复测，或明确选择默认网络。");
        lock (gate)
        {
            if (Running) throw new InvalidOperationException("已有 Claude 体检正在进行。");
            var current = new ClaudeHealthRun(Guid.NewGuid().ToString("N"), "running", mode == "clash" ? clashPort : null, []);
            var stop = new CancellationTokenSource();
            run = current;
            cancellation = stop;
            pending = Task.Run(() => MeasureAsync(current, stop, quality));
            return current;
        }
    }

    public ClaudeHealthRun Snapshot(string id)
    {
        lock (gate)
        {
            if (run == null || run.RunId != id) throw new InvalidOperationException("本次体检已失效，请重新检测。");
            var result = run;
            if (result.Exit != null) run = run with { Exit = null }; // Only deliver IPs once.
            return result;
        }
    }

    public void Stop(string? id = null)
    {
        lock (gate)
        {
            if (id != null && run?.RunId != id) throw new InvalidOperationException("本次体检已失效，请重新检测。");
            if (run?.Exit != null) run = run with { Exit = null };
            if (!Running) return;
            run = run! with { State = "stopped" };
            cancellation?.Cancel();
        }
    }

    public async Task FinishAsync()
    {
        Task? task;
        lock (gate) { Stop(); task = pending; }
        if (task != null) await task;
    }

    private async Task MeasureAsync(ClaudeHealthRun current, CancellationTokenSource stop, Func<int, CancellationToken, Task<byte[]>>? quality)
    {
        string state = "done";
        ClaudeExitReport? exit = null;
        try
        {
            using var client = new HttpClient(handler(current.ProxyPort)) { Timeout = TimeSpan.FromSeconds(8) };
            if (quality != null)
            {
                exit = await ClaudeExitCheck.Measure(client, current.ProxyPort!.Value, quality, stop.Token);
                return;
            }
            await Task.WhenAll(Hosts.Select(async host =>
            {
                var result = await ProbeAsync(client, host, stop.Token);
                lock (gate)
                    if (run?.RunId == current.RunId && Running)
                        run = run with { Results = [.. run.Results, result] };
            }));
        }
        catch (Exception) { state = "failed"; } // Never forward exception text from proxy or transport.
        finally
        {
            lock (gate)
            {
                if (run?.RunId == current.RunId)
                {
                    if (Running) run = run with { State = state, Exit = exit };
                    cancellation = null;
                }
                stop.Dispose();
            }
        }
    }

    private static async Task<ClaudeEndpointResult> ProbeAsync(HttpClient client, string host, CancellationToken stop)
    {
        var clock = Stopwatch.StartNew();
        ClaudeEndpointResult Result(string state, int? code = null) => new(host, state, code, clock.ElapsedMilliseconds);
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Head, $"https://{host}/");
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, stop);
            return Result("http", (int)response.StatusCode);
        }
        catch (OperationCanceledException) { return Result(stop.IsCancellationRequested ? "stopped" : "timeout"); }
        catch (HttpRequestException error)
        {
            return Result(error.HttpRequestError switch
            {
                HttpRequestError.NameResolutionError => "dns",
                HttpRequestError.SecureConnectionError => "tls",
                HttpRequestError.ProxyTunnelError => "proxy",
                HttpRequestError.ConnectionError => "connection",
                _ => "unknown"
            });
        }
        catch (Exception) { return Result("unknown"); }
    }
}
