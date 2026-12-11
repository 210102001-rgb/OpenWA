import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  sessionApi,
  webhookApi,
  templateApi,
  auditApi,
  infraApi,
  pluginsApi,
  pluginInstancesApi,
  statsApi,
  userApi,
  emailSettingsApi,
  uiSettingsApi,
  messageApi,
  contactApi,
  phonebookApi,
  pollTemplatesApi,
  recurringApi,
  submissionApi,
  followUpApi,
  automationApi,
  rotatorsApi,
  deviceSettingsApi,
  flowApi,
  aiApi,
  onboardingApi,
  type OnboardingUpdate,
  type Webhook,
  type WebhookFilters,
  type TemplatePayload,
  type StatsPeriod,
  type ObservabilityPeriod,
  type CreateInstanceInput,
  type UpdateInstanceInput,
  type User,
  type PhonebookContactInput,
  type PollTemplatePayload,
  type SubmissionFormPayload,
  type SubmissionFormUpdate,
  type FollowUpCreatePayload,
  type FollowUpStatus,
  type FollowUpUpdatePayload,
  type AutomationRulePayload,
  type AutomationRuleUpdate,
  type RotatorPoolPayload,
  type RotatorPoolUpdate,
  type SessionSettingsUpdate,
  type QuickReplyPayload,
  type QuickReplyUpdate,
  type FlowCreatePayload,
  type FlowUpdatePayload,
  type SimulateFlowPayload,
  type EmailSettingsPayload,
  type AiConfigPayload,
  type AiTestHistoryItem,
  type KnowledgeEntryPayload,
  type KnowledgeEntryUpdate,
} from '../services/api';

// ── Query Keys ────────────────────────────────────────────────────────

export const queryKeys = {
  sessions: ['sessions'] as const,
  sessionStats: ['sessions', 'stats'] as const,
  sessionGroups: (sessionId: string) => ['sessions', sessionId, 'groups'] as const,
  sessionContacts: (sessionId: string) => ['sessions', sessionId, 'contacts'] as const,
  webhooks: ['webhooks'] as const,
  templates: (sessionId: string) => ['sessions', sessionId, 'templates'] as const,
  users: ['users'] as const,
  emailSettings: ['settings', 'email'] as const,
  uiSettings: ['settings', 'ui'] as const,
  logs: (params: { severity?: string; page: number; limit: number }) => ['logs', params] as const,
  apiCallLogs: (params: { method?: string; statusCode?: number; sessionId?: string; page: number; limit: number }) =>
    ['apiCallLogs', params] as const,
  infraStatus: ['infra', 'status'] as const,
  plugins: ['plugins'] as const,
  pluginInstances: (pluginId: string) => ['plugins', pluginId, 'instances'] as const,
  engines: ['engines'] as const,
  currentEngine: ['engines', 'current'] as const,
  statsOverview: ['stats', 'overview'] as const,
  statsMessages: (period: string) => ['stats', 'messages', period] as const,
  statsObservability: (period: string) => ['stats', 'send-observability', period] as const,
  messageHistory: (sessionId: string, params: Record<string, unknown>) =>
    ['messageHistory', sessionId, params] as const,
  phonebookGroups: ['phonebook', 'groups'] as const,
  phonebookContacts: (params: { groupId?: string; search?: string; page: number; limit: number }) =>
    ['phonebook', 'contacts', params] as const,
  pollTemplates: ['pollTemplates'] as const,
  recurringSchedules: ['recurringSchedules'] as const,
  scheduledBatches: (sessionId: string) => ['sessions', sessionId, 'batches', 'scheduled'] as const,
  activeBatches: (sessionId: string) => ['sessions', sessionId, 'batches', 'active'] as const,
  submissions: (sessionId?: string) => ['submissions', sessionId ?? 'all'] as const,
  submissionResponses: (formId: string, page: number, limit: number) =>
    ['submissions', formId, 'responses', { page, limit }] as const,
  followUps: (status?: FollowUpStatus) => ['followUps', status ?? 'all'] as const,
  automationRules: (sessionId: string) => ['sessions', sessionId, 'automationRules'] as const,
  rotators: ['rotators'] as const,
  deviceSettings: (sessionId: string) => ['sessions', sessionId, 'deviceSettings'] as const,
  quickReplies: (sessionId: string) => ['sessions', sessionId, 'quickReplies'] as const,
  flows: (sessionId: string) => ['sessions', sessionId, 'flows'] as const,
  flow: (flowId: string) => ['flows', flowId] as const,
  aiConfig: ['ai', 'config'] as const,
  aiPresets: ['ai', 'presets'] as const,
  aiKnowledge: ['ai', 'knowledge'] as const,
  aiLogs: (page: number, limit: number) => ['ai', 'logs', { page, limit }] as const,
  onboarding: ['onboarding', 'progress'] as const,
};

