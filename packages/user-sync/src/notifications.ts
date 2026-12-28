export const notificationKinds = ['workout', 'together', 'program', 'reminder', 'supplements'] as const;
export type NotificationKind = typeof notificationKinds[number];
export type NotificationSettings = {
  revision: number; enabled: NotificationKind[]; quietStart: string; quietEnd: string; reminderTime: string;
};
export type NotificationItem = { id: string; kind: NotificationKind; at: string; read: boolean };
export type NotificationInbox = {
  settings: NotificationSettings; zone: string; quiet: boolean; items: NotificationItem[]; alertId: string | null;
};
export const minuteOfDay = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
