import { getErrorMessage } from '../../lib/errors';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal } from '../../components/Modal';
import { Button, Input } from '../../components/ui';
import adminNakama from '../../lib/nakama';
import { readCropImage, type CropImage } from '../questions/imageProcessing';
import { CategoryArtwork } from './CategoryArtwork';
import { cropRectangle, paintCrop, prepareArtwork, uploadArtwork, type Artwork, type Crop } from './artwork';

type Selection = { artworkId: string | null; iconUrl: string };
const centered: Crop = { zoom: 1, x: .5, y: .5 };
const messageFor = (error: unknown) => {
  const message = error instanceof Error ? error.message : 'Could not prepare the image. Try again.';
  return ({ imageSize: 'Choose an image under 8 MB.', imageType: 'Choose a valid JPEG, PNG or WebP image.', imageDimensions: 'Choose an image up to 20 megapixels and at least 128 × 128 pixels.' } as Record<string, string>)[message] || getErrorMessage(error, 'Couldn’t prepare the image. Choose it again.');
};

export function CategoryImageEditor({ value, name, icon, disabled, onChange, onBusy }: { value: Selection; name: string; icon?: string; disabled: boolean; onChange: (selection: Selection) => void; onBusy: (busy: boolean) => void }) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const source = useRef<CropImage | null>(null);
  const sequence = useRef(0);
  const mounted = useRef(true);
  const [crop, setCrop] = useState<Crop>(centered);
  const [maxZoom, setMaxZoom] = useState(3);
  const [cropOpen, setCropOpen] = useState(false);
  const [library, setLibrary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const pointer = useRef<{ id: number; x: number; y: number; crop: Crop } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; source.current?.close(); };
  }, []);
  useEffect(() => {
    if (cropOpen && canvas.current && source.current) paintCrop(canvas.current, source.current, crop, 480);
  }, [crop, cropOpen]);

  async function choose(file: File) {
    const request = ++sequence.current;
    setError(''); setBusy(true); onBusy(true);
    try {
      const image = await readCropImage(file);
      if (!mounted.current || request !== sequence.current) { image.close(); return; }
      if (Math.min(image.width, image.height) < 128) { image.close(); throw new Error('Use an image at least 128 × 128 pixels.'); }
      source.current?.close(); source.current = image;
      setFileName(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
      setMaxZoom(Math.min(3, Math.min(image.width, image.height) / 128));
      setCrop(centered); setCropOpen(true);
    } catch (error) { if (mounted.current) { setError(messageFor(error)); onBusy(false); } }
    finally { if (mounted.current) setBusy(false); }
  }
  function closeCrop() {
    if (busy) return;
    source.current?.close(); source.current = null;
    setCropOpen(false); setError(''); onBusy(false);
  }
  async function saveCrop() {
    if (!source.current || busy) return;
    setBusy(true); setError('');
    try {
      const dataUrl = prepareArtwork(source.current, crop);
      const image = await uploadArtwork(dataUrl, fileName);
      client.setQueryData(['categoryArtwork', image.id], dataUrl);
      await client.invalidateQueries({ queryKey: ['categoryImageLibrary'] });
      if (mounted.current) {
        onChange({ artworkId: image.id, iconUrl: '' });
        source.current?.close(); source.current = null; setCropOpen(false);
      }
    } catch (error) { if (mounted.current) setError(messageFor(error)); }
    finally { if (mounted.current) { setBusy(false); onBusy(!!source.current); } }
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (!pointer.current || !source.current || pointer.current.id !== event.pointerId) return;
    const image = source.current;
    const start = pointer.current;
    const rectangle = cropRectangle(image.width, image.height, start.crop);
    const scale = rectangle.size / event.currentTarget.getBoundingClientRect().width;
    setCrop({ ...start.crop,
      x: image.width === rectangle.size ? .5 : Math.max(0, Math.min(1, start.crop.x - (event.clientX - start.x) * scale / (image.width - rectangle.size))),
      y: image.height === rectangle.size ? .5 : Math.max(0, Math.min(1, start.crop.y - (event.clientY - start.y) * scale / (image.height - rectangle.size))),
    });
  }
  const hasImage = !!(value.artworkId || value.iconUrl);
  return <section className="category-image-editor" aria-label="Topic image">
    <div className="category-image-editor__header"><div><h2>Topic image</h2><p>Your image, across discovery, matches and communities.</p></div><span className="category-image-editor__optional">Optional</span></div>
    <div className="category-image-editor__body">
      <div className="category-image-editor__previews">
        <div><CategoryArtwork {...value} name={name} icon={icon} className="category-artwork--square" /><span>Topic tile</span></div>
        <div><CategoryArtwork {...value} name={name} icon={icon} className="category-artwork--cover" /><span>Wide cover · center crop</span></div>
      </div>
      <div className={'category-image-drop ' + (dragging ? 'is-dragging' : '')}
        onDragOver={event => { event.preventDefault(); if (!disabled && !busy) setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={event => { event.preventDefault(); setDragging(false); if (!disabled && !busy && event.dataTransfer.files[0]) void choose(event.dataTransfer.files[0]); }}>
        <div className="category-image-actions">
          <Button type="button" disabled={disabled || busy} onClick={() => input.current?.click()}>{busy && !cropOpen ? 'Preparing…' : hasImage ? 'Upload replacement' : 'Upload image'}</Button>
          <Button type="button" variant="secondary" disabled={disabled || busy} onClick={() => { setError(''); setLibrary(true); }}>Image library</Button>
          {hasImage && <button type="button" disabled={disabled || busy} className="category-text-action" onClick={() => { onChange({ artworkId: null, iconUrl: '' }); setError(''); }}>Remove</button>}
        </div>
        <p>Or drop a photo here. JPEG, PNG or WebP · up to 8 MB.</p>
        <p className="category-image-drop__note">We crop, compress and remove photo metadata. The image changes when you save the topic.</p>
      </div>
    </div>
    <input ref={input} type="file" className="sr-only" aria-label="Upload topic image" accept="image/jpeg,image/png,image/webp" disabled={disabled || busy} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void choose(file); }} />
    {error && !cropOpen && <p data-feedback="notice" role="alert" className="workspace-alert">{error}</p>}
    <details className="category-image-url"><summary>Use an external image link</summary><label className="workspace-field"><span>Artwork URL</span><Input type="url" value={value.iconUrl} placeholder="https://…" disabled={disabled || busy} onChange={event => onChange({ artworkId: null, iconUrl: event.target.value })} /></label></details>
    <Modal open={cropOpen} onClose={closeCrop} ariaLabel="Crop topic image" className="max-w-xl">
      <div className="category-media-dialog">
        <header><div><h2>Make it yours</h2><p>Drag the image or use the controls to frame your topic.</p></div><button type="button" disabled={busy} onClick={closeCrop} aria-label="Close crop editor">×</button></header>
        <div className="category-crop-stage">
          <canvas ref={canvas} aria-label="Cropped image preview" onPointerDown={event => { if (busy) return; event.currentTarget.setPointerCapture(event.pointerId); pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, crop }; }} onPointerMove={move} onPointerUp={() => { pointer.current = null; }} onPointerCancel={() => { pointer.current = null; }} />
          <div className="category-crop-guide" aria-hidden="true"><span>Wide cover</span></div>
        </div>
        <fieldset disabled={busy} className="category-crop-controls">
          <label>Zoom<input type="range" min="1" max={maxZoom} step=".01" value={crop.zoom} onChange={event => setCrop({ ...crop, zoom: Number(event.target.value) })} /></label>
          <label>Horizontal<input type="range" min="0" max="1" step=".01" value={crop.x} onChange={event => setCrop({ ...crop, x: Number(event.target.value) })} /></label>
          <label>Vertical<input type="range" min="0" max="1" step=".01" value={crop.y} onChange={event => setCrop({ ...crop, y: Number(event.target.value) })} /></label>
          <button type="button" className="category-text-action" onClick={() => setCrop(centered)}>Reset crop</button>
        </fieldset>
        {error && <p data-feedback="notice" role="alert" className="workspace-alert">{error}</p>}
        <footer><Button type="button" variant="secondary" disabled={busy} onClick={closeCrop}>Cancel</Button><Button type="button" disabled={busy} onClick={() => void saveCrop()}>{busy ? 'Uploading…' : 'Use this image'}</Button></footer>
      </div>
    </Modal>
    <Modal open={library} onClose={() => setLibrary(false)} ariaLabel="Topic image library" className="max-w-3xl">
      {library && <ImageLibrary selectedId={value.artworkId} onClose={() => setLibrary(false)} onSelect={image => { onChange({ artworkId: image.id, iconUrl: '' }); setLibrary(false); }} />}
    </Modal>
  </section>;
}

