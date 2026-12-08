import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { contactApi, phonebookApi } from '../services/api';
import { buildWhatsAppImportPayload, fetchAllWaContacts } from '../utils/waContacts';
import { queryKeys } from './queries';

export * from '../utils/waContacts';

/**
 * React Query bindings for WhatsApp contacts, kept in their own hooks file (not queries.ts)
 * so the WA-contacts work stays isolated. The pure picker/payload logic lives in
 * utils/waContacts.ts and is re-exported here for page imports.
 */

/** Contacts of ONE session (query key carries the session id, so sessions never share a list). */
export function useSessionWaContactsQuery(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['waContacts', sessionId],
    queryFn: () => fetchAllWaContacts(sessionId, contactApi.listPage),
    enabled: enabled && !!sessionId,
    staleTime: 60_000,
  });
}

export function useImportFromWhatsAppMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) => phonebookApi.importFromWhatsApp(buildWhatsAppImportPayload(sessionId).sessionId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['phonebook', 'contacts'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.phonebookGroups });
    },
  });
}
