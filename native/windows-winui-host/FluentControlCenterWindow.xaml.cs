using System.Collections.ObjectModel;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.UI;
using Microsoft.UI.Composition.SystemBackdrops;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Controls.Primitives;
using Microsoft.UI.Xaml.Media;
using Windows.UI;
using Windows.UI.ViewManagement;

namespace HyperCode.WinUI;

public sealed partial class FluentControlCenterWindow : Window, IThemeAwareWindow
{
    private IntPtr _ownerHwnd;
    private bool _isDark;
    private string _material = "mica-alt";
    private bool _compactDensity;
    private string? _accentHex;
    private JsonElement? _capabilities;
    private bool _suppressEvents;
    private bool _isClosed;

    private readonly ObservableCollection<string> _breadcrumbItems = ["HyperCode", "Appearance"];

    private static readonly (string Name, string Description)[] ComponentInventory =
    [
        ("ContentDialog", "Native modal confirmation dialog with Fluent critical action styling"),
        ("MenuFlyout", "Native context menu popup positioned via Per-Monitor DPI"),
        ("MenuFlyoutItem", "Standard menu command with Segoe Fluent FontIcon & destructive tint"),
        ("ToggleMenuFlyoutItem", "Stateful checkmark toggle menu item"),
        ("MenuFlyoutSubItem", "Recursive cascading submenu container"),
        ("MenuFlyoutSeparator", "Fluent horizontal menu group divider"),
        ("MicaBackdrop", "Windows 11 Base & BaseAlt (Tabbed) wallpaper-tinted composition"),
        ("DesktopAcrylicBackdrop", "Real-time frosted translucent acrylic backdrop"),
        ("NavigationView", "Windows 11 Settings-style Left / LeftCompact navigation rail"),
        ("TitleBar", "Custom extended WinUI 3 TitleBar with integrated pane toggle"),
        ("BreadcrumbBar", "Dynamic hierarchical section navigation breadcrumb"),
        ("CommandBar", "Adaptive action toolbar for quick native tests"),
        ("AppBarButton", "Icon+label Fluent toolbar command buttons"),
        ("InfoBar", "Severity-aware status banners and floating toast overlays"),
        ("Expander", "Windows 11 Settings collapsible configuration cards"),
        ("ToggleSwitch", "Native Fluent boolean density toggle control"),
        ("ComboBox", "Native dropdown selector for DWM backdrop materials"),
        ("Slider", "Interactive continuous value control for preview opacity"),
        ("ProgressRing", "Hardware-accelerated indeterminate Fluent progress indicator"),
        ("FontIcon", "Segoe Fluent Icons vector glyph rendering"),
        ("Button", "AccentButtonStyle primary Fluent push button"),
    ];

    internal FluentControlCenterWindow(OpenControlCenterParams parameters, bool isDark)
    {
        _ownerHwnd = JsonRpcProtocol.ParseHwnd(parameters.OwnerHwnd);
        _isDark = isDark;
        _material = NormalizeMaterial(parameters.Material);
        _compactDensity = parameters.CompactDensity ?? false;
        _accentHex = parameters.AccentHex;
        _capabilities = parameters.Capabilities;

        InitializeComponent();

        ExtendsContentIntoTitleBar = true;
        SetTitleBar(AppTitleBar);

        SectionBreadcrumb.ItemsSource = _breadcrumbItems;

        ConfigureWindow();
        PopulateComponentInventory();
        PopulateAboutDetails();
        ApplyStateToControls();
        ApplyTheme(_isDark);

        App.Current.RegisterThemeAwareWindow(this);
        Closed += (_, _) =>
        {
            _isClosed = true;
            App.Current.UnregisterThemeAwareWindow(this);
        };
    }

    private void ConfigureWindow()
    {
        var hwnd = Win32Interop.GetHwnd(this);
        var appWindow = Win32Interop.GetAppWindow(this);

        Win32Interop.SetOwner(hwnd, _ownerHwnd);
        Win32Interop.ApplyRoundedCorners(hwnd);

        var scale = Win32Interop.GetScaleFactor(_ownerHwnd != IntPtr.Zero ? _ownerHwnd : hwnd);
        var widthPx = (int)Math.Round(780 * scale);
        var heightPx = (int)Math.Round(580 * scale);
        var rect = Win32Interop.CenterOverOwner(_ownerHwnd, widthPx, heightPx);
        appWindow.MoveAndResize(rect);
    }

