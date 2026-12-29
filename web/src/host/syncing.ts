import type { Linked } from '../session';

/** Where a linked host stands with the one that has the accounts. */
export function syncing(linked: Linked): { short: string; long: string } {
  const { name, online, error, waiting, busy } = linked;
  const some = waiting === 1 ? '1 document' : `${waiting} documents`;
  if (error) return { short: 'Disconnected', long: error };
  if (!online) return { short: `${name} is offline`, long: `${name} is offline. ${waiting ? `Changes to ${some} will sync when it’s back.` : 'You can keep working. Changes sync when it’s back.'}` };
  if (busy || waiting) return { short: 'Syncing…', long: waiting ? `Syncing ${some}…` : 'Syncing…' };
  return { short: 'Synced', long: 'All documents are synced.' };
}
