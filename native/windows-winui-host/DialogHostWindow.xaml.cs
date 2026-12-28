using Microsoft.UI.Composition.SystemBackdrops;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace HyperCode.WinUI;

public sealed partial class DialogHostWindow : Window, IThemeAwareWindow
{
    private readonly ConfirmDialogParams _params;
    private readonly IntPtr _ownerHwnd;
    private bool _isDark;
    private ContentDialog? _activeDialog;
    private bool _isClosed;

    internal DialogHostWindow(ConfirmDialogParams parameters, bool isDark)
    {
        _params = parameters;
        _ownerHwnd = JsonRpcProtocol.ParseHwnd(parameters.OwnerHwnd);
        _isDark = isDark;

        InitializeComponent();

        // Prefer DesktopAcrylicBackdrop, falling back cleanly to MicaBackdrop.
        SystemBackdrop = DesktopAcrylicController.IsSupported()
            ? new DesktopAcrylicBackdrop()
            : MicaController.IsSupported()
                ? new MicaBackdrop()
                : null;

        ConfigureHostWindow();
        ApplyTheme(_isDark);

        App.Current.RegisterThemeAwareWindow(this);
        Closed += (_, _) =>
        {
            _isClosed = true;
            App.Current.UnregisterThemeAwareWindow(this);
        };
    }

    private void ConfigureHostWindow()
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
        Win32Interop.AddExStyle(hwnd, Win32Interop.WS_EX_TOOLWINDOW);
        Win32Interop.ApplyRoundedCorners(hwnd);

        var scale = Win32Interop.GetScaleFactor(_ownerHwnd != IntPtr.Zero ? _ownerHwnd : hwnd);
        var widthPx = (int)Math.Round(520 * scale);
        var heightPx = (int)Math.Round(340 * scale);
        var rect = Win32Interop.CenterOverOwner(_ownerHwnd, widthPx, heightPx);
        appWindow.MoveAndResize(rect);
    }

    public void ApplyTheme(bool isDark)
    {
        _isDark = isDark;
        var theme = isDark ? ElementTheme.Dark : ElementTheme.Light;
        RootGrid.RequestedTheme = theme;
        if (_activeDialog is not null)
        {
            _activeDialog.RequestedTheme = theme;
        }
        Win32Interop.ApplyImmersiveDarkMode(Win32Interop.GetHwnd(this), isDark);
    }

    public void CloseWindow()
    {
        if (_isClosed) return;
        _isClosed = true;
        try
        {
            _activeDialog?.Hide();
        }
        catch
        {
            // Ignore if dialog is not open.
        }
        Close();
    }

    internal async Task<bool> ShowAndAwaitResultAsync()
    {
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

        Activate();
        Win32Interop.SetForegroundWindow(Win32Interop.GetHwnd(this));
        await loadedTcs.Task;

        try
        {
            var dialog = BuildContentDialog();
            _activeDialog = dialog;
            var result = await dialog.ShowAsync();
            return result == ContentDialogResult.Primary;
        }
        finally
        {
            _activeDialog = null;
            CloseWindow();
        }
    }

    private ContentDialog BuildContentDialog()
    {
        var titleText = string.IsNullOrWhiteSpace(_params.Title) ? "HyperCode" : _params.Title;
        var messageText = _params.Message ?? string.Empty;
        var detailText = _params.Detail;
        var confirmLabel = string.IsNullOrWhiteSpace(_params.ConfirmLabel) ? "Confirm" : _params.ConfirmLabel;
        var cancelLabel = string.IsNullOrWhiteSpace(_params.CancelLabel) ? "Cancel" : _params.CancelLabel;
        var theme = _isDark ? ElementTheme.Dark : ElementTheme.Light;

        object titleContent;
        if (_params.Destructive)
        {
            var criticalBrush = new SolidColorBrush(_isDark
                ? Color.FromArgb(255, 0xFF, 0x99, 0xA4)
                : Color.FromArgb(255, 0xC4, 0x2B, 0x1C));

            var titlePanel = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                Spacing = 10,
                VerticalAlignment = VerticalAlignment.Center,
            };
            titlePanel.Children.Add(new FontIcon
            {
                Glyph = "\uE7BA",
                FontSize = 20,
                Foreground = criticalBrush,
                VerticalAlignment = VerticalAlignment.Center,
            });
            titlePanel.Children.Add(new TextBlock
            {
                Text = titleText,
                VerticalAlignment = VerticalAlignment.Center,
                TextWrapping = TextWrapping.Wrap,
            });
            titleContent = titlePanel;
        }
        else
        {
            titleContent = titleText;
        }

        var contentPanel = new StackPanel
        {
            Spacing = 8,
            MaxWidth = 420,
        };

        var primaryText = new TextBlock
        {
            Text = messageText,
            TextWrapping = TextWrapping.Wrap,
        };
        if (Application.Current.Resources.TryGetValue("BodyStrongTextBlockStyle", out var bodyStrong) && bodyStrong is Style bodyStrongStyle)
        {
            primaryText.Style = bodyStrongStyle;
        }
        contentPanel.Children.Add(primaryText);

        if (!string.IsNullOrWhiteSpace(detailText))
        {
            var detailBlock = new TextBlock
            {
                Text = detailText,
                TextWrapping = TextWrapping.Wrap,
            };
            if (Application.Current.Resources.TryGetValue("CaptionTextBlockStyle", out var caption) && caption is Style captionStyle)
            {
                detailBlock.Style = captionStyle;
            }
            if (Application.Current.Resources.TryGetValue("TextFillColorSecondaryBrush", out var secondaryBrush) && secondaryBrush is Brush brush)
            {
                detailBlock.Foreground = brush;
            }
            contentPanel.Children.Add(detailBlock);
        }

        var dialog = new ContentDialog
        {
            XamlRoot = RootGrid.XamlRoot,
            RequestedTheme = theme,
            Title = titleContent,
            Content = contentPanel,
            PrimaryButtonText = confirmLabel,
            CloseButtonText = cancelLabel,
            DefaultButton = _params.DefaultConfirm ? ContentDialogButton.Primary : ContentDialogButton.Close,
        };

        if (_params.Destructive)
        {
            dialog.PrimaryButtonStyle = CreateDestructiveButtonStyle(_isDark);
        }

        return dialog;
    }

    private static Style CreateDestructiveButtonStyle(bool isDark)
    {
        var style = new Style(typeof(Button));
        if (Application.Current.Resources.TryGetValue("DefaultButtonStyle", out var baseObj) && baseObj is Style baseStyle)
        {
            style.BasedOn = baseStyle;
        }

        var bg = isDark
            ? Color.FromArgb(255, 0xC4, 0x2B, 0x1C)
            : Color.FromArgb(255, 0xC4, 0x2B, 0x1C);
        var fg = Color.FromArgb(255, 0xFF, 0xFF, 0xFF);
        var border = isDark
            ? Color.FromArgb(255, 0xFF, 0x99, 0xA4)
            : Color.FromArgb(255, 0xA8, 0x22, 0x15);

        style.Setters.Add(new Setter(Control.BackgroundProperty, new SolidColorBrush(bg)));
        style.Setters.Add(new Setter(Control.ForegroundProperty, new SolidColorBrush(fg)));
        style.Setters.Add(new Setter(Control.BorderBrushProperty, new SolidColorBrush(border)));
        return style;
    }
}