    internal void ShowControlCenter()
    {
        Activate();
        Win32Interop.SetForegroundWindow(Win32Interop.GetHwnd(this));
    }

    internal void BringToFront()
    {
        var hwnd = Win32Interop.GetHwnd(this);
        Win32Interop.ShowWindow(hwnd, Win32Interop.SW_SHOW);
        Activate();
        Win32Interop.SetForegroundWindow(hwnd);
    }

    internal void UpdateState(OpenControlCenterParams parameters, bool isDark)
    {
        var owner = JsonRpcProtocol.ParseHwnd(parameters.OwnerHwnd);
        if (owner != IntPtr.Zero)
        {
            _ownerHwnd = owner;
            Win32Interop.SetOwner(Win32Interop.GetHwnd(this), _ownerHwnd);
        }

        if (!string.IsNullOrWhiteSpace(parameters.Material))
        {
            _material = NormalizeMaterial(parameters.Material);
        }
        if (parameters.CompactDensity.HasValue)
        {
            _compactDensity = parameters.CompactDensity.Value;
        }
        if (!string.IsNullOrWhiteSpace(parameters.AccentHex))
        {
            _accentHex = parameters.AccentHex;
        }
        if (parameters.Capabilities.HasValue)
        {
            _capabilities = parameters.Capabilities;
        }

        ApplyStateToControls();
        ApplyTheme(isDark);
    }

    public void ApplyTheme(bool isDark)
    {
        _isDark = isDark;
        var theme = isDark ? ElementTheme.Dark : ElementTheme.Light;
        RootGrid.RequestedTheme = theme;

        var hwnd = Win32Interop.GetHwnd(this);
        var appWindow = Win32Interop.GetAppWindow(this);
        Win32Interop.ApplyImmersiveDarkMode(hwnd, isDark);
        Win32Interop.SyncCaptionButtonColors(appWindow, isDark);

        UpdateStatusBanner();
        RebuildAccentSwatches();
    }

    public void CloseWindow()
    {
        if (_isClosed) return;
        _isClosed = true;
        Close();
    }

    internal UIElement RootElement => RootGrid;
    internal bool IsDark => _isDark;

    internal void SelectSection(string sectionTag)
    {
        foreach (var itemObj in MainNavView.MenuItems)
        {
            if (itemObj is NavigationViewItem item &&
                string.Equals(item.Tag as string, sectionTag, StringComparison.OrdinalIgnoreCase))
            {
                MainNavView.SelectedItem = item;
                break;
            }
        }
    }

    private void ApplyStateToControls()
    {
        _suppressEvents = true;
        try
        {
            ApplyBackdrop(_material);

            for (int i = 0; i < MaterialComboBox.Items.Count; i++)
            {
                if (MaterialComboBox.Items[i] is ComboBoxItem item &&
                    string.Equals(item.Tag as string, _material, StringComparison.OrdinalIgnoreCase))
                {
                    MaterialComboBox.SelectedIndex = i;
                    break;
                }
            }

            CompactDensityToggle.IsOn = _compactDensity;
            ApplyPaneDensity(_compactDensity);
            UpdateStatusBanner();
            RebuildAccentSwatches();
            UpdateCapabilitiesView();
        }
        finally
        {
            _suppressEvents = false;
        }
    }

