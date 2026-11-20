import { useTranslation } from 'react-i18next';
import { useProgressionStore } from '../../stores/progressionStore';
export function CollectionStatus({ kind }: { kind: 'achievements' | 'rewards' | 'topics' | 'history' }) {
  const { t } = useTranslation();
  const store = useProgressionStore();
  return <>
    {store.collectionErrors[kind] && <p className="progression-notice" data-feedback="notice" role="alert">{t('progression.loadError')} <button className="duel-text-button" onClick={() => void store.loadCollection(kind)}>{t('common.retry')}</button></p>}
    {store.collectionLoading[kind] && <p role="status" className="progression-muted">{t('common.loading')}</p>}
    {store.cursors[kind] && <button className="duel-text-button" disabled={store.collectionLoading[kind]} onClick={() => void store.loadCollection(kind, true)}>{t('social.loadMore')}</button>}
  </>;
}
