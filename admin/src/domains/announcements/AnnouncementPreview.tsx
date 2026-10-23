import { announcementBlocks, announcementPreviewText, announcementText, type AnnouncementDocument, type AnnouncementLanguage } from '../../../../lib/announcements';
import { AdminAnnouncementImage } from './AnnouncementMedia';

export function AnnouncementPreview({ document, language }: { document: AnnouncementDocument; language: AnnouncementLanguage }) {
  const body = announcementText(document.body, language);
  const preview = announcementPreviewText(body);
  const formattedBody = <div className="announcement-copy">{announcementBlocks(body).map((block, index) => {
    const lines = block.lines.map((line, i) => {
      const content = line.map((part, j) => part.kind === 'strong' ? <strong key={j}>{part.text}</strong> : part.kind === 'em' ? <em key={j}>{part.text}</em> : part.text);
      return block.list ? <li key={i}>{content}</li> : <p key={i}>{content}</p>;
    });
    return block.list ? <ul key={index}>{lines}</ul> : <div key={index}>{lines}</div>;
  })}</div>;
  return <article className="announcement-detail">
    <span className="announcement-purpose announcement-kicker"><span className="announcement-emblem" aria-hidden="true" />{(language === 'uz' ? { update: 'Yangilik', tournament: 'Turnir', season: 'Mavsum', content: 'Yangi material', tip: 'O‘quv maslahati', maintenance: 'Xizmat yangiligi', achievement: 'Yutuq' } : { update: 'News', tournament: 'Tournament', season: 'Season', content: 'New content', tip: 'Learning tip', maintenance: 'Service update', achievement: 'Achievement' })[document.purpose]}</span>
    <h1 className="announcement-detail__title">{announcementText(document.title, language) || 'Your announcement title'}</h1>
    {document.images.length > 0 && <div className="announcement-detail__gallery" tabIndex={document.images.length > 1 ? 0 : undefined} aria-label="Announcement images">{document.images.map((image, index) => <figure key={`${image.id}-${index}`}><AdminAnnouncementImage image={image} language={language} /></figure>)}</div>}
    {document.images.length > 1 && <p className="announcement-gallery-count">{language === 'uz' ? 'Boshqa rasmlar uchun suring' : 'Swipe to see more images'} · {document.images.length}</p>}
    {preview ? <details className="announcement-reading"><summary><span className="announcement-teaser">{preview}</span><span className="announcement-reading-toggle"><span className="announcement-read-more">{language === 'uz' ? 'Batafsil' : 'Read more'}</span><span className="announcement-read-less">{language === 'uz' ? 'Qisqartirish' : 'Show less'}</span><span aria-hidden="true">⌄</span></span></summary>{formattedBody}</details> : formattedBody}
    <div className="announcement-actions">{document.actions.map((action, index) => <button key={index} type="button" tabIndex={-1} aria-disabled="true">{announcementText(action.label, language) || 'Button label'} <span aria-hidden="true">→</span></button>)}</div>
  </article>;
}
