import * as THREE from 'three';
import {afterEach, expect, it, vi} from 'vitest';
import {Script} from '../Script';
import {ScriptsManager, ScriptsManagerEventType} from './ScriptsManager';

const managers: ScriptsManager[] = [];
const release: Array<() => void> = [];
function manager() {
  const result = new ScriptsManager(async (script) => {
    await script.init({});
  });
  managers.push(result);
  return result;
}
function gate() {
  const pending = Promise.withResolvers<void>();
  release.push(() => pending.resolve());
  return pending;
}
afterEach(async () => {
  for (const resolve of release.splice(0)) resolve();
  await Promise.allSettled(managers.splice(0).map((value) => value.dispose()));
  vi.restoreAllMocks();
});

it('waits for pending initialization and disposes each generation once', async () => {
  const ready = gate();
  const started = gate();
  let activeDisposed = 0;
  let pendingDisposed = 0;
  class Active extends Script {
    dispose() {
      activeDisposed++;
    }
  }
  class Pending extends Script {
    async init() {
      started.resolve();
      await ready.promise;
    }
    dispose() {
      pendingDisposed++;
    }
  }
  const scripts = manager();
  await scripts.initScript(new Active());
  const initialization = scripts.initScript(new Pending());
  await started.promise;
  const disposal = scripts.dispose();
  await vi.waitFor(() => expect(activeDisposed).toBe(1));
  expect(pendingDisposed).toBe(0);
  ready.resolve();
  await Promise.all([initialization, disposal]);
  await scripts.dispose();
  expect(activeDisposed).toBe(1);
  expect(pendingDisposed).toBe(1);
  await expect(scripts.initScript(new Script())).rejects.toThrow(/disposed/);
});

it('cannot update a stale initialization and starts a fresh generation after reconnect', async () => {
  const firstReady = gate();
  const secondReady = gate();
  let starts = 0;
  let disposals = 0;
  class App extends Script {
    async init() {
      starts++;
      await (starts === 1 ? firstReady.promise : secondReady.promise);
    }
    update() {
      this.position.x++;
    }
    dispose() {
      disposals++;
    }
  }
  const scripts = manager();
  const scene = new THREE.Scene();
  const app = new App();
  scene.add(app);
  const initial = scripts.syncScriptsWithScene(scene);
  await vi.waitFor(() => expect(starts).toBe(1));
  scene.remove(app);
  const removal = scripts.syncScriptsWithScene(scene);
  scene.add(app);
  const reconnect = scripts.syncScriptsWithScene(scene);
  firstReady.resolve();
  await vi.waitFor(() => expect(starts).toBe(2));
  scripts.update(0, {} as XRFrame);
  expect(app.position.x).toBe(0);
  expect(disposals).toBe(1);
  secondReady.resolve();
  await Promise.all([initial, removal, reconnect]);
  scripts.update(0, {} as XRFrame);
  expect(app.position.x).toBe(1);
});

it('shares initialization and isolates a failed app from healthy app updates', async () => {
  const ready = gate();
  let starts = 0;
  class Broken extends Script {
    async init() {
      starts++;
      await ready.promise;
      throw new Error('App startup failed');
    }
    update() {
      this.position.x++;
    }
  }
  class Healthy extends Script {
    update() {
      this.position.x++;
    }
  }
  const scripts = manager();
  const scene = new THREE.Scene();
  const broken = new Broken();
  const healthy = new Healthy();
  scene.add(broken, healthy);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const first = scripts.syncScriptsWithScene(scene);
  const second = scripts.initScript(broken);
  const rejection = expect(second).rejects.toThrow('App startup failed');
  await vi.waitFor(() => expect(starts).toBe(1));
  ready.resolve();
  await Promise.all([first, rejection]);
  scripts.update(0, {} as XRFrame);
  expect(broken.position.x).toBe(0);
  expect(healthy.position.x).toBe(1);
  await scripts.syncScriptsWithScene(scene);
  expect(starts).toBe(1);
});

