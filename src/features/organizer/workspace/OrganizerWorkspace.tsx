import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { projectBoardTemplate, type BoardTemplate } from '../repeat/boardTemplateModel';
import { Base, CapsuleButton, Sheet } from '../../../design/primitives';
import { IslandDialog } from '../../../design/primitives/IslandDialog';
import type {
  BoardData,
  SquareAvailability,
  EntryMeta,
  GameState,
  LiveGameData,
  NotificationDeliveryIssue,
  PayoutDescriptions,
  WinnerResolution,
  PendingMilestone,
} from '../../../../types';
import { evaluateOrganizerLifecycle } from '../lifecycle/organizerLifecycle';
import {
  blockerMessage,
  canEnterDraw as drawGateOpen,
  draftPrimaryAction,
  gameDayPrimaryAction,
  lifecycleCells,
  publishBlocked as publishGateBlocked,
} from '../lifecycle/workspaceGates';
import { hasValidAxes } from '../../../../utils/boardValidation';
import { QUARTER_KEYS, QUARTER_LABELS, type QuarterAxisKey } from '../../../../utils/quarterAxes';
import NumberSetsEditor from './NumberSetsEditor';
import { compressImage } from '../../../../utils/image';
import { parseBoardImage } from '../../../../services/boardImportService';
import { formatKickoff } from '../../../../utils/formatKickoff';
import { renderBoardPng, shareBoardPng, boardImageFilename } from '../../../../utils/boardImage';
import { useWorkspaceDraft } from './useWorkspaceDraft';
import { useSharedBoardRefresh } from './useSharedBoardRefresh';
import { applyScheduledGame } from './applyScheduledGame';
import { saveEntryMeta, saveEntryMetaBatch, savePaymentStatuses, clearEntryMeta } from './entryMetaService';
import { assignable, type Selection } from './selection';
import {
  availabilityNote,
  boardForPeriod,
  buildDrawPreview,
  drawPreviewForPeriod,
  nextOpenAfter,
  openCountOf,
  rangeEntryMeta,
  withAvailability,
  withCommittedDraw,
  withRangeAssigned,
  withSquareName,
  isBlankOpenSquareSave,
  metaForSavedSquare,
  OPEN_SQUARE_NAME_REQUIRED,
  type DrawPreview,
} from './workspaceBoardModel';
import { usePayoutDraft } from './usePayoutDraft';
import { isPublishRevisionConflict, publishBoard, type PublishResult } from './publishBoard';
import { renamePublishedSquare } from './renamePublishedSquare';
import { useGameDayScoring } from '../game-day/useGameDayScoring';
import { publishedOpenSquaresAreAssignable } from '../services/game-day/publishedOpenSquares';
import WorkspaceHeader from './WorkspaceHeader';
import GlassGridBackground from '../../../design/liquid/GlassGridBackground';
import BoardEditor from './BoardEditor';
import RangeAssignBar, { type RangeAssignInput } from './RangeAssignBar';
import SquareSheet from './SquareSheet';
import AvailabilityControl from './AvailabilityControl';
import FamilyAccessCard from './FamilyAccessCard';
import SellerLinksCard from '../sellers/SellerLinksCard';
import ParticipationCard from './ParticipationCard';
import OrganizerIsland from './OrganizerIsland';
import PaymentsPanel from '../payments/PaymentsPanel';
import { buildPaymentModel } from '../payments/paymentModel';
import { buildViewerScoreModel } from '../../viewer/score/viewerScoreModel';
import DrawControl from './DrawControl';
import ReconcileCard from './ReconcileCard';
import PayoutRulesCard from './PayoutRulesCard';
import BoardToolsCard from './BoardToolsCard';
import PreviewSheet from './PreviewSheet';
import PublishSheet from './PublishSheet';
import PublishedSheet from './PublishedSheet';
import SharePanel from './gameday/SharePanel';
import ScoreAuthorityCard from './gameday/ScoreAuthorityCard';
import CorrectionsCard from './gameday/CorrectionsCard';
import DeliveryIssuesCard from './gameday/DeliveryIssuesCard';
import FinalRecordCard from './gameday/FinalRecordCard';

export interface OrganizerWorkspaceProps {
  recoveryKey?: string;
  game: GameState;
  board: BoardData;
  activePoolId: string | null;
  liveData: LiveGameData | null;
  winnerHistory: WinnerResolution[];
  pendingMilestones?: PendingMilestone[];
  notificationDeliveryIssues: NotificationDeliveryIssue[];
  onApply: (game: GameState, board: BoardData) => void;
  onPublish: (currentData: { game: GameState; board: BoardData }, options?: { keepalive?: boolean }) => Promise<string | void>;
  onSavePayoutDescriptions: (descriptions: PayoutDescriptions) => Promise<PayoutDescriptions>;
  onAssignOpenSquares: (squares: string[][]) => Promise<void>;
  /** `background` asks for a quiet refresh that must not lock or re-render the editor as loading. */
  onReload?: (options?: { background?: boolean }) => Promise<void> | void;
  onOpenViewer?: () => void;
  onRunAnotherBoard?: (template: BoardTemplate) => void;
  onLogout: () => void;
  isActivated: boolean;
  isPublished: boolean;
  isShared?: boolean;
  onShareBoard?: () => Promise<void>;
  shareCode: string | null;
  renderPreview?: () => React.ReactNode;
  /** Server revision from usePoolData; drives the autosave conflict check. */
  revision: number;
  entryMeta: Record<number, EntryMeta>;
  onEntryMetaChange: (meta: EntryMeta) => void;
  billing?: { tier: string; used: number; allowance: number } | null;
  onCheckout?: (tier: 'gameday' | 'org', organizationName?: string) => Promise<void>;
}

type PublishedBoard = Extract<PublishResult, { published: true }>;

const PUBLISH_BLOCKED = 'Publish blocked. Reload or save the latest clean draft before publishing.';
const PUBLISHED_IMMUTABLE = 'Published assignments cannot be changed. Select OPEN squares only.';
const LATE_FILL_CLOSED = 'Open squares can only be filled before kickoff.';
const LATE_FILL_FAILED = 'The OPEN squares could not be assigned. Reload and try again.';
const RENAME_FAILED = 'The name could not be changed. The board still shows the previous name.';
const UNTITLED_WORKSPACE = 'Untitled board workspace';
const SQUARE_META_FAILED = 'Square details were not saved. The name is on the board; try saving the details again.';
const RANGE_ASSIGN_FAILED = 'Could not assign those squares. Nothing changed.';
const RANGE_META_FAILED = 'Squares assigned. Payment notes were not saved.';
const CLEAR_META_FAILED = 'The private notes were not cleared. Try again.';

