import { getErrorMessage } from '../../lib/errors';
export function communityError(error: unknown) {
  return getErrorMessage(error, 'Couldn’t update community content. Refresh to check its status.');
}
