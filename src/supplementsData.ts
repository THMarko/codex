import { userStorage } from './sync/storage';

const products = 'forth.supplement.product.';
const reminders = 'forth.supplement.reminder.';
export const intakePrefix = 'forth.supplement.intake.';
export const timeFormat = /^([01]\d|2[0-3]):[0-5]\d$/;
type Definition = { name: string; dosage: string; reminder: string; createdOn?: string; archivedOn?: string };
export type Product = Definition & { key: string; taken: boolean; raw: string };

function parseProduct(key: string, raw: string): Definition {
  if (raw.startsWith('{')) {
    try {
      const value = JSON.parse(raw);
      if (typeof value?.name === 'string' && typeof value.dosage === 'string' && typeof value.reminder === 'string') return {
        name: value.name, dosage: value.dosage, reminder: timeFormat.test(value.reminder) ? value.reminder : '',
        createdOn: value.createdOn, archivedOn: value.archivedOn,
      };
    } catch { /* Legacy product names were arbitrary text. */ }
  }
  const legacy = (userStorage.getItem(reminders + key) ?? '').slice(0, 5);
  return { name: raw, dosage: '', reminder: timeFormat.test(legacy) ? legacy : '' };
}

export function readSupplements(day: string) {
  return userStorage.keys().filter(key => key.startsWith(products)).sort().flatMap(key => {
    const raw = userStorage.getItem(key);
    if (!raw) return [];
    const id = key.slice(products.length);
    const item = parseProduct(id, raw);
    const taken = userStorage.getItem(intakePrefix + day + '.' + id) === '1';
    if ((!taken && item.createdOn && day < item.createdOn) || (!taken && item.archivedOn && day >= item.archivedOn)) return [];
    return [{ ...item, key: id, taken, raw }];
  });
}

export function saveSupplement(form: FormData, today: string, existing?: Product) {
  const name = String(form.get('name') ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
  const dosage = String(form.get('dosage') ?? '').trim();
  const reminder = String(form.get('time') ?? '');
  if (!name || name.length > 150 || dosage.length > 150 || (reminder && !timeFormat.test(reminder))) {
    throw new Error('Enter a name, optional dosage and a valid reminder time.');
  }
  if (readSupplements(today).some(item => !item.archivedOn && item.key !== existing?.key && item.name.toLowerCase() === name.toLowerCase())) {
    throw new Error('This supplement is already on your list.');
  }
  if (existing && userStorage.getItem(products + existing.key) !== existing.raw) {
    throw new Error('This supplement changed elsewhere. Open it again to edit.');
  }
  userStorage.setItem(products + (existing?.key ?? crypto.randomUUID()), JSON.stringify({
    name, dosage, reminder, createdOn: existing ? existing.createdOn : today,
  } satisfies Definition));
}

export function archiveSupplement(item: Product, today: string) {
  if (userStorage.getItem(products + item.key) !== item.raw) {
    throw new Error('This supplement changed elsewhere. Open it again to delete.');
  }
  const { name, dosage, reminder, createdOn } = item;
  userStorage.setItem(products + item.key, JSON.stringify({ name, dosage, reminder, createdOn, archivedOn: today }));
}