/**
 * The organizer workspace. Before publishing it composes the status island,
 * the board editor, and the publish sheets over `useWorkspaceDraft`'s
 * autosaving draft. After publishing the same shell hosts the game-day side:
 * the public link, score authority, corrections, and the locked final record.
 */
export default function OrganizerWorkspace({
  recoveryKey,
  game: gameProp,
  board: boardProp,
  activePoolId,
  liveData,
  winnerHistory,
  pendingMilestones = [],
  notificationDeliveryIssues,
  revision,
  entryMeta,
  onEntryMetaChange,
  onApply,
  onPublish,
  onSavePayoutDescriptions,
  onAssignOpenSquares,
  onReload,
  onOpenViewer,
  onRunAnotherBoard,
  onLogout,
  isActivated,
  isPublished,
  isShared = false,
  onShareBoard,
  shareCode,
  renderPreview,
}: OrganizerWorkspaceProps) {
  const { game, board, setGame, setBoard, saveState, flush, retry, saveExternalGame, reloadLatest, recoveryUnavailable } = useWorkspaceDraft({
    recoveryKey,
    game: gameProp,
    board: boardProp,
    revision,
    isPublished,
    onSave: (data, options) => options ? onPublish(data, options) : onPublish(data),
    onApply,
    onReload,
  });

  const [familyBusy, setFamilyBusy] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [sharePending, setSharePending] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [panel, setPanel] = useState<'settings' | 'sellers' | 'payouts' | 'rules' | 'tools' | 'numbers' | 'score' | 'results' | 'share' | 'delivery' | null>(null);
  const [drawRequested, setDrawRequested] = useState(false);
  const [drawPreview, setDrawPreview] = useState<DrawPreview | null>(null);
  const [numberPeriod, setNumberPeriod] = useState<QuarterAxisKey>('Q1');
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [availabilityMode, setAvailabilityMode] = useState(false);
  const [selection, setSelection] = useState<Selection>(() => new Set<number>());
  const [rangeBusy, setRangeBusy] = useState(false);
  const [privateWritesPending, setPrivateWritesPending] = useState(0);
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [paymentIssue, setPaymentIssue] = useState<string | null>(null);
  const paymentWriteRef = useRef(false);
  const [organizerTask, setOrganizerTask] = useState<'board' | 'payments'>('board');
  const [locatedSquare, setLocatedSquare] = useState<{ index: number } | null>(null);
  useEffect(() => {
    if (!locatedSquare || paymentsOpen) return;
    const frame = requestAnimationFrame(() => {
      const cell = document.querySelector<HTMLButtonElement>(`#workspace-board [data-cell-index="${locatedSquare.index}"]`);
      cell?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      cell?.focus({ preventScroll: true });
      setLocatedSquare(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [locatedSquare, paymentsOpen]);
  const [privateNotesUncertain, setPrivateNotesUncertain] = useState(false);
  const withPrivateWrite = async (write: () => Promise<void>) => {
    setPrivateWritesPending(count => count + 1);
    try { await write(); }
    catch (error) { setPrivateNotesUncertain(true); throw error; }
    finally { setPrivateWritesPending(count => count - 1); }
  };
  const reloadFamilyState = async () => {
    await reloadLatest();
    setPrivateNotesUncertain(false);
  };
  // Bumped once a range apply settles so BoardEditor can take focus back even
  // when the apply failed and the selection is still standing.
  const [rangeFocusSignal, setRangeFocusSignal] = useState(0);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishPending, setPublishPending] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);
  // The server refused to lock names the organizer has not seen. Only a
  // reload clears it; publishing again would hit the same conflict.
  const [publishConflict, setPublishConflict] = useState(false);
  const [published, setPublished] = useState<PublishedBoard | null>(null);
  const [publishedOpen, setPublishedOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  // Late fill closes at kickoff, so the gate has to re-evaluate while the
  // organizer sits on the page rather than only on the next render.
  const [clockNow, setClockNow] = useState(() => Date.now());
  // Failures get their own live region so a blocker note never hides them and
  // a stale failure never outlives the next successful action.
  const [alert, setAlert] = useState<string | null>(null);

  const payouts = usePayoutDraft({
    activePoolId,
    saved: game.payoutDescriptions,
    saveExternalGame,
    onSavePayoutDescriptions,
    onNote: setNote,
    onAlert: setAlert,
  });
  const gameDay = useGameDayScoring({
    activePoolId,
    game,
    setGame,
    liveData,
    winnerHistory,
    onReload,
    onNote: setNote,
    onAlert: setAlert,
  });

  useEffect(() => {
    if (!isPublished) return;
    const interval = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, [isPublished]);

  const openCount = openCountOf(board);
  const assignedCount = 100 - openCount;
  const paymentModel = useMemo(() => buildPaymentModel(board, entryMeta), [board, entryMeta]);
  const { paid: paidCount, unpaid: unpaidCount, unknown: unknownCount } = paymentModel.totals;
  const axesCommitted = hasValidAxes(board);
  const conflicted = saveState.status === 'conflicted';

  const model = useMemo(() => evaluateOrganizerLifecycle({
    board: {
      id: activePoolId || '',
      ownerId: activePoolId ? 'server-owner-known' : '',
      title: game.title,
      scheduledGame: game.gameExternalId && game.kickoffAt ? { id: game.gameExternalId, kickoffAt: game.kickoffAt } : null,
      cells: lifecycleCells(board, entryMeta),
      topAxis: board.topAxis,
      sideAxis: board.leftAxis,
      isDynamic: board.isDynamic,
      topAxisByQuarter: board.topAxisByQuarter,
      leftAxisByQuarter: board.leftAxisByQuarter,
      // Report the honest state; the draw gate below is what excuses it,
      // because DrawControl asks the question inline right before the draw.
      openSquaresAcknowledged: board.allowOpenSquares === true || openCount === 0,
      publishedAt: isPublished ? 'server-published' : null,
    },
    save: saveState,
  }), [activePoolId, board, entryMeta, game, isPublished, saveState]);

  // Stable between renders so the 100-square editor only redraws when the board
  // or the period on screen actually changes, not on every keystroke elsewhere.
  const editorBoard = useMemo(() => boardForPeriod(board, numberPeriod), [board, numberPeriod]);
  const editorDrawPreview = useMemo(() => drawPreviewForPeriod(drawPreview, numberPeriod), [drawPreview, numberPeriod]);

  const viewerPath = published ? published.viewerUrl : shareCode ? `/b/${shareCode}` : null;
  const shareUrl = viewerPath ? `${window.location.origin}${viewerPath}` : '';

  const canAssignOpenSquares = publishedOpenSquaresAreAssignable({
    isPublished,
    openSquareCount: openCount,
    kickoffAt: game.kickoffAt,
    now: clockNow,
  }) && !conflicted;
  const finalRecord = isPublished && liveData?.state === 'post';

  const canEnterDraw = drawGateOpen(model, conflicted);
  const publishBlocked = publishGateBlocked(model);

  const startPreview = useCallback(() => {
    setDrawPreview(buildDrawPreview(board.isDynamic === true));
  }, [board.isDynamic]);

  const requestDraw = () => {
    setDrawRequested(true);
    setNote(null);
    setAlert(null);
    if (openCount > 0 && board.allowOpenSquares !== true) return;
    startPreview();
  };

  const acknowledgeOpenSquares = () => {
    setBoard((current) => ({ ...current, allowOpenSquares: true }));
    startPreview();
  };

  // A square blanked after the draw reopens the open-square question. The
  // organizer answers it in place: no new digits are staged, only the
  // acknowledgement the publish gate is waiting on.
  const acknowledgeOpenSquaresOnly = () => {
    setBoard((current) => ({ ...current, allowOpenSquares: true }));
  };

  const cancelDraw = () => {
    setDrawPreview(null);
    setDrawRequested(false);
  };

  const commitDraw = async () => {
    if (!drawPreview) return;
    const staged = drawPreview;
    setBoard((current) => withCommittedDraw(current, staged, openCount));
    setDrawPreview(null);
    setDrawRequested(false);
    await openPreview();
  };

  // A replacement draw runs the same gate, so a board that still has open
  // squares gets the acknowledgement question instead of a silent redraw.
  const replaceDraw = requestDraw;

  const saveSquare = async (index: number, name: string, meta: EntryMeta, advance: boolean, allocationLabel?: string | null, availability?: SquareAvailability) => {
    const trimmed = name.trim();
    if (trimmed.length > 80) { setAlert('Names must be 80 characters or fewer.'); return; }
    // A blank name on an open square changes nothing. Skip the board write and
    // the payment row that would otherwise mark an empty square Paid.
    if (isBlankOpenSquareSave(board.squares[index]?.[0], trimmed)) {
      setAlert(OPEN_SQUARE_NAME_REQUIRED);
      return;
    }
    const savedMeta = metaForSavedSquare(board.squares[index]?.[0], trimmed, meta);
    let nextSquares: string[][] = board.squares;
    setBoard((current) => {
      const next = withSquareName(current, index, trimmed, allocationLabel, availability);
      nextSquares = next.squares;
      return next;
    });
    setSelectedSquare(advance ? nextOpenAfter(nextSquares, index) : null);

    if (!activePoolId) return;
    try {
      await withPrivateWrite(() => saveEntryMeta(activePoolId, savedMeta));
      onEntryMetaChange(savedMeta);
      setNote(null);
      setAlert(null);
    } catch {
      setAlert(SQUARE_META_FAILED);
    }
  };

  // Leaving select mode drops the selection: a stale set of squares would be
  // applied to the wrong board state next time the mode is entered.
  const toggleSelectMode = useCallback(() => {
    setRangeFocusSignal(current => current + 1);
    setAvailabilityMode(false);
    setSelectMode((current) => {
      if (current) setSelection(new Set<number>());
      return !current;
    });
  }, []);
  const selectSquare = useCallback((index: number) => { setOrganizerTask('board'); setSelectedSquare(index); }, []);
  const offerAvailability = useCallback(() => {
    setAvailabilityMode(true);
    setSelectMode(true);
    setSelection(new Set());
    setOrganizerTask('board');
    setRangeFocusSignal(current => current + 1);
  }, []);

  const clearSelection = () => setSelection(new Set<number>());
  const enableSharing = async () => {
    if (!onShareBoard || sharePending || saveState.status !== 'clean') return;
    if (!await payouts.saveIfPending()) return;
    setSharePending(true);
    setShareError(null);
    try {
      const saved = await flush();
      if (saved.status !== 'clean') throw new Error('Save your latest changes before sharing. Use Retry or Reload latest board above.');
      await onShareBoard();
      setShareOpen(false);
      setNote('Your board is shared. Keep assigning squares here. Everyone sees updates at the same link.');
    } catch (error) {
      setShareError(error instanceof Error ? error.message : 'Sharing failed. Try again.');
    } finally { setSharePending(false); }
  };

  // How many selected squares an apply would overwrite. The bar warns first.
  const selectedNamedCount = useMemo(() => {
    let count = 0;
    selection.forEach((index) => {
      if ((board.squares[index]?.length ?? 0) > 0) count += 1;
    });
    return count;
  }, [selection, board.squares]);

  /**
   * One name, one seller, and one payment state across every selected square.
   * The payment state is always written -- `unknown` is the honest "not asked
   * yet" record, not an absence.
   */
  const applyRange = async (input: RangeAssignInput) => {
    const indices = [...selection].sort((a, b) => a - b);
    if (!indices.length) return;
    const { ok, blocked } = assignable(indices, board.squares, isPublished);
    if (isPublished && blocked.length) {
      setAlert(PUBLISHED_IMMUTABLE);
      return;
    }
    if (!ok.length) return;

    const name = input.name.trim();
    if (!name || name.length > 80) { setAlert('Enter a name of 1–80 characters.'); return; }
    const previousSquares = board.squares;
    const { squares: nextSquares, allocationLabels: nextAllocations } = withRangeAssigned(board, ok, name);
    const metas = rangeEntryMeta(ok, entryMeta, input);

    const replaced = ok.filter((index) => (previousSquares[index]?.length ?? 0) > 0).length;
    const successNote = replaced === 0
      ? `Assigned ${ok.length} squares to ${name}.`
      : `Assigned ${ok.length} squares to ${name}. Replaced ${replaced} existing names.`;

    setRangeBusy(true);
    setAlert(null);
    try {
      if (isPublished) {
        // onAssignOpenSquares reloads the board itself; a second reload here
        // would only turn a reload failure into "Nothing changed."
        await onAssignOpenSquares(nextSquares);
        if (activePoolId) {
          try {
            await withPrivateWrite(() => saveEntryMetaBatch(activePoolId, metas));
            metas.forEach((meta) => onEntryMetaChange(meta));
          } catch {
            // The names are live on the published board: rolling back is not
            // an option, so say exactly what did and did not save.
            clearSelection();
            setAlert(RANGE_META_FAILED);
            return;
          }
        }
      } else {
        setBoard((current) => ({ ...current, squares: nextSquares, allocationLabels: nextAllocations }));
        if (activePoolId) {
          await withPrivateWrite(() => saveEntryMetaBatch(activePoolId, metas));
          metas.forEach((meta) => onEntryMetaChange(meta));
        }
      }
      clearSelection();
      setSelectMode(false);
      setNote(successNote);
    } catch {
      // Names may already be autosaved, and another square may have changed
      // while the private-note request was pending. Never roll back the board.
      setAlert(isPublished ? RANGE_ASSIGN_FAILED : RANGE_META_FAILED);
    } finally {
      setRangeBusy(false);
      setRangeFocusSignal((current) => current + 1);
    }
  };

  const clearNames = async () => {
    setBoard((current) => ({ ...current, squares: current.squares.map(() => []) }));
    if (!activePoolId) return;
    try {
      await withPrivateWrite(() => clearEntryMeta(activePoolId));
      setAlert(null);
    } catch {
      setAlert(CLEAR_META_FAILED);
    }
  };

  const importPhoto = async (file: File) => {
    setImporting(true);
    setNote(null);
    setAlert(null);
    try {
      const raw = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (event) => resolve(event.target?.result as string);
        reader.onerror = () => reject(new Error('The photo could not be read.'));
        reader.readAsDataURL(file);
      });
      const compressed = await compressImage(raw);
      const scanned = await parseBoardImage(compressed);
      setBoard((current) => ({ ...current, ...scanned }));
      setNote('Photo values preserved. Review names, team orientation and every number set before finalizing. No numbers were redrawn.');
      setPanel(null);
    } catch (error: any) {
      setAlert(error?.message || 'The photo could not be read.');
    } finally {
      setImporting(false);
    }
  };

  const exportBoard = async (mode: 'owners' | 'sellers') => {
    setExporting(true);
    setNote(null);
    setAlert(null);
    try {
      const sellersByIndex: Record<number, string | null | undefined> = {};
      Object.entries(entryMeta).forEach(([index, meta]) => {
        sellersByIndex[Number(index)] = meta?.seller_label;
      });
      const blob = await renderBoardPng({
        board,
        game,
        quarter: numberPeriod,
        sellersByIndex,
        mode,
        shareUrl: published ? shareUrl : undefined,
      });
      const outcome = await shareBoardPng(
        blob,
        boardImageFilename(game, mode),
        [game.title || 'Squares board', formatKickoff(game)].filter(Boolean).join(' — '),
      );
      if (outcome === 'downloaded') setNote('Board image saved to your downloads.');
    } catch (error: any) {
      setAlert(error?.message || 'The board image could not be created.');
    } finally {
      setExporting(false);
    }
  };

  const openPreview = async () => {
    if (!await payouts.saveIfPending()) return;
    setPublishError(null);
    setPublishConflict(false);
    setAlert(null);
    await flush();
    setPreviewOpen(true);
  };

  const publish = async () => {
    if (!activePoolId) return;
    if (!await payouts.saveIfPending()) return;
    setPublishError(null);
    setPublishPending(true);
    try {
      // Gate on the state the flush actually left behind, not the one this
      // render captured before the save ran.
      const flushed = await flush();
      if (flushed.status !== 'clean') {
        setPublishError(PUBLISH_BLOCKED);
        return;
      }
      const result = await publishBoard(activePoolId, {
        allowOpenSquares: board.allowOpenSquares === true && openCount > 0,
        revision: flushed.revision,
      });
      if (!result.published) throw new Error('Publication is temporarily unavailable. Try again.');
      setPublished(result);
      setPublishOpen(false);
      setPublishedOpen(true);
      setAlert(null);
      // The reload is deferred: it flips this board to published and swaps the
      // surface underneath, which would tear the success sheet off the screen.
    } catch (error: any) {
      const message = error?.message || 'The board could not be published.';
      if (isPublishRevisionConflict(error)) setPublishConflict(true);
      setPublishError(message);
      setAlert(message);
    } finally {
      setPublishPending(false);
    }
  };

  const reloadAfterPublishConflict = async () => {
    setPublishOpen(false);
    try {
      await reloadLatest();
      setPublishConflict(false);
      setPublishError(null);
      setAlert(null);
    } catch {
      setAlert('The board could not be reloaded. Try again.');
    }
  };

  const copyShareLink = async () => {
    setPublishedOpen(true);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // The published sheet shows the link and its own copy control.
    }
  };


  /**
   * Published boards take one of two routes out of the square sheet: a late
   * fill on an OPEN cell through the dedicated callback, or an audited rename
   * on an assigned cell. Clearing or overwriting an assignment any other way
   * is refused — the published board is the record families are reading.
   */
  /** Resolves true only when the name actually landed on the board. */
  const lateFillOpenSquare = async (index: number, name: string): Promise<boolean> => {
    const squares = [...board.squares];
    // Never let a late fill touch an occupied cell, whatever route got here.
    if (squares[index]?.length) {
      setAlert(PUBLISHED_IMMUTABLE);
      return false;
    }
    if (!canAssignOpenSquares) {
      setAlert(LATE_FILL_CLOSED);
      return false;
    }
    squares[index] = [name];
    try {
      // Same as the range apply: the callback already reloads.
      await onAssignOpenSquares(squares);
      setAlert(null);
      setNote(`Square ${index + 1} assigned before kickoff.`);
      return true;
    } catch (error: any) {
      setAlert(error?.message || LATE_FILL_FAILED);
      return false;
    }
  };

  /** Resolves true only when the audited rename was accepted. */
  const renameSquare = async (index: number, previous: string, next: string): Promise<boolean> => {
    if (!activePoolId) return false;
    setBoard((current) => {
      const squares = [...current.squares];
      squares[index] = [next];
      return { ...current, squares };
    });
    try {
      await renamePublishedSquare(activePoolId, index, next);
      setAlert(null);
      setNote(`Square ${index + 1} changed from ${previous} to ${next}. The change is in the board history.`);
      return true;
    } catch (error: any) {
      setBoard((current) => {
        const squares = [...current.squares];
        squares[index] = [previous];
        return { ...current, squares };
      });
      setAlert(error?.message || RENAME_FAILED);
      return false;
    }
  };

  const namesLocked = () => !game.kickoffAt || !Number.isFinite(Date.parse(game.kickoffAt)) || Date.now() >= Date.parse(game.kickoffAt);
  const savePublishedSquare = async (index: number, name: string, meta: EntryMeta) => {
    if (name.trim().length > 80) { setAlert('Names must be 80 characters or fewer.'); return; }
    const previous = board.squares[index]?.[0]?.trim() ?? '';
    const next = name.trim();
    if (next !== previous && namesLocked()) { setSelectedSquare(null); setAlert('Names are locked at kickoff. You can still update private payment notes.'); return; }
    if (isBlankOpenSquareSave(previous, next)) {
      setAlert(OPEN_SQUARE_NAME_REQUIRED);
      return;
    }
    setSelectedSquare(null);

    // Private notes follow the name on the board, so they are saved only when
    // the name change (if any) actually landed.
    if (!previous) {
      if (next && !(await lateFillOpenSquare(index, next))) return;
    } else if (!next) {
      setAlert(PUBLISHED_IMMUTABLE);
      return;
    } else if (next !== previous) {
      if (!(await renameSquare(index, previous, next))) return;
    }

    if (!activePoolId) return;
    try {
      await withPrivateWrite(() => saveEntryMeta(activePoolId, meta));
      onEntryMetaChange(meta);
    } catch {
      setAlert(SQUARE_META_FAILED);
    }
  };

  const copyViewerLink = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(shareUrl);
      setAlert(null);
      setNote('Viewer link copied.');
    } catch {
      setAlert('The link could not be copied. Open the public board panel and copy the address there.');
    }
  };

  const scrollToBoard = () => {
    document.getElementById('workspace-board')?.scrollIntoView({ block: 'start' });
  };

  const firstBlocker = model.hardBlockers[0];
  const islandNote = blockerMessage(firstBlocker) ?? (paymentIssue || note || undefined);
  const leaveTaskFor = (action: () => void) => {
    flushSync(() => setPanel(null));
    action();
  };
  const openPayments = () => leaveTaskFor(() => { setOrganizerTask('payments'); setPaymentsOpen(true); });
  const savePayments = async (indices: number[], status: EntryMeta['paid_status']) => {
    if (!activePoolId || familyBusy || privateWritesPending > 0 || paymentWriteRef.current || conflicted) {
      throw new Error('Wait for the current changes to finish before updating payments.');
    }
    const assigned = new Set(paymentModel.groups.flatMap(group => group.squares.map(square => square.index)));
    if (indices.some(index => !assigned.has(index))) throw new Error('These squares changed. Reopen Payments and review your selection.');
    paymentWriteRef.current = true;
    setPaymentBusy(true);
    try {
      await withPrivateWrite(async () => {
        const saved = await savePaymentStatuses(activePoolId, indices, status);
        saved.forEach(onEntryMetaChange);
      });
      setPaymentIssue(null);
    } catch (error) {
      setPaymentIssue('Payment notes did not save. Review Payments and try again.');
      throw error;
    } finally {
      paymentWriteRef.current = false;
      setPaymentBusy(false);
    }
  };
  // Buyers claim squares through seller links while the organizer has this
  // page open. Pull those names in, but only when nothing local is unsaved,
  // mid-save, conflicted, or open in a dialog.
  useSharedBoardRefresh({
    enabled: Boolean(activePoolId && isShared && !isPublished && onReload),
    canRefresh: () => saveState.status === 'clean'
      && !familyBusy && !paymentBusy && !paymentsOpen && !rangeBusy && privateWritesPending === 0 && !privateNotesUncertain
      && !payouts.pending && selectedSquare === null && !drawRequested && !drawPreview
      && !previewOpen && !publishOpen && !shareOpen && panel === null,
    refresh: async () => { await onReload?.({ background: true }); },
  });

  const paymentsPanel = <PaymentsPanel open={paymentsOpen} onClose={() => { if (!paymentWriteRef.current) { setPaymentsOpen(false); setOrganizerTask('board'); } }} model={paymentModel} busy={paymentBusy} disabled={!activePoolId || familyBusy || (privateWritesPending > 0 && !paymentBusy) || conflicted} onSave={savePayments} onViewSquare={index => {
    setPaymentsOpen(false);
    setOrganizerTask('board');
    setAvailabilityMode(false);
    setSelectMode(false);
    setSelection(new Set());
    setLocatedSquare({ index });
  }} />;
  const liveScoreModel = liveData ? buildViewerScoreModel({ live: liveData, liveStatus: '', isSynced: true }) : null;
  const visitWorkspaceHeader = () => {
    setPanel(null);
    const element = document.getElementById('organizer-header');
    element?.focus();
    element?.scrollIntoView?.({ block: 'start' });
  };
  const visitNotchDestination = (id: string) => {
    const destinations = { 'organizer-score': 'score', 'organizer-corrections': 'results', 'organizer-share': 'share' } as const;
    const destination = destinations[id as keyof typeof destinations];
    if (destination) setPanel(destination); else visitWorkspaceHeader();
  };
  const islandExtras = {
    boardTitle: game.title?.trim() || 'Untitled board',
    unpaid: unpaidCount, unknown: unknownCount,
    saveStatus: paymentBusy || privateWritesPending > 0 ? 'saving' : paymentIssue ? 'save_failed' : saveState.status,
    isShared, isPublished, activeTask: organizerTask,
    hasBlocker: model.hardBlockers.length > 0,
    liveSummary: liveData && liveScoreModel ? `${game.leftAbbr} ${liveData.leftScore} · ${game.topAbbr} ${liveData.topScore} · ${liveScoreModel.periodLabel}` : undefined,
    liveTrust: liveScoreModel ? `${liveScoreModel.authority.label} · ${liveScoreModel.authority.detail}${liveScoreModel.freshness ? ` · ${liveScoreModel.freshness}` : ''}` : undefined,
    isFinal: finalRecord,
    winnerHistory: gameDay.correctionHistory, pendingMilestones,
    leftLabel: game.leftAbbr, topLabel: game.topAbbr,
    onGame: () => visitNotchDestination('organizer-score'),
    onResults: () => visitNotchDestination('organizer-corrections'),
    shareAction: isPublished || isShared
      ? { label: 'View sharing options', onClick: () => visitNotchDestination('organizer-share') }
      : onShareBoard ? { label: 'Share while selling', onClick: () => setShareOpen(true), disabled: sharePending || saveState.status !== 'clean' } : undefined,
    onPayments: openPayments,
    onFindPerson: openPayments,
    onShowUnassigned: openCount > 0 && !isPublished ? () => { setOrganizerTask('board'); setHighlightOpen(true); scrollToBoard(); } : undefined,
    onReviewIssue: () => {
      if (paymentIssue) { openPayments(); return; }
      visitWorkspaceHeader();
    },
    pollingText: liveScoreModel?.pollingText,
    disabled: familyBusy || paymentBusy,
  };


  const nextStep = draftPrimaryAction({ justPublished: Boolean(published), assignedCount, axesCommitted, isShared, drawAllowed: canEnterDraw });
  const nextStepHandlers = {
    copy_link: () => void copyShareLink(),
    fill_board: scrollToBoard,
    preview: () => void openPreview(),
    draw: requestDraw,
  } as const;
  const primary = {
    label: nextStep.id === 'draw' ? 'Draw numbers' : nextStep.id === 'fill_board' ? 'Assign squares' : nextStep.label,
    onClick: nextStepHandlers[nextStep.id],
    ...(nextStep.id === 'draw' ? { disabled: nextStep.disabled } : {}),
  };

  const secondary = axesCommitted && !published && !isPublished
    ? [{ label: 'Replace draft draw', onClick: replaceDraw, disabled: conflicted }]
    : undefined;

  const leavePublishedSheet = () => {
    setPublishedOpen(false);
    void onReload?.();
  };

  const mainLabel = game.title?.trim() ? `${game.title} workspace` : UNTITLED_WORKSPACE;

  const alertRegion = alert ? (
    <p role="alert" className="mt-4 font-ui text-[15px] text-tone-cardinal">{alert}</p>
  ) : null;

  const header = (
    <div id="organizer-header" tabIndex={-1}><WorkspaceHeader
      game={game}
      saveState={saveState}
      isPublished={isPublished}
      onTitleChange={(title) => setGame((current) => ({ ...current, title }))}
      onGameChange={(scheduled) => setGame((current) => applyScheduledGame(current, scheduled))}
      onRetry={() => void retry()}
      onReload={() => void reloadLatest()}
      onLogout={onLogout}
      actions={<><CapsuleButton variant="quiet" onClick={() => setPanel('share')}>Sharing options</CapsuleButton><CapsuleButton variant="quiet" onClick={() => setPanel('sellers')}>Seller access</CapsuleButton><CapsuleButton variant="quiet" onClick={event => { event.currentTarget.focus(); openPayments(); }}>Payment notes</CapsuleButton></>}
    />

    </div>
  );

  // The sheets live outside the published/unpublished branch: publishing flips
  // `isPublished` under our feet, and the success sheet has to survive it.
  const sheets = (
    <>
      <Sheet open={shareOpen} onClose={() => { if (!sharePending) setShareOpen(false); }} title="Share while selling">
        <div className="flex flex-col gap-4">
          <CapsuleButton variant="quiet" className="self-start" disabled={sharePending} onClick={() => setShareOpen(false)}>Cancel</CapsuleButton>
          <p className="font-ui text-[15px] text-fg-2">Everyone with the link can see buyer names and assigned families. The public link cannot edit. You can separately give a family a private link for its assigned squares. Private payment and contact notes stay private.</p>
          <p className="font-ui text-[15px] text-fg-2">Share now and keep selling. Numbers stay hidden until you lock them. Sharing and publishing are free.</p>
          {shareError && <>
            <p role="alert" className="text-tone-cardinal">{shareError}</p>
            {onReload && <CapsuleButton variant="quiet" disabled={sharePending} onClick={() => {
              setShareOpen(false);
              void Promise.resolve(onReload()).catch(() => setAlert('The board could not be reloaded. Try again.'));
            }}>Reload board</CapsuleButton>}
          </>}
          {saveState.status !== 'clean' && <p role="status">Save your latest changes first. Use Retry or Reload latest board above if needed.</p>}
          <CapsuleButton disabled={sharePending || saveState.status !== 'clean'} onClick={() => void enableSharing()}>{sharePending ? 'Sharing…' : 'Enable shared board'}</CapsuleButton>
        </div>
      </Sheet>
      {selectedSquare !== null && <SquareSheet
        key={selectedSquare}
        open
        index={selectedSquare}
        name={board.squares[selectedSquare]?.[0] ?? ''}
        allocationLabel={board.allocationLabels?.[selectedSquare]}
        availability={board.availability?.[selectedSquare] ?? 'unspecified'}
        meta={entryMeta[selectedSquare]}
        isPublished={isPublished}
        nameLocked={isPublished && namesLocked()}
        hasNextOpen={openCount > 0}
        onSave={(index, name, meta, advance, allocationLabel, availability) => void (isPublished
          ? savePublishedSquare(index, name, meta)
          : saveSquare(index, name, meta, advance, allocationLabel, availability))}
        onClose={() => setSelectedSquare(null)}
      />}

      <PreviewSheet
        isShared={isShared}
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        canPublish={axesCommitted && !conflicted}
        onReviewPublish={() => {
          setPreviewOpen(false);
          setPublishOpen(true);
        }}
      >
        {renderPreview ? renderPreview() : <p className="font-ui text-[15px] text-fg-2">{isShared ? 'Preview final board' : 'Private preview — sharing is off'}</p>}
      </PreviewSheet>

      <PublishSheet
        isShared={isShared}
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        game={game}
        board={board}
        pending={publishPending}
        error={publishError ?? (publishBlocked ? blockerMessage(firstBlocker) ?? null : null)}
        disabled={!axesCommitted || conflicted || publishPending || publishBlocked || publishConflict}
        onPublish={() => void publish()}
        onReload={publishConflict ? () => void reloadAfterPublishConflict() : undefined}
      />


      <PublishedSheet
        open={publishedOpen && published !== null}
        shareUrl={shareUrl}
        onClose={leavePublishedSheet}
        onOpenViewer={() => onOpenViewer?.()}
        onEnterGameDay={leavePublishedSheet}
      />
    </>
  );

  const runAnotherBoard = () => onRunAnotherBoard
    ? onRunAnotherBoard(projectBoardTemplate(game))
    : window.location.assign('/create');
  const attention = gameDayPrimaryAction({ scoreFreshness: liveData?.freshness, deliveryIssueCount: notificationDeliveryIssues.length });
  const gameDayPrimary = attention && {
    label: attention.label,
    onClick: () => setPanel(attention.id === 'review_score' ? 'score' : 'delivery'),
  };
  const destinations = [
    { id: 'sellers', label: 'Sellers & links', detail: 'Private access and seller links', onClick: () => setPanel('sellers') },
    { id: 'payouts', label: 'Payout rules', onClick: () => setPanel('payouts') },
    { id: 'numbers', label: 'Numbers', detail: axesCommitted ? 'Review game numbers' : 'Not drawn yet', onClick: () => setPanel('numbers') },
    ...(!isPublished && !axesCommitted ? [{ id: 'draw', label: 'Draw numbers', detail: 'Review before drawing', disabled: !canEnterDraw, onClick: requestDraw }] : []),
    { id: 'preview', label: 'Buyer view', onClick: isPublished ? () => onOpenViewer?.() : () => void openPreview(), disabled: isPublished && !onOpenViewer },
    { id: 'tools', label: 'Board tools', detail: 'Review, export and import', onClick: () => setPanel('tools') },
    ...(isPublished ? [{ id: 'payments', label: 'Payments', detail: 'Private notes', onClick: openPayments }] : []),
    ...(isPublished && notificationDeliveryIssues.length ? [{ id: 'delivery', label: 'Delivery issues', detail: String(notificationDeliveryIssues.length), onClick: () => setPanel('delivery') }] : []),
    { id: 'settings', label: 'Game & settings', detail: 'Board name, game and account', onClick: visitWorkspaceHeader },
  ];
  const closePanel = () => { if (!familyBusy) setPanel(null); };
  return (
    <Base kind="dark" theme="liquid" className="g1-page g1-organizer-page">
      <GlassGridBackground />
      <OrganizerIsland key={activePoolId} {...islandExtras}
        filled={paymentModel.totals.assigned} paid={paidCount} drawn={axesCommitted}
        phase={model.phase} primary={isPublished ? gameDayPrimary : drawRequested || drawPreview ? null : primary}
        secondary={secondary} note={islandNote} destinations={destinations}
        shareActions={isPublished || isShared ? [{ label: 'Copy link', onClick: () => void copyViewerLink() }, ...(onOpenViewer ? [{ label: 'Open public board', onClick: () => onOpenViewer() }] : [])] : undefined}
      />
      <main inert={familyBusy || paymentBusy} aria-label={mainLabel} className="g1-quiet-workspace mx-auto max-w-6xl px-4 pb-24">
        <h1 className="sr-only">{mainLabel}</h1>
        <div className="mb-5">{header}</div>
        {isPublished && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-hairline bg-panel p-3" aria-label="Game day overview">
          {liveData && liveScoreModel && <><span className="font-mono">{game.leftAbbr} {liveData.leftScore} · {game.topAbbr} {liveData.topScore}</span><span className="text-sm">{liveScoreModel.authority.label}</span></>}
          <CapsuleButton variant="quiet" onClick={() => setPanel('score')}>Score details</CapsuleButton>
          <CapsuleButton variant="quiet" onClick={() => setPanel('results')}>Milestone results</CapsuleButton>
          <CapsuleButton variant="quiet" onClick={() => void copyViewerLink()}>Copy public board link</CapsuleButton>
        </div>}
        {familyBusy && <p role="status" className="g1-workspace-message">Updating family access. Board editing will resume when this finishes.</p>}
        {!panel && alertRegion}
        {!isPublished && model.hardBlockers.some(blocker => blockerMessage(blocker)?.startsWith('Make each public name unique')) && <p className="g1-workspace-message">Make each public name unique so families can find the right squares.</p>}
        {recoveryUnavailable && saveState.status !== 'clean' && <p role="alert" className="g1-workspace-message">This browser cannot keep a recovery copy. Wait for Saved before closing or reloading this tab.</p>}
        {!panel && note ? <p role="status" className="g1-workspace-message">{note}</p> : null}
        <section id="workspace-board" aria-label="Board" style={{ scrollMarginTop: 180 }} className="flex min-w-0 max-w-full flex-col gap-4">
          {!isPublished && (drawRequested || drawPreview || axesCommitted) && <DrawControl
            openCount={openCount} requested={drawRequested} acknowledged={board.allowOpenSquares === true}
            drawn={axesCommitted} preview={Boolean(drawPreview)} disabled={conflicted}
            numberMode={board.isDynamic ? 'New numbers each quarter' : 'One set for the whole game'} onChooseMode={drawPreview ? undefined : () => setPanel('numbers')}
            onAcknowledge={acknowledgeOpenSquares} onAcknowledgeWithoutDraw={acknowledgeOpenSquaresOnly}
            onKeepAssigning={() => { cancelDraw(); scrollToBoard(); }} onDraw={startPreview}
            onCommit={() => void commitDraw()} onAgain={startPreview} onReplace={replaceDraw} onCancelPreview={cancelDraw}
          />}
          {board.isDynamic && <div role="group" aria-label="Board quarter" className="flex flex-wrap gap-2">
            {QUARTER_KEYS.map(key => <CapsuleButton key={key} variant="quiet" aria-pressed={numberPeriod === key} onClick={() => setNumberPeriod(key)}>{QUARTER_LABELS[key]}</CapsuleButton>)}
          </div>}
          <BoardEditor availabilityMode={!isPublished && availabilityMode} onOfferAvailability={offerAvailability}
            game={game} board={editorBoard} entryMeta={entryMeta} drawPreview={isPublished ? null : editorDrawPreview}
            highlightOpen={!isPublished && highlightOpen} isPublished={isPublished}
            canAssignOpenSquares={isPublished && canAssignOpenSquares} selectMode={selectMode} selection={selection}
            onSelectionChange={setSelection} onToggleSelectMode={toggleSelectMode}
            onSelectSquare={selectSquare} focusToggleSignal={rangeFocusSignal}
          />
          {availabilityMode && !isPublished && <div id="availability-editor" tabIndex={-1}><AvailabilityControl selectedCount={selection.size} disabled={conflicted || familyBusy} onClose={toggleSelectMode} onChange={status => {
            if (conflicted || selection.size === 0) return;
            setBoard(current => withAvailability(current, selection, status));
            setNote(availabilityNote(selection.size, status));
            setSelection(new Set());
          }} /></div>}
          {selectMode && !availabilityMode && selection.size > 0 && <RangeAssignBar
            count={selection.size} namedCount={selectedNamedCount} isPublished={isPublished} busy={rangeBusy}
            onApply={input => void applyRange(input)} onClear={clearSelection} onExitSelectMode={toggleSelectMode}
          />}
          {finalRecord && <FinalRecordCard winnerHistory={gameDay.correctionHistory} onCreateAnotherBoard={runAnotherBoard} />}
        </section>
      </main>
      {/* Authoritative board state lives in the workspace; mount task content only while in use. */}
      <IslandDialog open={panel === 'sellers'} onClose={closePanel} title="Sellers & links">
        {panel === 'sellers' && <>{alertRegion}{note && <p role="status" className="g1-workspace-message">{note}</p>}<div className="flex flex-col gap-6">
          {privateWritesPending > 0 && <p role="status">Saving private square notes. Family access will resume when this finishes.</p>}
          {privateNotesUncertain && <div role="status"><p>Refresh private notes before changing family access.</p><CapsuleButton variant="quiet" disabled={privateWritesPending > 0} onClick={() => void reloadFamilyState().catch(() => setAlert('Private notes could not be refreshed. Try again.'))}>Refresh private notes</CapsuleButton></div>}
          {activePoolId && !isPublished && <SellerLinksCard boardId={activePoolId} boardTitle={game.title || 'our board'}
            shared={isShared} shareCode={shareCode} onShareBoard={() => { setPanel(null); setShareOpen(true); }} labels={board.allocationLabels ?? []} squares={board.squares}
            clean={saveState.status === 'clean' && !rangeBusy} flush={flush} />}
          {activePoolId && !isPublished && <FamilyAccessCard boardId={activePoolId} labels={board.allocationLabels ?? []}
            clean={saveState.status === 'clean' && !payouts.pending && privateWritesPending === 0 && !privateNotesUncertain && !rangeBusy}
            flush={flush} onReload={reloadFamilyState} onBusy={setFamilyBusy} />}
          {isPublished && <p>For private payment notes, open Payments.</p>}
          {!activePoolId && <p>Save this board before creating seller links.</p>}
        </div></>}
      </IslandDialog>
      <IslandDialog open={panel === 'payouts'} onClose={closePanel} title="Payout rules">
        {panel === 'payouts' && <>{alertRegion}<PayoutRulesCard descriptions={payouts.descriptions} status={payouts.status}
          disabled={!activePoolId || payouts.status === 'saving'} onChange={payouts.update}
          onSavePayoutDescriptions={() => void payouts.save()} />
          {!isPublished && <><ParticipationCard expanded details={board.participation ?? {}} onChange={participation => setBoard(current => ({ ...current, participation }))} />
            <p className="font-ui text-sm text-fg-2">Joining details save with the board.</p>
            {saveState.status !== 'clean' && <p role="status">{saveState.status === 'saving' ? 'Saving joining details…' : saveState.status === 'dirty' ? 'Joining details not saved yet.' : 'Return to the workspace to review the board save.'}</p>}</>}</>}
      </IslandDialog>
      <IslandDialog open={panel === 'numbers'} onClose={closePanel} title="Game numbers">
        {panel === 'numbers' && <><NumberSetsEditor board={drawPreview?.topSets ? { ...board, topAxisByQuarter: drawPreview.topSets, leftAxisByQuarter: drawPreview.leftSets } : board}
          game={game} selected={numberPeriod} onSelect={setNumberPeriod} disabled={conflicted || Boolean(drawPreview)}
          onChange={isPublished ? undefined : next => setBoard(() => next)} /></>}
      </IslandDialog>
      <IslandDialog open={panel === 'tools'} onClose={closePanel} title="Board tools">
        {panel === 'tools' && <>{alertRegion}{note && <p role="status" className="g1-workspace-message">{note}</p>}<div className="flex flex-col gap-6">
          {!isPublished && <div id="organizer-review"><ReconcileCard model={model} unpaidCount={unpaidCount} unknownCount={unknownCount}
            highlightOpen={highlightOpen} onToggleHighlightOpen={() => { setHighlightOpen(current => !current); setPanel(null); scrollToBoard(); }} /></div>}
          <BoardToolsCard isPublished={isPublished} exporting={exporting} onExport={mode => void exportBoard(mode)}
            hasSellers={Object.values(entryMeta).some(meta => Boolean(meta?.seller_label))}
            onImportPhoto={isPublished ? undefined : file => void importPhoto(file)} importing={importing}
            onClearNames={isPublished ? undefined : () => void clearNames()} />
        </div></>}
      </IslandDialog>
      <IslandDialog open={panel === 'score'} onClose={closePanel} title="Score authority">
        {panel === 'score' && <>{alertRegion}{note && <p role="status" className="g1-workspace-message">{note}</p>}{isPublished && <div id="organizer-score"><ScoreAuthorityCard game={game} liveData={liveData}
          scoreSaveStatus={gameDay.scoreSaveStatus} isActivated={isActivated}
          onEnableAutomaticScoring={() => void gameDay.enableAutomaticScoring()}
          onEnableManualScoring={() => void gameDay.enableManualScoring()}
          onUpdateManualGameState={gameDay.updateManualGameState} onUpdateManualPeriod={gameDay.updateManualPeriod}
          onUpdateManualQuarter={gameDay.updateManualQuarter} onSaveManualScore={() => void gameDay.saveManualScore()} /></div>}</>}
      </IslandDialog>
      <IslandDialog open={panel === 'results'} onClose={closePanel} title="Published results">
        {panel === 'results' && <>{alertRegion}{note && <p role="status" className="g1-workspace-message">{note}</p>}{isPublished && <div id="organizer-corrections"><CorrectionsCard winnerHistory={gameDay.correctionHistory} sideLabel={game.leftAbbr} topLabel={game.topAbbr}
          draft={gameDay.correctionDraft} pending={gameDay.scoreSaveStatus === 'saving'} onDraftChange={gameDay.setCorrectionDraft}
          onPublishCorrection={notify => void gameDay.publishCorrection(notify)} /></div>}</>}
      </IslandDialog>
      <IslandDialog open={panel === 'share'} onClose={closePanel} title="Share board">
        {panel === 'share' && <><div id="organizer-share">{isPublished || isShared
          ? <SharePanel shareUrl={shareUrl} onOpenViewer={() => onOpenViewer?.()} />
          : <CapsuleButton disabled={sharePending || saveState.status !== 'clean'} onClick={() => { setPanel(null); setShareOpen(true); }}>Share while selling</CapsuleButton>}</div></>}
      </IslandDialog>
      <IslandDialog open={panel === 'delivery'} onClose={closePanel} title="Delivery issues">
        {panel === 'delivery' && <><DeliveryIssuesCard issues={notificationDeliveryIssues} /></>}
      </IslandDialog>
      {sheets}
      {paymentsPanel}
    </Base>
  );
}