it('isolates update failures while allowing explicit error propagation', async () => {
  class Broken extends Script {
    update() {
      throw new Error('App update failed');
    }
  }
  class Healthy extends Script {
    update() {
      this.position.x++;
    }
  }
  const scripts = manager();
  const reported: Array<{context: string; error: Error}> = [];
  scripts.addEventListener(ScriptsManagerEventType.EXCEPTION, (event) => {
    reported.push(event);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const healthy = new Healthy();
  await Promise.all([
    scripts.initScript(new Broken()),
    scripts.initScript(healthy),
  ]);
  scripts.update(0, {} as XRFrame);
  expect(healthy.position.x).toBe(1);
  expect(reported[0].context).toBe('update');
  expect(reported[0].error.message).toBe('App update failed');
  scripts.catchExceptions = false;
  expect(() => scripts.update(0, {} as XRFrame)).toThrow('App update failed');
});

it('releases the script and its registrations even when a cancellation hook throws', async () => {
  let disposed = false;
  let released = false;
  class App extends Script {
    update() {
      this.position.x++;
    }
    dispose() {
      disposed = true;
    }
  }
  const scripts = manager();
  const app = new App();
  await scripts.initScript(app);
  scripts.catchExceptions = false;
  scripts.beforeDispose = () => {
    throw new Error('Cancellation failed');
  };
  scripts.afterDispose = () => {
    released = true;
  };
  expect(() => scripts.uninitScript(app)).toThrow('Cancellation failed');
  expect(disposed).toBe(true);
  expect(released).toBe(true);
  scripts.update(0, {} as XRFrame);
  expect(app.position.x).toBe(0);
  scripts.beforeDispose = undefined;
});

it('initializes descendant scripts bottom-up before their parent while keeping siblings concurrent', async () => {
  const childReady = gate();
  const childStarted = gate();
  const order: string[] = [];

  class GrandChild extends Script {
    value?: string;
    init() {
      this.value = 'grandchild-ready';
      order.push('grandchild');
    }
  }

  class Child extends Script {
    grandChild = new GrandChild();
    summary?: string;
    constructor() {
      super();
      this.add(this.grandChild);
    }
    async init() {
      expect(this.grandChild.value).toBe('grandchild-ready');
      order.push('child:start');
      childStarted.resolve();
      await childReady.promise;
      this.summary = `${this.grandChild.value}+child-ready`;
      order.push('child:end');
    }
  }

  class Sibling extends Script {
    init() {
      order.push('sibling');
    }
  }

  class Parent extends Script {
    child = new Child();
    sibling = new Sibling();
    observed?: string;
    constructor() {
      super();
      const container = new THREE.Group();
      container.add(this.child);
      this.add(container, this.sibling);
    }
    init() {
      this.observed = this.child.summary;
      order.push('parent');
    }
  }

  const scripts = manager();
  const scene = new THREE.Scene();
  const parent = new Parent();
  scene.add(parent);

  const syncing = scripts.syncScriptsWithScene(scene);
  await childStarted.promise;
  // Sibling runs concurrently while Child is suspended; Parent must wait.
  await vi.waitFor(() => expect(order).toContain('sibling'));
  expect(order).not.toContain('parent');

  childReady.resolve();
  await syncing;

  expect(parent.observed).toBe('grandchild-ready+child-ready');
  expect(order.indexOf('grandchild')).toBeLessThan(
    order.indexOf('child:start')
  );
  expect(order.indexOf('child:end')).toBeLessThan(order.indexOf('parent'));
});

it('still initializes a parent script when a descendant script fails init', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});

  class BrokenChild extends Script {
    init() {
      throw new Error('Child failed');
    }
  }

  class ResilientParent extends Script {
    initialized = false;
    constructor() {
      super();
      this.add(new BrokenChild());
    }
    init() {
      this.initialized = true;
    }
    update() {
      this.position.x++;
    }
  }

  const scripts = manager();
  const scene = new THREE.Scene();
  const parent = new ResilientParent();
  scene.add(parent);
  await scripts.syncScriptsWithScene(scene);

  expect(parent.initialized).toBe(true);
  scripts.update(0, {} as XRFrame);
  expect(parent.position.x).toBe(1);
});

it('skips parent init if the parent is removed while waiting on a child script', async () => {
  const childReady = gate();
  const childStarted = gate();
  let parentStarts = 0;
  let parentDisposals = 0;

  class SlowChild extends Script {
    async init() {
      childStarted.resolve();
      await childReady.promise;
    }
  }

  class CancelledParent extends Script {
    constructor() {
      super();
      this.add(new SlowChild());
    }
    init() {
      parentStarts++;
    }
    dispose() {
      parentDisposals++;
    }
  }

  const scripts = manager();
  const scene = new THREE.Scene();
  const parent = new CancelledParent();
  scene.add(parent);
  const initial = scripts.syncScriptsWithScene(scene);
  await childStarted.promise;
  scene.remove(parent);
  const removal = scripts.syncScriptsWithScene(scene);
  childReady.resolve();
  await Promise.all([initial, removal]);

  expect(parentStarts).toBe(0);
  expect(parentDisposals).toBe(0);
});

