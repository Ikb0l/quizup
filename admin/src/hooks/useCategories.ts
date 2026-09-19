import { useQueryClient } from '@tanstack/react-query';
import {
  CATEGORIES_QUERY_KEY,
  useCategoriesListQuery,
  type CategoriesListParams,
} from '../domains/categories/api';
import type { CategoryContract } from '../domains/categories/contracts';
import { adminQueryClient } from '../lib/queryClient';

export type Category = CategoryContract;

export function invalidateCategoriesCache() {
  void adminQueryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
}

export function useCategories(params: CategoriesListParams = {}) {
  const queryClient = useQueryClient();
  const query = useCategoriesListQuery(params);

  const refreshCategories = async () => {
    await queryClient.invalidateQueries({ queryKey: CATEGORIES_QUERY_KEY });
    await query.refetch();
  };

  return {
    categories: query.data?.categories ?? [],
    isLoading: query.isLoading,
    error: query.error?.message || null,
    refreshCategories,
  };
}

export default useCategories;
