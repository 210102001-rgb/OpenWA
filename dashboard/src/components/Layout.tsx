import { useState, useEffect, useRef } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  LayoutDashboard,
  Smartphone,
  Webhook,
  FileText,
  ClipboardList,
  LogOut,
  Send,
  Server,
  Puzzle,
  Sun,
  Moon,
  Monitor,
  Palette,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  Languages,
  BookUser,
  Users,
  History,
  Receipt,
  Package,
  MessagesSquare,
  ClipboardCheck,
  Timer,
  Shuffle,
  Workflow,
  Bot,
  Mail,
  Rocket,
} from 'lucide-react';
import { useTheme, type Theme } from '../hooks/useTheme';
import { type UserRole } from '../hooks/useRole';
import { useUiSettingsQuery } from '../hooks/queries';
import { filterNavItemsByModules } from '../utils/moduleVisibility';
import { languageOptions, resolveSupportedLanguage, rtlLanguages, type SupportedLanguage } from '../i18n';
import { healthApi } from '../services/api';
import './Layout.css';

interface LayoutProps {
  onLogout: () => void;
  userRole: UserRole | null;
  // Session-confined credentials (allowedSessions set) cannot reach @RequireUnscopedKey routes.
  scoped: boolean;
}

const allNavItems = [
  { to: '/', icon: LayoutDashboard, key: 'dashboard' as const, adminOnly: false, scopedHidden: false },
  // Guided first-setup wizard; always reachable so a dismissed/completed wizard can be reopened.
  { to: '/onboarding', icon: Rocket, key: 'onboarding' as const, adminOnly: false, scopedHidden: false },
  { to: '/sessions', icon: Smartphone, key: 'sessions' as const, adminOnly: false, scopedHidden: false },
  { to: '/webhooks', icon: Webhook, key: 'webhooks' as const, adminOnly: true, scopedHidden: false },
  { to: '/templates', icon: ClipboardList, key: 'templates' as const, adminOnly: false, scopedHidden: false },
  { to: '/users', icon: Users, key: 'users' as const, adminOnly: true, scopedHidden: true },
  { to: '/send', icon: Send, key: 'send' as const, adminOnly: false, scopedHidden: false },
  { to: '/phonebook', icon: BookUser, key: 'phonebook' as const, adminOnly: false, scopedHidden: false },
  { to: '/autoreply', icon: MessagesSquare, key: 'autoreply' as const, adminOnly: false, scopedHidden: false },
  { to: '/submission', icon: ClipboardCheck, key: 'submission' as const, adminOnly: false, scopedHidden: false },
  { to: '/follow-up', icon: Timer, key: 'followUp' as const, adminOnly: false, scopedHidden: false },
  { to: '/rotator', icon: Shuffle, key: 'rotator' as const, adminOnly: false, scopedHidden: false },
  { to: '/flow', icon: Workflow, key: 'flow' as const, adminOnly: false, scopedHidden: false },
  { to: '/ai', icon: Bot, key: 'ai' as const, adminOnly: false, scopedHidden: false },
  { to: '/message-history', icon: History, key: 'messageHistory' as const, adminOnly: false, scopedHidden: false },
  { to: '/invoices', icon: Receipt, key: 'invoices' as const, adminOnly: false, scopedHidden: false },
  { to: '/packages', icon: Package, key: 'packages' as const, adminOnly: true, scopedHidden: true },
  // Backend /infra/* is ADMIN-only; hide the nav item from non-admins (UX + defense-in-depth).
  { to: '/infrastructure', icon: Server, key: 'infrastructure' as const, adminOnly: true, scopedHidden: true },
  // Backend /settings/email is ADMIN-only; hide the nav item like the other admin settings surfaces.
  { to: '/settings/email', icon: Mail, key: 'emailSettings' as const, adminOnly: true, scopedHidden: true },
  { to: '/plugins', icon: Puzzle, key: 'plugins' as const, adminOnly: true, scopedHidden: true },
  { to: '/logs', icon: FileText, key: 'logs' as const, adminOnly: true, scopedHidden: false },
];