it('initializes descendant scripts bottom-up when initScript is called directly', async () => {
  const childReady = gate();
  const childStarted = gate();
  const order: string[] = [];

  class GrandChild extends Script {
    value?: string;
    init() {
      this.value = 'grandchild-ready';
      order.push('grandchild');
    }
  }

  class PrivateChild extends Script {
    init() {
      order.push('private');
    }
  }

  class Child extends Script {
    grandChild = new GrandChild();
    summary?: string;
    constructor() {
      super();
      this.add(this.grandChild);
    }
    async init() {
      expect(this.grandChild.value).toBe('grandchild-ready');
      order.push('child:start');
      childStarted.resolve();
      await childReady.promise;
      this.summary = `${this.grandChild.value}+child-ready`;
      order.push('child:end');
    }
  }

  class Sibling extends Script {
    init() {
      order.push('sibling');
    }
  }

  class Composite extends Script {
    child = new Child();
    sibling = new Sibling();
    observed?: string;
    constructor() {
      super();
      const privateBranch = new THREE.Group();
      privateBranch.userData.xrblocksPrivate = true;
      privateBranch.add(new PrivateChild());
      this.add(this.child, this.sibling, privateBranch);
    }
    init() {
      this.observed = this.child.summary;
      order.push('parent');
    }
  }

  const scripts = manager();
  const composite = new Composite();
  const initializing = scripts.initScript(composite);
  await childStarted.promise;
  await vi.waitFor(() => expect(order).toContain('sibling'));
  expect(order).not.toContain('parent');

  childReady.resolve();
  await initializing;

  expect(composite.observed).toBe('grandchild-ready+child-ready');
  expect(order).not.toContain('private');
  expect(order.indexOf('grandchild')).toBeLessThan(
    order.indexOf('child:start')
  );
  expect(order.indexOf('child:end')).toBeLessThan(order.indexOf('parent'));
});

it('still initializes parent via initScript when a descendant fails init and supports includeDescendants: false', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});

  class BrokenChild extends Script {
    init() {
      throw new Error('Child failed');
    }
  }

  class ResilientParent extends Script {
    initialized = false;
    constructor() {
      super();
      this.add(new BrokenChild());
    }
    init() {
      this.initialized = true;
    }
  }

  const scripts = manager();
  const parent = new ResilientParent();
  await scripts.initScript(parent);
  expect(parent.initialized).toBe(true);

  const childOrder: string[] = [];
  class DeferredChild extends Script {
    init() {
      childOrder.push('child');
    }
  }
  class SystemParent extends Script {
    constructor() {
      super();
      this.add(new DeferredChild());
    }
    init() {
      childOrder.push('parent');
    }
  }
  const systemParent = new SystemParent();
  await scripts.initScript(systemParent, {includeDescendants: false});
  expect(childOrder).toEqual(['parent']);
});

it('dispatches update and global hooks in scene-graph pre-order regardless of init completion order', async () => {
  const slowGate = gate();
  const initOrder: string[] = [];
  const updateOrder: string[] = [];
  const keyOrder: string[] = [];

  class Tracked extends Script {
    constructor(
      private readonly label: string,
      private readonly waitFor?: Promise<void>
    ) {
      super();
    }
    async init() {
      if (this.waitFor) await this.waitFor;
      initOrder.push(this.label);
    }
    update() {
      updateOrder.push(this.label);
    }
    onKeyDown() {
      keyOrder.push(this.label);
    }
  }

  const slowRoot = new Tracked('slowRoot', slowGate.promise);
  const fastRoot = new Tracked('fastRoot');
  const childA = new Tracked('childA');
  const grandChild = new Tracked('grandChild');
  const childB = new Tracked('childB');
  childA.add(grandChild);
  fastRoot.add(childA, childB);

  const scene = new THREE.Scene();
  scene.add(slowRoot, fastRoot);

  const scripts = manager();
  const syncing = scripts.syncScriptsWithScene(scene);
  await vi.waitFor(() => expect(initOrder).toContain('fastRoot'));
  slowGate.resolve();
  await syncing;

  // Bottom-up init finished descendants before fastRoot, and slowRoot last.
  expect(initOrder.indexOf('grandChild')).toBeLessThan(
    initOrder.indexOf('childA')
  );
  expect(initOrder.indexOf('childA')).toBeLessThan(
    initOrder.indexOf('fastRoot')
  );
  expect(initOrder.at(-1)).toBe('slowRoot');

  // Global hooks still run in deterministic left-to-right scene-graph pre-order.
  scripts.update(16, {} as XRFrame);
  scripts.callKeyDown({code: 'KeyA'});
  expect(updateOrder).toEqual([
    'slowRoot',
    'fastRoot',
    'childA',
    'grandChild',
    'childB',
  ]);
  expect(keyOrder).toEqual([
    'slowRoot',
    'fastRoot',
    'childA',
    'grandChild',
    'childB',
  ]);

  // Moving slowRoot to the end of scene updates execution order on next sync.
  updateOrder.length = 0;
  scene.remove(slowRoot);
  scene.add(slowRoot);
  await scripts.syncScriptsWithScene(scene);
  scripts.update(32, {} as XRFrame);
  expect(updateOrder).toEqual([
    'fastRoot',
    'childA',
    'grandChild',
    'childB',
    'slowRoot',
  ]);
});

