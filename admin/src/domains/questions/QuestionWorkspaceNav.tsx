import { NavLink } from 'react-router-dom';
import { useRBAC } from '../../hooks/useRBAC';
import './content-workspace.css';

export function QuestionWorkspaceNav() {
  const { can } = useRBAC();
  return (
    <nav className="content-workspace-tabs" aria-label="Question workspace">
      <NavLink end to="/questions">Library</NavLink>
      <NavLink to="/questions/drafts">My drafts</NavLink>
      {can('questions.import') && <NavLink to="/questions/import">Imports</NavLink>}
    </nav>
  );
}
