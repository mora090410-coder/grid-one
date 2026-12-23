import { adminClient, isUuid, jsonResponse, maskedError, readJsonObject, requireUser, type PagesFunction } from '../../../_lib/http';

const SHARE_FAILED = 'The board could not be shared. Please try again.';

export const onRequestPost: PagesFunction = async ({ request, env, params }) => {
  try {
    if (!env.SUPABASE_SERVICE_ROLE_KEY) return jsonResponse({ error: 'Board sharing is not configured.' }, 503);
    const user = await requireUser(request, env, { missing: 'Sign in before sharing.', expired: 'Your session has expired.' });
    if (user instanceof Response) return user;
    if (!user.email || !user.email_confirmed_at) {
      return jsonResponse({ error: 'Verify your email before sharing your board.' }, 403);
    }
    const body = await readJsonObject(request, 4096);
    if (body instanceof Response) return body;
    if (!Number.isInteger(body?.revision) || Number(body.revision) < 1) {
      return jsonResponse({ error: 'A current board revision is required.' }, 409);
    }
    const id = String(params.id || '');
    if (!isUuid(id)) {
      return jsonResponse({ error: 'Invalid board ID.' }, 400);
    }
    const { data, error } = await adminClient(env).rpc('gridone_share_free_board', {
      p_contest_id: id,
      p_owner_id: user.id,
      p_expected_revision: body.revision,
    });
    if (error) {
      const message = error.message || 'The board could not be shared.';
      const validationError = /^(Only a board|Link a scheduled|The board must|Legacy dynamic|Every square|Public allocation)/i.test(message);
      if (validationError) return jsonResponse({ error: message }, 409);
      return maskedError('Share RPC failed', error, SHARE_FAILED);
    }
    const shared = Array.isArray(data) ? data[0] : data;
    if (!shared) return jsonResponse({
      error: 'This board changed before sharing. Reload and try again.', code: 'REVISION_CONFLICT',
    }, 409);
    return jsonResponse({
      shared: true,
      sharedAt: shared.shared_at,
      shareCode: shared.share_code,
      viewerUrl: `/b/${shared.share_code}`,
      revision: shared.next_revision,
    });
  } catch (error) {
    return maskedError('Share failed', error, SHARE_FAILED);
  }
};
