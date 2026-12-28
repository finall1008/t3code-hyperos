using Microsoft.UI.Dispatching;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Media;
using Windows.Foundation;
using Windows.Graphics;
using Windows.UI;

namespace HyperCode.WinUI;

public sealed partial class FlyoutHostWindow : Window, IThemeAwareWindow
{
    private readonly ShowContextMenuParams _params;
    private readonly IntPtr _ownerHwnd;
    private readonly TaskCompletionSource<string?> _selectionTcs = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private bool _isDark;
    private string? _selectedId;
    private bool _isClosed;
    private MenuFlyout? _flyout;

    private int _targetScreenX;
    private int _targetScreenY;

    internal FlyoutHostWindow(ShowContextMenuParams parameters, bool isDark)
    {
        _params = parameters;
        _ownerHwnd = JsonRpcProtocol.ParseHwnd(parameters.OwnerHwnd);
        _isDark = isDark;

        InitializeComponent();
        ConfigureAnchorWindow();
        ApplyTheme(_isDark);

        App.Current.RegisterThemeAwareWindow(this);
        Closed += (_, _) =>
        {
            _isClosed = true;
            App.Current.UnregisterThemeAwareWindow(this);
            _selectionTcs.TrySetResult(_selectedId);
        };
    }

    private void ConfigureAnchorWindow()
    {
        var hwnd = Win32Interop.GetHwnd(this);
        var appWindow = Win32Interop.GetAppWindow(this);
        appWindow.IsShownInSwitchers = false;

        if (appWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.IsResizable = false;
            presenter.IsMaximizable = false;
            presenter.IsMinimizable = false;
            presenter.SetBorderAndTitleBar(false, false);
        }

        Win32Interop.SetOwner(hwnd, _ownerHwnd);
        Win32Interop.AddExStyle(hwnd, Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_LAYERED);
        // Keep the tiny 1x1 anchor host window completely invisible while MenuFlyout's own
        // top-level PopupWindowSiteBridge renders its full opaque Acrylic surface.
        Win32Interop.SetLayeredWindowAttributes(hwnd, 0, 0, Win32Interop.LWA_ALPHA);

        var (screenX, screenY) = ResolveScreenCoordinates(hwnd);
        var work = Win32Interop.GetWorkAreaForWindow(_ownerHwnd != IntPtr.Zero ? _ownerHwnd : hwnd);
        _targetScreenX = Math.Clamp(screenX, work.Left + 1, Math.Max(work.Left + 1, work.Right - 4));
        _targetScreenY = Math.Clamp(screenY, work.Top + 1, Math.Max(work.Top + 1, work.Bottom - 4));

        appWindow.MoveAndResize(new RectInt32(_targetScreenX, _targetScreenY, 1, 1));
    }

    private (int ScreenX, int ScreenY) ResolveScreenCoordinates(IntPtr fallbackHwnd)
    {
        if (_params.UseCursorPos == true && Win32Interop.GetCursorPos(out var cursorPt))
        {
            return (cursorPt.X, cursorPt.Y);
        }

        var scale = Win32Interop.GetScaleFactor(_ownerHwnd != IntPtr.Zero ? _ownerHwnd : fallbackHwnd);

        if (_params.ScreenX.HasValue && _params.ScreenY.HasValue)
        {
            var sx = _params.IsDip == true ? (int)Math.Round(_params.ScreenX.Value * scale) : (int)Math.Round(_params.ScreenX.Value);
            var sy = _params.IsDip == true ? (int)Math.Round(_params.ScreenY.Value * scale) : (int)Math.Round(_params.ScreenY.Value);
            return (sx, sy);
        }

        if (_ownerHwnd != IntPtr.Zero && Win32Interop.IsWindow(_ownerHwnd))
        {
            var pt = new Win32Interop.POINT
            {
                X = (int)Math.Round(_params.X * scale),
                Y = (int)Math.Round(_params.Y * scale),
            };
            if (Win32Interop.ClientToScreen(_ownerHwnd, ref pt))
            {
                return (pt.X, pt.Y);
            }
        }

        return ((int)Math.Round(_params.X * scale), (int)Math.Round(_params.Y * scale));
    }

    public void ApplyTheme(bool isDark)
    {
        _isDark = isDark;
        var theme = isDark ? ElementTheme.Dark : ElementTheme.Light;
        RootGrid.RequestedTheme = theme;
        AnchorElement.RequestedTheme = theme;
        Win32Interop.ApplyImmersiveDarkMode(Win32Interop.GetHwnd(this), isDark);
    }

    public void CloseWindow()
    {
        if (_isClosed) return;
        _isClosed = true;
        try
        {
            _flyout?.Hide();
        }
        catch
        {
            // Ignore already-hidden flyout.
        }
        Close();
    }

