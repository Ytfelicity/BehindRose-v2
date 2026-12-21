using System.Buffers.Binary;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;

namespace BehindRose.Windows;

// One explicit local snapshot. Only counts go to the renderer. Neither process
// IDs nor peer addresses, command lines or paths belong in this report.
public sealed record ClaudeConnectionReport(string State, DateTimeOffset At, int? ProxyPort = null, int Processes = 0,
    int Matched = 0, int OtherLoopback = 0, int NonLoopbackV4 = 0, int NonLoopbackV6 = 0)
{
    public static ClaudeConnectionReport Inspect(bool demo) => demo ? new("demo", DateTimeOffset.UtcNow) :
        Capture(Clients, () => ClaudeProxyTarget.Read(HostDiscovery.IsRunning() ? DetectionProxy.ReadPort() : null),
            ClaudeTcpTable.Connections, Socket.OSSupportsIPv6);

    private static Dictionary<int, long> Clients()
    {
        using var current = Process.GetCurrentProcess();
        var found = new Dictionary<int, long>();
        var clients = Process.GetProcessesByName("claude");
        try
        {
            foreach (var client in clients)
                if (client.SessionId == current.SessionId)
                    found.Add(client.Id, client.StartTime.ToUniversalTime().Ticks);
        }
        finally { foreach (var client in clients) client.Dispose(); }
        return found;
    }

    internal static ClaudeConnectionReport Capture(Func<Dictionary<int, long>> clients, Func<ClaudeProxyTarget> target,
        Func<AddressFamily, byte[]> connections, bool supportsIpv6)
    {
        var time = DateTimeOffset.UtcNow;
        try
        {
            var before = clients();
            if (before.Count == 0) return new("not-found", time);
            var listener = target();
            int? port = listener.State == "recognized" ? listener.Port : null;
            int matched = 0, other = 0, v4 = 0, v6 = 0;
            void CountPeers(AddressFamily family)
            {
                bool ipv6 = family == AddressFamily.InterNetworkV6;
                var table = connections(family);
                try
                {
                    int count = ClaudeTcpTable.Count(table, ipv6, out int stride);
                    for (int i = 0; i < count; i++)
                    {
                        var row = table.AsSpan(4 + i * stride, stride);
                        const int established = 5;
                        if (BinaryPrimitives.ReadUInt32LittleEndian(row[(ipv6 ? 48 : 0)..]) != established
                            || !before.ContainsKey(BinaryPrimitives.ReadInt32LittleEndian(row[^4..]))) continue;
                        var peer = new IPAddress(ipv6 ? row.Slice(24, 16) : row.Slice(12, 4));
                        if (peer.IsIPv4MappedToIPv6) peer = peer.MapToIPv4();
                        int peerPort = BinaryPrimitives.ReadUInt16BigEndian(row[(ipv6 ? 44 : 16)..]);
                        if (peerPort == port && peer.Equals(IPAddress.Loopback)) ++matched;
                        else if (IPAddress.IsLoopback(peer)) ++other;
                        else if (peer.AddressFamily == AddressFamily.InterNetworkV6) ++v6;
                        else ++v4;
                    }
                }
                finally { Array.Clear(table); }
            }
            CountPeers(AddressFamily.InterNetwork);
            if (supportsIpv6) CountPeers(AddressFamily.InterNetworkV6);
            var after = clients();
            if (before.Count != after.Count || before.Any(pair => !after.TryGetValue(pair.Key, out long ticks) || ticks != pair.Value)
                || listener != target()) return new("changed", time);
            return new("observed", time, port, before.Count, matched, other, v4, v6);
        }
        catch (Exception error) when (ClaudeTcpTable.Unavailable(error)) { return new("unknown", time); }
    }
}
