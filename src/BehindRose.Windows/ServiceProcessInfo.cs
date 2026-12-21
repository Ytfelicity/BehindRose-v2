using System.Globalization;
using System.Runtime.InteropServices;
using Microsoft.CSharp.RuntimeBinder;

namespace BehindRose.Windows;

// Query only the listener already selected by the local TCP table. No elevation,
// command lines, executable paths, remote machines or user-supplied WQL.
internal sealed record ServiceProcessInfo(int ProcessId, string ImageName, string CreationDate)
{
    private static readonly SemaphoreSlim QuerySlot = new(1, 1);

    internal static ServiceProcessInfo? Read(int pid)
    {
        // A stalled WMI provider must not block the UI or spawn a worker on
        // every retry. The worker owns the slot until the native call returns.
        if (pid <= 0 || !QuerySlot.Wait(0)) return null;
        var query = Task.Run(() =>
        {
            try { return Query(pid); }
            catch (Exception error) when (ClaudeTcpTable.Unavailable(error)
                || error is COMException or RuntimeBinderException or InvalidCastException
                    or FormatException or OverflowException or System.Reflection.TargetInvocationException)
            { return null; }
            finally { QuerySlot.Release(); }
        });
        try { return query.WaitAsync(TimeSpan.FromSeconds(2)).GetAwaiter().GetResult(); }
        catch (TimeoutException) { return null; }
    }

    private static ServiceProcessInfo? Query(int pid)
    {
        var type = Type.GetTypeFromProgID("WbemScripting.SWbemLocator");
        if (type == null || Activator.CreateInstance(type) is not object locator) return null;
        dynamic local = ((dynamic)locator).ConnectServer(".", @"root\cimv2");
        string query = FormattableString.Invariant($"SELECT ProcessId, Name, CreationDate FROM Win32_Process WHERE ProcessId={pid}");
        dynamic results = local.ExecQuery(query, "WQL", 16); // wbemFlagReturnImmediately
        ServiceProcessInfo? snapshot = null;
        foreach (dynamic row in results)
        {
            if (snapshot != null) return null;
            dynamic properties = row.Properties_;
            if (properties.Item("ProcessId").Value is not int owner
                || properties.Item("Name").Value is not string name
                || properties.Item("CreationDate").Value is not string created) return null;
            snapshot = new(owner, name, created);
        }
        return snapshot;
    }

    internal bool TryStartTicks(out long ticks)
    {
        // CIM_DATETIME supplies microseconds and a signed offset in minutes.
        // Reject wildcard/partial values rather than guessing the local zone.
        ticks = 0;
        var value = CreationDate.AsSpan();
        if (value.Length != 25 || value[21] is not ('+' or '-')
            || !DateTime.TryParseExact(value[..21], "yyyyMMddHHmmss.ffffff", CultureInfo.InvariantCulture, DateTimeStyles.None, out var wall)
            || !int.TryParse(value[22..], NumberStyles.None, CultureInfo.InvariantCulture, out int minutes)
            || minutes > 14 * 60) return false;
        long offset = (value[21] == '-' ? -minutes : minutes) * TimeSpan.TicksPerMinute;
        long utc = wall.Ticks - offset;
        if (utc <= DateTime.FromFileTimeUtc(0).Ticks || utc > DateTime.MaxValue.Ticks) return false;
        ticks = utc;
        return true;
    }
}