    private void ApplyBackdrop(string material)
    {
        switch (material)
        {
            case "mica-alt":
                SystemBackdrop = MicaController.IsSupported()
                    ? new MicaBackdrop { Kind = MicaKind.BaseAlt }
                    : DesktopAcrylicController.IsSupported()
                        ? new DesktopAcrylicBackdrop()
                        : null;
                RootGrid.Background = new SolidColorBrush(Colors.Transparent);
                break;

            case "mica":
                SystemBackdrop = MicaController.IsSupported()
                    ? new MicaBackdrop { Kind = MicaKind.Base }
                    : DesktopAcrylicController.IsSupported()
                        ? new DesktopAcrylicBackdrop()
                        : null;
                RootGrid.Background = new SolidColorBrush(Colors.Transparent);
                break;

            case "acrylic":
                SystemBackdrop = DesktopAcrylicController.IsSupported()
                    ? new DesktopAcrylicBackdrop()
                    : null;
                RootGrid.Background = new SolidColorBrush(Colors.Transparent);
                break;

            default:
                SystemBackdrop = null;
                if (Application.Current.Resources.TryGetValue("SolidBackgroundFillColorBaseBrush", out var solid) && solid is Brush brush)
                {
                    RootGrid.Background = brush;
                }
                else
                {
                    RootGrid.Background = new SolidColorBrush(_isDark
                        ? Color.FromArgb(255, 0x20, 0x20, 0x20)
                        : Color.FromArgb(255, 0xF3, 0xF3, 0xF3));
                }
                break;
        }
    }

    private void ApplyPaneDensity(bool compact)
    {
        MainNavView.PaneDisplayMode = compact ? NavigationViewPaneDisplayMode.LeftCompact : NavigationViewPaneDisplayMode.Left;
        MainNavView.IsPaneOpen = !compact;
    }

    private void UpdateStatusBanner()
    {
        var materialLabel = _material switch
        {
            "mica-alt" => "Mica Alt (Tabbed)",
            "mica" => "Mica",
            "acrylic" => "Desktop Acrylic",
            _ => "Solid Surface",
        };
        var themeLabel = _isDark ? "Dark" : "Light";
        var densityLabel = _compactDensity ? "Compact" : "Standard";
        AppearanceStatusInfoBar.Message = $"Backdrop: {materialLabel}  •  Theme: {themeLabel}  •  Density: {densityLabel}";
    }

    private void RebuildAccentSwatches()
    {
        AccentSwatchStrip.Children.Clear();
        var uiSettings = new UISettings();
        var tokens = new (string Label, UIColorType Type)[]
        {
            ("Dark 3", UIColorType.AccentDark3),
            ("Dark 2", UIColorType.AccentDark2),
            ("Dark 1", UIColorType.AccentDark1),
            ("Accent", UIColorType.Accent),
            ("Light 1", UIColorType.AccentLight1),
            ("Light 2", UIColorType.AccentLight2),
            ("Light 3", UIColorType.AccentLight3),
        };

        var primaryAccent = uiSettings.GetColorValue(UIColorType.Accent);
        var accentHexLabel = $"#{primaryAccent.R:X2}{primaryAccent.G:X2}{primaryAccent.B:X2}";
        AccentPaletteSubtitle.Text = string.IsNullOrWhiteSpace(_accentHex)
            ? $"Live Windows 11 UISettings Accent: {accentHexLabel}"
            : $"Windows 11 Accent: {accentHexLabel}  •  Host Token: {_accentHex}";

        var opacity = AccentIntensitySlider.Value / 100.0;

        foreach (var (label, type) in tokens)
        {
            var color = uiSettings.GetColorValue(type);
            var chip = CreateSwatchChip(label, color, opacity);
            AccentSwatchStrip.Children.Add(chip);
        }

        if (Win32Interop.TryParseHexColor(_accentHex) is { } hostColor)
        {
            AccentSwatchStrip.Children.Add(CreateSwatchChip("Host", hostColor, opacity));
        }
    }

    private static Border CreateSwatchChip(string label, Color color, double opacity)
    {
        var hex = $"#{color.R:X2}{color.G:X2}{color.B:X2}";
        var border = new Border
        {
            Width = 54,
            Height = 44,
            CornerRadius = new CornerRadius(6),
            Background = new SolidColorBrush(color) { Opacity = opacity },
            BorderThickness = new Thickness(1),
            BorderBrush = new SolidColorBrush(Color.FromArgb(0x40, 0xFF, 0xFF, 0xFF)),
        };
        ToolTipService.SetToolTip(border, $"{label} ({hex})");

        var luminance = 0.299 * color.R + 0.587 * color.G + 0.114 * color.B;
        var textColor = luminance > 145 ? Colors.Black : Colors.White;

        border.Child = new TextBlock
        {
            Text = label,
            FontSize = 10,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Bottom,
            Margin = new Thickness(2, 0, 2, 4),
            Foreground = new SolidColorBrush(textColor),
        };
        return border;
    }

