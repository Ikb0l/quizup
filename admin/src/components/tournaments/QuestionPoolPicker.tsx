import { getErrorMessage } from '../../lib/errors';
import { useState } from 'react';
import { useQuestionsQuery } from '../../domains/questions/api';
import { QuestionImagePreview } from '../../domains/questions/QuestionImageEditor';
import { useCategories } from '../../hooks/useCategories';
import { Button, Input, Select } from '../ui';

export default function QuestionPoolPicker({
  value,
  onChange,
  disabled = false,
  fixedCategory, bankPolicy = 'private',
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
  fixedCategory?: string;
  bankPolicy?: string;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const { categories } = useCategories();
  const questions = useQuestionsQuery({
    search,
    bankPolicy, bankTopic: fixedCategory || category || undefined,

    page,
    pageSize: 12,
    isActive: true,
  });
  return (
    <fieldset disabled={disabled}>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <strong>{value.length.toLocaleString()} selected</strong>
        <Button variant="secondary" type="button" onClick={() => onChange([])}>
          Clear selection
        </Button>
      </div>
      <div className="grid sm:grid-cols-2 gap-3 mb-4">
        <Input
          aria-label="Search question pool"
          placeholder="Find questions…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Select
          aria-label="Question pool topic"
          value={fixedCategory || category}
          disabled={!!fixedCategory}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All topics</option>
          {categories.filter(c => c.isActive && Boolean(c.tournamentOnly || c.effectiveTournamentOnly)===(bankPolicy==='private')).map((c) => (
            <option value={c.categoryKey} key={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>
      {questions.error && <p data-feedback="notice" role="alert">{getErrorMessage(questions.error, "Couldn’t load the question pool. Refresh to try again.")}</p>}
      <div className="divide-y border-y border-slate-200">
        {questions.data?.items.map((question) => (
          <label
            key={question.id}
            className="flex gap-3 py-4 cursor-pointer items-start"
          >
            <input
              className="mt-1"
              type="checkbox"
              disabled={questions.isPlaceholderData}
              checked={value.includes(question.id)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...value, question.id]
                    : value.filter((id) => id !== question.id)
                )
              }
            />
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-slate-500 mb-1">
                {question.category} · {question.difficulty}
              </span>
              <span className="block text-sm font-medium">
                {question.questionText}
              </span>
              <span className="block text-xs text-slate-500 mt-2">
                {question.options.join(' · ')}
              </span>
              {question.image && (
                <QuestionImagePreview image={question.image} />
              )}
            </span>
          </label>
        ))}
        {!questions.isFetching && questions.data?.items.length === 0 && (
          <p className="p-4 text-sm">No questions match these filters.</p>
        )}
      </div>
      <div className="workspace-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={page === 1}
          onClick={() => setPage(page - 1)}
        >
          Previous
        </Button>
        <span className="text-sm">Page {page}</span>
        <Button
          type="button"
          variant="secondary"
          disabled={page * 12 >= (questions.data?.total || 0)}
          onClick={() => setPage(page + 1)}
        >
          Next
        </Button>
      </div>
      {!!value.length && (
        <details className="mt-3 text-sm">
          <summary>Review selected IDs</summary>
          <div className="max-h-48 overflow-auto divide-y">
            {value.map((id) => (
              <div key={id} className="flex items-center gap-3 py-2">
                <code className="break-all text-xs">{id}</code>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => onChange(value.filter((item) => item !== id))}
                >
                  Remove
                </Button>
              </div>
            ))}
          </div>
        </details>
      )}
    </fieldset>
  );
}
