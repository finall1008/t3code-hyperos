using System.Runtime.InteropServices.WindowsRuntime;
using System.Text;
using System.Text.Json;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.Graphics;
using Windows.Graphics.Imaging;
using Windows.Storage.Streams;
using Windows.UI;

namespace HyperCode.WinUI;

public partial class App : Application
{
    private Window? _parkingWindow;
    private DispatcherQueue? _dispatcherQueue;
    private readonly List<IThemeAwareWindow> _openWindows = [];
    private FluentControlCenterWindow? _controlCenterWindow;
    private InfoBarHostWindow? _activeInfoBarWindow;
    private FlyoutHostWindow? _activeFlyoutWindow;
    private bool _currentIsDark = true;
    private bool _isShuttingDown;

    public static new App Current => (App)Application.Current;
    public bool CurrentIsDark => _currentIsDark;

    public App()
    {
        InitializeComponent();
        UnhandledException += (_, args) =>
        {
            args.Handled = true;
            JsonRpcProtocol.WriteEvent("hostError", new
            {
                message = args.Message,
                exception = args.Exception?.ToString(),
            });
        };
    }

    protected override void OnLaunched(LaunchActivatedEventArgs args)
    {
        _dispatcherQueue = DispatcherQueue.GetForCurrentThread();

        // Hidden parking window keeps WinUI 3's XAML dispatcher alive without showing in taskbar or Alt+Tab.
        _parkingWindow = new Window
        {
            Title = "HyperCode WinUI Host",
            Content = new Grid(),
        };

        var hwnd = Win32Interop.GetHwnd(_parkingWindow);
        var appWindow = Win32Interop.GetAppWindow(_parkingWindow);
        appWindow.IsShownInSwitchers = false;

        if (appWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.IsResizable = false;
            presenter.IsMaximizable = false;
            presenter.IsMinimizable = false;
            presenter.SetBorderAndTitleBar(false, false);
        }

        Win32Interop.AddExStyle(hwnd, Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_NOACTIVATE);
        appWindow.MoveAndResize(new RectInt32(-32000, -32000, 1, 1));
        Win32Interop.ShowWindow(hwnd, Win32Interop.SW_HIDE);

        // Emit ready banner as soon as the WinUI dispatcher queue begins pumping.
        _dispatcherQueue.TryEnqueue(DispatcherQueuePriority.Normal, () =>
        {
            JsonRpcProtocol.WriteReady();
            _ = Task.Run(ReadStdinLoopAsync);
        });
    }

    internal void RegisterThemeAwareWindow(IThemeAwareWindow window)
    {
        if (!_openWindows.Contains(window))
        {
            _openWindows.Add(window);
        }
    }

    internal void UnregisterThemeAwareWindow(IThemeAwareWindow window)
    {
        _openWindows.Remove(window);
        if (ReferenceEquals(_controlCenterWindow, window))
        {
            _controlCenterWindow = null;
        }
        if (ReferenceEquals(_activeInfoBarWindow, window))
        {
            _activeInfoBarWindow = null;
        }
        if (ReferenceEquals(_activeFlyoutWindow, window))
        {
            _activeFlyoutWindow = null;
        }
    }

    private async Task ReadStdinLoopAsync()
    {
        try
        {
            using var reader = new StreamReader(
                Console.OpenStandardInput(),
                new UTF8Encoding(encoderShouldEmitUTF8Identifier: false),
                detectEncodingFromByteOrderMarks: true,
                bufferSize: 16384,
                leaveOpen: false);

            while (!_isShuttingDown)
            {
                var line = await reader.ReadLineAsync().ConfigureAwait(false);
                if (line is null)
                {
                    // Parent Electron process closed stdin (EOF) -> exit cleanly so no orphan process remains.
                    RequestShutdown();
                    return;
                }

                var trimmed = line.Trim();
                if (trimmed.Length == 0) continue;

                ProcessRawLine(trimmed);
            }
        }
        catch
        {
            RequestShutdown();
        }
    }