// ── Session Queries ───────────────────────────────────────────────────

export function useSessionsQuery() {
  return useQuery({
    queryKey: queryKeys.sessions,
    queryFn: sessionApi.list,
    staleTime: 30_000,
  });
}

export function useSessionStatsQuery() {
  return useQuery({
    queryKey: queryKeys.sessionStats,
    queryFn: sessionApi.getStats,
    staleTime: 30_000,
  });
}

export function useSessionGroupsQuery(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.sessionGroups(sessionId),
    queryFn: () => sessionApi.getGroups(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 60_000,
  });
}

// Session address-book contacts — feeds the webhook filter builder's sender/recipient picker
// (combined with the session's groups there). Replaces the old chats-list picker: the dashboard
// no longer browses conversations, and contacts+groups is the right suggestion set for filters.
export function useSessionContactsQuery(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.sessionContacts(sessionId),
    queryFn: () => contactApi.list(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 60_000,
  });
}

export function useStopSessionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => sessionApi.stop(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

// ── Webhook Queries ───────────────────────────────────────────────────

export function useWebhooksQuery() {
  return useQuery({
    queryKey: queryKeys.webhooks,
    queryFn: webhookApi.listAll,
    staleTime: 30_000,
    // Normalize `events` to an array at the data boundary so every consumer (list render + edit
    // modal) can trust the declared string[] shape. A malformed payload then renders as no tags
    // instead of taking down the whole SPA via events.map() in the ErrorBoundary.
    select: webhooks => webhooks.map(w => ({ ...w, events: Array.isArray(w.events) ? w.events : [] })),
  });
}

export function useCreateWebhookMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; url: string; events: string[]; filters?: WebhookFilters | null }) =>
      webhookApi.create(params.sessionId, { url: params.url, events: params.events, filters: params.filters }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.webhooks });
    },
  });
}

export function useUpdateWebhookMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; id: string; data: Partial<Webhook> }) =>
      webhookApi.update(params.sessionId, params.id, params.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.webhooks });
    },
  });
}

export function useDeleteWebhookMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; id: string }) => webhookApi.delete(params.sessionId, params.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.webhooks });
    },
  });
}

// ── Template Queries ─────────────────────────────────────────────────────────

export function useTemplatesQuery(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.templates(sessionId),
    queryFn: () => templateApi.list(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 30_000,
  });
}

export function useCreateTemplateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; data: TemplatePayload }) =>
      templateApi.create(params.sessionId, params.data),
    onSuccess: (_template, params) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.templates(params.sessionId) });
    },
  });
}

export function useUpdateTemplateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; id: string; data: Partial<TemplatePayload> }) =>
      templateApi.update(params.sessionId, params.id, params.data),
    onSuccess: (_template, params) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.templates(params.sessionId) });
    },
  });
}

export function useDeleteTemplateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; id: string }) => templateApi.delete(params.sessionId, params.id),
    onSuccess: (_template, params) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.templates(params.sessionId) });
    },
  });
}

// ── Logs Queries ──────────────────────────────────────────────────────

