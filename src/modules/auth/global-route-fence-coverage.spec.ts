// Structural guard for the global-route authorization class of bug.
//
// The ApiKeyGuard resolves the scoped sessionId from ROUTE PARAMS only (api-key.guard.ts), and
// auth.service.ts short-circuits its allowedSessions check when no session id is present. So a route
// with NO session dimension admits a session-restricted key by default — the model is fail-open.
// The fence for those routes is @RequireUnscopedKey (auth.decorators.ts).
//
// This test fails when a controller handler is deployment-global (no :sessionId route param, not on
// a @SessionScoped controller) and carries neither @RequireUnscopedKey, @Public, nor an entry in
// ALLOWLIST below — so a future endpoint cannot silently re-introduce the gap.
import { readdirSync, readFileSync } from 'fs';
import { basename, join, sep } from 'path';

/**
 * Handlers that are deliberately global AND deliberately reachable by a session-restricted key,
 * because they enforce the key's scope themselves in the handler or the service beneath it.
 * Key format: `<controller file basename> :: <handler name>`. Every entry needs a reason.
 */
const ALLOWLIST = new Map<string, string>([
  ['audit.controller.ts :: findAll', 'scope-filters rows via resolveSessionScope'],
  ['audit.controller.ts :: findAllApiCallLogs', 'scope-filters rows via resolveSessionScope'],
  [
    'session.controller.ts :: create',
    'auto-grants the NEW session id to the CALLER OWN allowlist in the handler, so the creator only reaches the session it just made',
  ],
  ['webhooks-list.controller.ts :: findAll', 'scope-filters rows via the calling key'],
  ['webhooks-list.controller.ts :: deliveryFailures', 'scope-filters rows via the calling key'],
  ['search.controller.ts :: search', 'scope-filters results via the calling key'],
  ['session.controller.ts :: findAll', 'scope-filters sessions to the key allowlist'],
  ['session.controller.ts :: getStats', 'scope-filters the aggregate to apiKey.allowedSessions in the service'],
  // Integration instances live under :pluginId/:instanceId (not a session param), so the guard's
  // route-param fence cannot reach them. Every handler below re-scopes itself against the calling
  // key: reads resolve via sessionScopeVisible (out-of-scope ⇒ 404), writes via assertScopeWritable.
  ['integration-instance.controller.ts :: list', 'filters rows with sessionScopeVisible'],
  ['integration-instance.controller.ts :: getOne', 'resolveVisible() ⇒ 404 outside the key scope'],
  ['integration-instance.controller.ts :: create', 'assertScopeWritable(apiKey, sessionScope) before persisting'],
  ['integration-instance.controller.ts :: regenerate', 'resolveVisible() ⇒ 404 outside the key scope'],
  ['integration-instance.controller.ts :: patch', 'resolveVisible() + assertScopeWritable before any write'],
  ['integration-instance.controller.ts :: remove', 'resolveVisible() ⇒ 404 outside the key scope'],
  ['redrive.controller.ts :: redriveInstance', 'fails closed for scoped keys: missing/out-of-scope instance ⇒ 404'],
  // Billing reads/orders are deliberately reachable by session-restricted keys (a scoped operator
  // manages its own sessions' invoices), so each handler re-scopes itself against the calling key:
  // the list scope-filters via resolveSessionScope, single-invoice reads resolve via
  // findInvoiceVisible (out-of-scope ⇒ 404), and order creation enforces sessionScopeVisible on
  // the body sessionId while rejecting account orders from scoped keys outright.
  ['billing.controller.ts :: listInvoices', 'scope-filters invoices via resolveSessionScope'],
  ['billing.controller.ts :: findInvoice', 'findInvoiceVisible ⇒ 404 outside the key scope'],
  ['billing.controller.ts :: downloadInvoice', 'findInvoiceVisible ⇒ 404 outside the key scope'],
  [
    'billing.controller.ts :: createBillingOrder',
    'sessionScopeVisible on the body sessionId; account orders reject scoped keys',
  ],
  // Self-validation only: the route returns {valid, role} for the calling key and reads/writes no
  // resource, so a session-restricted key validating itself is harmless (it cannot broaden scope).
  ['auth-validate.controller.ts :: validate', 'self-validation of the calling key; no resource access'],
  // Self-service identity routes on the JWT caller's OWN user row: requireUserContext() rejects raw
  // API keys outright, and no session-scoped resource is touched — a restricted operator reading or
  // re-securing their own account cannot broaden anyone's scope.
  ['user.controller.ts :: getMe', 'profile of the calling JWT user only; raw keys rejected'],
  ['user.controller.ts :: changeOwnPassword', 'mutates the calling JWT user only, after current-password proof'],
  ['user.controller.ts :: logoutAll', 'revokes tokens of the calling JWT user only'],
  // Fonnte-style Send account resources (phonebook, poll templates, recurring schedules, unified
  // send) have no :sessionId route param, so each handler re-scopes itself against the calling
  // key: phonebook/poll/recurring rows are owner-scoped (every query filters by the key's
  // ownerId, admin unscoped, misses ⇒ 404) and touch no session-scoped resource; unified send
  // enforces allowedSessions on every body sessionId before creating anything; recurring
  // creation validates the payload against the creator's scope (the scheduler later runs it as
  // the owner), and run-now executes with the caller's actor.
  ['phonebook.controller.ts :: listGroups', 'owner-scoped rows only; no session resource touched'],
  ['phonebook.controller.ts :: createGroup', 'writes a row owned by the calling key only'],
  ['phonebook.controller.ts :: updateGroup', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['phonebook.controller.ts :: deleteGroup', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['phonebook.controller.ts :: listContacts', 'owner-scoped rows only; no session resource touched'],
  ['phonebook.controller.ts :: createContacts', 'writes rows owned by the calling key only'],
  ['phonebook.controller.ts :: updateContact', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['phonebook.controller.ts :: deleteContact', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['phonebook.controller.ts :: importContacts', 'writes rows owned by the calling key only'],
  [
    'phonebook.controller.ts :: importFromWhatsApp',
    'enforces allowedSessions on the body sessionId (403 outside scope) before reading contacts; writes rows owned by the calling key only',
  ],
  ['phonebook.controller.ts :: exportContacts', 'owner-scoped rows only; no session resource touched'],
  ['phonebook.controller.ts :: importTemplate', 'static CSV template; no resource access'],
  ['poll-template.controller.ts :: list', 'owner-scoped rows only; no session resource touched'],
  ['poll-template.controller.ts :: create', 'writes a row owned by the calling key only'],
  ['poll-template.controller.ts :: findOne', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['poll-template.controller.ts :: update', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['poll-template.controller.ts :: delete', 'owner-scoped lookup ⇒ 404 outside the owner'],
  // Rotator pools are the same owner-scoped account resource class as the phonebook.
  ['rotator.controller.ts :: list', 'owner-scoped rows only; no session resource touched'],
  ['rotator.controller.ts :: create', 'writes a row owned by the calling key only'],
  ['rotator.controller.ts :: findOne', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['rotator.controller.ts :: update', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['rotator.controller.ts :: remove', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['recurring.controller.ts :: list', 'owner-scoped rows only; no session resource touched'],
  ['recurring.controller.ts :: create', 'payload validated against the creator session scope before persisting'],
  ['recurring.controller.ts :: findOne', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['recurring.controller.ts :: update', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['recurring.controller.ts :: delete', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['recurring.controller.ts :: runNow', 'executes with the caller actor; unified send enforces the key session scope'],
  [
    'send.controller.ts :: send',
    'enforces allowedSessions on every body sessionId (403 outside scope) before creating batches',
  ],
  ['send.controller.ts :: spreadsheetTemplate', 'static template; no resource access'],
  // Submission forms and follow-ups are owner-scoped account resources bound to a session:
  // every handler re-scopes itself — lookups filter by the key's ownerId AND its session
  // fence (out-of-scope ⇒ 404), creation rejects an out-of-fence sessionId with 403, and
  // follow-up execution sends only to the row's own session/targets.
  ['submission.controller.ts :: list', 'owner-scoped rows, session-fence filtered'],
  ['submission.controller.ts :: create', 'session must exist and sit inside the key session fence (403 outside)'],
  ['submission.controller.ts :: findOne', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['submission.controller.ts :: update', 'owner-scoped + session-fenced lookup ⇒ 404 outside; session moves re-fenced'],
  ['submission.controller.ts :: remove', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['submission.controller.ts :: start', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['submission.controller.ts :: listResponses', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['submission.controller.ts :: exportResponses', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['follow-up.controller.ts :: list', 'owner-scoped rows, session-fence filtered'],
  ['follow-up.controller.ts :: create', 'session must exist and sit inside the key session fence (403 outside)'],
  ['follow-up.controller.ts :: findOne', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['follow-up.controller.ts :: update', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['follow-up.controller.ts :: remove', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  [
    'follow-up.controller.ts :: runNow',
    'owner-scoped + session-fenced lookup ⇒ 404 outside; sends only to the row session',
  ],
  // Flows are the same owner-scoped, session-bound resource class as submission forms:
  // lookups filter by ownerId AND the key session fence (out-of-scope ⇒ 404), creation
  // rejects an out-of-fence sessionId with 403, and simulation runs the caller's own
  // flow in-memory without touching WhatsApp or real conversation state.
  ['flow.controller.ts :: list', 'owner-scoped rows, session-fence filtered'],
  ['flow.controller.ts :: create', 'session must exist and sit inside the key session fence (403 outside)'],
  ['flow.controller.ts :: findOne', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['flow.controller.ts :: update', 'owner-scoped + session-fenced lookup ⇒ 404 outside; session moves re-fenced'],
  ['flow.controller.ts :: remove', 'owner-scoped + session-fenced lookup ⇒ 404 outside'],
  ['flow.controller.ts :: simulate', 'owner-scoped + session-fenced lookup ⇒ 404 outside; dry-run sends nothing'],
  // AI config/knowledge/logs are owner-scoped account resources with no session
  // dimension of their own: every query filters by the key's ownerId (admin unscoped,
  // misses ⇒ 404). The test endpoint runs only the caller's own pipeline (no WhatsApp
  // send, usage log flagged isTest) and presets are static data.
  ['ai.controller.ts :: getConfig', 'returns only the calling key owner config (key never serialized)'],
  ['ai.controller.ts :: upsertConfig', 'writes a config owned by the calling key only'],
  ['ai.controller.ts :: presets', 'static preset list; no resource access'],
  ['ai.controller.ts :: test', 'runs the caller owner pipeline only; no WhatsApp send'],
  ['ai.controller.ts :: listKnowledge', 'owner-scoped rows only; no session resource touched'],
  ['ai.controller.ts :: createKnowledge', 'writes a row owned by the calling key only'],
  ['ai.controller.ts :: importKnowledge', 'writes a row owned by the calling key only'],
  ['ai.controller.ts :: searchKnowledge', 'retrieves over the caller owner entries only'],
  ['ai.controller.ts :: findKnowledge', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['ai.controller.ts :: updateKnowledge', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['ai.controller.ts :: removeKnowledge', 'owner-scoped lookup ⇒ 404 outside the owner'],
  ['ai.controller.ts :: listLogs', 'owner-scoped rows only; no session resource touched'],
  // Onboarding progress is an owner-scoped self-service resource: reads/writes resolve the row by
  // the calling key's ownerId only, the cross-owner read is ADMIN-gated and service-fenced
  // (non-admin ⇒ 403), and the live session signal is counted through the caller's
  // allowedSessions scope — a restricted key can neither see nor mark another owner's progress.
  ['onboarding.controller.ts :: getProgress', 'reads the calling key owner row only; session signal scope-filtered'],
  [
    'ui-settings.controller.ts :: get',
    'read-only dashboard menu visibility (which menus exist); reads no session-scoped resource and writes nothing',
  ],
  ['onboarding.controller.ts :: updateProgress', 'writes the calling key owner row only'],
  ['onboarding.controller.ts :: getProgressForOwner', 'ADMIN-gated; service rejects non-admin cross-owner reads'],
]);

/**
 * Return the names of handlers in `source` that look deployment-global but carry no fence.
 * A handler is considered fenced when it (or its class) has @RequireUnscopedKey or @Public, and
 * session-dimensioned when it declares a `:sessionId` route param or the class is @SessionScoped.
 */
export function handlersMissingGlobalFence(source: string): string[] {
  const beforeClass = source.split('export class')[0] ?? '';
  const classIsSessionScoped = /@SessionScoped\(\)/.test(beforeClass);
  const classIsFenced = /@RequireUnscopedKey\(\)/.test(beforeClass);
  const classIsPublic = /@Public\(\)/.test(beforeClass);
  // A :sessionId in the class-level @Controller(...) prefix (e.g. @Controller('sessions/:sessionId/messages'))
  // gives EVERY handler on the controller a session dimension the guard scopes against — the per-session
  // resource controllers (messages, contacts, groups, …) all use this shape, not a per-handler param.
  const classHasSessionDimension = /@Controller\([^)]*:sessionId/.test(beforeClass);
  if (classIsFenced || classIsPublic || classHasSessionDimension) return [];

  const offenders: string[] = [];
  // Capture each handler's decorator block plus its method name. Decorators are the contiguous run of
  // `@...` lines immediately preceding an indented method declaration. Any indentation depth matches —
  // a handler indented by something other than two spaces is still a route the fence decision covers.
  const handlerRe = /((?:^ +@[\s\S]*?)?)^ +(?:async\s+)?([a-zA-Z0-9_]+)\s*\(/gm;
  for (let m = handlerRe.exec(source); m !== null; m = handlerRe.exec(source)) {
    const [, decorators, name] = m;
    if (name === 'constructor') continue;
    // Only HTTP handlers matter; a private helper has no route decorator. @All, @Sse and @Head bind
    // routes too, so a handler using one is still an endpoint the fence decision applies to.
    if (!/@(Get|Post|Put|Patch|Delete|All|Sse|Head)\(/.test(decorators)) continue;
    if (/@Public\(\)/.test(decorators)) continue;
    if (/@RequireUnscopedKey\(\)/.test(decorators)) continue;
    // A :sessionId route param gives the guard something to scope against.
    if (/@(Get|Post|Put|Patch|Delete|All|Sse|Head)\([^)]*:sessionId/.test(decorators)) continue;
    // On a @SessionScoped controller the bare `:id` param is a session id, so it is scoped too.
    if (classIsSessionScoped && /@(Get|Post|Put|Patch|Delete|All|Sse|Head)\([^)]*:id/.test(decorators)) continue;
    offenders.push(name);
  }
  return offenders;
}

function listControllerFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listControllerFiles(full));
    else if (entry.name.endsWith('.controller.ts') && !entry.name.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

describe('deployment-global routes are fenced against session-restricted keys', () => {
  // The checker itself must actually detect the gap — a structural guard that cannot fail proves nothing.
  it('flags a global handler with no fence', () => {
    const vulnerable = `
export class ThingController {
  @Get('everything')
  @RequireRole(ApiKeyRole.ADMIN)
  findAll(): string[] {
    return [];
  }
}
`;
    expect(handlersMissingGlobalFence(vulnerable)).toEqual(['findAll']);
  });

  it('flags an @All handler with no fence', () => {
    const vulnerable = `
export class ThingController {
  @All('everything')
  @RequireRole(ApiKeyRole.ADMIN)
  handleAll(): string[] {
    return [];
  }
}
`;
    expect(handlersMissingGlobalFence(vulnerable)).toEqual(['handleAll']);
  });

  it('flags a handler indented deeper than two spaces', () => {
    const vulnerable = `
export class ThingController {
    @Get('everything')
    @RequireRole(ApiKeyRole.ADMIN)
    findAll(): string[] {
        return [];
    }
}
`;
    expect(handlersMissingGlobalFence(vulnerable)).toEqual(['findAll']);
  });

  it('clears a handler carrying the fence', () => {
    const fixed = `
export class ThingController {
  @Get('everything')
  @RequireRole(ApiKeyRole.ADMIN)
  @RequireUnscopedKey()
  findAll(): string[] {
    return [];
  }
}
`;
    expect(handlersMissingGlobalFence(fixed)).toEqual([]);
  });

  it('clears a handler scoped by a :sessionId route param', () => {
    const scoped = `
export class ThingController {
  @Get('sessions/:sessionId/things')
  findForSession(): string[] {
    return [];
  }
}
`;
    expect(handlersMissingGlobalFence(scoped)).toEqual([]);
  });

  it('clears every handler on a class-level fenced controller', () => {
    const fenced = `
@Controller('infra')
@RequireUnscopedKey()
export class InfraController {
  @Get('everything')
  findAll(): string[] {
    return [];
  }
}
`;
    expect(handlersMissingGlobalFence(fenced)).toEqual([]);
  });

  it('clears a public handler', () => {
    const open = `
export class ThingController {
  @Get('health')
  @Public()
  health(): string {
    return 'ok';
  }
}
`;
    expect(handlersMissingGlobalFence(open)).toEqual([]);
  });

  it('no real controller exposes an unfenced deployment-global route', () => {
    const modulesDir = join(__dirname, '..');
    const offenders: string[] = [];
    for (const file of listControllerFiles(modulesDir)) {
      // Derive the file name through `path`, and normalize separators before matching: `join()`
      // yields backslashes on Windows, so splitting on '/' left the whole path as the "basename",
      // no ALLOWLIST key ever matched, and every allowlisted controller was reported as an offender.
      const fileName = basename(file);
      const posixPath = file.split(sep).join('/');
      for (const handler of handlersMissingGlobalFence(readFileSync(file, 'utf8'))) {
        const key = `${fileName} :: ${handler}`;
        if (ALLOWLIST.has(key)) continue;
        offenders.push(`${posixPath.replace(/.*\/src\//, 'src/')} :: ${handler}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
