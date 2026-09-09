// Role types for RBAC
export type UserRole = 'admin' | 'operator' | 'viewer';

export interface RoleContextType {
  role: UserRole | null;
  setRole: (role: UserRole | null) => void;
  isAdmin: boolean;
  isOperator: boolean;
  isViewer: boolean;
  canWrite: boolean;
  // Whether the current credential is confined to a subset of sessions (allowedSessions set). A
  // scoped user cannot reach routes fenced with @RequireUnscopedKey — the UI hides those menus.
  scoped: boolean;
  setScoped: (scoped: boolean) => void;
}
