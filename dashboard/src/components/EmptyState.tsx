import type { LucideIcon } from 'lucide-react';
import './EmptyState.css';

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
}

/**
 * Guided empty state: instead of a bare "nothing here", explain what this page is for and
 * offer the concrete next step(s) as buttons (create the first session, import contacts,
 * add the first knowledge entry…). Rendered where a list is empty AND no filter/search is
 * narrowing it — a filtered-to-zero list keeps its own "no matches" copy.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  actions = [],
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  actions?: EmptyStateAction[];
}) {
  return (
    <div className="guided-empty-state">
      <div className="guided-empty-icon" aria-hidden="true">
        <Icon size={28} />
      </div>
      <h3 className="guided-empty-title">{title}</h3>
      <p className="guided-empty-description">{description}</p>
      {actions.length > 0 && (
        <div className="guided-empty-actions">
          {actions.map(action => (
            <button
              key={action.label}
              type="button"
              className={action.primary ? 'btn-primary' : 'btn-secondary'}
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