export function useLogsQuery(params: { severity?: string; page: number; limit: number }) {
  return useQuery({
    queryKey: queryKeys.logs(params),
    queryFn: () =>
      auditApi.list({
        severity: params.severity,
        limit: params.limit,
        offset: (params.page - 1) * params.limit,
      }),
    staleTime: 15_000,
  });
}

export function useApiCallLogsQuery(params: {
  method?: string;
  statusCode?: number;
  sessionId?: string;
  page: number;
  limit: number;
}) {
  return useQuery({
    queryKey: queryKeys.apiCallLogs(params),
    queryFn: () =>
      auditApi.apiCallsList({
        method: params.method,
        statusCode: params.statusCode,
        sessionId: params.sessionId,
        limit: params.limit,
        offset: (params.page - 1) * params.limit,
      }),
    staleTime: 15_000,
  });
}

// ── Infrastructure Queries ────────────────────────────────────────────

export function useInfraStatusQuery() {
  return useQuery({
    queryKey: queryKeys.infraStatus,
    queryFn: infraApi.getStatus,
    staleTime: 30_000,
  });
}

export function useInfraConfigQuery() {
  return useQuery({
    queryKey: ['infra', 'config'],
    queryFn: infraApi.getConfig,
    staleTime: 30_000,
  });
}

// ── Plugin Queries ────────────────────────────────────────────────────

export function usePluginsQuery() {
  return useQuery({
    queryKey: queryKeys.plugins,
    queryFn: pluginsApi.list,
    staleTime: 30_000,
  });
}

export function usePluginInstancesQuery(pluginId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.pluginInstances(pluginId),
    queryFn: () => pluginInstancesApi.list(pluginId),
    enabled,
    staleTime: 30_000,
  });
}

export function useCreateInstanceMutation(pluginId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateInstanceInput) => pluginInstancesApi.create(pluginId, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pluginInstances(pluginId) });
    },
  });
}

export function useRegenerateInstanceSecretMutation(pluginId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (instanceId: string) => pluginInstancesApi.regenerateSecret(pluginId, instanceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pluginInstances(pluginId) });
    },
  });
}

export function useUpdateInstanceMutation(pluginId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { instanceId: string; body: UpdateInstanceInput }) =>
      pluginInstancesApi.update(pluginId, params.instanceId, params.body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pluginInstances(pluginId) });
    },
  });
}

export function useDeleteInstanceMutation(pluginId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (instanceId: string) => pluginInstancesApi.remove(pluginId, instanceId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pluginInstances(pluginId) });
    },
  });
}

export function useEnginesQuery() {
  return useQuery({
    queryKey: queryKeys.engines,
    queryFn: pluginsApi.getEngines,
    staleTime: 60_000,
  });
}

export function useCurrentEngineQuery() {
  return useQuery({
    queryKey: queryKeys.currentEngine,
    queryFn: pluginsApi.getCurrentEngine,
    staleTime: 60_000,
  });
}

// ── Stats Queries ─────────────────────────────────────────────────────
// /stats/* is ADMIN-only; a non-admin key gets 403 → don't retry, let the UI fall back gracefully.

export function useStatsOverviewQuery() {
  return useQuery({
    queryKey: queryKeys.statsOverview,
    queryFn: statsApi.getOverview,
    staleTime: 30_000,
    retry: false,
  });
}

export function useSendObservabilityQuery(period: ObservabilityPeriod) {
  return useQuery({
    queryKey: queryKeys.statsObservability(period),
    queryFn: () => statsApi.getSendObservability(period),
    staleTime: 30_000,
    retry: false,
  });
}

export function useStatsMessagesQuery(period: StatsPeriod) {
  return useQuery({
    queryKey: queryKeys.statsMessages(period),
    queryFn: () => statsApi.getMessages(period),
    staleTime: 30_000,
    retry: false,
  });
}

export function useUsersQuery() {
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: userApi.list,
    staleTime: 30_000,
  });
}

