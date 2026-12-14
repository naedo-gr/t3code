import { createFileRoute } from "@tanstack/react-router";
import { ChangelogSettingsPanel } from "../components/settings/ChangelogSettingsPanel";

export const Route = createFileRoute("/_chat/settings/changelog")({
  component: ChangelogSettingsPanel,
});