    private void ProcessRawLine(string line)
    {
        string id = string.Empty;
        string method;
        JsonElement? paramsElement = null;

        try
        {
            using var doc = JsonDocument.Parse(line);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return;

            id = JsonRpcProtocol.ParseId(root);
            if (!root.TryGetProperty("method", out var methodProp) || methodProp.ValueKind != JsonValueKind.String)
            {
                if (!string.IsNullOrEmpty(id))
                {
                    JsonRpcProtocol.WriteError(id, "Missing or invalid 'method' field.");
                }
                return;
            }

            method = methodProp.GetString() ?? string.Empty;
            if (root.TryGetProperty("params", out var p) && p.ValueKind != JsonValueKind.Null && p.ValueKind != JsonValueKind.Undefined)
            {
                paramsElement = p.Clone();
            }
        }
        catch (Exception ex)
        {
            if (!string.IsNullOrEmpty(id))
            {
                JsonRpcProtocol.WriteError(id, $"Invalid JSON request: {ex.Message}");
            }
            return;
        }

        if (_dispatcherQueue is null)
        {
            JsonRpcProtocol.WriteError(id, "WinUI DispatcherQueue is not initialized.");
            return;
        }

        _dispatcherQueue.TryEnqueue(async () =>
        {
            try
            {
                await DispatchMethodAsync(id, method, paramsElement);
            }
            catch (Exception ex)
            {
                JsonRpcProtocol.WriteError(id, ex.Message);
            }
        });
    }

    private async Task DispatchMethodAsync(string id, string method, JsonElement? paramsElement)
    {
        switch (method)
        {
            case "ping":
                JsonRpcProtocol.WriteResult(id, new { alive = true });
                return;

            case "shutdown":
                JsonRpcProtocol.WriteResult(id, new { shuttingDown = true });
                RequestShutdown();
                return;

            case "setTheme":
            {
                var p = DeserializeParams<SetThemeParams>(paramsElement) ?? new SetThemeParams { IsDark = _currentIsDark };
                _currentIsDark = p.IsDark;
                foreach (var win in _openWindows.ToArray())
                {
                    win.ApplyTheme(_currentIsDark);
                }
                JsonRpcProtocol.WriteResult(id, new { applied = true, isDark = _currentIsDark });
                return;
            }

            case "confirmDialog":
            {
                var p = DeserializeParams<ConfirmDialogParams>(paramsElement) ?? new ConfirmDialogParams();
                var isDark = p.IsDark ?? _currentIsDark;
                var dialogWindow = new DialogHostWindow(p, isDark);
                var confirmed = await dialogWindow.ShowAndAwaitResultAsync();
                JsonRpcProtocol.WriteResult(id, new { confirmed });
                return;
            }

            case "showContextMenu":
            {
                var p = DeserializeParams<ShowContextMenuParams>(paramsElement) ?? new ShowContextMenuParams();
                var isDark = p.IsDark ?? _currentIsDark;
                if (_activeFlyoutWindow is not null)
                {
                    try
                    {
                        _activeFlyoutWindow.CloseWindow();
                    }
                    catch
                    {
                        // Ignore already-closed menu host.
                    }
                    _activeFlyoutWindow = null;
                }
                var flyoutWindow = new FlyoutHostWindow(p, isDark);
                _activeFlyoutWindow = flyoutWindow;
                var selectedId = await flyoutWindow.ShowAndAwaitSelectionAsync();
                JsonRpcProtocol.WriteResult(id, new { selectedId });
                return;
            }

            case "showInfoBar":
            {
                var p = DeserializeParams<ShowInfoBarParams>(paramsElement) ?? new ShowInfoBarParams();
                ShowInfoBarOverlay(p);
                JsonRpcProtocol.WriteResult(id, new { shown = true });
                return;
            }

            case "openControlCenter":
            {
                var p = DeserializeParams<OpenControlCenterParams>(paramsElement) ?? new OpenControlCenterParams();
                OpenOrFocusControlCenter(p);
                JsonRpcProtocol.WriteResult(id, new { opened = true });
                return;
            }

            case "renderSnapshot":
            {
                var p = DeserializeParams<RenderSnapshotParams>(paramsElement) ?? new RenderSnapshotParams();
                var result = await RenderWindowSnapshotAsync(p);
                JsonRpcProtocol.WriteResult(id, result);
                return;
            }

            default:
                JsonRpcProtocol.WriteError(id, $"Unknown method: {method}");
                return;
        }
    }

    internal void ShowInfoBarOverlay(ShowInfoBarParams p)
    {
        var isDark = p.IsDark ?? _currentIsDark;
        if (_activeInfoBarWindow is not null)
        {
            try
            {
                _activeInfoBarWindow.DismissImmediately();
            }
            catch
            {
                // Ignore already-closed window.
            }
            _activeInfoBarWindow = null;
        }

        var infoBarWindow = new InfoBarHostWindow(p, isDark);
        _activeInfoBarWindow = infoBarWindow;
        infoBarWindow.ShowOverlay();
    }

