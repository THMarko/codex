import { useSyncExternalStore } from 'react';
import { getSyncStatus, subscribeSyncStatus } from './storage';

export function useSyncStatus() {
  return useSyncExternalStore(subscribeSyncStatus, getSyncStatus);
}
