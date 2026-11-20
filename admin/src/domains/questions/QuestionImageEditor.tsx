import { getErrorMessage } from '../../lib/errors';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import adminNakama from '../../lib/nakama';
import type { QuestionImage } from './contracts';
import { prepareQuestionImage } from './imageProcessing';

export function QuestionImagePreview({ image }: { image: QuestionImage }) {
  const query = useQuery({ queryKey: ['question-image', image.id], staleTime: Infinity, gcTime: 300000,
    queryFn: () => adminNakama.rpc<{ dataUrl: string }>('question_image', { operation: 'read', id: image.id }) });
  return <div className="overflow-hidden rounded-xl bg-slate-950 p-2">
    {query.data ? <img src={query.data.dataUrl} alt={image.alt} width={image.width} height={image.height} className="mx-auto max-h-64 w-full object-contain" />
      : query.isError ? <button type="button" className="p-4 text-white underline" onClick={() => void query.refetch()}>Image unavailable. Retry</button>
        : <p className="p-8 text-center text-slate-300" role="status">Loading image…</p>}
  </div>;
}

export function QuestionImageEditor({ value, onChange, onBusy }: {
  value: QuestionImage | null; onChange: (image: QuestionImage | null) => void; onBusy: (busy: boolean) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function upload(file: File) {
    setBusy(true); onBusy(true); setError('');
    try {
      const dataUrl = await prepareQuestionImage(file);
      const result = await adminNakama.rpc<{ image: Omit<QuestionImage, 'alt'> }>('question_image', { operation: 'upload', dataUrl });
      if (mounted.current) onChange({ ...result.image, alt: '', essential: value?.essential === true });
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      if (mounted.current) setError(({ imageSize: 'Choose an image under 8 MB.', imageType: 'Choose a JPEG, PNG or WebP image.', imageDimensions: 'Use an image at least 32 pixels wide and tall, up to 20 megapixels.' } as Record<string, string>)[message] || getErrorMessage(e, 'Upload unconfirmed. Check the question image.'));
    } finally { if (mounted.current) { setBusy(false); onBusy(false); } }
  }
  return <section className="space-y-3 border-y border-slate-200 py-5" aria-label="Question image">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold text-slate-800">Question image <span className="font-normal text-slate-500">(optional)</span></h2>
        <p className="mt-1 text-sm text-slate-500">Shown with the question, before answers appear.</p></div>
      <button type="button" disabled={busy} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium disabled:opacity-50" onClick={() => input.current?.click()}>{busy ? 'Preparing image…' : value ? 'Replace image' : 'Add image'}</button>
      <input ref={input} type="file" aria-label="Upload question image" accept="image/jpeg,image/png,image/webp" className="sr-only" disabled={busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void upload(file); }} />
    </div>
    {error && <p data-feedback="notice" role="alert" className="text-sm text-red-700">{error}</p>}
    {value ? <>
      <QuestionImagePreview image={value} />
      <div className="flex items-center justify-between text-xs text-slate-500"><span>{value.width} × {value.height} · Optimized for matches</span><button type="button" disabled={busy} onClick={() => { onChange(null); setError(''); }} className="p-2 text-red-700">Remove image</button></div>
      <label className="block text-sm font-medium text-slate-700" htmlFor="question-image-alt">Image description</label>
      <input id="question-image-alt" value={value.alt} maxLength={300} required className="w-full rounded-lg border border-slate-300 px-3 py-2" onChange={e => onChange({ ...value, alt: e.target.value })} aria-describedby="question-image-help" />
      <p id="question-image-help" className="text-sm text-slate-500">Describe visible details for screen readers without giving away the answer. Use images you have permission to share; add attribution in Source Reference.</p>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={value.essential === true}
        onChange={event => onChange({ ...value, essential: event.target.checked })} />Image is essential to answering</label>
      <p className="text-sm text-slate-500">Essential images must load for every player before the timed question begins. An unavailable image cancels the match fairly.</p>
    </> : <p className="text-sm text-slate-500">JPEG, PNG or WebP · up to 8 MB. The full picture is kept.</p>}
  </section>;
}