export function useCreateUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      username: string;
      password?: string;
      displayName?: string;
      email?: string | null;
      role: string;
      allowedSessions?: string[];
    }) => userApi.create(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
  });
}

export function useUpdateUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      id: string;
      data: Omit<Partial<User>, 'allowedSessions'> & { password?: string; allowedSessions?: string[] | null };
    }) => userApi.update(params.id, params.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
  });
}

export function useDeleteUserMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => userApi.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
  });
}

export function useUserApiKeyQuery(userId: string | null) {
  return useQuery({
    queryKey: ['userApiKey', userId],
    queryFn: () => userApi.getApiKey(userId as string),
    enabled: !!userId,
    staleTime: 30_000,
  });
}

// ── Email Settings Queries ────────────────────────────────────────────
// /settings/email is ADMIN-only; a non-admin key gets 403 → don't retry, let the UI fall back gracefully.

export function useEmailSettingsQuery() {
  return useQuery({
    queryKey: queryKeys.emailSettings,
    queryFn: emailSettingsApi.get,
    staleTime: 30_000,
    retry: false,
  });
}

export function useUpdateEmailSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: EmailSettingsPayload) => emailSettingsApi.update(data),
    onSuccess: settings => {
      // Seed the cache with the server's normalized row so the form rehydrates
      // from what was stored (and the typed password field clears).
      queryClient.setQueryData(queryKeys.emailSettings, settings);
    },
  });
}

// Module visibility drives the sidebar for every role. A failed fetch must
// never lock menus away, so consumers treat missing data as "all enabled".
export function useUiSettingsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.uiSettings,
    queryFn: uiSettingsApi.get,
    staleTime: 30_000,
    retry: false,
    enabled,
  });
}

export function useUpdateUiSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (enabledModules: string[] | null) => uiSettingsApi.update(enabledModules),
    onSuccess: settings => {
      // Seed the cache so the sidebar re-renders from the saved value at once.
      queryClient.setQueryData(queryKeys.uiSettings, settings);
    },
  });
}

export function useTestEmailMutation() {
  return useMutation({
    mutationFn: (to: string) => emailSettingsApi.test(to),
  });
}

export function useRotateUserApiKeyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => userApi.rotateApiKey(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users });
    },
  });
}

// ── Message History Queries ───────────────────────────────────────────

export interface MessageHistoryParams {
  status?: string;
  direction?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  page: number;
  limit: number;
}

export function useMessageHistoryQuery(sessionId: string, params: MessageHistoryParams, enabled = true) {
  const { status, direction, search, startDate, endDate, page, limit } = params;
  return useQuery({
    queryKey: queryKeys.messageHistory(sessionId, { status, direction, search, startDate, endDate, page, limit }),
    queryFn: () =>
      messageApi.history(sessionId, {
        status,
        direction,
        search,
        startDate,
        endDate,
        limit,
        offset: (page - 1) * limit,
      }),
    enabled: enabled && !!sessionId,
    staleTime: 15_000,
  });
}

export function useResendMessageMutation(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { chatId: string; text: string }) =>
      messageApi.sendText(sessionId, params.chatId, params.text),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['messageHistory', sessionId] });
    },
  });
}

export function useResendBulkMutation(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => messageApi.resendBulk(sessionId, ids),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['messageHistory', sessionId] });
    },
  });
}

export function useClearHistoryMutation(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (filters: Parameters<typeof messageApi.clearHistory>[1]) => messageApi.clearHistory(sessionId, filters),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['messageHistory', sessionId] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions });
    },
  });
}

// ── Phonebook Queries ─────────────────────────────────────────────────

export function usePhonebookGroupsQuery() {
  return useQuery({
    queryKey: queryKeys.phonebookGroups,
    queryFn: phonebookApi.listGroups,
    staleTime: 30_000,
  });
}

export function useCreatePhonebookGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => phonebookApi.createGroup(name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.phonebookGroups });
    },
  });
}