    private void OpenOrFocusControlCenter(OpenControlCenterParams p)
    {
        var isDark = p.IsDark ?? _currentIsDark;
        _currentIsDark = isDark;

        if (_controlCenterWindow is not null)
        {
            _controlCenterWindow.UpdateState(p, isDark);
            _controlCenterWindow.BringToFront();
            return;
        }

        _controlCenterWindow = new FluentControlCenterWindow(p, isDark);
        _controlCenterWindow.ShowControlCenter();
    }

    private async Task<object> RenderWindowSnapshotAsync(RenderSnapshotParams p)
    {
        if (string.IsNullOrWhiteSpace(p.OutputPath))
        {
            throw new InvalidOperationException("outputPath is required.");
        }

        UIElement? rootElement;
        bool isDark = _currentIsDark;
        var target = (p.Target ?? "controlCenter").Trim().ToLowerInvariant();
        if (target == "infobar")
        {
            rootElement = _activeInfoBarWindow?.RootElement;
            if (_activeInfoBarWindow is not null) isDark = _activeInfoBarWindow.IsDark;
        }
        else
        {
            if (_controlCenterWindow is not null && !string.IsNullOrWhiteSpace(p.Section))
            {
                _controlCenterWindow.SelectSection(p.Section);
                await Task.Delay(250);
            }
            rootElement = _controlCenterWindow?.RootElement;
            if (_controlCenterWindow is not null) isDark = _controlCenterWindow.IsDark;
        }

        if (rootElement is null)
        {
            throw new InvalidOperationException($"No open WinUI 3 window for target '{target}'.");
        }

        var rtb = new RenderTargetBitmap();
        await rtb.RenderAsync(rootElement);
        var pixelBuffer = await rtb.GetPixelsAsync();
        var bytes = pixelBuffer.ToArray();
        var width = (uint)rtb.PixelWidth;
        var height = (uint)rtb.PixelHeight;

        // Composite premultiplied BGRA over a realistic Windows 11 Mica Alt matte so transparent regions show authentic depth.
        byte bgB = isDark ? (byte)0x26 : (byte)0xF4;
        byte bgG = isDark ? (byte)0x20 : (byte)0xEE;
        byte bgR = isDark ? (byte)0x22 : (byte)0xEE;
        for (int i = 0; i + 3 < bytes.Length; i += 4)
        {
            int a = bytes[i + 3];
            int inv = 255 - a;
            bytes[i] = (byte)Math.Min(255, bytes[i] + (bgB * inv) / 255);
            bytes[i + 1] = (byte)Math.Min(255, bytes[i + 1] + (bgG * inv) / 255);
            bytes[i + 2] = (byte)Math.Min(255, bytes[i + 2] + (bgR * inv) / 255);
            bytes[i + 3] = 255;
        }

        var dir = Path.GetDirectoryName(p.OutputPath);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }

        using var memStream = new InMemoryRandomAccessStream();
        var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, memStream);
        encoder.SetPixelData(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied, width, height, 96, 96, bytes);
        await encoder.FlushAsync();

        memStream.Seek(0);
        using var fileStream = File.Create(p.OutputPath);
        using var netStream = memStream.AsStreamForRead();
        await netStream.CopyToAsync(fileStream);

        return new { path = p.OutputPath, width, height };
    }

    private static T? DeserializeParams<T>(JsonElement? element)
    {
        if (element is null) return default;
        return element.Value.Deserialize<T>(JsonRpcProtocol.SerializerOptions);
    }

    private void RequestShutdown()
    {
        if (_isShuttingDown) return;
        _isShuttingDown = true;

        void CloseAll()
        {
            foreach (var win in _openWindows.ToArray())
            {
                try
                {
                    win.CloseWindow();
                }
                catch
                {
                    // Best-effort cleanup.
                }
            }

            try
            {
                _parkingWindow?.Close();
            }
            catch
            {
                // Best-effort cleanup.
            }

            Exit();
            Environment.Exit(0);
        }

        if (_dispatcherQueue is not null && !_dispatcherQueue.HasThreadAccess)
        {
            if (!_dispatcherQueue.TryEnqueue(CloseAll))
            {
                Environment.Exit(0);
            }
        }
        else
        {
            CloseAll();
        }
    }
}

internal interface IThemeAwareWindow
{
    void ApplyTheme(bool isDark);
    void CloseWindow();
}
