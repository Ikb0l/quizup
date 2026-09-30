import type { KeyboardEvent } from 'react';

export interface WorkspaceSection {
  id: string;
  label: string;
  description?: string;
}

export function WorkspaceSectionNav({ items, value, onChange, label = 'Sections' }: {
  items: readonly WorkspaceSection[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = index;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (index + 1) % items.length;
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = (index + items.length - 1) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    onChange(items[next].id);
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    buttons?.[next]?.focus();
  };

  return <div className="workspace-navigation">
    <label className="workspace-navigation__mobile">
      <span>{label}</span>
      <select className="input" value={value} onChange={event => onChange(event.target.value)}>
        {items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
    </label>
    <div role="tablist" aria-label={label} aria-orientation="vertical" className="workspace-navigation__tabs">
      {items.map((item, index) => <button type="button" role="tab" id={`${item.id}-tab`} key={item.id}
        aria-label={item.label} aria-controls={item.id} aria-selected={value === item.id} tabIndex={value === item.id ? 0 : -1}
        onKeyDown={event => handleKeyDown(event, index)} onClick={() => onChange(item.id)}>
        <span>{item.label}</span>{item.description && <small>{item.description}</small>}
      </button>)}
    </div>
  </div>;
}