export function useUpdatePhonebookGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; name: string }) => phonebookApi.updateGroup(params.id, params.name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.phonebookGroups });
    },
  });
}

export function useDeletePhonebookGroupMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => phonebookApi.deleteGroup(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.phonebookGroups });
      void queryClient.invalidateQueries({ queryKey: ['phonebook', 'contacts'] });
    },
  });
}

export interface PhonebookContactsParams {
  groupId?: string;
  search?: string;
  page: number;
  limit: number;
}

export function usePhonebookContactsQuery(params: PhonebookContactsParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.phonebookContacts(params),
    queryFn: () =>
      phonebookApi.listContacts({
        groupId: params.groupId,
        search: params.search,
        limit: params.limit,
        offset: (params.page - 1) * params.limit,
      }),
    enabled,
    staleTime: 15_000,
  });
}

function invalidatePhonebook(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['phonebook', 'contacts'] });
  void queryClient.invalidateQueries({ queryKey: queryKeys.phonebookGroups });
}

export function useCreatePhonebookContactsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { contacts: PhonebookContactInput[]; countryCode?: string }) =>
      phonebookApi.createContacts(params.contacts, params.countryCode),
    onSuccess: () => invalidatePhonebook(queryClient),
  });
}

export function useUpdatePhonebookContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: {
      id: string;
      data: { name?: string; phone?: string; variables?: Record<string, string>; groupId?: string | null };
    }) => phonebookApi.updateContact(params.id, params.data),
    onSuccess: () => invalidatePhonebook(queryClient),
  });
}

export function useDeletePhonebookContactMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => phonebookApi.deleteContact(id),
    onSuccess: () => invalidatePhonebook(queryClient),
  });
}

export function useImportPhonebookContactsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { file: File; groupId?: string; countryCode?: string }) =>
      phonebookApi.importContacts(params.file, { groupId: params.groupId, countryCode: params.countryCode }),
    onSuccess: () => invalidatePhonebook(queryClient),
  });
}

// ── Poll Template Queries ─────────────────────────────────────────────

export function usePollTemplatesQuery() {
  return useQuery({
    queryKey: queryKeys.pollTemplates,
    queryFn: () => pollTemplatesApi.list(),
    staleTime: 30_000,
  });
}

export function useCreatePollTemplateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: PollTemplatePayload) => pollTemplatesApi.create(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pollTemplates });
    },
  });
}

export function useUpdatePollTemplateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: Partial<PollTemplatePayload> }) =>
      pollTemplatesApi.update(params.id, params.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pollTemplates });
    },
  });
}

export function useDeletePollTemplateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => pollTemplatesApi.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.pollTemplates });
    },
  });
}

// ── Recurring Schedule Queries ────────────────────────────────────────

export function useRecurringSchedulesQuery() {
  return useQuery({
    queryKey: queryKeys.recurringSchedules,
    queryFn: recurringApi.list,
    staleTime: 15_000,
  });
}

export function useUpdateRecurringScheduleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: { name?: string; enabled?: boolean } }) =>
      recurringApi.update(params.id, params.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.recurringSchedules });
    },
  });
}

export function useDeleteRecurringScheduleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => recurringApi.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.recurringSchedules });
    },
  });
}

export function useRunRecurringScheduleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => recurringApi.runNow(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.recurringSchedules });
    },
  });
}

// ── Scheduled Batch Queries ───────────────────────────────────────────

export function useScheduledBatchesQuery(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.scheduledBatches(sessionId),
    queryFn: () => messageApi.listBatches(sessionId, { status: 'scheduled', limit: 100 }),
    enabled: enabled && !!sessionId,
    staleTime: 15_000,
    // A scheduled batch leaves this list the moment the scheduler starts it; a slow poll keeps
    // the Send page's table honest without a manual refresh.
    refetchInterval: 30_000,
  });
}

