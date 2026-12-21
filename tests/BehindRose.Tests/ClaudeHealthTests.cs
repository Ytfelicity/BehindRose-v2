using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using BehindRose.Windows;

internal static class ClaudeHealthTests
{
    private static void Require(bool value, string message)
    {
        if (!value) throw new InvalidOperationException(message);
    }
    private static void Reject(Action action)
    {
        try { action(); }
        catch (Exception e) when (e is InvalidOperationException or InvalidDataException) { return; }
        throw new Exception("Expected invalid operation to be rejected.");
    }

    private sealed class FakeHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> reply) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) => reply(request, token);
    }

    private static void TargetTests()
    {
        Require(SystemProxyHint.Parse(true, "http=127.0.0.1:7901;https=127.0.0.1:7902", null) == new SystemProxyHint("local", 7902), "HTTPS port must win.");
        Require(SystemProxyHint.Parse(false, "127.0.0.1:7900", null) == new SystemProxyHint("off", null), "Disabled stale value leaked.");
        Require(SystemProxyHint.Parse(true, "127.0.0.1:7900", "https://private.invalid").Kind == "pac", "PAC must remain indeterminate.");
        Require(SystemProxyHint.Parse(true, "https=127.0.0.1:7897;https=127.0.0.1:7898", null).Kind == "unknown", "Ambiguous system port accepted.");
        Require(SystemProxyHint.Parse(true, "private.invalid:9876", null) == new SystemProxyHint("other", null), "Non-loopback proxy exposed.");
        var target = new ClaudeProxyTarget(7897, 9876, 100, "recognized");
        Require(target.Matches(target) && !target.Matches(target with { Port = 7898 })
            && !target.Matches(target with { ProcessId = 1234 }) && !target.Matches(target with { StartTicks = 101 })
            && !target.Matches(target with { State = "other" }), "Plan no longer binds to port, owner and process start.");
        Require(!new ClaudeProxyTarget(7897, 0, 0, "unknown").Matches(new(7897, 0, 0, "unknown")), "Unknown listener trusted.");
        Require(ClaudeProxyTarget.Read(null).State == "missing", "Invalid port should skip OS lookup.");
        byte[] rows = new byte[4 + 4 * 24];
        rows[0] = 4;
        for (int i = 0; i < 4; ++i)
        {
            var row = rows.AsSpan(4 + i * 24, 24);
            if (i == 0) IPAddress.Loopback.GetAddressBytes().CopyTo(row[4..]);
            if (i == 1) new byte[] { 192, 0, 2, 1 }.CopyTo(row[4..]);
            BinaryPrimitives.WriteUInt16BigEndian(row[8..], (ushort)(i == 2 ? 9876 : 7897));
            BinaryPrimitives.WriteInt32LittleEndian(row[20..], i + 1000);
        }
        Require(ClaudeProxyTarget.Owners(rows, false, 7897).SetEquals([1000,1003]), "Expected only IPv4 loopback and wildcard owners.");
        Reject(() => ClaudeProxyTarget.Owners(rows.AsSpan(0, rows.Length - 1), false, 7897));
        byte[] ipv6 = new byte[4 + 56];
        ipv6[0] = 1;
        BinaryPrimitives.WriteUInt16BigEndian(ipv6.AsSpan(24), 7897);
        BinaryPrimitives.WriteInt32LittleEndian(ipv6.AsSpan(56), 2001);
        Require(ClaudeProxyTarget.Owners(ipv6, true, 7897).SetEquals([2001]), "Missing wildcard IPv6 owner.");
        ipv6[19] = 1;
        Require(ClaudeProxyTarget.Owners(ipv6, true, 7897).Count == 0, "IPv6 loopback has no IPv4 binding.");
    }

    private static byte[] Peers(bool ipv6, params (int Owner, string Address, int Port, int State)[] peers)
    {
        int stride = ipv6 ? 56 : 24;
        var table = new byte[4 + peers.Length * stride];
        BinaryPrimitives.WriteInt32LittleEndian(table, peers.Length);
        for (int i = 0; i < peers.Length; i++)
        {
            var peer = peers[i];
            var row = table.AsSpan(4 + i * stride, stride);
            BinaryPrimitives.WriteInt32LittleEndian(row[(ipv6 ? 48 : 0)..], peer.State);
            IPAddress.Parse(peer.Address).GetAddressBytes().CopyTo(row[(ipv6 ? 24 : 12)..]);
            BinaryPrimitives.WriteUInt16BigEndian(row[(ipv6 ? 44 : 16)..], (ushort)peer.Port);
            BinaryPrimitives.WriteInt32LittleEndian(row[^4..], peer.Owner);
        }
        return table;
    }

    private static void ConnectionTests()
    {
        var target = new ClaudeProxyTarget(7897, 19191, 100, "recognized");
        static Dictionary<int,long> Clients() => new() { [445566] = 123, [445577] = 456 };
        static byte[] Rows(AddressFamily family) => family == AddressFamily.InterNetwork
            ? Peers(false, (445566, "127.0.0.1", 7897, 5), (445577, "192.0.2.44", 443, 5),
                (445566, "127.0.0.1", 7898, 5), (100, "127.0.0.1", 7897, 5), (445566, "192.0.2.55", 80, 11))
            : Peers(true, (445566, "2001:db8::abcd", 443, 5), (445566, "::1", 7897, 5), (445577, "::ffff:127.0.0.1", 7897, 5));
        var report = ClaudeConnectionReport.Capture(Clients, () => target, Rows, true);
        Require(report is { State: "observed", Processes: 2, ProxyPort: 7897, Matched: 2, OtherLoopback: 2, NonLoopbackV4: 1, NonLoopbackV6: 1 },
            "TCP snapshot must count only matching clients and established peers.");
        string json = JsonSerializer.Serialize(report with { At = DateTimeOffset.UnixEpoch });
        Require(!json.Contains("192.0.2.") && !json.Contains("2001:db8") && !json.Contains("445566") && !json.Contains("19191"), "Peer information escaped.");
        var unclear = ClaudeConnectionReport.Capture(Clients, () => target with { State = "other" }, Rows, false);
        Require(unclear is { State: "observed", ProxyPort: null, Matched: 0, OtherLoopback: 2, NonLoopbackV6: 0 }, "Unknown listener gave a positive match.");
        Require(ClaudeConnectionReport.Capture(() => [], () => throw new Exception(), _ => throw new Exception(), true).State == "not-found",
            "No clients should skip connection lookup.");
        Require(ClaudeConnectionReport.Capture(Clients, () => target, _ => [1, 2], false).State == "unknown", "Bad table misreported as no connections.");
        int calls = 0;
        var changed = ClaudeConnectionReport.Capture(Clients, () => target with { StartTicks = ++calls }, Rows, true);
        Require(changed is { State: "changed", Matched: 0 }, "Listener process changed during capture.");
        calls = 0;
        var restarted = ClaudeConnectionReport.Capture(() => new() { [445566] = ++calls }, () => target, Rows, false);
        Require(restarted is { State: "changed", Matched: 0 }, "Client process changed during capture.");
        Require(ClaudeConnectionReport.Inspect(true).State == "demo", "Demo must skip the real process list.");
        Console.WriteLine("PASS Claude TCP: bounded process snapshot, mixed IPv4/IPv6, process changes, missing data, no addresses returned.");
    }

    public static async Task Run()
    {
        TargetTests();
        ConnectionTests();
        var marker = Guid.NewGuid().ToString("N");
        var environment = new Dictionary<string, string>
        {
            ["HTTPS_PROXY"] = new UriBuilder("http", "127.0.0.1", 9876) { UserName = "fixture", Password = marker }.Uri.AbsoluteUri,
            ["HTTP_PROXY"] = "http://localhost:1234",
            ["NO_PROXY"] = "localhost, .anthropic.com:443, private.invalid",
            ["ANTHROPIC_BASE_URL"] = "https://private.invalid/secret"
        };
        ClaudeProxySummary Summary() => ClaudeProxySummary.Read(key => environment.GetValueOrDefault(key));
        Require(Summary() == new ClaudeProxySummary("local", 9876, true, true, true), "HTTPS precedence or local classification failed.");
        string serialized = JsonSerializer.Serialize(Summary());
        Require(!serialized.Contains("private") && !serialized.Contains(marker) && !serialized.Contains("fixture"), "Raw environment escaped");
        environment["HTTPS_PROXY"] = "socks5://localhost:1234";
        environment["NO_PROXY"] = "api.anthropic.com.invalid,.anthropic.com:444";
        environment["ANTHROPIC_BASE_URL"] = "https://api.anthropic.com";
        Require(Summary() == new ClaudeProxySummary("socks", null, true, false, false), "SOCKS/exception classification failed.");
        environment["HTTPS_PROXY"] = "not a proxy";
        Require(Summary().Kind == "invalid", "Unexpected proxy accepted.");
        environment.Clear();
        Require(Summary() == new ClaudeProxySummary("none", null, false, false, false), "Missing overrides are normal.");
        environment["HTTPS_PROXY"] = "http://127.0.0.1:9876";
        Require(!Summary().LocalPair, "A single variable is not a matched pair.");
        environment["HTTP_PROXY"] = environment["HTTPS_PROXY"];
        Require(Summary().LocalPair, "Could not verify exact local pair.");
        var demo = ClaudeHealthContext.Inspect(true, ClaudeConfigurationService.CreateDemo());
        Require(demo.ListenerState == "demo" && demo.SystemProxy == null, "Demo consulted host networking.");
        Require(demo is { Demo:true, Settings.Override:true, Process:null, ClashPort:null } && !JsonSerializer.Serialize(demo).Contains("gateway"), "Demo must be isolated and redacted.");

        using var configured = ClaudeHealthRunner.CreateHandler(9876);
        Require(!configured.AllowAutoRedirect && !configured.UseCookies && !configured.UseDefaultCredentials
            && configured.ServerCertificateCustomValidationCallback == null && configured.UseProxy
            && configured.Proxy?.GetProxy(new Uri("https://claude.ai/")) == new Uri("http://127.0.0.1:9876/"), "Transport defaults changed.");
        var seen = new List<string>();
        var runner = new ClaudeHealthRunner(port => new FakeHandler((request, token) =>
        {
            var uri = request.RequestUri!;
            Require(port == 9876 && request.Method == HttpMethod.Head && uri.Scheme == "https"
                && uri.IsDefaultPort && uri.PathAndQuery == "/" && request.Content == null && !request.Headers.Any(), "Unexpected request");
            seen.Add(uri.Host);
            return uri.Host switch
            {
                "api.anthropic.com" => throw new HttpRequestException(HttpRequestError.SecureConnectionError, "fixture private"),
                "platform.claude.com" => throw new HttpRequestException(HttpRequestError.NameResolutionError, "private"),
                "claude.com" => throw new HttpRequestException(HttpRequestError.ProxyTunnelError, "private"),
                "downloads.claude.ai" => throw new OperationCanceledException(),
                "claude.ai" => Task.FromResult(new HttpResponseMessage(HttpStatusCode.Forbidden)),
                _ => throw new Exception("Unknown destination")
            };
        }));
        Reject(() => runner.Start("clash", null));
        Reject(() => runner.Start("arbitrary", 9876));
        var run = runner.Start("clash", 9876);
        for (int i = 0; i < 200 && runner.Running; i++) await Task.Delay(10);
        var finished = runner.Snapshot(run.RunId);
        Require(finished is { State:"done", Results.Length:5 } && seen.Distinct().Count() == 5, "Did not check all five distinct endpoints.");
        Require(finished.Results.Select(row => row.State).Order().SequenceEqual(["dns", "http", "proxy", "timeout", "tls"]), "Transport classification failed.");
        Require(finished.Results.Single(row => row.State == "http").Status == 403 && !JsonSerializer.Serialize(finished).Contains("private"), "HTTP response or redaction failed.");
        await runner.FinishAsync();

        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var waiting = new ClaudeHealthRunner(_ => new FakeHandler(async (_, token) =>
        {
            started.TrySetResult();
            await Task.Delay(Timeout.Infinite, token);
            throw new Exception("Should be cancelled");
        }));
        var first = waiting.Start("default", 7897);
        await started.Task.WaitAsync(TimeSpan.FromSeconds(3));
        Require(first.ProxyPort == null, "Default must not use detected override.");
        Reject(() => waiting.Start("default", null));
        Reject(() => waiting.Stop(run.RunId));
        Require(waiting.Running, "Stale stop must not cancel another run.");
        waiting.Stop(first.RunId);
        await waiting.FinishAsync().WaitAsync(TimeSpan.FromSeconds(3));
        Require(waiting.Snapshot(first.RunId) is { State:"stopped", Results.Length:0 }, "Late cancellation changed results.");
        await ExitTests();
        Console.WriteLine("PASS Claude health: offline proxy summary, five fixed anonymous HEAD requests, error mapping, isolation and scoped cancellation.");
    }

    // Explicit Windows integration check for the actual COM query. No Clash
    // instance or privileges are required, and no other process is queried.
    public static void WmiSelf()
    {
        using var self = System.Diagnostics.Process.GetCurrentProcess();
        var start = self.StartTime.ToUniversalTime().Ticks;
        long previous = 0;
        for (int i = 0; i < 3; i++)
        {
            var row = ServiceProcessInfo.Read(self.Id) ?? throw new Exception("Local WMI process query unavailable.");
            Require(row.ProcessId == self.Id && string.Equals(row.ImageName, self.ProcessName + ".exe",
                StringComparison.OrdinalIgnoreCase), "WMI identity disagrees with the current process.");
            Require(row.TryStartTicks(out var created) && Math.Abs(created - start) < TimeSpan.TicksPerMillisecond,
                "WMI and direct process creation times disagree.");
            Require(previous == 0 || previous == created, "WMI process creation time changed during the check.");
            previous = created;
        }
        Console.WriteLine("PASS Claude WMI: three stable identity reads of this test process matched Windows process timing.");
    }

    public static async Task Loopback()
    {
        // Real HTTP proxy handshake, no upstream connection. Reject each
        // CONNECT locally, without terminating TLS or changing OS settings.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        Require(ClaudeProxyTarget.Read(port).State == "other", "Non-Mihomo local test listener incorrectly identified.");
        using (var clientSocket = new TcpClient(AddressFamily.InterNetwork))
        {
            await clientSocket.ConnectAsync(IPAddress.Loopback, port, timeout.Token);
            using var serverSocket = await listener.AcceptTcpClientAsync(timeout.Token);
            var observed = ClaudeConnectionReport.Capture(() => new() { [System.Environment.ProcessId] = 1 },
                () => new ClaudeProxyTarget(port, System.Environment.ProcessId, 1, "recognized"), ClaudeTcpTable.Connections, false);
            Require(observed is { State: "observed", Matched: 1, OtherLoopback: >= 1 }, "Windows TCP snapshot did not classify the loopback fixture.");
        }
        using var handler = ClaudeHealthRunner.CreateHandler(port);
        foreach (var host in new[] { "api.ipify.org", "api6.ipify.org" })
        {
            var uri = new Uri("https://" + host + "/");
            Require(handler.UseProxy && handler.Proxy?.IsBypassed(uri) == false
                && handler.Proxy.GetProxy(uri) == new Uri("http://127.0.0.1:" + port), "Loopback proxy must be explicit.");
        }
        using var client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(5) };
        var run = ClaudeExitCheck.Measure(client, port, (_, _) => throw new IOException("IPPure disabled in loopback fixture"), timeout.Token);
        var requests = new HashSet<string>();
        for (int i = 0; i < 2; ++i)
        {
            using var peer = await listener.AcceptTcpClientAsync(timeout.Token);
            await using var stream = peer.GetStream();
            using var reader = new StreamReader(stream, Encoding.ASCII, leaveOpen: true);
            requests.Add(await reader.ReadLineAsync(timeout.Token) ?? "");
            while (await reader.ReadLineAsync(timeout.Token) is { Length: > 0 } line)
                Require(!line.Contains("Authorization", StringComparison.OrdinalIgnoreCase) && !line.Contains("Cookie", StringComparison.OrdinalIgnoreCase), "Unexpected credentials.");
            await stream.WriteAsync("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"u8.ToArray(), timeout.Token);
        }
        var result = await run;
        Require(requests.SetEquals(["CONNECT api.ipify.org:443 HTTP/1.1", "CONNECT api6.ipify.org:443 HTTP/1.1"]), "Unexpected tunnel targets.");
        Require(!listener.Pending() && result is { Ipv4: null, Ipv6: null, Quality: null }, "Proxy errors must leave both addresses unknown.");
        Console.WriteLine("PASS Claude IP: both address checks used the loopback proxy. Local 502 responses produced no exit IP.");
    }

    private static async Task ExitTests()
    {
        var addresses = new HashSet<string>();
        var runner = new ClaudeHealthRunner(port => new FakeHandler((request, token) =>
        {
            var uri = request.RequestUri!;
            Require(port == 7897 && request.Method == HttpMethod.Get && uri.Scheme == "https" && uri.IsDefaultPort
                && uri.PathAndQuery == "/?format=json" && request.Headers.Authorization == null && request.Content == null, "Egress request contract");
            addresses.Add(uri.Host);
            var ip = uri.Host == "api.ipify.org" ? "1.1.1.1" : "2606:4700:4700::1111";
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new { ip })) });
        }));
        Task<byte[]> Quality(int port, CancellationToken token)
        {
            Require(port == 7897, "Quality query missed explicit port");
            return Task.FromResult(JsonSerializer.SerializeToUtf8Bytes(new { ip = "1.1.1.1", countryCode = "us", fraudScore = 0, isResidential = false, asn = 13335, userAgent = "not-a-public-field" }));
        }
        Reject(() => runner.StartExit(7897, null, Quality));
        Reject(() => runner.StartExit(7897, 7898, Quality));
        Reject(() => runner.StartExit(0, 0, Quality));
        Require(addresses.Count == 0, "No probes before successful port comparison");
        var started = runner.StartExit(7897, 7897, Quality);
        for (int i = 0; i < 200 && runner.Running; i++) await Task.Delay(10);
        var result = runner.Snapshot(started.RunId);
        Require(result is { State: "done", Results.Length: 0, Exit: { Ipv4: "1.1.1.1", Ipv6: "2606:4700:4700::1111",
            Quality: { Ip: "1.1.1.1", CountryCode: "US", Residential: false, Asn: 13335, FraudScore: 0 } } }, "Address or IPPure summary missing");
        Require(addresses.SetEquals(["api.ipify.org", "api6.ipify.org"]), "Unexpected egress endpoint");
        Require(!JsonSerializer.Serialize(result).Contains("not-a-public-field"), "Raw IPPure data was forwarded");
        Require(runner.Snapshot(started.RunId).Exit == null, "Backend retained consumed IPs");
        await runner.FinishAsync();

        foreach (string address in new[] { "127.0.0.1", "10.0.0.1", "100.64.1.1", "192.168.1.1", "198.18.0.1", "fe80::1", "::1", "2001:db8::1" })
            Require(!ClaudeExitCheck.IsPublicCandidate(IPAddress.Parse(address)), "Private/reserved addresses cannot be a public reference");
        using var invalid = new HttpClient(new FakeHandler((request, token) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(request.RequestUri!.Host == "api.ipify.org" ? "{\"ip\":\"::1\"}" : new string('x', 4096))
            })));
        var missing = await ClaudeExitCheck.Measure(invalid, 7897, (_, _) => throw new IOException("fixture"), CancellationToken.None);
        Require(missing is { Ipv4: null, Ipv6: null, Quality: null }, "Invalid, oversized or failed observations must remain unknown");
        Console.WriteLine("PASS Claude IP: explicit port, two fixed echoes, redacted IPPure, family validation and one-time result.");
    }
}
