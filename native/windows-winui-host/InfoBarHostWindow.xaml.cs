using Microsoft.UI.Composition.SystemBackdrops;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.Graphics;

namespace HyperCode.WinUI;

public sealed partial class InfoBarHostWindow : Window, IThemeAwareWindow
{
    private readonly ShowInfoBarParams _params;
    private readonly IntPtr _ownerHwnd;
    private DispatcherQueueTimer? _dismissTimer;
    private bool _isDark;
    private bool _isClosed;

    internal InfoBarHostWindow(ShowInfoBarParams parameters, bool isDark)
    {
        _params = parameters;
        _ownerHwnd = JsonRpcProtocol.ParseHwnd(parameters.OwnerHwnd);
        _isDark = isDark;

        InitializeComponent();

        SystemBackdrop = DesktopAcrylicController.IsSupported()
            ? new DesktopAcrylicBackdrop()
            : MicaController.IsSupported()
                ? new MicaBackdrop()
                : null;

        ToastInfoBar.Title = string.IsNullOrWhiteSpace(parameters.Title) ? "HyperCode" : parameters.Title;
        ToastInfoBar.Message = parameters.Message ?? string.Empty;
        ToastInfoBar.Severity = ParseSeverity(parameters.Severity);
        ToastInfoBar.IsOpen = true;

        ConfigureOverlayWindow();
        ApplyTheme(_isDark);

        App.Current.RegisterThemeAwareWindow(this);
        Closed += (_, _) =>
        {
            _isClosed = true;
            StopTimer();
            App.Current.UnregisterThemeAwareWindow(this);
        };
    }

    private static InfoBarSeverity ParseSeverity(string? severity) =>
        severity?.Trim().ToLowerInvariant() switch
        {
            "success" => InfoBarSeverity.Success,
            "warning" => InfoBarSeverity.Warning,
            "error" => InfoBarSeverity.Error,
            _ => InfoBarSeverity.Informational,
        };

    private void ConfigureOverlayWindow()
    {
        var hwnd = Win32Interop.GetHwnd(this);
        var appWindow = Win32Interop.GetAppWindow(this);
        appWindow.IsShownInSwitchers = false;

        if (appWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.IsResizable = false;
            presenter.IsMaximizable = false;
            presenter.IsMinimizable = false;
            presenter.IsAlwaysOnTop = true;
            presenter.SetBorderAndTitleBar(false, false);
        }

        Win32Interop.SetOwner(hwnd, _ownerHwnd);
        Win32Interop.AddExStyle(hwnd, Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_NOACTIVATE);
        Win32Interop.ApplyRoundedCorners(hwnd);

        var scale = Win32Interop.GetScaleFactor(_ownerHwnd != IntPtr.Zero ? _ownerHwnd : hwnd);
        var hasLongMessage = (_params.Message?.Length ?? 0) > 48;
        var widthDip = 440;
        var heightDip = hasLongMessage ? 116 : 84;

        var widthPx = (int)Math.Round(widthDip * scale);
        var heightPx = (int)Math.Round(heightDip * scale);
        var marginPx = (int)Math.Round(16 * scale);
        var topOffsetPx = (int)Math.Round(52 * scale);

        var work = Win32Interop.GetWorkAreaForWindow(_ownerHwnd != IntPtr.Zero ? _ownerHwnd : hwnd);
        var bottomRight = string.Equals(_params.Placement, "bottom-right", StringComparison.OrdinalIgnoreCase);

        int x;
        int y;
        if (_ownerHwnd != IntPtr.Zero && Win32Interop.IsWindow(_ownerHwnd) && Win32Interop.GetWindowRect(_ownerHwnd, out var ownerRect))
        {
            x = ownerRect.Right - widthPx - marginPx;
            y = bottomRight
                ? ownerRect.Bottom - heightPx - marginPx
                : ownerRect.Top + topOffsetPx;
        }
        else
        {
            x = work.Right - widthPx - marginPx;
            y = bottomRight
                ? work.Bottom - heightPx - marginPx
                : work.Top + marginPx;
        }

        x = Math.Clamp(x, work.Left + marginPx, Math.Max(work.Left + marginPx, work.Right - widthPx - marginPx));
        y = Math.Clamp(y, work.Top + marginPx, Math.Max(work.Top + marginPx, work.Bottom - heightPx - marginPx));

        appWindow.MoveAndResize(new RectInt32(x, y, widthPx, heightPx));
    }

    public void ApplyTheme(bool isDark)
    {
        _isDark = isDark;
        var theme = isDark ? ElementTheme.Dark : ElementTheme.Light;
        RootGrid.RequestedTheme = theme;
        ToastInfoBar.RequestedTheme = theme;
        Win32Interop.ApplyImmersiveDarkMode(Win32Interop.GetHwnd(this), isDark);
    }

    internal void ShowOverlay()
    {
        var hwnd = Win32Interop.GetHwnd(this);
        Win32Interop.ShowWindow(hwnd, Win32Interop.SW_SHOWNOACTIVATE);
        Win32Interop.SetWindowPos(
            hwnd,
            Win32Interop.HWND_TOPMOST,
            0,
            0,
            0,
            0,
            Win32Interop.SWP_NOMOVE | Win32Interop.SWP_NOSIZE | Win32Interop.SWP_NOACTIVATE | Win32Interop.SWP_SHOWWINDOW);

        var durationMs = _params.DurationMs ?? 3500;
        if (durationMs > 0)
        {
            _dismissTimer = DispatcherQueue.CreateTimer();
            _dismissTimer.Interval = TimeSpan.FromMilliseconds(Math.Max(500, durationMs));
            _dismissTimer.IsRepeating = false;
            _dismissTimer.Tick += (_, _) => DismissImmediately();
            _dismissTimer.Start();
        }
    }

    internal void DismissImmediately()
    {
        StopTimer();
        CloseWindow();
    }

    private void StopTimer()
    {
        if (_dismissTimer is not null)
        {
            _dismissTimer.Stop();
            _dismissTimer = null;
        }
    }

    private void ToastInfoBar_Closed(InfoBar sender, InfoBarClosedEventArgs args)
    {
        DismissImmediately();
    }

    public void CloseWindow()
    {
        if (_isClosed) return;
        _isClosed = true;
        StopTimer();
        Close();
    }

    internal UIElement RootElement => RootGrid;
    internal bool IsDark => _isDark;
}