export function useRescheduleBatchMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; batchId: string; scheduleAt: string }) =>
      messageApi.rescheduleBatch(params.sessionId, params.batchId, params.scheduleAt),
    onSuccess: (_data, params) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.scheduledBatches(params.sessionId) });
    },
  });
}

export function useCancelBatchMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; batchId: string }) =>
      messageApi.cancelBatch(params.sessionId, params.batchId),
    onSuccess: (_data, params) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.scheduledBatches(params.sessionId) });
    },
  });
}

// ── Submission Queries ────────────────────────────────────────────────

export function useSubmissionsQuery(sessionId?: string) {
  return useQuery({
    queryKey: queryKeys.submissions(sessionId),
    queryFn: () => submissionApi.list(sessionId),
    staleTime: 15_000,
  });
}

function invalidateSubmissions(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['submissions'] });
}

export function useCreateSubmissionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: SubmissionFormPayload) => submissionApi.create(data),
    onSuccess: () => invalidateSubmissions(queryClient),
  });
}

export function useUpdateSubmissionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: SubmissionFormUpdate }) => submissionApi.update(params.id, params.data),
    onSuccess: () => invalidateSubmissions(queryClient),
  });
}

export function useDeleteSubmissionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => submissionApi.delete(id),
    onSuccess: () => invalidateSubmissions(queryClient),
  });
}

export function useStartSubmissionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; phone: string; name?: string; countryCode?: string }) =>
      submissionApi.start(params.id, { phone: params.phone, name: params.name, countryCode: params.countryCode }),
    onSuccess: (_data, params) => {
      void queryClient.invalidateQueries({ queryKey: ['submissions', params.id, 'responses'] });
    },
  });
}

export interface SubmissionResponsesParams {
  page: number;
  limit: number;
}

export function useSubmissionResponsesQuery(formId: string, params: SubmissionResponsesParams, enabled = true) {
  return useQuery({
    queryKey: queryKeys.submissionResponses(formId, params.page, params.limit),
    queryFn: () =>
      submissionApi.listResponses(formId, { limit: params.limit, offset: (params.page - 1) * params.limit }),
    enabled: enabled && !!formId,
    staleTime: 15_000,
  });
}

// ── Follow Up Queries ─────────────────────────────────────────────────

export function useFollowUpsQuery(status?: FollowUpStatus) {
  return useQuery({
    queryKey: queryKeys.followUps(status),
    queryFn: () => followUpApi.list(status),
    staleTime: 15_000,
    // A pending follow-up flips to sent/failed on the 30s scheduler tick; a slow poll keeps
    // the table honest without a manual refresh.
    refetchInterval: 10_000,
  });
}

function invalidateFollowUps(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ['followUps'] });
}

export function useCreateFollowUpMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: FollowUpCreatePayload) => followUpApi.create(data),
    onSuccess: () => invalidateFollowUps(queryClient),
  });
}

export function useUpdateFollowUpMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: FollowUpUpdatePayload }) => followUpApi.update(params.id, params.data),
    onSuccess: () => invalidateFollowUps(queryClient),
  });
}

export function useDeleteFollowUpMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => followUpApi.delete(id),
    onSuccess: () => invalidateFollowUps(queryClient),
  });
}

export function useRunFollowUpMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => followUpApi.runNow(id),
    onSuccess: () => invalidateFollowUps(queryClient),
  });
}

// ── Automation Rule Queries ───────────────────────────────────────────

export function useAutomationRulesQuery(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.automationRules(sessionId),
    queryFn: () => automationApi.list(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 15_000,
  });
}

function invalidateAutomationRules(queryClient: ReturnType<typeof useQueryClient>, sessionId: string) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.automationRules(sessionId) });
}

export function useCreateAutomationRuleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; data: AutomationRulePayload }) =>
      automationApi.create(params.sessionId, params.data),
    onSuccess: (_data, params) => invalidateAutomationRules(queryClient, params.sessionId),
  });
}

