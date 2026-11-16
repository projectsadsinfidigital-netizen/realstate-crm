import { z } from 'zod';

/**
 * Installment reminders to customers.
 *   - DUE_SOON: `daysBefore` days before the due date (once)
 *   - DUE_TODAY: on the due date (once)
 *   - OVERDUE: the day after, then every `overdueEveryDays` days while unpaid
 *   - MANUAL: sent by staff with "Send reminder"
 * Channels: EMAIL (customer's email, if any) and IN_APP (customer portal, if they have a login).
 */
export const reminderSettingsSchema = z.object({
  enabled: z.boolean(),
  daysBefore: z.number().int().min(0).max(30),
  overdueEveryDays: z.number().int().min(1).max(60),
  /** Stop repeating overdue reminders after this many (0 = never stop). */
  maxOverdueReminders: z.number().int().min(0).max(50),
});
export type ReminderSettings = z.infer<typeof reminderSettingsSchema>;

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  enabled: true,
  daysBefore: 3,
  overdueEveryDays: 7,
  maxOverdueReminders: 6,
};

export type ReminderKind = 'DUE_SOON' | 'DUE_TODAY' | 'OVERDUE' | 'MANUAL';
export type ReminderChannel = 'EMAIL' | 'IN_APP';
export type ReminderStatus = 'SENT' | 'LOGGED' | 'FAILED' | 'SKIPPED';

export interface ReminderDto {
  id: string;
  kind: ReminderKind;
  channel: ReminderChannel;
  recipient: string | null;
  status: ReminderStatus;
  error: string | null;
  trigger: 'AUTO' | 'MANUAL';
  amountDue: string;
  dueDate: string;
  bookingNumber: string;
  installmentNumber: number;
  customerId: string;
  customerName: string;
  createdAt: string;
}

export interface ReminderSettingsDto extends ReminderSettings {
  /** false while EMAIL_PROVIDER=log: emails are recorded, not delivered. */
  emailDelivery: boolean;
}

export interface SendReminderResult {
  reminders: ReminderDto[];
}
