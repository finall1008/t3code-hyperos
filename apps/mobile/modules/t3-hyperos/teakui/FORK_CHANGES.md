# Changes to TeakUI in this fork

Source: bdFun `TeakUI/` at commit `ba8f58107bdc0b8c7cee1a3ee192de11b32ff064` (GPL-3.0).

- `icons/LucideIcons.kt`: imports this module's `R` (`expo.modules.t3hyperos.R`) instead of
  `com.aritxonly.teak.common.R`, since TeakUI is compiled inside the `t3-hyperos` Expo module.
- `navigation/TeakMorphMenu.kt`: Miuix 0.9.5-rc01 from Maven lacks `GlassTransformPopup`'s
  `onExitFinished` and `fadeShadowOnDismiss` parameters (bdFun pins an unreleased Miuix commit).
  The call drops both, and `onExitFinished` fires after the popup's exit animation instead.