export function useUpdateAutomationRuleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; ruleId: string; data: AutomationRuleUpdate }) =>
      automationApi.update(params.sessionId, params.ruleId, params.data),
    onSuccess: (_data, params) => invalidateAutomationRules(queryClient, params.sessionId),
  });
}

export function useDeleteAutomationRuleMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; ruleId: string }) =>
      automationApi.delete(params.sessionId, params.ruleId),
    onSuccess: (_data, params) => invalidateAutomationRules(queryClient, params.sessionId),
  });
}

// ── Rotator Pool Queries ──────────────────────────────────────────────

export function useRotatorsQuery(enabled = true) {
  return useQuery({
    queryKey: queryKeys.rotators,
    queryFn: rotatorsApi.list,
    enabled,
    staleTime: 15_000,
  });
}

function invalidateRotators(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.rotators });
}

export function useCreateRotatorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: RotatorPoolPayload) => rotatorsApi.create(data),
    onSuccess: () => invalidateRotators(queryClient),
  });
}

export function useUpdateRotatorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: RotatorPoolUpdate }) => rotatorsApi.update(params.id, params.data),
    onSuccess: () => invalidateRotators(queryClient),
  });
}

export function useDeleteRotatorMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => rotatorsApi.delete(id),
    onSuccess: () => invalidateRotators(queryClient),
  });
}

// ── Device Settings Queries ───────────────────────────────────────────

export function useDeviceSettingsQuery(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.deviceSettings(sessionId),
    queryFn: () => deviceSettingsApi.getSettings(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 15_000,
  });
}

export function useUpdateDeviceSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; data: SessionSettingsUpdate }) =>
      deviceSettingsApi.updateSettings(params.sessionId, params.data),
    onSuccess: (settings, params) => {
      // Seed the cache with the server's normalized row so every reader (Autoreply default-reply
      // section, Sessions device-settings modal) agrees without a refetch round-trip.
      queryClient.setQueryData(queryKeys.deviceSettings(params.sessionId), settings);
    },
  });
}

// ── Quick Reply Queries ───────────────────────────────────────────────

export function useQuickRepliesQuery(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.quickReplies(sessionId),
    queryFn: () => deviceSettingsApi.listQuickReplies(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 15_000,
  });
}

function invalidateQuickReplies(queryClient: ReturnType<typeof useQueryClient>, sessionId: string) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.quickReplies(sessionId) });
}

export function useCreateQuickReplyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; data: QuickReplyPayload }) =>
      deviceSettingsApi.createQuickReply(params.sessionId, params.data),
    onSuccess: (_data, params) => invalidateQuickReplies(queryClient, params.sessionId),
  });
}

export function useUpdateQuickReplyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; quickReplyId: string; data: QuickReplyUpdate }) =>
      deviceSettingsApi.updateQuickReply(params.sessionId, params.quickReplyId, params.data),
    onSuccess: (_data, params) => invalidateQuickReplies(queryClient, params.sessionId),
  });
}

export function useDeleteQuickReplyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { sessionId: string; quickReplyId: string }) =>
      deviceSettingsApi.deleteQuickReply(params.sessionId, params.quickReplyId),
    onSuccess: (_data, params) => invalidateQuickReplies(queryClient, params.sessionId),
  });
}

// ── Flow Queries ──────────────────────────────────────────────────────

export function useFlowsQuery(sessionId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.flows(sessionId),
    queryFn: () => flowApi.list(sessionId),
    enabled: enabled && !!sessionId,
    staleTime: 15_000,
  });
}

export function useFlowQuery(flowId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.flow(flowId),
    queryFn: () => flowApi.get(flowId),
    enabled: enabled && !!flowId,
    staleTime: 15_000,
  });
}

function invalidateFlows(queryClient: ReturnType<typeof useQueryClient>, sessionId?: string) {
  if (sessionId) void queryClient.invalidateQueries({ queryKey: queryKeys.flows(sessionId) });
  void queryClient.invalidateQueries({ queryKey: ['flows'] });
}

