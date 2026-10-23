import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import adminNakama from '../../lib/nakama';
import type { QuestionImage } from './contracts';

export function PlayerQuestionPreview({
  question,
  onFit,
}: {
  question: Record<string, unknown>;
  onFit?: (result: { token: string; issues: string[] }) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [replay, setReplay] = useState(0);
  const token = JSON.stringify(question);
  const [fit, setFit] = useState<{ token: string; issues: string[] } | null>(null);
  const image = question.image as QuestionImage | null | undefined;
  const asset = useQuery({
    queryKey: ['question-image', image?.id],
    queryFn: () =>
      adminNakama.rpc<{ dataUrl: string }>('question_image', {
        operation: 'read',
        id: image!.id,
      }),
    enabled: !!image?.id,
    staleTime: Infinity,
  });
  const player =
    import.meta.env.VITE_PLAYER_URL ||
    (import.meta.env.DEV
      ? `${location.protocol}//${location.hostname}:5301`
      : location.origin);
  const url = new URL('/admin-preview', player);
  url.searchParams.set('parentOrigin', location.origin);
  const origin = url.origin;
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || event.origin !== origin) return;
      if (event.data?.type === 'question-preview-ready') setReady(true);
      if (event.data?.type === 'question-preview-fit' && event.data.token === token
        && event.data.width === 320 && event.data.height === 568
        && Array.isArray(event.data.issues) && event.data.issues.every((value: unknown) => typeof value === 'string')) {
        const result = { token, issues: event.data.issues as string[] };
        setFit(result);
        onFit?.(result);
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [origin, token, onFit]);
  useEffect(() => {
    if (!ready || (image && !asset.data)) return;
    const timer = setTimeout(
      () =>
        frame.current?.contentWindow?.postMessage(
          {
            type: 'question-preview',
            token,
            question: {
              ...question,
              image: image ? { ...image, dataUrl: asset.data?.dataUrl } : null,
            },
          },
          origin
        ),
      250
    );
    return () => clearTimeout(timer);
  }, [question, image, asset.data, ready, origin, replay, token]);
  return (
    <section className="workspace-sticky question-preview">
      <div className="question-preview__caption">
        <h2 className="text-base font-semibold">Player preview</h2>
        <button
          type="button"
          className="text-sm text-primary-700"
          onClick={() => setReplay((v) => v + 1)}
        >
          Replay round
        </button>
      </div>
      <div className="question-preview__device">
      <iframe
        ref={frame}
        title="Live player question preview"
        src={url.toString()}
        className="block mx-auto rounded-2xl bg-[#0a0b0d] outline outline-1 outline-slate-300"
        style={{ width: 320, height: 568, border: 0, maxWidth: 'none' }}
        sandbox="allow-scripts allow-same-origin"
      />
      </div>
      <div className="text-xs text-slate-500 mt-3" role="status">
        {asset.error ? 'The image could not load. Retry before publishing.' : fit?.token !== token
          ? 'Checking the smallest supported phone…' : fit.issues.length
            ? fit.issues.map(issue => <p key={issue} className="text-amber-800">{issue}</p>)
            : 'Fits at 320 × 568 with readable text and no scrolling.'}
      </div>
    </section>
  );
}