const themeIcons = { light: Sun, dark: Moon, beacon: Palette, system: Monitor };

const themeOptions: { value: Theme; icon: typeof Sun }[] = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'beacon', icon: Palette },
  { value: 'system', icon: Monitor },
];

export function Layout({ onLogout, userRole, scoped }: LayoutProps) {
  const { t, i18n } = useTranslation();
  const { theme, setTheme } = useTheme();
  const ThemeIcon = themeIcons[theme];
  const themeLabel = t(`theme.${theme}`);

  // Admin-chosen module visibility (Settings → Email → Dashboard menus).
  // Missing data (loading or a failed fetch) means "all enabled" — a transient
  // error must never lock menus away.
  const uiSettingsQuery = useUiSettingsQuery();
  const enabledModules = uiSettingsQuery.data?.enabledModules ?? null;

  const navItems = filterNavItemsByModules(
    allNavItems.filter(item => (!item.adminOnly || userRole === 'admin') && !(item.scopedHidden && scoped)),
    enabledModules,
  );

  const [isCollapsed, setIsCollapsed] = useState(false);
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);
  // Show the build-time version immediately, then replace it with the live running version from the
  // backend so a stale-built bundle can't display the wrong number. Falls back silently on error.
  const [version, setVersion] = useState(__APP_VERSION__);
  const [isLanguageMenuOpen, setIsLanguageMenuOpen] = useState(false);
  const languageMenuRef = useRef<HTMLDivElement>(null);
  const [isAppearanceMenuOpen, setIsAppearanceMenuOpen] = useState(false);
  const appearanceMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (!mobile) setIsMobileOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    let active = true;
    healthApi
      .check()
      .then(info => {
        if (active && info?.version) setVersion(info.version);
      })
      .catch(() => {
        /* keep the build-time fallback */
      });
    return () => {
      active = false;
    };
  }, []);

  const handleNavClick = () => {
    if (isMobile) setIsMobileOpen(false);
  };

  useEffect(() => {
    document.body.style.overflow = isMobileOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [isMobileOpen]);

  useEffect(() => {
    if (!isLanguageMenuOpen && !isAppearanceMenuOpen) return;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (
        !languageMenuRef.current?.contains(event.target as Node) &&
        !appearanceMenuRef.current?.contains(event.target as Node)
      ) {
        setIsLanguageMenuOpen(false);
        setIsAppearanceMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsLanguageMenuOpen(false);
        setIsAppearanceMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeOnOutsideClick);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [isLanguageMenuOpen, isAppearanceMenuOpen]);

  const toggleCollapse = () => setIsCollapsed(!isCollapsed);
  const toggleMobile = () => setIsMobileOpen(!isMobileOpen);

  const currentLang = resolveSupportedLanguage(i18n.resolvedLanguage || i18n.language);
  const languageLabel = languageOptions.find(option => option.value === currentLang)?.compactLabel ?? 'EN';
  const changeLanguage = (language: SupportedLanguage) => {
    setIsLanguageMenuOpen(false);
    void i18n.changeLanguage(language);
  };
  const isRtl = rtlLanguages.includes(currentLang);

  return (
    <div className="layout">
      {isMobile && (
        <header className="mobile-header">
          <button className="mobile-menu-btn" onClick={toggleMobile} aria-label={t('common.expand')}>
            {isMobileOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
          <div className="mobile-brand">
            <img src="/goffi-beacon-icon.svg" alt="Goffi Beacon" className="sidebar-logo" />
            <span className="brand-name">{t('common.appName')}</span>
          </div>
          <div style={{ width: 40 }} />
        </header>
      )}

      {isMobile && isMobileOpen && <div className="sidebar-overlay" onClick={() => setIsMobileOpen(false)} />}

      <aside
        className={`sidebar ${isCollapsed ? 'collapsed' : ''} ${isMobile ? 'mobile' : ''} ${isMobileOpen ? 'open' : ''}`}
      >
        <div className="sidebar-header">
          <img src="/goffi-beacon-icon.svg" alt="Goffi Beacon" className="sidebar-logo" />
          {!isCollapsed && (
            <div className="sidebar-brand">
              <span className="brand-name">{t('common.appName')}</span>
              <span className="brand-version">v{version}</span>
            </div>
          )}
        </div>

        {!isMobile && (
          <button
            className="collapse-toggle"
            onClick={toggleCollapse}
            title={isCollapsed ? t('common.expand') : t('common.collapse')}
            aria-label={isCollapsed ? t('common.expand') : t('common.collapse')}
          >
            {isCollapsed ? (
              isRtl ? (
                <ChevronLeft size={16} />
              ) : (
                <ChevronRight size={16} />
              )
            ) : isRtl ? (
              <ChevronRight size={16} />
            ) : (
              <ChevronLeft size={16} />
            )}
          </button>
        )}

        <nav className="sidebar-nav">
          {navItems.map(({ to, icon: Icon, key }) => {
            const label = t(`nav.${key}`);
            return (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
                end={to === '/'}
                onClick={handleNavClick}
                title={isCollapsed ? label : undefined}
              >
                <Icon size={20} />
                {!isCollapsed && <span>{label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div className="language-menu" ref={languageMenuRef}>
            <button
              className="theme-toggle-btn"
              onClick={() => setIsLanguageMenuOpen(open => !open)}
              title={t('common.language')}
              aria-label={t('common.language')}
              aria-haspopup="menu"
              aria-expanded={isLanguageMenuOpen}
            >
              <Languages size={18} />
              {!isCollapsed && <span>{languageLabel}</span>}
            </button>
            {isLanguageMenuOpen && (
              <div className="language-menu-list" role="menu" aria-label={t('common.language')}>
                {languageOptions.map(option => (
                  <button
                    key={option.value}
                    className={`language-menu-item ${option.value === currentLang ? 'active' : ''}`}
                    onClick={() => changeLanguage(option.value)}
                    role="menuitemradio"
                    aria-checked={option.value === currentLang}
                  >
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="appearance-menu" ref={appearanceMenuRef}>
            <button
              className="theme-toggle-btn"
              onClick={() => setIsAppearanceMenuOpen(open => !open)}
              title={t('theme.appearance')}
              aria-label={t('theme.appearance')}
              aria-haspopup="menu"
              aria-expanded={isAppearanceMenuOpen}
            >
              <span className="appearance-button-cue" aria-hidden="true">
                <ThemeIcon size={16} />
              </span>
              {!isCollapsed && <span>{themeLabel}</span>}
            </button>
            {isAppearanceMenuOpen && (
              <div className="appearance-menu-list" role="menu" aria-label={t('theme.appearance')}>
                {themeOptions.map(option => (
                  <button
                    key={option.value}
                    className={`appearance-menu-item ${option.value === theme ? 'active' : ''}`}
                    onClick={() => {
                      setTheme(option.value);
                      setIsAppearanceMenuOpen(false);
                    }}
                    role="menuitemradio"
                    aria-checked={option.value === theme}
                  >
                    <option.icon size={16} />
                    <span>{t(`theme.${option.value}`)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="logout-btn" onClick={onLogout} title={isCollapsed ? t('common.logout') : undefined}>
            <LogOut size={20} />
            {!isCollapsed && <span>{t('common.logout')}</span>}
          </button>
        </div>
      </aside>

      <main className={`main-content ${isCollapsed ? 'expanded' : ''} ${isMobile ? 'mobile' : ''}`}>
        <Outlet />
      </main>
    </div>
  );
}
