import { DOCUMENT } from '@angular/common';
import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subject, filter } from 'rxjs';

// CHANGED (new): keeps the master data of the app's open tabs in step (cross-tab synchronization).

/**
 * The master data lists the dropdowns read, as one tab names the one it changed to the others, and the store logo
 * (`logos`: Logo Management's logos, of which the store header, footer and the Admin / Seller toolbars show the newest).
 */
// CHANGED: 'logos' (new), so a logo uploaded, replaced or deleted in one tab shows in the others.
export const MASTER_DATA_KINDS = [
  'categories', 'subcategories', 'brands', 'colours', 'sizes', 'materials', 'taxRates', 'businessTypes', 'logos',
] as const;
export type MasterDataKind = (typeof MASTER_DATA_KINDS)[number];

/** The BroadcastChannel every tab of the app (same browser, same origin) listens on. */
export const MASTER_DATA_CHANNEL = 'milex.masterData';
/** Changes arriving within this time are handled together: each screen on show reads its lists once. */
export const MASTER_DATA_REFRESH_DELAY_MS = 150;
const MESSAGE_TYPE = 'master-data-changed';

/** What a tab posts: only which lists changed (no data: each tab reads the lists itself, with its own token). */
interface MasterDataMessage {
  type: typeof MESSAGE_TYPE;
  /** The posting tab, so a tab never handles its own message. */
  source: string;
  kinds: MasterDataKind[];
}

function isMasterDataKind(value: unknown): value is MasterDataKind {
  return typeof value === 'string' && (MASTER_DATA_KINDS as readonly string[]).includes(value);
}

/** The known kinds of another tab's message; none for this tab's own message or anything else on the channel. */
function receivedKinds(data: unknown, ownSource: string): MasterDataKind[] {
  if (typeof data !== 'object' || data === null) return [];
  const message = data as Partial<Record<keyof MasterDataMessage, unknown>>;
  if (message.type !== MESSAGE_TYPE || message.source === ownSource || !Array.isArray(message.kinds)) return [];
  return [...new Set(message.kinds.filter(isMasterDataKind))];
}

function newTabId(): string {
  // randomUUID needs a secure context (https or localhost); any unique text will do.
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Tells the app's other open tabs (any signed-in user or guest: master data is the same for everyone) that a master
 * data list changed, and tells this tab when another tab changed one.
 *
 * - The tab that saved a change calls publish after the API confirmed it. It keeps its own local handling (the
 *   management services drop their caches, the management screen reads its list again); publish only tells the
 *   other tabs, never this one.
 * - A tab that receives a change drops its cached copies at once (stale$: ProductCatalogService and
 *   ProductVariantService), then tells its screens on show (changes / onMasterDataChange), which read their lists again
 *   while keeping the current options on screen. Changes are handled together within MASTER_DATA_REFRESH_DELAY_MS, and
 *   a hidden tab waits until it is shown again, so background tabs send no requests.
 * - A received change is never posted again, so tabs cannot echo changes back and forth.
 *
 * One BroadcastChannel per tab, closed (with its listeners removed) when the app is destroyed. Without
 * BroadcastChannel (very old browsers) each tab keeps working alone, as before.
 */
@Injectable({ providedIn: 'root' })
export class MasterDataSyncService {
  private readonly document = inject(DOCUMENT);
  private readonly source = newTabId();
  private readonly channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(MASTER_DATA_CHANNEL) : null;
  private readonly staleKinds = new Subject<MasterDataKind>();
  private readonly changedKinds = new Subject<ReadonlySet<MasterDataKind>>();
  /** Received kinds not yet told to the screens. */
  private pending = new Set<MasterDataKind>();
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  /** Each kind another tab changed, at once (also in a hidden tab): for the caches, which drop their copy of it. */
  readonly stale$: Observable<MasterDataKind> = this.staleKinds.asObservable();

  constructor() {
    const onMessage = (event: MessageEvent<unknown>): void => this.receive(receivedKinds(event.data, this.source));
    const onVisibilityChange = (): void => this.tellScreens();
    this.channel?.addEventListener('message', onMessage);
    this.document.addEventListener('visibilitychange', onVisibilityChange);
    inject(DestroyRef).onDestroy(() => {
      this.channel?.removeEventListener('message', onMessage);
      this.channel?.close();
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
      this.pending.clear();
      this.staleKinds.complete();
      this.changedKinds.complete();
    });
  }

  /** Tells the other tabs that these lists changed (call it once the API confirmed the insert, update or delete). */
  publish(...kinds: MasterDataKind[]): void {
    const changed = [...new Set(kinds.filter(isMasterDataKind))];
    if (!this.channel || !changed.length) return;
    const message: MasterDataMessage = { type: MESSAGE_TYPE, source: this.source, kinds: changed };
    try {
      this.channel.postMessage(message);
    } catch {
      // A closed channel (the app is being destroyed): there is no tab left to tell.
    }
  }

  /**
   * The kinds another tab changed, for a screen showing any of `kinds`: after the caches dropped them, at most once
   * per MASTER_DATA_REFRESH_DELAY_MS, and only while this tab is visible.
   */
  changes(...kinds: MasterDataKind[]): Observable<ReadonlySet<MasterDataKind>> {
    return this.changedKinds.pipe(filter((changed) => kinds.some((kind) => changed.has(kind))));
  }

  private receive(kinds: readonly MasterDataKind[]): void {
    if (!kinds.length) return;
    for (const kind of kinds) {
      this.staleKinds.next(kind);
      this.pending.add(kind);
    }
    this.refreshTimer ??= setTimeout(() => {
      this.refreshTimer = undefined;
      this.tellScreens();
    }, MASTER_DATA_REFRESH_DELAY_MS);
  }

  /** Tells the screens what changed, unless nothing did, the delay is still running, or the tab is hidden. */
  private tellScreens(): void {
    if (!this.pending.size || this.refreshTimer !== undefined || this.document.visibilityState === 'hidden') return;
    const changed: ReadonlySet<MasterDataKind> = this.pending;
    this.pending = new Set();
    this.changedKinds.next(changed);
  }
}

/**
 * Calls `refresh` with the changed kinds whenever another tab changed one of `kinds` (MasterDataSyncService.changes),
 * until the calling component is destroyed. Call it from a constructor or field initializer (an injection context).
 * `refresh` reads the lists again quietly: the current options stay on screen until the new ones arrive.
 */
export function onMasterDataChange(
  kinds: readonly MasterDataKind[],
  refresh: (changed: ReadonlySet<MasterDataKind>) => void,
): void {
  inject(MasterDataSyncService).changes(...kinds).pipe(takeUntilDestroyed()).subscribe(refresh);
}
