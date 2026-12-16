import { TestBed } from '@angular/core/testing';
import {
  MASTER_DATA_CHANNEL,
  MASTER_DATA_REFRESH_DELAY_MS,
  MasterDataKind,
  MasterDataSyncService,
} from './master-data-sync.service';

// CHANGED (new): cross-tab master data synchronization. Node's BroadcastChannel delivers between channels of one
// process, so a second channel here stands for another tab of the app.

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('MasterDataSyncService', () => {
  let otherTab: BroadcastChannel;
  let fromService: unknown[];

  function createService(): MasterDataSyncService {
    TestBed.configureTestingModule({});
    return TestBed.inject(MasterDataSyncService);
  }

  /** A message as another tab of the app posts it. */
  function postFromOtherTab(kinds: unknown, source = 'another-tab'): void {
    otherTab.postMessage({ type: 'master-data-changed', source, kinds });
  }

  function setVisibility(state: DocumentVisibilityState): void {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  }

  beforeEach(() => {
    fromService = [];
    otherTab = new BroadcastChannel(MASTER_DATA_CHANNEL);
    otherTab.addEventListener('message', (event) => fromService.push((event as MessageEvent).data));
  });

  afterEach(() => {
    otherTab.close();
    delete (document as { visibilityState?: unknown }).visibilityState;
    vi.unstubAllGlobals();
  });

  describe('publish', () => {
    it('tells the other tabs which lists changed (each kind once), with no data of the change', async () => {
      const service = createService();

      service.publish('subcategories', 'brands', 'subcategories');

      await vi.waitFor(() => expect(fromService).toHaveLength(1));
      expect(fromService[0]).toEqual({
        type: 'master-data-changed',
        source: expect.any(String),
        kinds: ['subcategories', 'brands'],
      });
    });

    it('posts nothing without a known kind', async () => {
      const service = createService();

      service.publish();
      // CHANGED: 'logos' is a known kind now (the store logo), so an unknown one is used.
      service.publish('banners' as MasterDataKind);
      await wait(50);

      expect(fromService).toEqual([]);
    });

    it('never handles its own change: this tab keeps its own local handling only', async () => {
      const service = createService();
      const stale: MasterDataKind[] = [];
      const changes: ReadonlySet<MasterDataKind>[] = [];
      service.stale$.subscribe((kind) => stale.push(kind));
      service.changes('brands').subscribe((changed) => changes.push(changed));

      service.publish('brands');
      await vi.waitFor(() => expect(fromService).toHaveLength(1));
      // The same message coming back (its source is this tab) is ignored too, so changes cannot loop between tabs.
      otherTab.postMessage(fromService[0]);
      await wait(MASTER_DATA_REFRESH_DELAY_MS + 100);

      expect(stale).toEqual([]);
      expect(changes).toEqual([]);
      expect(fromService).toHaveLength(1);
    });
  });

  describe('a change made in another tab', () => {
    it('drops the caches at once, then tells the screens once for changes arriving together', async () => {
      const service = createService();
      const stale: MasterDataKind[] = [];
      const changes: ReadonlySet<MasterDataKind>[] = [];
      const changesWhenStale: number[] = [];
      service.stale$.subscribe((kind) => {
        stale.push(kind);
        changesWhenStale.push(changes.length);
      });
      service.changes('subcategories').subscribe((changed) => changes.push(changed));

      postFromOtherTab(['subcategories']);
      postFromOtherTab(['brands', 'subcategories']);

      await vi.waitFor(() => expect(changes).toHaveLength(1));
      expect(stale).toEqual(['subcategories', 'brands', 'subcategories']);
      // The caches heard of each change before any screen read its lists again.
      expect(changesWhenStale).toEqual([0, 0, 0]);
      expect([...changes[0]].sort()).toEqual(['brands', 'subcategories']);
      await wait(MASTER_DATA_REFRESH_DELAY_MS + 100);
      expect(changes).toHaveLength(1);
    });

    it('tells only the screens showing a changed kind', async () => {
      const service = createService();
      const colours: ReadonlySet<MasterDataKind>[] = [];
      const brands: ReadonlySet<MasterDataKind>[] = [];
      service.changes('colours', 'sizes').subscribe((changed) => colours.push(changed));
      service.changes('brands').subscribe((changed) => brands.push(changed));

      postFromOtherTab(['brands']);

      await vi.waitFor(() => expect(brands).toHaveLength(1));
      await wait(50);
      expect(colours).toEqual([]);
    });

    it('waits while the tab is hidden: the caches drop the lists at once, the screens read them when it is shown', async () => {
      const service = createService();
      const stale: MasterDataKind[] = [];
      const changes: ReadonlySet<MasterDataKind>[] = [];
      service.stale$.subscribe((kind) => stale.push(kind));
      service.changes('categories').subscribe((changed) => changes.push(changed));
      setVisibility('hidden');

      postFromOtherTab(['categories']);
      await vi.waitFor(() => expect(stale).toEqual(['categories']));
      await wait(MASTER_DATA_REFRESH_DELAY_MS + 100);
      expect(changes).toEqual([]);

      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));

      expect(changes).toHaveLength(1);
      expect([...changes[0]]).toEqual(['categories']);
      document.dispatchEvent(new Event('visibilitychange'));
      expect(changes).toHaveLength(1);
    });

    it('ignores anything else on the channel and unknown kinds', async () => {
      const service = createService();
      const stale: MasterDataKind[] = [];
      service.stale$.subscribe((kind) => stale.push(kind));

      otherTab.postMessage('categories');
      otherTab.postMessage({ type: 'other', source: 'another-tab', kinds: ['categories'] });
      postFromOtherTab('categories');
      // CHANGED: 'banners' as the unknown kind ('logos' is known now: the store logo).
      postFromOtherTab(['banners', 7, null]);
      postFromOtherTab(['banners', 'sizes']);

      await vi.waitFor(() => expect(stale).toEqual(['sizes']));
      await wait(50);
      expect(stale).toEqual(['sizes']);
    });
  });

  it('closes its channel and stops listening when the app is destroyed', async () => {
    const service = createService();
    let completed = false;
    const stale: MasterDataKind[] = [];
    service.stale$.subscribe({ next: (kind) => stale.push(kind), complete: () => (completed = true) });
    const removed = vi.spyOn(document, 'removeEventListener');

    TestBed.resetTestingModule();

    expect(completed).toBe(true);
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    postFromOtherTab(['brands']);
    service.publish('brands');
    await wait(50);
    expect(stale).toEqual([]);
    expect(fromService).toEqual([]);
  });

  it('keeps each tab working alone where the browser has no BroadcastChannel', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const service = createService();
    const changes: ReadonlySet<MasterDataKind>[] = [];
    service.changes('brands').subscribe((changed) => changes.push(changed));

    expect(() => service.publish('brands')).not.toThrow();
    await wait(50);
    expect(changes).toEqual([]);
  });
});
