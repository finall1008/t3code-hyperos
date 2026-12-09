import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform } from "react-native";

import { buildCurrentRearCardUsageSnapshot } from "../../widgets/RearCardUsageCoordinator";
import {
  isRearCardBridgeInstalled,
  isT3UsageBridgeAvailable,
  isT3UsageBridgeEnabled,
  publishRearCardUsageSnapshot,
  setT3UsageBridgeEnabled,
} from "../../widgets/t3UsageBridgeNative";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export function RearCardBridgeSection() {
  const gt = useGT();
  const resolve = useMessages();
  const available = Platform.OS === "android" && isT3UsageBridgeAvailable();
  const [enabled, setEnabled] = useState(() => (available ? isT3UsageBridgeEnabled() : false));
  const [bridgeInstalled, setBridgeInstalled] = useState(() =>
    available ? isRearCardBridgeInstalled() : false,
  );

  if (!available) return null;

  const description = bridgeInstalled
    ? gt(
        "Share subscription usage quotas with Rear Card Bridge on this device. Account emails and credentials are never shared.",
      )
    : gt(
        "Share subscription usage quotas with Rear Card Bridge on this device. Install Rear Card Bridge to show them on the rear screen.",
      );

  return (
    <SettingsSection title={gt("Rear Card Bridge")}>
      <SettingsSwitchRow
        label={gt("Share usage with Rear Card Bridge")}
        subtitle={description}
        value={enabled}
        onValueChange={(next) => {
          setEnabled(next);
          setBridgeInstalled(isRearCardBridgeInstalled());
          setT3UsageBridgeEnabled(next);
          if (next) {
            try {
              const snapshot = buildCurrentRearCardUsageSnapshot(resolve);
              publishRearCardUsageSnapshot(JSON.stringify(snapshot), true);
            } catch (error) {
              console.warn("Could not publish rear card usage snapshot on enable", error);
            }
          }
        }}
      />
    </SettingsSection>
  );
}