    internal async Task<string?> ShowAndAwaitSelectionAsync()
    {
        if (_params.Items is null || _params.Items.Count == 0)
        {
            CloseWindow();
            return null;
        }

        var loadedTcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        void OnLoaded(object sender, RoutedEventArgs e)
        {
            RootGrid.Loaded -= OnLoaded;
            loadedTcs.TrySetResult(true);
        }

        if (RootGrid.IsLoaded)
        {
            loadedTcs.TrySetResult(true);
        }
        else
        {
            RootGrid.Loaded += OnLoaded;
        }

        var hwnd = Win32Interop.GetHwnd(this);
        Activate();
        Win32Interop.SetForegroundWindow(hwnd);
        await loadedTcs.Task;

        // Re-align window so its client origin (0,0) sits at exact target screen coordinates
        // even if WinUI adjusted initial bounds or applied a thin non-client inset on Activate().
        var clientOrigin = new Win32Interop.POINT { X = 0, Y = 0 };
        if (Win32Interop.ClientToScreen(hwnd, ref clientOrigin) && Win32Interop.GetWindowRect(hwnd, out var winRect))
        {
            var insetX = clientOrigin.X - winRect.Left;
            var insetY = clientOrigin.Y - winRect.Top;
            Win32Interop.SetWindowPos(
                hwnd,
                IntPtr.Zero,
                _targetScreenX - insetX,
                _targetScreenY - insetY,
                1,
                1,
                Win32Interop.SWP_NOZORDER | Win32Interop.SWP_NOACTIVATE);
        }

        var flyout = new MenuFlyout
        {
            ShouldConstrainToRootBounds = false,
            Placement = FlyoutPlacementMode.BottomEdgeAlignedLeft,
        };
        _flyout = flyout;

        PopulateMenuItems(flyout.Items, _params.Items);

        flyout.Closed += (_, _) =>
        {
            // Defer one low-priority tick so any item Click handler fires before resolving.
            DispatcherQueue.TryEnqueue(DispatcherQueuePriority.Low, () =>
            {
                _selectionTcs.TrySetResult(_selectedId);
                CloseWindow();
            });
        };

        flyout.ShowAt(RootGrid, new FlyoutShowOptions
        {
            Position = new Point(0, 0),
            Placement = FlyoutPlacementMode.BottomEdgeAlignedLeft,
            ShowMode = FlyoutShowMode.Standard,
        });

        return await _selectionTcs.Task;
    }

    private void PopulateMenuItems(IList<MenuFlyoutItemBase> target, List<ContextMenuItemDto> items)
    {
        var destructiveBrush = new SolidColorBrush(_isDark
            ? Color.FromArgb(255, 0xFF, 0x99, 0xA4)
            : Color.FromArgb(255, 0xC4, 0x2B, 0x1C));

        foreach (var item in items)
        {
            if (item.SeparatorBefore)
            {
                target.Add(new MenuFlyoutSeparator());
            }

            if (item.Children is { Count: > 0 })
            {
                var subItem = new MenuFlyoutSubItem
                {
                    Text = item.Label,
                    IsEnabled = !item.Disabled,
                };
                if (!string.IsNullOrEmpty(item.Glyph))
                {
                    subItem.Icon = new FontIcon { Glyph = item.Glyph };
                }
                if (item.Destructive)
                {
                    subItem.Foreground = destructiveBrush;
                }

                PopulateMenuItems(subItem.Items, item.Children);
                target.Add(subItem);
                continue;
            }

            if (item.Checked.HasValue)
            {
                var toggleItem = new ToggleMenuFlyoutItem
                {
                    Text = item.Label,
                    IsChecked = item.Checked.Value,
                    IsEnabled = !item.Disabled,
                };
                var capturedId = item.Id;
                toggleItem.Click += (_, _) =>
                {
                    _selectedId = capturedId;
                };
                target.Add(toggleItem);
                continue;
            }

            var menuItem = new MenuFlyoutItem
            {
                Text = item.Label,
                IsEnabled = !item.Disabled,
            };

            if (!string.IsNullOrEmpty(item.Glyph))
            {
                var icon = new FontIcon { Glyph = item.Glyph };
                if (item.Destructive)
                {
                    icon.Foreground = destructiveBrush;
                }
                menuItem.Icon = icon;
            }

            if (item.Destructive)
            {
                menuItem.Foreground = destructiveBrush;
            }

            var idToSelect = item.Id;
            menuItem.Click += (_, _) =>
            {
                _selectedId = idToSelect;
            };

            target.Add(menuItem);
        }
    }
}
