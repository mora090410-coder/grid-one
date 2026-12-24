import {
  normalizeOpenSquareCells,
  OpenSquaresValidationError,
} from '../../../_lib/openSquares';
import { adminClient, isUuid, jsonResponse, maskedError, readJsonObject, requireUser, type PagesFunction } from '../../../_lib/http';

const ASSIGN_FAILED = 'The open squares could not be assigned. Please try again.';

export const onRequestPost: PagesFunction = async ({ request, env, params }) => {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    return jsonResponse({ error: 'Late square assignment is not configured.' }, 503);
  }

  const contestId = String(params.id || '');
  if (!isUuid(contestId)) {
    return jsonResponse({ error: 'Invalid board ID.' }, 400);
  }

  const user = await requireUser(request, env, { missing: 'Sign in before assigning squares.', expired: 'Your session has expired.' });
  if (user instanceof Response) return user;

  const body = await readJsonObject(request, 64 * 1024);
  if (body instanceof Response) return body;
  if (!Number.isInteger(body.revision) || Number(body.revision) < 1) {
    return jsonResponse({ error: 'A current board revision is required.' }, 409);
  }

  let normalizedNames: string[][];
  try {
    normalizedNames = normalizeOpenSquareCells(body.squares);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid square assignments.';
    return jsonResponse({ error: message }, error instanceof OpenSquaresValidationError ? 400 : 500);
  }

  const admin = adminClient(env);
  const { data: contest, error: contestError } = await admin
    .from('contests')
    .select('id, revision')
    .eq('id', contestId)
    .eq('owner_id', user.id)
    .maybeSingle();
  if (contestError) return maskedError('Open-square contest lookup failed', contestError, ASSIGN_FAILED);
  if (!contest) return jsonResponse({ error: 'Board not found.' }, 404);
  if (contest.revision !== body.revision) {
    return jsonResponse({
      error: 'This board changed in another session. Reload before assigning more squares.',
      code: 'REVISION_CONFLICT',
      currentRevision: contest.revision,
    }, 409);
  }

  const { data, error } = await admin.rpc('gridone_fill_open_squares', {
    p_contest_id: contestId,
    p_owner_id: user.id,
    p_expected_revision: body.revision,
    p_normalized_names: normalizedNames,
  });
  if (error) {
    const message = error.message || 'The open squares could not be assigned.';
    if (/frozen at kickoff|kickoff is unavailable/i.test(message)) {
      return jsonResponse({ error: message, code: 'KICKOFF_FROZEN' }, 409);
    }
    if (/occupied squares|open-square published board|assign at least one/i.test(message)) {
      return jsonResponse({ error: message, code: 'BOARD_LOCKED' }, 409);
    }
    if (/100 squares|purchaser name/i.test(message)) {
      return jsonResponse({ error: message }, 400);
    }
    return maskedError('Open-square assignment failed', error, ASSIGN_FAILED);
  }

  const updated = Array.isArray(data) ? data[0] : data;
  if (!updated) {
    return jsonResponse({
      error: 'This board changed in another session. Reload before assigning more squares.',
      code: 'REVISION_CONFLICT',
      currentRevision: contest.revision,
    }, 409);
  }

  return jsonResponse({
    success: true,
    revision: updated.next_revision,
    updatedAt: updated.contest_updated_at,
    filledCount: Number(updated.filled_count),
  });
};
