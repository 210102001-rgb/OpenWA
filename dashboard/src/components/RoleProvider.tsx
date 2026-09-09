import { useState, useCallback, type ReactNode } from 'react';
import type { UserRole, RoleContextType } from '../types/role';
import { RoleContext } from '../hooks/useRole';

export function RoleProvider({ children }: { children: ReactNode }) {
  const [role, setRoleState] = useState<UserRole | null>(() => {
    const saved = localStorage.getItem('openwa_user_role');
    return (saved as UserRole) || null;
  });
  const [scoped, setScopedState] = useState(() => {
    const saved = sessionStorage.getItem('openwa_scoped');
    return saved === '1' || saved === 'true';
  });

  const setRole = useCallback((newRole: UserRole | null) => {
    setRoleState(newRole);
    if (newRole) {
      localStorage.setItem('openwa_user_role', newRole);
    } else {
      localStorage.removeItem('openwa_user_role');
    }
  }, []);

  const setScoped = useCallback((newScoped: boolean) => {
    setScopedState(newScoped);
    if (newScoped) {
      sessionStorage.setItem('openwa_scoped', '1');
    } else {
      sessionStorage.removeItem('openwa_scoped');
    }
  }, []);

  const value: RoleContextType = {
    role,
    setRole,
    scoped,
    setScoped,
    isAdmin: role === 'admin',
    isOperator: role === 'operator',
    isViewer: role === 'viewer',
    canWrite: role === 'admin' || role === 'operator',
  };

  return <RoleContext.Provider value={value}>{children}</RoleContext.Provider>;
}