it('prunes disconnected scripts before update and preserves off-scene initScript updates', async () => {
  const updated: string[] = [];
  const disposed: string[] = [];

  class Node extends Script {
    constructor(private readonly label: string) {
      super();
    }
    update() {
      updated.push(this.label);
    }
    dispose() {
      disposed.push(this.label);
    }
  }

  const scene = new THREE.Scene();
  const kept = new Node('kept');
  const removed = new Node('removed');
  const hidden = new Node('hidden');
  scene.add(kept, removed, hidden);

  const scripts = manager();
  await scripts.syncScriptsWithScene(scene);

  // Externally detach one script and move another under an xrblocksPrivate branch.
  scene.remove(removed);
  const privateGroup = new THREE.Group();
  privateGroup.userData.xrblocksPrivate = true;
  privateGroup.add(hidden);
  scene.add(privateGroup);

  scripts.pruneDisconnectedScripts(scene);
  expect(disposed).toEqual(['removed', 'hidden']);

  // An off-scene script initialized directly still runs update() without
  // duplicating scene scripts.
  const offScene = new Node('offScene');
  await scripts.initScript(offScene);

  scripts.update(16, {} as XRFrame);
  expect(updated).toEqual(['kept', 'offScene']);
});

it('caches per-hook ordered subscriber arrays across steady-state syncs and skips post-order walks while async init is pending', async () => {
  const ready = gate();
  const started = gate();
  const updated: string[] = [];

  class Passive extends Script {}
  class Active extends Script {
    constructor(private readonly label: string) {
      super();
    }
    update() {
      updated.push(this.label);
    }
  }
  class SlowLoader extends Script {
    async init() {
      started.resolve();
      await ready.promise;
    }
  }

  const scene = new THREE.Scene();
  const first = new Active('first');
  const second = new Active('second');
  for (let i = 0; i < 20; i++) scene.add(new Passive());
  scene.add(first, second);

  const scripts = manager();
  const rebuildSpy = vi.spyOn(
    scripts as unknown as {
      rebuildOrderedGlobalHook: (...args: unknown[]) => unknown;
    },
    'rebuildOrderedGlobalHook'
  );
  const bottomUpSpy = vi.spyOn(
    scripts as unknown as {
      startPendingScriptsBottomUp: (scene: THREE.Scene) => void;
    },
    'startPendingScriptsBottomUp'
  );

  await scripts.syncScriptsWithScene(scene);
  expect(bottomUpSpy).toHaveBeenCalledTimes(1);

  // First update builds the cached per-hook array containing only subscribers.
  scripts.update(16, {} as XRFrame);
  expect(updated).toEqual(['first', 'second']);
  expect(rebuildSpy).toHaveBeenCalledTimes(1);

  // Steady-state syncs + updates must not rebuild hook arrays or run post-order walks.
  rebuildSpy.mockClear();
  bottomUpSpy.mockClear();
  await scripts.syncScriptsWithScene(scene);
  scripts.update(32, {} as XRFrame);
  await scripts.syncScriptsWithScene(scene);
  scripts.update(48, {} as XRFrame);
  expect(rebuildSpy).not.toHaveBeenCalled();
  expect(bottomUpSpy).not.toHaveBeenCalled();

  // Adding a slow async script runs startPendingScriptsBottomUp once, then
  // subsequent syncs while it remains pending do NOT trigger extra walks.
  const loader = new SlowLoader();
  scene.add(loader);
  const firstPendingSync = scripts.syncScriptsWithScene(scene);
  await started.promise;
  expect(bottomUpSpy).toHaveBeenCalledTimes(1);

  bottomUpSpy.mockClear();
  const secondPendingSync = scripts.syncScriptsWithScene(scene);
  const thirdPendingSync = scripts.syncScriptsWithScene(scene);
  expect(bottomUpSpy).not.toHaveBeenCalled();

  // Detaching and reattaching the pending script still triggers reconnection.
  scene.remove(loader);
  const detachSync = scripts.syncScriptsWithScene(scene);
  scene.add(loader);
  const reconnectSync = scripts.syncScriptsWithScene(scene);
  expect(bottomUpSpy).toHaveBeenCalledTimes(1);

  ready.resolve();
  await Promise.all([
    firstPendingSync,
    secondPendingSync,
    thirdPendingSync,
    detachSync,
    reconnectSync,
  ]);
});
