import {
  BeakerRegular, BoardRegular, ClipboardTaskListLtrRegular, CodeRegular, FlashRegular, GridRegular, HistoryRegular,
  InfoRegular, KeyRegular, MailInboxRegular, PeopleRegular, PeopleTeamRegular, PlugConnectedRegular, SettingsRegular,
  ShieldKeyholeRegular, TabletRegular,
} from "@fluentui/react-icons";
import type { ReactNode } from "react";

const ICONS: Record<string, ReactNode> = {
  "/admin": <GridRegular />,
  "/inbox": <MailInboxRegular />,
  "/admin/devices": <PlugConnectedRegular />,
  "/admin/dashboards": <BoardRegular />,
  "/admin/automations": <FlashRegular />,
  "/admin/scripts": <CodeRegular />,
  "/admin/test-center": <BeakerRegular />,
  "/admin/users": <PeopleRegular />,
  "/admin/groups": <PeopleTeamRegular />,
  "/admin/screens": <TabletRegular />,
  "/admin/access": <ShieldKeyholeRegular />,
  "/admin/tokens": <KeyRegular />,
  "/admin/system": <SettingsRegular />,
  "/admin/system/about": <InfoRegular />,
  "/admin/audit": <ClipboardTaskListLtrRegular />,
  "/admin/signins": <HistoryRegular />,
};

export const iconFor = (path: string): ReactNode => ICONS[path] ?? <GridRegular />;