export function useCreateFlowMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: FlowCreatePayload) => flowApi.create(data),
    onSuccess: (_data, params) => invalidateFlows(queryClient, params.sessionId),
  });
}

export function useUpdateFlowMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; sessionId?: string; data: FlowUpdatePayload }) =>
      flowApi.update(params.id, params.data),
    onSuccess: (flow, params) => {
      // Seed the detail cache with the server's normalized definition (trimmed strings,
      // normalized phones) so the editor reopens exactly what was stored.
      queryClient.setQueryData(queryKeys.flow(params.id), flow);
      invalidateFlows(queryClient, params.sessionId ?? flow.sessionId);
    },
  });
}

export function useDeleteFlowMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; sessionId?: string }) => flowApi.delete(params.id),
    onSuccess: (_data, params) => invalidateFlows(queryClient, params.sessionId),
  });
}

export function useSimulateFlowMutation() {
  return useMutation({
    mutationFn: (params: { id: string; data: SimulateFlowPayload }) => flowApi.simulate(params.id, params.data),
  });
}

// ── AI Queries ────────────────────────────────────────────────────────

export function useAiConfigQuery() {
  return useQuery({
    queryKey: queryKeys.aiConfig,
    queryFn: aiApi.getConfig,
    staleTime: 15_000,
  });
}

export function useUpdateAiConfigMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: AiConfigPayload) => aiApi.updateConfig(data),
    onSuccess: config => {
      queryClient.setQueryData(queryKeys.aiConfig, config);
    },
  });
}

export function useAiPresetsQuery() {
  return useQuery({
    queryKey: queryKeys.aiPresets,
    queryFn: aiApi.listPresets,
    staleTime: 60_000,
  });
}

export function useAiTestMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { question: string; history?: AiTestHistoryItem[] }) => aiApi.test(data),
    // A test run writes a usage log row (isTest) — refresh the log table.
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['ai', 'logs'] });
    },
  });
}

export function useAiKnowledgeQuery() {
  return useQuery({
    queryKey: queryKeys.aiKnowledge,
    queryFn: aiApi.listKnowledge,
    staleTime: 15_000,
  });
}

function invalidateAiKnowledge(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.aiKnowledge });
}

export function useCreateKnowledgeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: KnowledgeEntryPayload) => aiApi.createKnowledge(data),
    onSuccess: () => invalidateAiKnowledge(queryClient),
  });
}

export function useUpdateKnowledgeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (params: { id: string; data: KnowledgeEntryUpdate }) => aiApi.updateKnowledge(params.id, params.data),
    onSuccess: () => invalidateAiKnowledge(queryClient),
  });
}

export function useDeleteKnowledgeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => aiApi.deleteKnowledge(id),
    onSuccess: () => invalidateAiKnowledge(queryClient),
  });
}

export function useImportKnowledgeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: KnowledgeEntryPayload) => aiApi.importKnowledge(data),
    onSuccess: () => invalidateAiKnowledge(queryClient),
  });
}

export function useSearchKnowledgeMutation() {
  return useMutation({
    mutationFn: (data: { query: string; topK?: number }) => aiApi.searchKnowledge(data),
  });
}

export function useAiLogsQuery(page: number, limit: number) {
  return useQuery({
    queryKey: queryKeys.aiLogs(page, limit),
    queryFn: () => aiApi.listLogs({ limit, offset: page * limit }),
    staleTime: 15_000,
  });
}

// ── Onboarding Queries ────────────────────────────────────────────────

export function useOnboardingQuery() {
  return useQuery({
    queryKey: queryKeys.onboarding,
    queryFn: onboardingApi.getProgress,
    staleTime: 15_000,
    retry: false,
  });
}

export function useUpdateOnboardingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: OnboardingUpdate) => onboardingApi.updateProgress(data),
    onSuccess: progress => {
      // Seed the cache with the server's effective view (live-derived states included).
      queryClient.setQueryData(queryKeys.onboarding, progress);
    },
  });
}