    private void PopulateComponentInventory()
    {
        ComponentInventoryPanel.Children.Clear();
        var checkBrush = new SolidColorBrush(Color.FromArgb(255, 0x10, 0xB9, 0x81));

        foreach (var (name, desc) in ComponentInventory)
        {
            var row = new Grid { ColumnSpacing = 10, Padding = new Thickness(0, 2, 0, 2) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(176) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var icon = new FontIcon
            {
                Glyph = "\uE73E",
                FontSize = 13,
                Foreground = checkBrush,
                VerticalAlignment = VerticalAlignment.Center,
            };
            Grid.SetColumn(icon, 0);

            var nameBlock = new TextBlock
            {
                Text = name,
                FontFamily = new FontFamily("Consolas"),
                FontSize = 12,
                VerticalAlignment = VerticalAlignment.Center,
            };
            Grid.SetColumn(nameBlock, 1);

            var descBlock = new TextBlock
            {
                Text = desc,
                FontSize = 12,
                TextWrapping = TextWrapping.Wrap,
                VerticalAlignment = VerticalAlignment.Center,
            };
            if (Application.Current.Resources.TryGetValue("TextFillColorSecondaryBrush", out var secondary) && secondary is Brush secBrush)
            {
                descBlock.Foreground = secBrush;
            }
            Grid.SetColumn(descBlock, 2);

            row.Children.Add(icon);
            row.Children.Add(nameBlock);
            row.Children.Add(descBlock);
            ComponentInventoryPanel.Children.Add(row);
        }
    }

    private void UpdateCapabilitiesView()
    {
        if (_capabilities.HasValue && _capabilities.Value.ValueKind != JsonValueKind.Null && _capabilities.Value.ValueKind != JsonValueKind.Undefined)
        {
            CapabilitiesTextBlock.Text = JsonSerializer.Serialize(
                _capabilities.Value,
                new JsonSerializerOptions { WriteIndented = true });
        }
        else
        {
            CapabilitiesTextBlock.Text = "{\n  \"mica\": " + MicaController.IsSupported().ToString().ToLowerInvariant() +
                                         ",\n  \"acrylic\": " + DesktopAcrylicController.IsSupported().ToString().ToLowerInvariant() +
                                         ",\n  \"winuiVersion\": \"1.8\"\n}";
        }
    }

    private void PopulateAboutDetails()
    {
        AboutDetailsPanel.Children.Clear();
        var entries = new (string Key, string Value)[]
        {
            ("Host Process", "HyperCode.WinUI.exe (Unpackaged WinUI 3)"),
            ("Windows App SDK", "1.8 (Microsoft.UI.Xaml)"),
            (".NET Runtime", RuntimeInformation.FrameworkDescription),
            ("OS Version", RuntimeInformation.OSDescription),
            ("Architecture", RuntimeInformation.ProcessArchitecture.ToString()),
            ("Mica Supported", MicaController.IsSupported() ? "Yes" : "No"),
            ("Acrylic Supported", DesktopAcrylicController.IsSupported() ? "Yes" : "No"),
            ("Native Controls", $"{JsonRpcProtocol.SupportedComponents.Length} real WinUI 3 components"),
        };

        foreach (var (key, value) in entries)
        {
            var row = new Grid { ColumnSpacing = 12 };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(160) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var keyBlock = new TextBlock { Text = key };
            if (Application.Current.Resources.TryGetValue("TextFillColorSecondaryBrush", out var secondary) && secondary is Brush secBrush)
            {
                keyBlock.Foreground = secBrush;
            }
            Grid.SetColumn(keyBlock, 0);

            var valBlock = new TextBlock { Text = value, TextWrapping = TextWrapping.Wrap };
            Grid.SetColumn(valBlock, 1);

            row.Children.Add(keyBlock);
            row.Children.Add(valBlock);
            AboutDetailsPanel.Children.Add(row);
        }
    }

    private void EmitAppearanceChanged()
    {
        if (_suppressEvents) return;
        JsonRpcProtocol.WriteEvent("appearanceChanged", new
        {
            material = _material,
            compactDensity = _compactDensity,
        });
    }

    private static string NormalizeMaterial(string? material) =>
        material?.Trim().ToLowerInvariant() switch
        {
            "mica" => "mica",
            "acrylic" => "acrylic",
            "none" => "none",
            _ => "mica-alt",
        };

    private void AppTitleBar_PaneToggleRequested(TitleBar sender, object args)
    {
        MainNavView.IsPaneOpen = !MainNavView.IsPaneOpen;
    }

    private void MainNavView_SelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItemContainer is not NavigationViewItem item) return;
        var tag = item.Tag as string ?? "appearance";

