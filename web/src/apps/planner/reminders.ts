/** Reminders are minutes before the start. All-day events start at midnight, so 900 is 9 am the day before. */
const spell = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export function reminderText(minutes: number, allDay: boolean): string {
  if (allDay) {
    const days = Math.ceil(minutes / 1440), at = days * 1440 - minutes, h = Math.floor(at / 60), m = at % 60;
    const clock = `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`;
    return `${days === 0 ? 'On the day' : days === 1 ? 'The day before' : days % 7 === 0 ? `${spell(days / 7, 'week')} before` : `${days} days before`} at ${clock}`;
  }
  if (minutes === 0) return 'When it starts';
  if (minutes % 10_080 === 0) return `${spell(minutes / 10_080, 'week')} before`;
  if (minutes % 1440 === 0) return `${spell(minutes / 1440, 'day')} before`;
  if (minutes % 60 === 0) return `${spell(minutes / 60, 'hour')} before`;
  return `${spell(minutes, 'minute')} before`;
}
export const reminderChoices = (allDay: boolean) => (allDay ? [900, 360, 2340, 9540] : [0, 5, 10, 15, 30, 60, 120, 1440, 2880, 10_080]);