function ImageLibrary({ selectedId, onClose, onSelect }: { selectedId: string | null; onClose: () => void; onSelect: (image: Artwork) => void }) {
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(0);
  useEffect(() => { const timer = setTimeout(() => { setTerm(search.trim()); setPage(0); }, 250); return () => clearTimeout(timer); }, [search]);
  const query = useQuery({ queryKey: ['categoryImageLibrary', term, page], queryFn: () => adminNakama.rpc<{ images: Artwork[]; hasMore: boolean }>('category_image', { operation: 'list', search: term, offset: page * 24 }) });
  return <div className="category-media-dialog category-media-dialog--library">
    <header><div><h2>Your image library</h2><p>Reuse an upload without creating another copy.</p></div><button type="button" onClick={onClose} aria-label="Close image library">×</button></header>
    <Input type="search" aria-label="Search image library" placeholder="Search image names…" value={search} onChange={event => setSearch(event.target.value)} />
    {query.isLoading ? <p role="status">Loading your images…</p> : query.error ? <div data-feedback="notice" role="alert" className="workspace-alert">{getErrorMessage(query.error, "Couldn’t load topic images. Refresh to try again.")}<Button type="button" onClick={() => void query.refetch()}>Retry</Button></div> : !query.data?.images.length ? <div className="category-library-empty"><h3>{term ? 'No matching images' : 'A home for your topic images'}</h3><p>{term ? 'Try another image name.' : 'Upload your first image from the topic editor. It will be available here for other topics, too.'}</p></div> : <div className="category-media-grid">{query.data.images.map(image => <button type="button" key={image.id} aria-pressed={selectedId === image.id} onClick={() => onSelect(image)}><CategoryArtwork artworkId={image.id} name={image.name} /><strong>{image.name}</strong><span>{selectedId === image.id ? 'Selected' : `${image.uses || 0} topics`}</span></button>)}</div>}
    <footer><Button type="button" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page + 1}</span><Button type="button" variant="secondary" disabled={!query.data?.hasMore || query.isFetching} onClick={() => setPage(page + 1)}>Next</Button></footer>
  </div>;
}
