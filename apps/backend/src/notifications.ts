import { minuteOfDay, notificationKinds, type NotificationInbox, type NotificationKind } from '../../../packages/user-sync/src/notifications';
import { ApiError, record, uuid } from './http';
import type { Supabase } from './supabase';

export async function notifications(db: Supabase, zone: string, raw?: unknown) {
  const input = raw === undefined ? { action: 'get' } : record(raw);
  const { action } = input;
  if (action === 'settings') {
    const { revision, enabled, quietStart, quietEnd, reminderTime } = input;
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0 || revision >= 2147483647
      || !Array.isArray(enabled) || enabled.length > notificationKinds.length
      || !enabled.every(kind => notificationKinds.includes(kind as NotificationKind))
      || new Set(enabled).size !== enabled.length
      || ![quietStart, quietEnd, reminderTime].every(time => typeof time === 'string' && minuteOfDay.test(time))) {
      throw new ApiError(400, 'INVALID_NOTIFICATION_SETTINGS', 'Check the notification categories and times.');
    }
    const saved = await db.rpc<boolean>('forth_notification_settings', {
      p_revision: revision, p_enabled: enabled, p_quiet_start: quietStart, p_quiet_end: quietEnd, p_reminder_time: reminderTime,
    });
    if (!saved) throw new ApiError(409, 'NOTIFICATION_SETTINGS_CHANGED', 'Your settings changed on another device. Review the latest settings.');
    return db.rpc<NotificationInbox>('forth_notification_inbox', { p_zone: zone, p_action: 'get' });
  }
  if (action === 'read') {
    const { ids } = input;
    if (!Array.isArray(ids) || !ids.length || ids.length > 30 || !ids.every(id => typeof id === 'string' && uuid.test(id))) {
      throw new ApiError(400, 'INVALID_NOTIFICATION_IDS', 'Choose a valid notification.');
    }
    return db.rpc<NotificationInbox>('forth_notification_inbox', { p_zone: zone, p_action: action, p_ids: ids });
  }
  if (action !== 'get' && action !== 'poll') throw new ApiError(400, 'INVALID_NOTIFICATION_ACTION', 'Unknown notification action.');
  return db.rpc<NotificationInbox>('forth_notification_inbox', { p_zone: zone, p_action: action });
}
