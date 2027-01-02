//! Z 序让位/豁免类名名单（全仓唯一出处）与全屏样式纯判定。
//!
//! stash32 清理：旧决策表（z_decision/classify_above/summarize_above 等）
//! 在 stash31 回退单决策后已无生产调用且口径与现行相反，整表删除；
//! 只保留生产在用的小判定。win.rs 负责采集窗口状态、执行抬升/让位。
//!
//! 现行口径（stash31）：只抬不降；pin 开原生菜单在上方让位、开始菜单/
//! 搜索等 shell 浮层不算遮挡（不因它们触发抬升）；pin 关菜单/开始菜单
//! 等让位浮层在上方重叠不抬、预览只让预览本身（插其正下方）；前台真
//! 全屏让位到其正下方。

/// 原生右键菜单类名。
pub fn is_native_menu_class(cls: &str) -> bool {
    cls == "#32768"
}

/// 托盘溢出区浮层（点 ^ 展开）：桌宠让位，但圆环层须抬回任务栏之上。
pub fn is_tray_overflow_class(cls: &str) -> bool {
    matches!(
        cls,
        "TopLevelWindowForOverflowXamlIsland" // Win11 托盘溢出
            | "NotifyIconOverflowWindow"
    )
}

/// 开始菜单/搜索、托盘溢出等 shell 浮层（不含任务栏本体与预览）。
fn is_shell_popup_class(cls: &str) -> bool {
    matches!(
        cls,
        "Windows.UI.Core.CoreWindow" // 开始菜单/搜索（Win10/Win11）
            | "XamlExplorerHostIslandWindow" // Win11 开始菜单/搜索浮层
            | "Xaml_WindowedPopupClass"
    ) || is_tray_overflow_class(cls)
}

/// 任务栏预览缩略图类（只让预览本身，不连任务栏本体一起让）。
pub fn is_taskbar_preview_class(cls: &str) -> bool {
    matches!(cls, "TaskListThumbnailWnd" | "TaskListOverlayWnd")
}

