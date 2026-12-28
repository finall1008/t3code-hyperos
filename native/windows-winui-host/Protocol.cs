using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace HyperCode.WinUI;

internal static class JsonRpcProtocol
{
    public static readonly string[] SupportedComponents =
    [
        "ContentDialog",
        "MenuFlyout",
        "MenuFlyoutItem",
        "ToggleMenuFlyoutItem",
        "MenuFlyoutSubItem",
        "MenuFlyoutSeparator",
        "MicaBackdrop",
        "DesktopAcrylicBackdrop",
        "NavigationView",
        "TitleBar",
        "BreadcrumbBar",
        "CommandBar",
        "AppBarButton",
        "InfoBar",
        "Expander",
        "ToggleSwitch",
        "ComboBox",
        "Slider",
        "ProgressRing",
        "FontIcon",
        "Button",
    ];

    public static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
    };

    private static readonly object WriteLock = new();
    private static readonly StreamWriter StdoutWriter = new(
        Console.OpenStandardOutput(),
        new UTF8Encoding(encoderShouldEmitUTF8Identifier: false))
    {
        AutoFlush = true,
    };

    public static void WriteLine(object payload)
    {
        var json = JsonSerializer.Serialize(payload, SerializerOptions);
        lock (WriteLock)
        {
            StdoutWriter.WriteLine(json);
            StdoutWriter.Flush();
        }
    }

    public static void WriteReady()
    {
        WriteLine(new
        {
            type = "ready",
            winuiVersion = "1.8",
            components = SupportedComponents,
        });
    }

    public static void WriteEvent(string eventName, object data)
    {
        WriteLine(new
        {
            type = "event",
            @event = eventName,
            data,
        });
    }

    public static void WriteResult(string id, object result)
    {
        WriteLine(new
        {
            id,
            ok = true,
            result,
        });
    }

    public static void WriteError(string id, string error)
    {
        WriteLine(new
        {
            id,
            ok = false,
            error,
        });
    }

    public static IntPtr ParseHwnd(JsonElement? element)
    {
        if (element is null || element.Value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
            return IntPtr.Zero;

        var el = element.Value;
        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt64(out var num))
            return new IntPtr(num);

        if (el.ValueKind == JsonValueKind.String)
        {
            var raw = el.GetString()?.Trim();
            if (string.IsNullOrEmpty(raw)) return IntPtr.Zero;

            if (raw.StartsWith("0x", StringComparison.OrdinalIgnoreCase))
            {
                if (long.TryParse(raw[2..], NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var hex))
                    return new IntPtr(hex);
            }
            else if (long.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var dec))
            {
                return new IntPtr(dec);
            }
        }

        return IntPtr.Zero;
    }

    public static string ParseId(JsonElement root)
    {
        if (!root.TryGetProperty("id", out var idEl)) return string.Empty;
        return idEl.ValueKind switch
        {
            JsonValueKind.String => idEl.GetString() ?? string.Empty,
            JsonValueKind.Number => idEl.GetRawText(),
            _ => string.Empty,
        };
    }
}

internal sealed class ConfirmDialogParams
{
    public JsonElement? OwnerHwnd { get; set; }
    public string? Title { get; set; }
    public string? Message { get; set; }
    public string? Detail { get; set; }
    public string? ConfirmLabel { get; set; }
    public string? CancelLabel { get; set; }
    public bool Destructive { get; set; }
    public bool DefaultConfirm { get; set; }
    public bool? IsDark { get; set; }
}

internal sealed class ContextMenuItemDto
{
    public string Id { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    public bool? Checked { get; set; }
    public bool Disabled { get; set; }
    public bool Destructive { get; set; }
    public bool SeparatorBefore { get; set; }
    public string? Glyph { get; set; }
    public List<ContextMenuItemDto>? Children { get; set; }
}

internal sealed class ShowContextMenuParams
{
    public JsonElement? OwnerHwnd { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public double? ScreenX { get; set; }
    public double? ScreenY { get; set; }
    public bool? IsDip { get; set; }
    public bool? UseCursorPos { get; set; }
    public bool? IsDark { get; set; }
    public List<ContextMenuItemDto>? Items { get; set; }
}

internal sealed class ShowInfoBarParams
{
    public JsonElement? OwnerHwnd { get; set; }
    public string? Title { get; set; }
    public string? Message { get; set; }
    public string? Severity { get; set; }
    public int? DurationMs { get; set; }
    public bool? IsDark { get; set; }
    public string? Placement { get; set; }
}

internal sealed class OpenControlCenterParams
{
    public JsonElement? OwnerHwnd { get; set; }
    public bool? IsDark { get; set; }
    public string? Material { get; set; }
    public bool? CompactDensity { get; set; }
    public string? AccentHex { get; set; }
    public JsonElement? Capabilities { get; set; }
}

internal sealed class SetThemeParams
{
    public bool IsDark { get; set; }
}

internal sealed class RenderSnapshotParams
{
    public string? Target { get; set; }
    public string? OutputPath { get; set; }
    public string? Section { get; set; }
}
