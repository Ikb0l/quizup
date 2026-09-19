import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import adminNakama from '../../lib/nakama';
import type { QuestionImage } from './contracts';

export function PlayerQuestionPreview({
  question,
}: {
  question: Record<string, unknown>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [replay, setReplay] = useState(0);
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
      if (
        event.source === frame.current?.contentWindow &&
        event.origin === origin &&
        event.data?.type === 'question-preview-ready'
      )
        setReady(true);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [origin]);
  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(
      () =>
        frame.current?.contentWindow?.postMessage(
          {
            type: 'question-preview',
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
  }, [question, image, asset.data, ready, origin, replay]);
  return (
    <section className="workspace-sticky">
      <div className="flex justify-between items-center mb-3">
        <h2 className="text-base font-semibold">Player preview</h2>
        <button
          type="button"
          className="text-sm text-primary-700"
          onClick={() => setReplay((v) => v + 1)}
        >
          Replay round
        </button>
      </div>
      <iframe
        ref={frame}
        title="Live player question preview"
        src={url.toString()}
        className="w-full h-[640px] rounded-2xl border border-slate-300 bg-[#0a0b0d]"
        sandbox="allow-scripts allow-same-origin"
      />
      <p className="text-xs text-slate-500 mt-3">
        Uses the player’s question renderer, including the two-second reading
        phase.
      </p>
    </section>
  );
}
