import { useEffect } from 'react';

/**
 * Custom hook to set document title dynamically.
 * Automatically appends " | Goffi Beacon" suffix.
 */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${title} | Goffi Beacon`;

    return () => {
      document.title = previousTitle;
    };
  }, [title]);
}
