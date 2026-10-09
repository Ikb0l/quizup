import type { AdminCapability } from '../../types';
import type { SeasonOperation } from './contracts';
export const seasonOperationCapabilities: Record<SeasonOperation, AdminCapability> = {
  pause: 'seasons.operate', resume: 'seasons.operate', cancel: 'seasons.cancel',
  reschedule: 'seasons.publish', presentation: 'seasons.publish', finalize: 'seasons.operate',
  archive: 'seasons.operate', reconcile: 'seasons.operate', retry_awards: 'seasons.retry', correct_outcome: 'seasons.correct',
};