/// 任务栏本体类名。
fn is_taskbar_class(cls: &str) -> bool {
    matches!(cls, "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

/// 任务栏本体或预览缩略图（任务栏遮挡保护的扫描对象）。
pub fn is_taskbar_or_preview_class(cls: &str) -> bool {
    is_taskbar_class(cls) || is_taskbar_preview_class(cls)
}

/// 必须让位的浮层类名（不含任务栏本体）：原生菜单、开始菜单/搜索、
/// 任务栏预览、托盘溢出、任务视图。坐任务栏时与任务栏重叠正是要抬升
/// 压住它的理由，任务栏本体不能反过来当让位理由。
pub fn is_z_yield_overlay_class(cls: &str) -> bool {
    is_native_menu_class(cls)
        || is_shell_popup_class(cls)
        || is_taskbar_preview_class(cls)
        || cls == "MultitaskingViewFrame" // Win10 任务视图
}

/// 必须让位的系统窗口类名：让位浮层 + 任务栏本体。
pub fn is_z_yield_class(cls: &str) -> bool {
    is_z_yield_overlay_class(cls) || is_taskbar_class(cls)
}

/// 与桌宠层级无关的浮层类名：既不算遮挡，也不作天花板。
pub fn is_z_exempt_class(cls: &str) -> bool {
    matches!(
        cls,
        "Progman"
            | "WorkerW"
            | "IME"
            | "MSCTFIME UI"
            | "tooltips_class32"
            | "ApplicationFrameInputSinkWindow"
    )
}

/// pin 开扫描的豁免类名：豁免类 + shell 浮层 + 任务栏本体不算遮挡
/// （原生菜单/预览/任务视图不在内：菜单单独让位、预览与任务视图
/// 重叠时算遮挡触发抬升，与 stash31 前口径一致）。
pub fn is_z_overlay_exempt_class(cls: &str) -> bool {
    is_z_exempt_class(cls) || is_shell_popup_class(cls) || is_taskbar_class(cls)
}

/// 系统 shell 窗口类名：不是吸附/全屏目标（让位类 + 桌面 + 自家占位类）。
pub fn is_shell_class(cls: &str) -> bool {
    is_z_yield_class(cls) || matches!(cls, "Progman" | "WorkerW" | "PetWndClass")
}

/// 前台全屏判定（纯逻辑）。铺满显示器+无标题栏，且
/// （非最大化 或 无粗边框）。浏览器 HTML5 全屏从最大化进入时保留
/// WS_MAXIMIZE（IsZoomed 为真）但去掉标题栏与粗边框，旧判定
/// IsZoomed 一律排除 -> 网页全屏不隐藏桌宠（kaiwen 实机）。
/// 自定义标题栏应用最大化保留粗边框（可拖拽缩放），仍不算全屏。
pub fn is_fullscreen_style(covers: bool, has_caption: bool, has_thickframe: bool, zoomed: bool) -> bool {
    covers && !has_caption && (!zoomed || !has_thickframe)
}

#[cfg(test)]
mod tests {
    use super::*;

    // 名单收敛前各处旧名单的并集逐类核对，防合并时漏/多一类改口径。
    const ALL: &[&str] = &[
        "#32768",
        "Windows.UI.Core.CoreWindow",
        "XamlExplorerHostIslandWindow",
        "TopLevelWindowForOverflowXamlIsland",
        "Xaml_WindowedPopupClass",
        "NotifyIconOverflowWindow",
        "TaskListThumbnailWnd",
        "TaskListOverlayWnd",
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "MultitaskingViewFrame",
        "Progman",
        "WorkerW",
        "IME",
        "MSCTFIME UI",
        "tooltips_class32",
        "ApplicationFrameInputSinkWindow",
        "PetWndClass",
        "Chrome_WidgetWin_1",
    ];

    fn check(f: fn(&str) -> bool, expect: &[&str]) {
        for cls in ALL {
            assert_eq!(f(cls), expect.contains(cls), "{cls}");
        }
    }

    #[test]
    fn class_lists_match_pre_consolidation_sets() {
        check(
            is_z_yield_overlay_class,
            &[
                "#32768",
                "Windows.UI.Core.CoreWindow",
                "XamlExplorerHostIslandWindow",
                "TopLevelWindowForOverflowXamlIsland",
                "Xaml_WindowedPopupClass",
                "NotifyIconOverflowWindow",
                "TaskListThumbnailWnd",
                "TaskListOverlayWnd",
                "MultitaskingViewFrame",
            ],
        );
        check(
            is_z_yield_class,
            &[
                "#32768",
                "Windows.UI.Core.CoreWindow",
                "XamlExplorerHostIslandWindow",
                "TopLevelWindowForOverflowXamlIsland",
                "Xaml_WindowedPopupClass",
                "NotifyIconOverflowWindow",
                "TaskListThumbnailWnd",
                "TaskListOverlayWnd",
                "Shell_TrayWnd",
                "Shell_SecondaryTrayWnd",
                "MultitaskingViewFrame",
            ],
        );
        check(
            is_z_exempt_class,
            &[
                "Progman",
                "WorkerW",
                "IME",
                "MSCTFIME UI",
                "tooltips_class32",
                "ApplicationFrameInputSinkWindow",
            ],
        );
        check(
            is_z_overlay_exempt_class,
            &[
                "Progman",
                "WorkerW",
                "IME",
                "MSCTFIME UI",
                "tooltips_class32",
                "Windows.UI.Core.CoreWindow",
                "ApplicationFrameInputSinkWindow",
                "Shell_TrayWnd",
                "Shell_SecondaryTrayWnd",
                "NotifyIconOverflowWindow",
                "Xaml_WindowedPopupClass",
                "TopLevelWindowForOverflowXamlIsland",
                "XamlExplorerHostIslandWindow",
            ],
        );
        check(
            is_shell_class,
            &[
                "Progman",
                "WorkerW",
                "Shell_TrayWnd",
                "Shell_SecondaryTrayWnd",
                "Windows.UI.Core.CoreWindow",
                "TopLevelWindowForOverflowXamlIsland",
                "XamlExplorerHostIslandWindow",
                "PetWndClass",
                "MultitaskingViewFrame",
                "Xaml_WindowedPopupClass",
                "NotifyIconOverflowWindow",
                "TaskListThumbnailWnd",
                "TaskListOverlayWnd",
                "#32768",
            ],
        );
        check(
            is_taskbar_or_preview_class,
            &[
                "Shell_TrayWnd",
                "Shell_SecondaryTrayWnd",
                "TaskListThumbnailWnd",
                "TaskListOverlayWnd",
            ],
        );
        check(
            is_taskbar_preview_class,
            &["TaskListThumbnailWnd", "TaskListOverlayWnd"],
        );
        check(is_native_menu_class, &["#32768"]);
    }

    #[test]
    fn html5_fullscreen_style() {
        // 网页视频全屏：铺满+无标题栏+无粗边框，最大化标志残留也算全屏
        assert!(is_fullscreen_style(true, false, false, true));
        assert!(is_fullscreen_style(true, false, false, false));
        // 自定义标题栏最大化：保留粗边框 -> 不是全屏
        assert!(!is_fullscreen_style(true, false, true, true));
        // 普通最大化带标题栏 -> 不是全屏
        assert!(!is_fullscreen_style(true, true, true, true));
        // 未铺满 -> 不是全屏
        assert!(!is_fullscreen_style(false, false, false, false));
    }
}
