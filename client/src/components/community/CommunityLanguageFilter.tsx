import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckIcon, ChevronRightIcon, GlobeIcon } from '../ui/Icons';
import { CommunitySheet } from './CommunitySheet';

type Language = 'all' | 'en' | 'uz' | 'und';
export function CommunityLanguageFilter({ value, onChange }: { value: Language; onChange: (language: Language) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const choices: { value: Language; label: string }[] = [{ value: 'all', label: t('community.allLanguages') }, { value: 'en', label: 'English' }, { value: 'uz', label: 'O‘zbekcha' }, { value: 'und', label: t('community.otherLanguage') }];
  return <><button type="button" className="community-language-filter" aria-label={t('community.language') + ': ' + choices.find(choice => choice.value === value)!.label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><GlobeIcon size={18} /><span>{choices.find(choice => choice.value === value)!.label}</span><ChevronRightIcon size={15} /></button>
    {open && <CommunitySheet title={t('community.language')} onClose={() => setOpen(false)}><div className="community-language-choices" role="group" aria-label={t('community.language')}>{choices.map(choice => <button type="button" key={choice.value} aria-pressed={value === choice.value} onClick={() => { onChange(choice.value); setOpen(false); }}><span>{choice.label}</span>{value === choice.value && <CheckIcon size={20} />}</button>)}</div></CommunitySheet>}
  </>;
}
