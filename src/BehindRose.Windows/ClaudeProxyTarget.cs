using System.Buffers.Binary;
using System.ComponentModel;
using System.Diagnostics;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text.Json.Serialization;
using Microsoft.Win32;

namespace BehindRose.Windows;

public sealed record SystemProxyHint(string Kind, int? Port)
{
    // WinINET settings are advisory. Do not resolve PAC or return proxy URLs.
    internal static SystemProxyHint Read()
    {
        try
        {
            using var settings = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Internet Settings", false);
            if (settings == null) return new("unknown", null);
            return Parse(settings.GetValue("ProxyEnable") is int enabled && enabled != 0,
                settings.GetValue("ProxyServer") as string, settings.GetValue("AutoConfigURL") as string);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.SecurityException)
        { return new("unknown", null); }
    }

    internal static SystemProxyHint Parse(bool enabled, string? server, string? pac)
    {
        if (!string.IsNullOrWhiteSpace(pac)) return new("pac", null);
        if (!enabled) return new("off", null);
        var items = (server ?? "").Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        // The HTTPS entry takes precedence over a generic entry for this comparison.
        var https = items.Where(item => item.StartsWith("https=", StringComparison.OrdinalIgnoreCase)).Select(item => item[6..]).ToArray();
        var candidates = https.Length == 0 ? items.Where(item => !item.Contains('=')).ToArray() : https;
        if (candidates.Length != 1) return new("unknown", null);
        return ProxyPortDiscovery.TryLocalHttpPort(candidates[0], out var port) ? new("local", port) : new("other", null);
    }
}

// This binding stays in the local service. Only the categorical result is
// displayed. A matching process name is not a code signature or route proof.
public sealed record ClaudeProxyTarget(int Port, [property: JsonIgnore] int ProcessId, [property: JsonIgnore] long StartTicks, string State)
{
    public bool Matches(ClaudeProxyTarget current) =>
        State == "recognized" && current == this;

    public static ClaudeProxyTarget Read(int? port)
    {
        if (port is not (>= 1 and <= 65535)) return new(0, 0, 0, "missing");
        int value = port.Value;
        try
        {
            var owners = ListenerOwners(value);
            if (owners.Count != 1) return new(value, 0, 0, owners.Count == 0 ? "missing" : "ambiguous");
            int pid = owners.Single();
            using var process = Process.GetProcessById(pid);
            return Identify(value, pid, process.ProcessName, () => process.StartTime.ToUniversalTime().Ticks, () =>
            {
                var snapshot = ServiceProcessInfo.Read(pid);
                // A service lookup can outlive a listener. Never bind a stale snapshot.
                return snapshot != null && ListenerOwners(value).SetEquals([pid]) ? snapshot : null;
            });
        }
        catch (Exception ex) when (ClaudeTcpTable.Unavailable(ex))
        { return new(value, 0, 0, "unknown"); }
    }

    private static HashSet<int> ListenerOwners(int port)
    {
        var owners = Owners(ClaudeTcpTable.Listeners(AddressFamily.InterNetwork), false, port);
        if (Socket.OSSupportsIPv6) owners.UnionWith(Owners(ClaudeTcpTable.Listeners(AddressFamily.InterNetworkV6), true, port));
        return owners;
    }

    internal static ClaudeProxyTarget Identify(int port, int pid, string name, Func<long> started,
        Func<ServiceProcessInfo?> service)
    {
        if (name.ToLowerInvariant() is not ("verge-mihomo" or "verge-mihomo-alpha" or "mihomo" or "mihomo-alpha" or "clash-meta"))
            return new(port, 0, 0, "other");
        if (pid <= 0) return new(port, 0, 0, "unknown");
        long ticks;
        try { ticks = started(); }
        catch (Exception ex) when (ex is Win32Exception { NativeErrorCode: 5 } or UnauthorizedAccessException)
        {
            // Service-mode Mihomo may deny OpenProcess even for limited queries.
            // Require the same PID and image and a real creation time from WMI.
            var snapshot = service();
            if (snapshot == null || snapshot.ProcessId != pid
                || !string.Equals(snapshot.ImageName, name + ".exe", StringComparison.OrdinalIgnoreCase)
                || !snapshot.TryStartTicks(out ticks))
                return new(port, 0, 0, "restricted");
        }
        return ticks > 0 ? new(port, pid, ticks, "recognized") : new(port, 0, 0, "unknown");
    }

    internal static HashSet<int> Owners(ReadOnlySpan<byte> table, bool ipv6, int port)
    {
        int count = ClaudeTcpTable.Count(table, ipv6, out int stride);
        var owners = new HashSet<int>();
        for (int i = 0; i < count; i++)
        {
            var row = table.Slice(4 + i * stride, stride);
            if (BinaryPrimitives.ReadUInt16BigEndian(row[(ipv6 ? 20 : 8)..]) != port) continue;
            // The client connects to 127.0.0.1. Exclude LAN-only and ::1 bindings.
            if (ipv6 ? row[..16].ContainsAnyExcept((byte)0) :
                BinaryPrimitives.ReadUInt32BigEndian(row[4..]) is not (0 or 0x7f000001)) continue;
            owners.Add(BinaryPrimitives.ReadInt32LittleEndian(row[^4..]));
        }
        return owners;
    }
}

internal static class ClaudeTcpTable
{
    internal static bool Unavailable(Exception error) => error is IOException or InvalidDataException or Win32Exception
        or InvalidOperationException or ArgumentException or NotSupportedException or UnauthorizedAccessException
        or System.Security.SecurityException or DllNotFoundException or EntryPointNotFoundException;

    [DllImport("iphlpapi.dll", ExactSpelling = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern uint GetExtendedTcpTable([Out] byte[]? table, ref uint bytes, int order, int family, int tableClass, uint reserved);

    internal static byte[] Listeners(AddressFamily family) => Read(family, 3); // TCP_TABLE_OWNER_PID_LISTENER
    internal static byte[] Connections(AddressFamily family) => Read(family, 4); // TCP_TABLE_OWNER_PID_CONNECTIONS

    private static byte[] Read(AddressFamily family, int tableClass)
    {
        const uint insufficientBuffer = 122;
        uint size = 0;
        byte[]? buffer = null;
        for (int i = 0; i < 3; i++)
        {
            uint result = GetExtendedTcpTable(buffer, ref size, 0, (int)family, tableClass, 0);
            if (result == 0 && buffer != null) return buffer;
            if (result != insufficientBuffer || size is < 4 or > 8388608) throw new InvalidDataException();
            buffer = new byte[size];
        }
        throw new InvalidDataException();
    }

    internal static int Count(ReadOnlySpan<byte> table, bool ipv6, out int stride)
    {
        // MIB_TCPROW_OWNER_PID and MIB_TCP6ROW_OWNER_PID contain DWORDs and
        // byte arrays only. Windows stores the first two port bytes in network order.
        stride = ipv6 ? 56 : 24;
        if (table.Length < 4) throw new InvalidDataException();
        uint count = BinaryPrimitives.ReadUInt32LittleEndian(table);
        if (count > (table.Length - 4) / stride) throw new InvalidDataException();
        return (int)count;
    }
}