        AppearancePanel.Visibility = tag == "appearance" ? Visibility.Visible : Visibility.Collapsed;
        WinUIPanel.Visibility = tag == "winui" ? Visibility.Visible : Visibility.Collapsed;
        AboutPanel.Visibility = tag == "about" ? Visibility.Visible : Visibility.Collapsed;

        var sectionTitle = tag switch
        {
            "winui" => "Native WinUI",
            "about" => "About",
            _ => "Appearance",
        };

        _breadcrumbItems.Clear();
        _breadcrumbItems.Add("HyperCode");
        _breadcrumbItems.Add(sectionTitle);
    }

    private void MaterialComboBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_suppressEvents) return;
        if (MaterialComboBox.SelectedItem is ComboBoxItem selected && selected.Tag is string tag)
        {
            _material = NormalizeMaterial(tag);
            ApplyBackdrop(_material);
            UpdateStatusBanner();
            EmitAppearanceChanged();
        }
    }

    private void CompactDensityToggle_Toggled(object sender, RoutedEventArgs e)
    {
        if (_suppressEvents) return;
        _compactDensity = CompactDensityToggle.IsOn;
        ApplyPaneDensity(_compactDensity);
        UpdateStatusBanner();
        EmitAppearanceChanged();
    }

    private void AccentIntensitySlider_ValueChanged(object sender, RangeBaseValueChangedEventArgs e)
    {
        if (AccentIntensityLabel is null) return;
        AccentIntensityLabel.Text = $"{Math.Round(e.NewValue)}%";
        RebuildAccentSwatches();
    }

    private void TestInfoBarButton_Click(object sender, RoutedEventArgs e)
    {
        App.Current.ShowInfoBarOverlay(new ShowInfoBarParams
        {
            OwnerHwnd = JsonSerializer.SerializeToElement(Win32Interop.GetHwnd(this).ToInt64().ToString()),
            Title = "Native WinUI 3 InfoBar",
            Message = $"Material '{_material}' active on Windows App SDK 1.8.",
            Severity = "success",
            DurationMs = 3500,
            IsDark = _isDark,
        });
    }

    private async void TestDialogButton_Click(object sender, RoutedEventArgs e)
    {
        if (RootGrid.XamlRoot is null) return;

        var dialog = new ContentDialog
        {
            XamlRoot = RootGrid.XamlRoot,
            RequestedTheme = _isDark ? ElementTheme.Dark : ElementTheme.Light,
            Title = "Native WinUI 3 ContentDialog",
            Content = "This dialog is rendered directly by Microsoft.UI.Xaml.Controls.ContentDialog inside HyperCode.WinUI.exe.",
            PrimaryButtonText = "Looks Great",
            CloseButtonText = "Close",
            DefaultButton = ContentDialogButton.Primary,
        };

        try
        {
            await dialog.ShowAsync();
        }
        catch
        {
            // Ignore if another ContentDialog is already open on this XamlRoot.
        }
    }

    private void ResetDefaultsButton_Click(object sender, RoutedEventArgs e)
    {
        _material = "mica-alt";
        _compactDensity = false;
        AccentIntensitySlider.Value = 100;
        ApplyStateToControls();
        EmitAppearanceChanged();
    }
}
