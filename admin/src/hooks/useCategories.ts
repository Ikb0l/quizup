import {
  CATEGORIES_QUERY_KEY,
  useCategoriesListQuery,
  type CategoriesListParams,
} from '../domains/categories/api';
import type { CategoryContract } from '../domains/categories/contracts';
import { getErrorMessage } from '../lib/errors';
import { adminQueryClient } from '../lib/queryClient';

export type Category = CategoryContract;

export function invalidateCategoriesCache() {
  void adminQueryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
}

export function useCategories(params: CategoriesListParams = {}) {
  const query = useCategoriesListQuery(params);

  return {
    categories: query.data?.categories ?? [],
    isLoading: query.isLoading,
    error: query.error ? getErrorMessage(query.error, 'Couldn’t load the topics. Try again.') : null,
    refreshCategories: () => query.refetch(),
  };
}

export default useCategories;
