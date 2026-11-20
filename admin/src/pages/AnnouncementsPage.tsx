import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { announcementError, announcementStatus, type AdminAnnouncement, type AnnouncementAction, type AnnouncementDocument, type AnnouncementLanguage, type AnnouncementPurpose } from '../../../lib/announcements';
import '../../../lib/announcements.css';
import '../domains/announcements/announcements-admin.css';
import { announcementHistory, announcementOptions, listAnnouncements, readAdminAnnouncement, saveAnnouncement, searchAnnouncementUsers, readAnnouncementUsers, type AnnouncementUser } from '../domains/announcements/api';
import { AnnouncementMedia } from '../domains/announcements/AnnouncementMedia';
import { AnnouncementPreview } from '../domains/announcements/AnnouncementPreview';
import { Button, PageHeader } from '../components/ui';
import { confirmAction } from '../lib/confirm';
import Modal from '../components/Modal';
import { readLocalAnnouncementDraft, storeLocalAnnouncementDraft } from '../domains/announcements/localDraft';
import { useAdminAuthStore } from '../stores/authStore';
import adminNakama from '../lib/nakama';

const purposes: Array<{ id: AnnouncementPurpose; label: string; en: string; uz: string; bodyEn: string; bodyUz: string }> = [
  { id: 'update', label: 'General update', en: 'What’s new at QuizUp', uz: 'QuizUp yangiliklari', bodyEn: 'Here’s what’s new.\n\nShare a clear update and the next step for players.', bodyUz: 'Yangiliklar bilan tanishing.\n\nO‘yinchilar uchun yangilik va keyingi qadamni tushuntiring.' },
  { id: 'tournament', label: 'Tournament', en: 'Your next challenge awaits', uz: 'Yangi musobaqa sizni kutmoqda', bodyEn: 'A new tournament is here.\n\nCheck the rules, entry requirements and schedule before joining.', bodyUz: 'Yangi turnir boshlandi.\n\nQatnashishdan oldin qoidalar, talablar va jadval bilan tanishing.' },
  { id: 'season', label: 'Season', en: 'A new season begins', uz: 'Yangi mavsum boshlanmoqda', bodyEn: 'Build your rating and follow your progress.\n\nOpen the season to see its topics, rules and qualification requirements.', bodyUz: 'Reytingingizni oshiring va natijalaringizni kuzating.\n\nMavsum mavzulari, qoidalari va saralash talablarini ko‘ring.' },
  { id: 'content', label: 'New learning content', en: 'Something new to learn', uz: 'O‘rganish uchun yangi mavzu', bodyEn: 'Explore our latest learning content.\n\nChoose a topic, practise and track your progress.', bodyUz: 'Yangi o‘quv materiallari bilan tanishing.\n\nMavzu tanlang, mashq qiling va natijalaringizni kuzating.' },
  { id: 'tip', label: 'Learning tip', en: 'A small step, every day', uz: 'Har kuni kichik qadam', bodyEn: '**Today’s tip**\n\nFocus on one topic and review the questions you find difficult.', bodyUz: '**Bugungi maslahat**\n\nBir mavzuga e’tibor qarating va qiyin savollarni qayta ko‘rib chiqing.' },
  { id: 'maintenance', label: 'Service update', en: 'A quick service update', uz: 'Xizmat haqida xabar', bodyEn: 'Tell players what is changing, when it happens and what they need to do.', bodyUz: 'Nima o‘zgarayotgani, qachon bo‘lishi va nima qilish kerakligini tushuntiring.' },
  { id: 'achievement', label: 'Achievement', en: 'A moment worth celebrating', uz: 'Nishonlashga arziydigan yutuq', bodyEn: 'Celebrate a milestone and recognise the people who made it happen.', bodyUz: 'Muhim yutuqni nishonlang va unga hissa qo‘shganlarni e’tirof eting.' },
];
function blank(): AnnouncementDocument { return { purpose: 'update', title: { en: '', uz: '' }, body: { en: '', uz: '' }, images: [], actions: [], audience: { kind: 'everyone' }, startsAt: null, endsAt: null, popup: false }; }
function localDate(value: string | null) { if (!value) return ''; const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
function isoDate(value: string) { return value ? new Date(value).toISOString() : null; }

export default function AnnouncementsPage() {
  const owner = useAdminAuthStore(state => state.admin?.userId);
  return owner ? <AnnouncementWorkspace key={owner} owner={owner} /> : null;
}
function AnnouncementWorkspace({ owner }: { owner: string }) {
  const queryClient = useQueryClient();
  const [restored] = useState(readLocalAnnouncementDraft);
  const [offset, setOffset] = useState(0);
  const list = useQuery({ queryKey: ['announcements', owner, offset], queryFn: () => listAnnouncements(offset) });
  const options = useQuery({ queryKey: ['announcement-options', owner], queryFn: announcementOptions, staleTime: 60000 });
  const [editing, setEditing] = useState<{ id: string; revision: number; publishedRevision: number | null; withdrawn: boolean } | null>(restored?.editing || null);
  const [draft, setDraft] = useState<AnnouncementDocument>(restored?.draft || blank);
  const [saved, setSaved] = useState(restored?.saved || '');
  const [language, setLanguage] = useState<AnnouncementLanguage>('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [latest, setLatest] = useState<AdminAnnouncement | null>(null);
  const [notice, setNotice] = useState(restored ? 'Your unsaved draft was restored on this device.' : '');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedUsers, setSelectedUsers] = useState<Record<string, AnnouncementUser>>({});
  const textArea = useRef<HTMLTextAreaElement>(null);
  const operation = useRef<{ key: string; requestId: string } | null>(restored?.operation || null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const dirty = !!editing && JSON.stringify(draft) !== saved;
  useEffect(() => { storeLocalAnnouncementDraft(editing && (dirty || operation.current) ? { editing, draft, saved, operation: operation.current } : null); }, [editing, draft, saved, dirty, busy]);
  useEffect(() => { const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250); return () => clearTimeout(timer); }, [search]);
  useEffect(() => { if (!dirty) return; const listener = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; }; window.addEventListener('beforeunload', listener); return () => window.removeEventListener('beforeunload', listener); }, [dirty]);
  const users = useQuery({ queryKey: ['announcement-user-search', owner, debouncedSearch], queryFn: () => searchAnnouncementUsers(debouncedSearch), enabled: draft.audience.kind === 'users' && debouncedSearch.length >= 2 });
  const history = useQuery({ queryKey: ['announcement-history', owner, editing?.id, editing?.revision], queryFn: () => announcementHistory(editing!.id), enabled: !!editing?.revision });
  const patch = (changes: Partial<AnnouncementDocument>) => { setDraft(current => ({ ...current, ...changes })); setNotice(''); };
  const edit = (item?: AdminAnnouncement) => {
    const document = item ? structuredClone(item.document) : blank();
    setEditing(item ? { id: item.id, revision: item.revision, publishedRevision: item.publishedRevision, withdrawn: item.withdrawn } : { id: crypto.randomUUID(), revision: 0, publishedRevision: null, withdrawn: false });
    setDraft(document); setSaved(JSON.stringify(document)); setError(''); setNotice(''); setSearch(''); operation.current = null;
    if (document.audience.userIds?.length) void readAnnouncementUsers(document.audience.userIds).then(result => setSelectedUsers(current => ({ ...current, ...Object.fromEntries(result.users.map(user => [user.id, user])) }))).catch(() => {});
  };
  const leave = async () => {
    if (dirty && !await confirmAction({ title: 'Leave this draft?', message: 'Your unsaved changes will be lost. Save the draft first to keep them.', confirmLabel: 'Leave draft', tone: 'danger' })) return;
    setEditing(null); setError(''); setNotice('');
  };
  const mutate = async (kind: 'save' | 'publish' | 'withdraw') => {
    if (!editing || busyRef.current || !mounted.current || adminNakama.getSession()?.user_id !== owner) return;
    // Reserve the operation before opening the asynchronous confirmation. Its
    // separate React root can outlive this workspace or an account change.
    busyRef.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if (kind === 'publish' && !await confirmAction({ title: draft.startsAt && Date.parse(draft.startsAt) > Date.now() ? 'Schedule announcement?' : 'Publish announcement?', message: `Audience: ${draft.audience.kind === 'everyone' ? 'everyone' : draft.audience.kind === 'users' ? `${draft.audience.userIds?.length || 0} selected players` : `${draft.audience.kind} participants`}. ${draft.startsAt ? `Starts ${new Date(draft.startsAt).toLocaleString()}.` : 'Visible immediately.'} ${draft.popup ? 'A one-time popup is enabled, outside gameplay.' : 'Appears on Home and in Announcements.'}`, confirmLabel: 'Publish announcement' })) return;
      if (kind === 'withdraw' && !await confirmAction({ title: 'Withdraw this announcement?', message: 'It will stop appearing for players. Its draft, edit history and statistics stay available here.', confirmLabel: 'Withdraw', tone: 'danger' })) return;
      if (!mounted.current || adminNakama.getSession()?.user_id !== owner) return;
      const payload = { id: editing.id, expectedRevision: editing.revision, operation: kind, document: draft };
      const key = JSON.stringify(payload);
      if (!operation.current || operation.current.key !== key) operation.current = { key, requestId: crypto.randomUUID() };
      storeLocalAnnouncementDraft({ editing, draft, saved, operation: operation.current });
      const result = await saveAnnouncement({ ...payload, requestId: operation.current.requestId });
      if (!mounted.current || adminNakama.getSession()?.user_id !== owner) return;
      setEditing(result); if (kind !== 'withdraw') setSaved(JSON.stringify(draft)); operation.current = null;
      setNotice(kind === 'save' ? 'Draft saved. The published version stays as it is.' : kind === 'withdraw' ? 'Announcement withdrawn.' : 'Announcement published.');
      void queryClient.invalidateQueries({ queryKey: ['announcements'] });
    } catch (cause) { if (mounted.current && adminNakama.getSession()?.user_id === owner) setError(announcementError(cause)); }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  };
  const reviewLatest = async () => {
    if (!editing) return;
    setBusy(true);
    try { const result = await readAdminAnnouncement(editing.id); if (result.items[0]) setLatest(result.items[0]); }
    catch { setError('Could not load the latest version. Your edits are still here. Try again.'); }
    finally { setBusy(false); }
  };
  const format = (kind: 'strong' | 'em' | 'list') => {
    const input = textArea.current;
    if (!input) return;
    const start = input.selectionStart, end = input.selectionEnd, body = draft.body[language], selected = body.slice(start, end) || 'text';
    const replacement = kind === 'list' ? selected.split('\n').map(line => '- ' + line).join('\n') : (kind === 'strong' ? '**' : '*') + selected + (kind === 'strong' ? '**' : '*');
    patch({ body: { ...draft.body, [language]: body.slice(0, start) + replacement + body.slice(end) } });
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start, start + replacement.length); });
  };
  const actionOptions = (action: AnnouncementAction) => action.kind === 'topic' ? options.data?.topics : action.kind === 'tournament' ? options.data?.tournaments : action.kind === 'season' ? options.data?.seasons : [
    { id: 'play', name: 'Play' }, { id: 'topics', name: 'Topics' }, { id: 'tournaments', name: 'Tournaments' }, { id: 'season', name: 'Current season' }, { id: 'leaderboard', name: 'Rankings' }, { id: 'friends', name: 'People' }, { id: 'profile', name: 'Profile' }, { id: 'notifications', name: 'Activity' }, { id: 'challenges', name: 'Challenges' },
  ];
  return <div className="announcements-admin">
    <PageHeader title="Announcements" subtitle="Share news, learning tips and competition updates." actions={!editing ? <Button variant="primary" onClick={() => edit()}>Create announcement</Button> : <Button variant="secondary" disabled={busy} onClick={() => void leave()}>← All announcements</Button>} />
    {!editing ? <>
      <div className="announcement-library-intro"><p>Choose who sees an update, when it appears and where it leads.</p><a href="/home-control">Manage Home layout →</a></div>
      {list.isLoading && <p role="status">Loading announcements…</p>}
      {list.error && <div className="announcement-error" data-feedback="notice" role="alert">Could not load announcements. <button onClick={() => void list.refetch()}>Try again</button></div>}
      {list.data?.items.length === 0 && <div className="announcement-admin-empty"><span aria-hidden="true">↗</span><h2>A clear message, in the right place</h2><p>Create your first announcement. Players can read it on Home and return to it from Activity.</p><Button variant="primary" onClick={() => edit()}>Create announcement</Button></div>}
      <div className="announcement-admin-list">{list.data?.items.map(item => <button className="announcement-admin-row" key={item.id} onClick={() => edit(item)}><span><span className="announcement-admin-status">{announcementStatus(item)}{item.publishedRevision && item.revision > item.publishedRevision && !item.withdrawn ? ' · Draft changes' : ''}</span><strong>{item.document.title.en || item.document.title.uz || 'Untitled announcement'}</strong><small>{new Date(item.updatedAt).toLocaleString()} · {item.document.audience.kind === 'everyone' ? 'Everyone' : item.document.audience.kind === 'users' ? `${item.document.audience.userIds?.length || 0} selected players` : `${item.document.audience.kind} participants`}</small></span><span className="announcement-admin-stats"><b>{item.views}</b> readers <b>{item.clicks}</b> clicked <span aria-hidden="true">→</span></span></button>)}</div>
      {(offset > 0 || list.data?.hasMore) && <div className="announcement-pagination"><Button variant="secondary" disabled={!offset} onClick={() => setOffset(value => Math.max(0, value - 30))}>Previous</Button><Button variant="secondary" disabled={!list.data?.hasMore} onClick={() => setOffset(value => value + 30)}>Next</Button></div>}
      <p className="announcement-help">Readers and clicks count unique players. Reading the full announcement counts as a view; seeing its Home summary does not.</p>
    </> : <div className="announcement-workspace"><div className="announcement-editor">
      <fieldset disabled={busy}>
      <section><h2><span>1</span> Purpose</h2><label>What is this announcement for?<select value={draft.purpose} onChange={event => patch({ purpose: event.target.value as AnnouncementPurpose })}>{purposes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><button className="announcement-text-action" type="button" onClick={() => { const template = purposes.find(item => item.id === draft.purpose)!; patch({ title: { en: template.en, uz: template.uz }, body: { en: template.bodyEn, uz: template.bodyUz } }); }}>Use suggested wording</button></section>
      <section><h2><span>2</span> Message</h2><div className="announcement-language-tabs" role="group" aria-label="Editing language">{(['en', 'uz'] as const).map(lang => <button key={lang} type="button" aria-pressed={language === lang} onClick={() => setLanguage(lang)}>{lang === 'en' ? 'English' : 'O‘zbekcha'}{!draft.title[lang].trim() || !draft.body[lang].trim() ? ' · incomplete' : ''}</button>)}</div>
        <label>Title · {language.toUpperCase()}<input maxLength={100} value={draft.title[language]} onChange={event => patch({ title: { ...draft.title, [language]: event.target.value } })} /></label>
        <label htmlFor="announcement-body">Message · {language.toUpperCase()}</label><div className="announcement-format-toolbar" role="group" aria-label="Text formatting"><button type="button" onClick={() => format('strong')}><strong>Bold</strong></button><button type="button" onClick={() => format('em')}><em>Italic</em></button><button type="button" onClick={() => format('list')}>• List</button></div><textarea id="announcement-body" ref={textArea} rows={8} maxLength={6000} value={draft.body[language]} onChange={event => patch({ body: { ...draft.body, [language]: event.target.value } })} />
        <p className="announcement-help">Both languages are required to publish. Formatting uses **bold**, *italic* and - lists. Links belong in the action buttons.</p>
        <AnnouncementMedia value={draft.images} onChange={images => patch({ images })} disabled={busy} />
      </section>
      <section><h2><span>3</span> Action buttons</h2><p className="announcement-help">Up to two destinations inside QuizUp. The destination’s own access rules always apply.</p>
        {draft.actions.map((action, index) => <div className="announcement-action-editor" key={index}>
          <div className="announcement-two-columns"><label>Destination type<select value={action.kind} onChange={event => patch({ actions: draft.actions.map((item, i) => i === index ? { ...item, kind: event.target.value as AnnouncementAction['kind'], target: event.target.value === 'screen' ? 'play' : '' } : item) })}>{[['screen', 'App page'], ['topic', 'Topic'], ['tournament', 'Tournament'], ['season', 'Season']].map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label><label>Destination<select aria-label="Destination" value={action.target} onChange={event => patch({ actions: draft.actions.map((item, i) => i === index ? { ...item, target: event.target.value } : item) })}><option value="">Choose a destination</option>{actionOptions(action)?.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label></div>
          <div className="announcement-two-columns">{(['en', 'uz'] as const).map(lang => <label key={lang}>Button label · {lang.toUpperCase()}<input maxLength={48} value={action.label[lang]} onChange={event => patch({ actions: draft.actions.map((item, i) => i === index ? { ...item, label: { ...item.label, [lang]: event.target.value } } : item) })} /></label>)}</div><button type="button" className="announcement-text-action" onClick={() => patch({ actions: draft.actions.filter((_, i) => i !== index) })}>Remove button</button>
        </div>)}
        {draft.actions.length < 2 && <Button variant="secondary" onClick={() => patch({ actions: [...draft.actions, { kind: 'screen', target: 'play', label: { en: 'Play now', uz: 'O‘ynash' } }] })}>Add action button</Button>}
        {options.error && <p className="announcement-error" data-feedback="notice" role="alert">Destinations could not load. <button onClick={() => void options.refetch()}>Try again</button></p>}
      </section>
      <section><h2><span>4</span> Audience & timing</h2><label>Who can read this?<select value={draft.audience.kind} onChange={event => patch({ audience: { kind: event.target.value as AnnouncementDocument['audience']['kind'], ...(event.target.value === 'users' ? { userIds: [] } : event.target.value !== 'everyone' ? { id: '' } : {}) } })}><option value="everyone">Everyone</option><option value="users">Selected players</option><option value="tournament">Tournament participants</option><option value="season">Season participants</option></select></label>
        {(draft.audience.kind === 'tournament' || draft.audience.kind === 'season') && <label>{draft.audience.kind === 'season' ? 'Season' : 'Tournament'}<select value={draft.audience.id || ''} onChange={event => patch({ audience: { ...draft.audience, id: event.target.value } })}><option value="">Choose a competition</option>{(draft.audience.kind === 'season' ? options.data?.seasons : options.data?.tournaments)?.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {draft.audience.kind === 'users' && <div className="announcement-audience"><label>Find players by name<input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search names or paste a player ID" /></label>{users.isFetching && <p role="status">Searching…</p>}{users.error && <p data-feedback="notice" role="alert">Player search failed. <button onClick={() => void users.refetch()}>Try again</button></p>}{debouncedSearch.length >= 2 && users.data?.users.length === 0 && <p>No matching players.</p>}<div className="announcement-user-results">{users.data?.users.filter(user => !draft.audience.userIds?.includes(user.id)).map(user => <button type="button" key={user.id} disabled={(draft.audience.userIds?.length || 0) >= 500} onClick={() => { setSelectedUsers(current => ({ ...current, [user.id]: user })); patch({ audience: { ...draft.audience, userIds: [...(draft.audience.userIds || []), user.id] } }); }}><span><strong>{user.displayName || user.username}</strong><small>@{user.username}</small></span><span>Add +</span></button>)}</div><div className="announcement-selected-users">{draft.audience.userIds?.map(id => <button type="button" key={id} onClick={() => patch({ audience: { ...draft.audience, userIds: draft.audience.userIds?.filter(user => user !== id) } })} aria-label={`Remove ${selectedUsers[id]?.displayName || id} from audience`}>{selectedUsers[id]?.displayName || selectedUsers[id]?.username || id.slice(0, 8)} ×</button>)}</div><p className="announcement-help">{draft.audience.userIds?.length || 0} selected · up to 500 players</p></div>}
        <div className="announcement-two-columns"><label>Start · your local time<input type="datetime-local" value={localDate(draft.startsAt)} onChange={event => patch({ startsAt: isoDate(event.target.value) })} /><span className="announcement-help">Leave empty to publish now.</span></label><label>Expiry · your local time<input type="datetime-local" value={localDate(draft.endsAt)} onChange={event => patch({ endsAt: isoDate(event.target.value) })} /><span className="announcement-help">Expired messages remain in Activity.</span></label></div>
        <label className="announcement-checkbox"><input type="checkbox" checked={draft.popup} onChange={event => patch({ popup: event.target.checked })} /><span>Show a one-time popup on Home<small>Only outside games and matchmaking. Edits do not show it again. Players can always reopen the announcement.</small></span></label>
      </section>
      </fieldset>
      {history.data && history.data.revisions.length > 0 && <details className="announcement-history"><summary>Edit history · {history.data.revisions.length} versions</summary>{history.data.revisions.map(version => <div key={version.revision}><span>v{version.revision} · {version.operation}<small>{new Date(version.createdAt).toLocaleString()}</small></span><Button variant="secondary" disabled={busy || version.revision === editing.revision} onClick={() => patch(structuredClone(version.content))}>Restore as draft</Button></div>)}</details>}
      {error && <div data-feedback="notice" role="alert" className="announcement-error">{error}{error.includes('Someone updated') && <Button variant="secondary" disabled={busy} onClick={() => void reviewLatest()}>Review latest version</Button>}</div>}{notice && <p role="status" className="announcement-success">{notice}</p>}
      <footer className="announcement-editor-footer"><span>{dirty ? 'Unsaved changes' : editing.revision ? `Saved · v${editing.revision}` : 'New announcement'}</span><div>{editing.publishedRevision && !editing.withdrawn && <Button variant="secondary" disabled={busy} onClick={() => void mutate('withdraw')}>Withdraw</Button>}<Button variant="secondary" disabled={busy} onClick={() => void mutate('save')}>{busy ? 'Saving…' : 'Save draft'}</Button><Button variant="primary" disabled={busy} onClick={() => void mutate('publish')}>{draft.startsAt && Date.parse(draft.startsAt) > Date.now() ? 'Schedule' : 'Publish'}</Button></div></footer>
      <Modal open={!!latest} ariaLabel="Review latest announcement" onClose={() => setLatest(null)} className="max-w-xl">{latest && <div className="announcement-crop-dialog"><h2>Latest saved version · v{latest.revision}</h2><p>Review the latest changes before deciding which draft to keep. Publishing remains a separate action.</p><AnnouncementPreview document={latest.document} language={language} /><footer><Button variant="secondary" onClick={() => { setDraft(structuredClone(latest.document)); setSaved(JSON.stringify(latest.document)); setEditing(latest); setLatest(null); setError(''); operation.current = null; }}>Use latest version</Button><Button variant="primary" onClick={() => { setSaved(JSON.stringify(latest.document)); setEditing(latest); setLatest(null); setError(''); operation.current = null; setNotice('Your edits are kept against the latest revision. Review them before saving or publishing.'); }}>Keep my edits</Button></footer></div>}</Modal>
    </div><aside className="announcement-preview"><div className="announcement-preview-heading"><strong>Player preview</strong><span>{language.toUpperCase()} · 358 px</span></div><div className="announcement-preview-phone"><div className="announcement-preview-topbar">{language === 'en' ? 'Announcements' : 'E’lonlar'}<span aria-hidden="true">×</span></div><AnnouncementPreview document={draft} language={language} /></div><p className="announcement-help">Matches the player detail view. Images swipe horizontally. Buttons are shown for preview.</p></aside></div>}
  </div>;
}
