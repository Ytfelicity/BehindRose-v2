using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text.Json;

namespace BehindRose.Windows;

public sealed record ExitQuality(string Ip, long? Asn, string? CountryCode, bool? Residential, double? FraudScore);
public sealed record ClaudeExitReport(string? Ipv4, string? Ipv6, ExitQuality? Quality);

// Only the two public address echoes and the existing IPPure client. No
// direct reference request, custom URLs, model requests or raw API reports.
internal static class ClaudeExitCheck
{
    internal static async Task<ClaudeExitReport> Measure(HttpClient client, int port,
        Func<int, CancellationToken, Task<byte[]>> quality, CancellationToken token)
    {
        if (port is < 1 or > 65535) throw new InvalidDataException("缺少已核对的本机代理端口。");
        client.MaxResponseContentBufferSize = 1024;
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(15));
        var ipv4 = Echo(client, AddressFamily.InterNetwork, deadline.Token);
        var ipv6 = Echo(client, AddressFamily.InterNetworkV6, deadline.Token);
        var details = Quality(quality, port, deadline.Token);
        await Task.WhenAll(ipv4, ipv6, details);
        token.ThrowIfCancellationRequested();
        return new(await ipv4, await ipv6, await details);
    }

    private static async Task<string?> Echo(HttpClient client, AddressFamily family, CancellationToken token)
    {
        var url = family == AddressFamily.InterNetwork ? "https://api.ipify.org?format=json" : "https://api6.ipify.org?format=json";
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, url);
            request.Headers.CacheControl = new() { NoCache = true, NoStore = true };
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseContentRead, token);
            if (response.StatusCode != HttpStatusCode.OK) return null;
            using var document = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(token), new JsonDocumentOptions { MaxDepth = 3 });
            var text = document.RootElement.GetProperty("ip").GetString();
            if (text is not { Length: > 0 and <= 64 } || text.Contains('%') || !IPAddress.TryParse(text, out var ip)
                || ip.AddressFamily != family || (family == AddressFamily.InterNetwork && ip.ToString() != text)
                || !IsPublicCandidate(ip)) return null;
            return ip.ToString();
        }
        catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException
            or JsonException or InvalidOperationException or KeyNotFoundException) { return null; }
    }

    // Reject obvious private, shared, scoped, multicast and documentation
    // addresses. A plausible address alone does not prove a specific route.
    internal static bool IsPublicCandidate(IPAddress ip)
    {
        var b = ip.GetAddressBytes();
        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
            return (b[0] & 0xe0) == 0x20 && !(b[0] == 0x20 && b[1] == 1 && b[2] == 0x0d && b[3] == 0xb8);
        return b[0] is not (0 or 10 or 127 or >= 224)
            && !(b[0] == 100 && b[1] is >= 64 and <= 127)
            && !(b[0] == 169 && b[1] == 254)
            && !(b[0] == 172 && b[1] is >= 16 and <= 31)
            && !(b[0] == 192 && (b[1] == 168 || b[1] == 0 && b[2] is 0 or 2))
            && !(b[0] == 198 && (b[1] is 18 or 19 || b[1] == 51 && b[2] == 100))
            && !(b[0] == 203 && b[1] == 0 && b[2] == 113);
    }

    private static async Task<ExitQuality?> Quality(Func<int, CancellationToken, Task<byte[]>> query, int port, CancellationToken token)
    {
        try
        {
            var bytes = await query(port, token).WaitAsync(token);
            if (bytes.Length > IpPureRunner.MaxResponseBytes) return null;
            using var document = JsonDocument.Parse(bytes, new JsonDocumentOptions { MaxDepth = 16 });
            var data = document.RootElement;
            var ip = IpPureRunner.Validate(data);
            if (!IsPublicCandidate(ip)) return null;
            var country = data.TryGetProperty("countryCode", out var code) ? code.GetString()?.ToUpperInvariant() : null;
            return new(ip.ToString(),
                data.TryGetProperty("asn", out var asn) && asn.ValueKind == JsonValueKind.Number ? asn.GetInt64() : null,
                country is { Length: 2 } && country.All(char.IsAsciiLetter) ? country : null,
                data.TryGetProperty("isResidential", out var kind) && kind.ValueKind != JsonValueKind.Null ? kind.GetBoolean() : null,
                ip.AddressFamily == AddressFamily.InterNetwork && data.TryGetProperty("fraudScore", out var score)
                    && score.ValueKind == JsonValueKind.Number ? score.GetDouble() : null);
        }
        catch (Exception) { return null; } // WebView2 failure does not erase the independent echoes.
    }
}
