using System.Runtime.InteropServices;
using Microsoft.UI;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Windows.Graphics;
using Windows.UI;
using WinRT.Interop;

namespace HyperCode.WinUI;

internal static class Win32Interop
{
    public const int GWL_EXSTYLE = -20;
    public const int GWLP_HWNDPARENT = -8;

    public const long WS_EX_TOOLWINDOW = 0x00000080L;
    public const long WS_EX_NOACTIVATE = 0x08000000L;
    public const long WS_EX_TOPMOST = 0x00000008L;
    public const long WS_EX_LAYERED = 0x00080000L;

    public const uint LWA_ALPHA = 0x00000002u;

    public const int SW_HIDE = 0;
    public const int SW_SHOW = 5;
    public const int SW_SHOWNOACTIVATE = 4;

    public static readonly IntPtr HWND_TOPMOST = new(-1);
    public static readonly IntPtr HWND_NOTOPMOST = new(-2);

    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOZORDER = 0x0004;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_SHOWWINDOW = 0x0040;

    public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    public const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    public const int DWMWCP_ROUND = 2;

    public const uint MONITOR_DEFAULTTONEAREST = 0x00000002;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;

        public int Width => Right - Left;
        public int Height => Bottom - Top;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO
    {
        public uint cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool IsWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetClientRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool ClientToScreen(IntPtr hWnd, ref POINT lpPoint);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern uint GetDpiForWindow(IntPtr hwnd);

    [DllImport("user32.dll")]
    public static extern uint GetDpiForSystem();

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW", SetLastError = true)]
    public static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW", SetLastError = true)]
    public static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(
        IntPtr hWnd,
        IntPtr hWndInsertAfter,
        int X,
        int Y,
        int cx,
        int cy,
        uint uFlags);

    [DllImport("dwmapi.dll")]
    public static extern int DwmSetWindowAttribute(
        IntPtr hwnd,
        int dwAttribute,
        ref int pvAttribute,
        int cbAttribute);

    public static IntPtr GetHwnd(Window window) => WindowNative.GetWindowHandle(window);

    public static AppWindow GetAppWindow(Window window)
    {
        var hwnd = GetHwnd(window);
        var windowId = Microsoft.UI.Win32Interop.GetWindowIdFromWindow(hwnd);
        return AppWindow.GetFromWindowId(windowId);
    }

    public static void SetOwner(IntPtr hwnd, IntPtr ownerHwnd)
    {
        if (hwnd != IntPtr.Zero && ownerHwnd != IntPtr.Zero && IsWindow(ownerHwnd))
        {
            SetWindowLongPtr(hwnd, GWLP_HWNDPARENT, ownerHwnd);
        }
    }

    public static void AddExStyle(IntPtr hwnd, long exStyleBits)
    {
        if (hwnd == IntPtr.Zero) return;
        var current = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
        SetWindowLongPtr(hwnd, GWL_EXSTYLE, new IntPtr(current | exStyleBits));
    }

    public static void ApplyRoundedCorners(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero) return;
        int preference = DWMWCP_ROUND;
        DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref preference, sizeof(int));
    }

    public static void ApplyImmersiveDarkMode(IntPtr hwnd, bool isDark)
    {
        if (hwnd == IntPtr.Zero) return;
        int dark = isDark ? 1 : 0;
        DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
    }

    public static void SyncCaptionButtonColors(AppWindow appWindow, bool isDark)
    {
        if (!AppWindowTitleBar.IsCustomizationSupported()) return;
        var tb = appWindow.TitleBar;
        tb.ButtonBackgroundColor = Colors.Transparent;
        tb.ButtonInactiveBackgroundColor = Colors.Transparent;

        if (isDark)
        {
            tb.ButtonForegroundColor = Colors.White;
            tb.ButtonHoverForegroundColor = Colors.White;
            tb.ButtonHoverBackgroundColor = Color.FromArgb(0x18, 0xFF, 0xFF, 0xFF);
            tb.ButtonPressedForegroundColor = Color.FromArgb(0xCC, 0xFF, 0xFF, 0xFF);
            tb.ButtonPressedBackgroundColor = Color.FromArgb(0x10, 0xFF, 0xFF, 0xFF);
            tb.ButtonInactiveForegroundColor = Color.FromArgb(0x88, 0xFF, 0xFF, 0xFF);
        }
        else
        {
            tb.ButtonForegroundColor = Color.FromArgb(0xE4, 0x00, 0x00, 0x00);
            tb.ButtonHoverForegroundColor = Colors.Black;
            tb.ButtonHoverBackgroundColor = Color.FromArgb(0x10, 0x00, 0x00, 0x00);
            tb.ButtonPressedForegroundColor = Color.FromArgb(0xAA, 0x00, 0x00, 0x00);
            tb.ButtonPressedBackgroundColor = Color.FromArgb(0x0B, 0x00, 0x00, 0x00);
            tb.ButtonInactiveForegroundColor = Color.FromArgb(0x70, 0x00, 0x00, 0x00);
        }
    }

    public static double GetScaleFactor(IntPtr hwnd)
    {
        uint dpi = (hwnd != IntPtr.Zero && IsWindow(hwnd)) ? GetDpiForWindow(hwnd) : GetDpiForSystem();
        if (dpi == 0) dpi = 96;
        return dpi / 96.0;
    }

    public static RECT GetWorkAreaForWindow(IntPtr hwnd)
    {
        IntPtr monitor = (hwnd != IntPtr.Zero && IsWindow(hwnd))
            ? MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
            : MonitorFromPoint(new POINT { X = 0, Y = 0 }, MONITOR_DEFAULTTONEAREST);

        var info = new MONITORINFO { cbSize = (uint)Marshal.SizeOf<MONITORINFO>() };
        if (monitor != IntPtr.Zero && GetMonitorInfo(monitor, ref info))
        {
            return info.rcWork;
        }

        return new RECT { Left = 0, Top = 0, Right = 1920, Bottom = 1080 };
    }

    public static RectInt32 CenterOverOwner(IntPtr ownerHwnd, int physicalWidth, int physicalHeight)
    {
        var work = GetWorkAreaForWindow(ownerHwnd);
        int x;
        int y;

        if (ownerHwnd != IntPtr.Zero && IsWindow(ownerHwnd) && GetWindowRect(ownerHwnd, out var ownerRect))
        {
            x = ownerRect.Left + (ownerRect.Width - physicalWidth) / 2;
            y = ownerRect.Top + (ownerRect.Height - physicalHeight) / 2;
        }
        else
        {
            x = work.Left + (work.Width - physicalWidth) / 2;
            y = work.Top + (work.Height - physicalHeight) / 2;
        }

        x = Math.Clamp(x, work.Left, Math.Max(work.Left, work.Right - physicalWidth));
        y = Math.Clamp(y, work.Top, Math.Max(work.Top, work.Bottom - physicalHeight));
        return new RectInt32(x, y, physicalWidth, physicalHeight);
    }

    public static Color? TryParseHexColor(string? hex)
    {
        if (string.IsNullOrWhiteSpace(hex)) return null;
        var s = hex.Trim().TrimStart('#');
        if (s.Length == 6 &&
            byte.TryParse(s[0..2], System.Globalization.NumberStyles.HexNumber, null, out var r) &&
            byte.TryParse(s[2..4], System.Globalization.NumberStyles.HexNumber, null, out var g) &&
            byte.TryParse(s[4..6], System.Globalization.NumberStyles.HexNumber, null, out var b))
        {
            return Color.FromArgb(255, r, g, b);
        }

        if (s.Length == 8 &&
            byte.TryParse(s[0..2], System.Globalization.NumberStyles.HexNumber, null, out var a) &&
            byte.TryParse(s[2..4], System.Globalization.NumberStyles.HexNumber, null, out var r8) &&
            byte.TryParse(s[4..6], System.Globalization.NumberStyles.HexNumber, null, out var g8) &&
            byte.TryParse(s[6..8], System.Globalization.NumberStyles.HexNumber, null, out var b8))
        {
            return Color.FromArgb(a, r8, g8, b8);
        }

        return null;
    }
}
