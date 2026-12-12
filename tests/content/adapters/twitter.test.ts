import { afterEach, describe, expect, it, vi } from 'vitest';
import { twitterAdapter } from '../../../apps/extension/src/content/adapters/twitter';
import { PhotoStateStore } from '../../../apps/extension/src/content/core/state/photoStateStore';
import { ImageTranslationController } from '../../../apps/extension/src/content/core/translation/imageTranslationController';
import { createImageTranslationExecutionModule } from '../../../apps/extension/src/content/core/translation/imageTranslationExecution';
import { createImageTranslationExecutionArbiter } from '../../../apps/extension/src/content/core/translation/imageTranslationExecutionArbiter';
import { prepareExecutionFromSettings } from '../core/executionPreparation';

const legacyDialogSelector = '[aria-labelledby="modal-header"][role="dialog"]';
const modernDialogSelector = '[role="dialog"][data-slot="xds-modal-surface"][data-open]';
const modernActiveSlideSelector = '[role="list"] > [role="listitem"]:not([inert]):not([aria-hidden="true"])';

describe('twitterAdapter.createUiAnchor', () => {
  type Rect = {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };

  type ControlSpec = {
    label: string;
    className?: string;
    owned?: boolean;
    rect: Rect;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createHarness(controlSpecs: ControlSpec[], dialogSelector = legacyDialogSelector) {
    let nextFrameId = 1;
    const frames = new Map<number, FrameRequestCallback>();
    let resizeCallback: ResizeObserverCallback | null = null;
    let mutationCallback: MutationCallback | null = null;
    const resizeDisconnect = vi.fn();
    const mutationDisconnect = vi.fn();

    class FakeElement {
      readonly children: FakeElement[] = [];
      readonly dataset: Record<string, string> = {};
      readonly style = {
        cssText: '',
        left: '',
        right: '',
        top: '',
      };
      className = '';
      isConnected = true;
      parentElement: FakeElement | null = null;

      appendChild<T extends FakeElement>(child: T): T {
        child.parentElement = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
        return child;
      }

      get firstElementChild() {
        return this.children[0] ?? null;
      }

      remove(): void {
        if (!this.parentElement) return;
        const siblings = this.parentElement.children;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentElement = null;
        this.isConnected = false;
      }

      contains(node: unknown): boolean {
        return node === this || this.children.some(child => child.contains(node));
      }

      addEventListener() {}

      removeEventListener() {}

      getBoundingClientRect(): Rect {
        return {
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          width: 0,
          height: 0,
        };
      }
    }

    class FakeButton extends FakeElement {
      constructor(
        readonly label: string,
        private rect: Rect,
        className = '',
      ) {
        super();
        this.className = className;
      }

      override getBoundingClientRect(): Rect {
        return this.rect;
      }

      setRect(rect: Rect): void {
        this.rect = rect;
      }
    }

    class FakeImageElement extends FakeElement {
      readonly closest = vi.fn();

      constructor(private readonly rect: Rect) {
        super();
      }

      override getBoundingClientRect(): Rect {
        return this.rect;
      }
    }

    class FakeDialog extends FakeElement {
      readonly controls: FakeButton[] = [];

      override getBoundingClientRect(): Rect {
        return {
          left: 0,
          right: 1920,
          top: 0,
          bottom: 911,
          width: 1920,
          height: 911,
        };
      }

      querySelectorAll(selector: string): FakeButton[] {
        return selector === 'button' ? this.controls : [];
      }
    }

    class FakeResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }

      observe() {}

      disconnect = resizeDisconnect;
    }

    class FakeMutationObserver {
      constructor(callback: MutationCallback) {
        mutationCallback = callback;
      }

      observe() {}

      disconnect = mutationDisconnect;
    }

    const dialog = new FakeDialog();
    const image = new FakeImageElement({
      left: 244,
      right: 1676,
      top: 0,
      bottom: 863,
      width: 1432,
      height: 863,
    });
    dialog.appendChild(image);
    image.closest.mockImplementation((selector: string) => selector.includes(dialogSelector) ? dialog : null);

    const controls = controlSpecs.map(spec => new FakeButton(
      spec.label,
      spec.rect,
      spec.className,
    ));
    for (let index = 0; index < controls.length; index += 1) {
      if (!controlSpecs[index].owned) dialog.appendChild(controls[index]);
      dialog.controls.push(controls[index]);
    }

    const body = new FakeElement();
    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('MutationObserver', FakeMutationObserver);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id);
    });
    vi.stubGlobal('location', { pathname: '/alice/status/123/photo/1' });
    vi.stubGlobal('window', {
      getComputedStyle: vi.fn(() => ({
        display: 'block',
        visibility: 'visible',
      })),
    });
    vi.stubGlobal('document', {
      body,
      createElement: vi.fn(() => new FakeElement()),
    });

    const anchor = twitterAdapter.createUiAnchor({
      element: image as unknown as HTMLImageElement,
      key: 'status:123::image',
      originalUrl: 'https://pbs.twimg.com/media/example?format=jpg',
    }) as unknown as FakeElement;
    for (let index = 0; index < controls.length; index += 1) {
      if (controlSpecs[index].owned) anchor.appendChild(controls[index]);
    }

    const flushNextFrame = () => {
      const entry = frames.entries().next().value as [number, FrameRequestCallback] | undefined;
      if (!entry) throw new Error('expected a scheduled animation frame');
      frames.delete(entry[0]);
      entry[1](0);
    };

    const addNativeControl = (spec: ControlSpec): FakeButton => {
      const control = new FakeButton(spec.label, spec.rect, spec.className);
      dialog.appendChild(control);
      dialog.controls.push(control);
      return control;
    };

    return {
      anchor,
      dialog,
      controls,
      addNativeControl,
      flushNextFrame,
      triggerMutation() {
        mutationCallback?.(
          [{ target: dialog } as unknown as MutationRecord],
          {} as MutationObserver,
        );
      },
      triggerResize() {
        resizeCallback?.([], {} as ResizeObserver);
      },
      removeOverlay() {
        const overlay = anchor.appendChild(new FakeElement());
        overlay.remove();
        mutationCallback?.(
          [{ target: anchor, removedNodes: [overlay] } as unknown as MutationRecord],
          {} as MutationObserver,
        );
      },
      hasScheduledFrame: () => frames.size > 0,
      resizeDisconnect,
      mutationDisconnect,
    };
  }

  const closeControl: ControlSpec = {
    label: '关闭',
    className: 'css-generated-close',
    rect: {
      left: 12,
      right: 48,
      top: 12,
      bottom: 48,
      width: 36,
      height: 36,
    },
  };

  const viewPostControl: ControlSpec = {
    label: '投稿を表示',
    className: 'css-g5y9jx generated-class-may-change',
    rect: {
      left: 1872,
      right: 1908,
      top: 12,
      bottom: 48,
      width: 36,
      height: 36,
    },
  };

  it('positions below the native top control without depending on X class names or labels', () => {
    const harness = createHarness([
      closeControl,
      viewPostControl,
      {
        label: '翻译',
        owned: true,
        rect: {
          left: 1833,
          right: 1904,
          top: 16,
          bottom: 52,
          width: 71,
          height: 36,
        },
      },
    ]);

    harness.flushNextFrame();

    expect(harness.anchor.style).toMatchObject({
      left: 'auto',
      right: '12px',
      top: '56px',
    });
    expect(harness.anchor.dataset.positionSource).toBe('native-control');
  });

  it('keeps following the same native control while the photo panel moves', () => {
    const harness = createHarness([closeControl, viewPostControl]);
    harness.flushNextFrame();

    harness.controls[1].setRect({
      left: 1172,
      right: 1208,
      top: 12,
      bottom: 48,
      width: 36,
      height: 36,
    });
    harness.addNativeControl({
      label: '详情面板操作',
      rect: {
        left: 1364,
        right: 1400,
        top: 12,
        bottom: 48,
        width: 36,
        height: 36,
      },
    });
    harness.triggerResize();
    harness.flushNextFrame();

    expect(harness.anchor.style.right).toBe('712px');
    expect(harness.anchor.style.top).toBe('56px');
    expect(harness.anchor.dataset.positionSource).toBe('native-control');
  });

  it('rediscovers the native control after X replaces its DOM node', () => {
    const harness = createHarness([closeControl, viewPostControl]);
    harness.flushNextFrame();

    harness.controls[1].isConnected = false;
    harness.addNativeControl({
      label: 'View post',
      className: 'css-another-generated-name',
      rect: {
        left: 1572,
        right: 1608,
        top: 12,
        bottom: 48,
        width: 36,
        height: 36,
      },
    });
    harness.triggerMutation();
    harness.flushNextFrame();

    expect(harness.anchor.style.right).toBe('312px');
    expect(harness.anchor.dataset.positionSource).toBe('native-control');
  });

  it.each([
    ['legacy', legacyDialogSelector],
    ['XDS', modernDialogSelector],
  ])('falls back to the %s dialog corner when no credible native control exists', (_, selector) => {
    const harness = createHarness([closeControl], selector);

    harness.flushNextFrame();

    expect(harness.anchor.parentElement).toBe(harness.dialog);
    expect(harness.anchor.style).toMatchObject({
      left: 'auto',
      right: '16px',
      top: '16px',
    });
    expect(harness.anchor.dataset.positionSource).toBe('fallback');
  });

  it('removes the empty XDS anchor and releases its position tracking on unmount', () => {
    const harness = createHarness([closeControl], modernDialogSelector);

    expect(harness.hasScheduledFrame()).toBe(true);
    harness.removeOverlay();

    expect(harness.anchor.parentElement).toBeNull();
    expect(harness.hasScheduledFrame()).toBe(false);
    expect(harness.resizeDisconnect).toHaveBeenCalledOnce();
    expect(harness.mutationDisconnect).toHaveBeenCalledOnce();
  });
});

describe('twitterAdapter.observe', () => {
  class FakeElement {
    readonly nodeType = 1;
    readonly tagName = 'DIV';
    readonly children: FakeElement[] = [];

    constructor(
      private readonly attributes: Record<string, string> = {},
      readonly parentElement: FakeElement | null = null,
    ) {
      parentElement?.children.push(this);
    }

    getAttributeNames() {
      return Object.keys(this.attributes);
    }

    get childNodes() {
      return this.children;
    }

    getAttribute(name: string) {
      return this.attributes[name] ?? null;
    }

    hasAttribute(name: string) {
      return name in this.attributes;
    }

    matches(selector: string) {
      return selector.split(',').some(part => {
        const attributes = [...part.matchAll(/\[([^=\]]+)(?:="([^"]*)")?\]/gu)];
        return attributes.length > 0 && attributes.every(([, name, value]) => (
          value === undefined ? this.hasAttribute(name) : this.getAttribute(name) === value
        ));
      });
    }

    closest(selector: string): FakeElement | null {
      return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null;
    }

    querySelector(selector: string): FakeElement | null {
      for (const child of this.children) {
        const match = child.matches(selector) ? child : child.querySelector(selector);
        if (match) return match;
      }
      return null;
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resyncs for a body-level XDS viewer even when the legacy layers root exists', () => {
    let mutationCallback: MutationCallback | null = null;
    const observe = vi.fn();
    const disconnect = vi.fn();

    class FakeMutationObserver {
      constructor(callback: MutationCallback) {
        mutationCallback = callback;
      }

      observe = observe;
      disconnect = disconnect;
      takeRecords = vi.fn(() => []);
    }

    const pushState = vi.fn();
    const replaceState = vi.fn();
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();

    vi.stubGlobal('MutationObserver', FakeMutationObserver);
    const body = new FakeElement();
    const layers = new FakeElement({ id: 'layers' }, body);
    const portal = new FakeElement({}, body);
    const surfaceAttributes: Record<string, string> = {
      role: 'dialog',
      'data-slot': 'xds-modal-surface',
      'data-open': '',
    };
    const surface = new FakeElement(surfaceAttributes, portal);
    const slide = new FakeElement({ role: 'listitem' }, surface);
    class FakeImageElement extends FakeElement {
      readonly src = 'https://pbs.twimg.com/media/modern-first?format=jpg&name=large';
    }
    const image = new FakeImageElement({}, slide);
    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLImageElement', FakeImageElement);
    vi.stubGlobal('document', {
      querySelector: (selector: string) => selector === '#layers' ? layers : null,
      body,
    });
    vi.stubGlobal('location', { pathname: '/alice/status/123/photo/1' });
    vi.stubGlobal('history', { pushState, replaceState });
    vi.stubGlobal('window', { addEventListener, removeEventListener });

    const onChange = vi.fn();
    const dispose = twitterAdapter.observe(onChange);

    expect(observe).toHaveBeenCalledWith(body, expect.objectContaining({
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: expect.arrayContaining(['src', 'srcset', 'data-open', 'inert', 'aria-hidden']),
    }));

    expect(mutationCallback).not.toBeNull();
    const mutations = mutationCallback as unknown as MutationCallback;
    const notify = (record: object) => mutations([record as MutationRecord], {} as MutationObserver);

    notify({ type: 'attributes', target: layers, attributeName: 'data-open' });
    expect(onChange).not.toHaveBeenCalled();
    notify({ type: 'childList', target: body, addedNodes: [portal], removedNodes: [] });
    expect(onChange).toHaveBeenCalledOnce();
    notify({ type: 'attributes', target: image, attributeName: 'src' });
    notify({ type: 'attributes', target: slide, attributeName: 'inert' });
    notify({ type: 'attributes', target: slide, attributeName: 'aria-hidden' });
    delete surfaceAttributes['data-open'];
    notify({ type: 'attributes', target: surface, attributeName: 'data-open' });
    surfaceAttributes['data-open'] = '';
    notify({ type: 'attributes', target: surface, attributeName: 'data-open' });
    notify({ type: 'childList', target: body, addedNodes: [], removedNodes: [portal] });
    expect(onChange).toHaveBeenCalledTimes(7);

    dispose();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('temporarily removes responsive candidates and ignores only its own source mutations', () => {
    let mutationCallback: MutationCallback | null = null;
    const fallback = 'https://pbs.twimg.com/media/first?format=jpg&name=small';
    const originalUrl = 'https://pbs.twimg.com/media/first?format=jpg&name=large';
    const candidates = `${fallback} 680w, ${originalUrl} 2048w`;

    class FakeImageElement extends FakeElement {
      src = fallback;
      srcset = candidates;
      removeAttribute(name: string) {
        if (name === 'srcset') this.srcset = '';
      }
      previousElementSibling = null;
      setAttribute = vi.fn();
    }

    class FakeMutationObserver {
      constructor(callback: MutationCallback) {
        mutationCallback = callback;
      }

      observe = vi.fn();
      disconnect = vi.fn();
      takeRecords = vi.fn(() => []);
    }

    vi.stubGlobal('Element', FakeElement);
    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLImageElement', FakeImageElement);
    vi.stubGlobal('MutationObserver', FakeMutationObserver);
    vi.stubGlobal('document', {
      querySelector: vi.fn(() => null),
      body: {},
    });
    vi.stubGlobal('history', {
      pushState: vi.fn(),
      replaceState: vi.fn(),
    });
    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });

    const onChange = vi.fn();
    const dispose = twitterAdapter.observe(onChange);
    const dialog = new FakeElement({ role: 'dialog', 'aria-labelledby': 'modal-header' });
    const element = new FakeImageElement({}, dialog);

    const target = { element: element as unknown as HTMLImageElement, key: 'first-image', originalUrl };
    const notify = (...names: string[]) => (mutationCallback as unknown as MutationCallback)(
      names.map(attributeName => ({ type: 'attributes', attributeName, target: element } as unknown as MutationRecord)),
      {} as MutationObserver,
    );

    twitterAdapter.applyImage(target, 'blob:translated');
    expect(element.src).toBe('blob:translated');
    expect(element.srcset).toBe('');
    notify('srcset', 'src');
    twitterAdapter.applyImage(target, 'blob:translated');
    twitterAdapter.applyImage(target, originalUrl);
    expect(element.srcset).toBe(candidates);
    expect(element.src).toBe(fallback);
    notify('srcset', 'src');
    expect(onChange).not.toHaveBeenCalled();

    element.srcset = `${originalUrl} 1200w`;
    notify('srcset');
    expect(onChange).toHaveBeenCalledOnce();
    twitterAdapter.applyImage(target, 'blob:translated');
    twitterAdapter.applyImage({ ...target, key: 'second-image' }, 'https://pbs.twimg.com/media/second');
    expect(element.srcset).toBe('');
    expect(element.src).toBe('https://pbs.twimg.com/media/second');
    dispose();
  });
});

describe('twitterAdapter.findImages', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function createModernViewer() {
    const rect = { left: 0, right: 1000, top: 0, bottom: 800, width: 1000, height: 800 };

    class FakeImageElement {
      private readonly attributes = new Map<string, string>();
      readonly currentSrc = '';
      container = '[role="listitem"]';
      closest = (selector: string) => selector.split(', ').includes(this.container) ? {} : null;

      constructor(readonly src: string) {}

      getBoundingClientRect = () => rect;
      getAttribute = (name: string) => this.attributes.get(name) ?? null;
      hasAttribute = (name: string) => this.attributes.has(name);
      setAttribute = (name: string, value: string) => this.attributes.set(name, value);
    }

    const images = [
      new FakeImageElement('https://pbs.twimg.com/media/modern-first?format=jpg&name=large'),
      new FakeImageElement('https://pbs.twimg.com/media/modern-second?format=png&name=large'),
    ];
    const slides = images.map(image => ({
      contains: (element: unknown) => element === image,
      querySelector: (selector: string) => selector === 'img' ? image : null,
      querySelectorAll: (selector: string) => selector === 'img' ? [image] : [],
    }));
    const state = {
      pathname: '/alice/status/123/photo/1',
      open: true,
      activeSlide: 0,
    };
    const dialog = {
      contains: (element: unknown) => images.includes(element as FakeImageElement),
      getBoundingClientRect: () => rect,
      matches: (selector: string) => state.open && selector === modernDialogSelector,
      querySelector: (selector: string) => (
        selector === modernActiveSlideSelector ? slides[state.activeSlide] ?? null : null
      ),
      querySelectorAll: (selector: string) => {
        if (selector === 'img') return images;
        if (selector === `${modernActiveSlideSelector} img`) return images.slice(state.activeSlide, state.activeSlide + 1);
        return [];
      },
    };

    vi.stubGlobal('location', state);
    vi.stubGlobal('HTMLImageElement', FakeImageElement);
    vi.stubGlobal('document', {
      // A previous or next slide can still cover the viewport center during a transition.
      elementFromPoint: () => images[(state.activeSlide + 1) % images.length],
      querySelectorAll: (selector: string) => (
        state.open && selector === modernDialogSelector ? [dialog] : []
      ),
    });
    vi.stubGlobal('window', {
      innerWidth: rect.width,
      innerHeight: rect.height,
      getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    });

    return { images, state };
  }

  it('selects a standalone XDS photo without picking media from sidebar posts', () => {
    const { images, state } = createModernViewer();
    state.activeSlide = -1;
    images[0].container = 'article';
    images[1].container = 'div';
    expect(twitterAdapter.findImages()).toEqual([expect.objectContaining({ element: images[1] })]);

    images[1].container = '[role="article"]';
    expect(twitterAdapter.findImages()).toEqual([]);
  });

  it('selects the active XDS slide while a neighboring slide crosses the viewport center', () => {
    const { images, state } = createModernViewer();

    expect(twitterAdapter.findImages()).toEqual([expect.objectContaining({
      element: images[0],
      key: 'status:123::https://pbs.twimg.com/media/modern-first?format=jpg',
      preferPageImage: true,
    })]);

    state.activeSlide = 1;
    state.pathname = '/alice/status/123/photo/2';
    expect(twitterAdapter.findImages()).toEqual([expect.objectContaining({
      element: images[1],
      key: 'status:123::https://pbs.twimg.com/media/modern-second?format=png',
    })]);
  });

  it('skips XDS surfaces off the photo route, when closed, and when no slide is active', () => {
    const { state } = createModernViewer();

    state.pathname = '/alice/status/123';
    expect(twitterAdapter.findImages()).toEqual([]);

    state.pathname = '/alice/status/123/photo/1';
    state.open = false;
    expect(twitterAdapter.findImages()).toEqual([]);

    state.open = true;
    state.activeSlide = -1;
    expect(twitterAdapter.findImages()).toEqual([]);
  });

  it('keeps display state separate when equal-sized carousel images swap into view', async () => {
    type Rect = {
      left: number;
      right: number;
      top: number;
      bottom: number;
      width: number;
      height: number;
    };

    class FakeElement {}

    class FakeImageElement extends FakeElement {
      currentSrc = '';
      previousElementSibling = null;
      private readonly attributes = new Map<string, string>();

      constructor(
        public src: string,
        public rect: Rect,
      ) {
        super();
      }

      getBoundingClientRect() {
        return this.rect;
      }

      getAttribute(name: string) {
        return this.attributes.get(name) ?? null;
      }

      hasAttribute(name: string) {
        return this.attributes.has(name);
      }

      removeAttribute(name: string) {
        this.attributes.delete(name);
      }

      setAttribute(name: string, value: string) {
        this.attributes.set(name, value);
      }
    }

    const centeredRect: Rect = {
      left: 200,
      right: 1000,
      top: 100,
      bottom: 700,
      width: 800,
      height: 600,
    };
    const offscreenRect: Rect = {
      left: -900,
      right: -100,
      top: 100,
      bottom: 700,
      width: 800,
      height: 600,
    };
    const firstImage = new FakeImageElement(
      'https://pbs.twimg.com/media/first?format=jpg&name=large',
      centeredRect,
    );
    const secondImage = new FakeImageElement(
      'https://pbs.twimg.com/media/second?format=jpg&name=large',
      offscreenRect,
    );
    const dialog = {
      contains: (element: unknown) => element === firstImage || element === secondImage,
      getBoundingClientRect: () => ({
        left: 0,
        right: 1200,
        top: 0,
        bottom: 800,
        width: 1200,
        height: 800,
      }),
      querySelector: vi.fn(() => null),
      querySelectorAll: vi.fn(() => [firstImage, secondImage]),
    };

    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLImageElement', FakeImageElement);
    vi.stubGlobal('document', {
      elementFromPoint: vi.fn(() => ({ closest: vi.fn(() => null) })),
      querySelectorAll: vi.fn((selector: string) => (
        selector === '[aria-labelledby="modal-header"][role="dialog"]' ? [dialog] : []
      )),
    });
    vi.stubGlobal('window', {
      innerWidth: 1200,
      innerHeight: 800,
      getComputedStyle: vi.fn(() => ({
        display: 'block',
        visibility: 'visible',
      })),
    });

    const firstTarget = twitterAdapter.findImages()[0];
    expect(firstTarget.preferPageImage).toBe(true);
    firstImage.currentSrc = firstImage.src.replace('name=large', 'name=orig');
    const upgradedFirstTarget = twitterAdapter.findImages()[0];
    expect(upgradedFirstTarget.originalUrl).toBe(firstTarget.originalUrl);
    expect(upgradedFirstTarget.element.currentSrc).toContain('name=orig');
    expect(upgradedFirstTarget.preferPageImage).toBe(true);
    firstImage.rect = offscreenRect;
    secondImage.rect = centeredRect;
    const secondTarget = twitterAdapter.findImages()[0];

    const store = new PhotoStateStore(200, { revokeObjectURL: vi.fn() });
    const firstState = store.ensure(firstTarget.key, firstTarget.originalUrl);
    firstState.translatedUrl = 'blob:first-translated';
    firstState.mode = 'translated';
    firstState.status = 'translated';
    const secondState = store.ensure(secondTarget.key, secondTarget.originalUrl);
    secondState.translatedUrl = 'blob:second-translated';
    secondState.mode = 'translated';
    secondState.status = 'translated';
    const controller = new ImageTranslationController(
      store,
      createImageTranslationExecutionArbiter(createImageTranslationExecutionModule({
        prepareExecution: prepareExecutionFromSettings(),
      })),
      {
        resolveTarget: (key) => key === firstTarget.key ? firstTarget : secondTarget,
        applyImage: vi.fn(),
        render: vi.fn(),
      },
    );

    await controller.handleTranslateClick(firstTarget);

    expect(firstState.mode).toBe('original');
    expect(firstState.status).toBe('showingOriginal');
    expect(secondState.mode).toBe('translated');
    expect(secondState.status).toBe('translated');
    expect(firstTarget.key).toContain('::https://pbs.twimg.com/media/first?format=jpg');
    expect(secondTarget.key).toContain('::https://pbs.twimg.com/media/second?format=jpg');
    expect(secondTarget.key).not.toBe(firstTarget.key);
  });

  it('treats the same media URL in different tweets as different images', () => {
    type Rect = {
      left: number;
      right: number;
      top: number;
      bottom: number;
      width: number;
      height: number;
    };

    class FakeElement {}

    class FakeImageElement extends FakeElement {
      currentSrc = '';
      previousElementSibling = null;
      private readonly attributes = new Map<string, string>();

      constructor(
        public src: string,
        private readonly rect: Rect,
      ) {
        super();
      }

      getBoundingClientRect() {
        return this.rect;
      }

      getAttribute(name: string) {
        return this.attributes.get(name) ?? null;
      }

      hasAttribute(name: string) {
        return this.attributes.has(name);
      }

      removeAttribute(name: string) {
        this.attributes.delete(name);
      }

      setAttribute(name: string, value: string) {
        this.attributes.set(name, value);
      }
    }

    const image = new FakeImageElement(
      'https://pbs.twimg.com/media/shared?format=jpg&name=large',
      {
        left: 100,
        right: 900,
        top: 100,
        bottom: 700,
        width: 800,
        height: 600,
      },
    );
    let statusLinks: Array<{ href: string; closest: () => unknown }> = [];
    const dialog = {
      contains: (element: unknown) => element === image,
      getBoundingClientRect: () => ({
        left: 0,
        right: 1000,
        top: 0,
        bottom: 800,
        width: 1000,
        height: 800,
      }),
      querySelector: vi.fn((selector: string) => (
        selector === 'a[href*="/status/"]' ? statusLinks[0] ?? null : null
      )),
      querySelectorAll: vi.fn((selector: string) => (
        selector === 'img' ? [image] : statusLinks
      )),
    };
    let activeDialog = dialog;
    const locationState = {
      hostname: 'x.com',
      pathname: '/alice/status/111/photo/1',
    };

    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLImageElement', FakeImageElement);
    vi.stubGlobal('location', locationState);
    vi.stubGlobal('document', {
      elementFromPoint: vi.fn(() => image),
      querySelectorAll: vi.fn((selector: string) => (
        selector === '[aria-labelledby="modal-header"][role="dialog"]' ? [activeDialog] : []
      )),
    });
    vi.stubGlobal('window', {
      innerWidth: 1000,
      innerHeight: 800,
      getComputedStyle: vi.fn(() => ({
        display: 'block',
        visibility: 'visible',
      })),
    });

    const firstKey = twitterAdapter.findImages()[0].key;
    locationState.pathname = '/bob/status/222/photo/1';
    const secondKey = twitterAdapter.findImages()[0].key;
    locationState.pathname = '/alice/status/111/photo/1';
    const reopenedFirstKey = twitterAdapter.findImages()[0].key;

    expect(secondKey).not.toBe(firstKey);
    expect(reopenedFirstKey).toBe(firstKey);

    locationState.pathname = '/home';
    statusLinks = [{
      href: 'https://x.com/quoted/status/999',
      closest: () => ({}),
    }];
    const quoteOnlyKey = twitterAdapter.findImages()[0].key;
    expect(quoteOnlyKey).not.toContain('status:999');
    expect(quoteOnlyKey).toContain('fallback:');

    activeDialog = {
      ...dialog,
      querySelector: vi.fn((selector: string) => (
        selector === 'a[href*="/status/"]' ? statusLinks[0] ?? null : null
      )),
      querySelectorAll: vi.fn((selector: string) => (
        selector === 'img' ? [image] : statusLinks
      )),
    };
    const reopenedFallbackKey = twitterAdapter.findImages()[0].key;
    expect(reopenedFallbackKey).toBe(quoteOnlyKey);

    statusLinks = [
      ...statusLinks,
      {
        href: 'https://x.com/alice/status/333',
        closest: () => null,
      },
    ];
    const linkedCurrentTweetKey = twitterAdapter.findImages()[0].key;
    expect(linkedCurrentTweetKey).toContain('status:333');
  });
});

describe('twitterAdapter.getTranslationContext', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the current XDS post and its quote without using another post from the viewer', () => {
    const bodySelector = 'div[dir="auto"].whitespace-pre-wrap';
    const quoteSelector = '[data-slot="embedded-tweet-frame"]';
    const currentBody = {
      innerText: '当前推文正文',
      closest: (selector: string) => selector === 'article' ? currentTweet : null,
    };
    const quotedBody = { innerText: '引用推文正文' };
    const unrelatedBody = {
      innerText: '不应选取的回复',
      closest: (selector: string) => selector === 'article' ? unrelatedTweet : null,
    };

    const quote = {
      contains: (element: unknown) => element === quotedBody || element === quotedLink,
      querySelector: (selector: string) => selector.includes(bodySelector) ? quotedBody : null,
    };
    const quotedLink = {
      href: 'https://x.com/quoted/status/456',
      closest: (selector: string) => selector.includes(quoteSelector) ? quote : null,
    };
    const currentTweet = {
      closest: () => null,
      matches: () => false,
      querySelectorAll: (selector: string) => {
        if (selector.includes(bodySelector)) return [currentBody, quotedBody];
        if (selector.includes(quoteSelector)) return [quote];
        if (selector === 'a[href$="/status/123"]') return [currentLink];
        if (selector === 'a[href$="/status/456"]') return [quotedLink];
        return [];
      },
    };
    const currentLink = {
      href: 'https://x.com/alice/status/123',
      closest: (selector: string) => selector === 'article' ? currentTweet : null,
    };
    const unrelatedTweet = {
      closest: () => null,
      matches: () => false,
      querySelectorAll: (selector: string) => {
        if (selector.includes(bodySelector)) return [unrelatedBody];
        if (selector === 'a[href$="/status/789"]') return [unrelatedLink];
        return [];
      },
    };
    const unrelatedLink = {
      href: 'https://x.com/reply/status/789',
      closest: (selector: string) => selector === 'article' ? unrelatedTweet : null,
    };
    const dialog = {
      matches: (selector: string) => selector === modernDialogSelector,
      querySelector: (selector: string) => selector === 'article' ? unrelatedTweet : null,
      querySelectorAll: (selector: string) => selector === 'article' ? [unrelatedTweet] : [],
    };
    const image = {
      closest: (selector: string) => selector.includes(modernDialogSelector) ? dialog : null,
    } as unknown as HTMLImageElement;

    vi.stubGlobal('location', { pathname: '/alice/status/123/photo/1' });
    vi.stubGlobal('document', {
      querySelectorAll: (selector: string) => selector === 'article' ? [unrelatedTweet, currentTweet] : [],
    });

    expect(twitterAdapter.getTranslationContext?.({
      element: image,
      key: 'status:123::https://pbs.twimg.com/media/modern-first?format=jpg',
      originalUrl: 'https://pbs.twimg.com/media/modern-first?format=jpg',
    })).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: '当前推文正文',
        quotedTweetText: '引用推文正文',
      },
    });
  });

  it('captures the current and quoted tweet bodies from the photo dialog', () => {
    class FakeElement {}

    const currentBody = Object.assign(new FakeElement(), {
      innerText: '今日の漫画😊\n@shinobu #翻訳 https://example.com',
    });
    const quotedBody = Object.assign(new FakeElement(), {
      innerText: '引用された投稿',
    });
    const quoteCard = Object.assign(new FakeElement(), {
      contains: vi.fn((node: unknown) => node === quotedBody),
      querySelector: vi.fn(() => null),
    });
    const tweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === '[data-testid="tweetText"]') return [currentBody, quotedBody];
        if (selector === '[role="link"]:has([data-testid="Tweet-User-Avatar"])') return [quoteCard];
        return [];
      }),
    });
    const dialog = Object.assign(new FakeElement(), {
      querySelector: vi.fn((selector: string) => (
        selector === 'article[data-testid="tweet"]' ? tweet : null
      )),
    });
    const image = Object.assign(new FakeElement(), {
      closest: vi.fn(() => dialog),
    }) as unknown as HTMLImageElement;

    vi.stubGlobal('HTMLElement', FakeElement);

    const result = twitterAdapter.getTranslationContext?.({
      element: image,
      key: 'tweet:123:image',
      originalUrl: 'https://pbs.twimg.com/media/example?format=jpg',
    });

    expect(result).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: '今日の漫画😊\n@shinobu #翻訳 https://example.com',
        quotedTweetText: '引用された投稿',
      },
    });
  });

  it('prefers the original body and falls back to a rendered X translation when the original is empty', () => {
    class FakeElement {}

    const currentOriginal = Object.assign(new FakeElement(), {
      innerText: '当前推文原文',
    });
    const currentTranslated = Object.assign(new FakeElement(), {
      innerText: '当前推文的 X 翻译',
    });
    const quotedOriginal = Object.assign(new FakeElement(), {
      innerText: '',
    });
    const quotedTranslated = Object.assign(new FakeElement(), {
      innerText: '引用推文的 X 翻译',
    });
    const quoteCard = Object.assign(new FakeElement(), {
      contains: vi.fn((node: unknown) => (
        node === quotedOriginal || node === quotedTranslated
      )),
      querySelector: vi.fn(() => null),
    });
    const tweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === '[data-testid="tweetText"]') {
          return [
            currentOriginal,
            currentTranslated,
            quotedOriginal,
            quotedTranslated,
          ];
        }
        if (selector === '[role="link"]:has([data-testid="Tweet-User-Avatar"])') {
          return [quoteCard];
        }
        return [];
      }),
    });
    const dialog = Object.assign(new FakeElement(), {
      querySelector: vi.fn((selector: string) => (
        selector === 'article[data-testid="tweet"]' ? tweet : null
      )),
    });
    const image = Object.assign(new FakeElement(), {
      closest: vi.fn(() => dialog),
    }) as unknown as HTMLImageElement;

    vi.stubGlobal('HTMLElement', FakeElement);

    expect(twitterAdapter.getTranslationContext?.({
      element: image,
      key: 'tweet:123:image',
      originalUrl: 'https://pbs.twimg.com/media/example?format=jpg',
    })).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: '当前推文原文',
        quotedTweetText: '引用推文的 X 翻译',
      },
    });
  });

  it('rejects partial context when a quoted tweet card cannot be read', () => {
    class FakeElement {}

    const currentBody = Object.assign(new FakeElement(), {
      innerText: '当前推文正文',
    });
    const unreadableQuoteCard = Object.assign(new FakeElement(), {
      contains: vi.fn(() => false),
      querySelector: vi.fn(() => null),
    });
    const tweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === '[data-testid="tweetText"]') return [currentBody];
        if (selector === '[role="link"]:has([data-testid="Tweet-User-Avatar"])') {
          return [unreadableQuoteCard];
        }
        return [];
      }),
    });
    const dialog = Object.assign(new FakeElement(), {
      querySelector: vi.fn((selector: string) => (
        selector === 'article[data-testid="tweet"]' ? tweet : null
      )),
    });
    const image = Object.assign(new FakeElement(), {
      closest: vi.fn(() => dialog),
    }) as unknown as HTMLImageElement;

    vi.stubGlobal('HTMLElement', FakeElement);

    const result = twitterAdapter.getTranslationContext?.({
      element: image,
      key: 'tweet:123:image',
      originalUrl: 'https://pbs.twimg.com/media/partial-context?format=jpg',
    });

    expect(result).toEqual({ status: 'unavailable' });
  });

  it('preserves blank lines in the rendered tweet body', () => {
    class FakeElement {}

    const currentBody = Object.assign(new FakeElement(), {
      innerText: '第一行\n\n\n第二行',
    });
    const tweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => (
        selector === '[data-testid="tweetText"]' ? [currentBody] : []
      )),
    });
    const dialog = Object.assign(new FakeElement(), {
      querySelector: vi.fn((selector: string) => (
        selector === 'article[data-testid="tweet"]' ? tweet : null
      )),
    });
    const image = Object.assign(new FakeElement(), {
      closest: vi.fn(() => dialog),
    }) as unknown as HTMLImageElement;

    vi.stubGlobal('HTMLElement', FakeElement);

    expect(twitterAdapter.getTranslationContext?.({
      element: image,
      key: 'tweet:123:image',
      originalUrl: 'https://pbs.twimg.com/media/example?format=jpg',
    })).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: '第一行\n\n\n第二行',
      },
    });
  });

  it('treats empty tweet bodies and media-only quoted tweets as legal empty context', () => {
    class FakeElement {}

    const currentBody = Object.assign(new FakeElement(), {
      innerText: '当前推文正文',
    });
    const quoteCard = Object.assign(new FakeElement(), {
      contains: vi.fn(() => false),
      querySelector: vi.fn((selector: string) => (
        selector === '[data-testid="tweetPhoto"], [data-testid="videoPlayer"], video'
          ? new FakeElement()
          : null
      )),
    });
    const tweetWithMediaQuote = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === '[data-testid="tweetText"]') return [currentBody];
        if (selector === '[role="link"]:has([data-testid="Tweet-User-Avatar"])') return [quoteCard];
        return [];
      }),
    });
    const emptyTweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn(() => []),
    });
    let activeTweet = tweetWithMediaQuote;
    const dialog = Object.assign(new FakeElement(), {
      querySelector: vi.fn((selector: string) => (
        selector === 'article[data-testid="tweet"]' ? activeTweet : null
      )),
    });
    const image = Object.assign(new FakeElement(), {
      closest: vi.fn(() => dialog),
    }) as unknown as HTMLImageElement;
    const target = {
      element: image,
      key: 'tweet:123:image',
      originalUrl: 'https://pbs.twimg.com/media/example?format=jpg',
    };

    vi.stubGlobal('HTMLElement', FakeElement);

    expect(twitterAdapter.getTranslationContext?.(target)).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: '当前推文正文',
        quotedTweetText: '',
      },
    });

    activeTweet = emptyTweet;
    expect(twitterAdapter.getTranslationContext?.(target)).toEqual({
      status: 'empty',
    });
  });

  it('uses cached or matching timeline context when the photo sidebar is absent', () => {
    type Rect = {
      left: number;
      right: number;
      top: number;
      bottom: number;
      width: number;
      height: number;
    };

    class FakeElement {}

    class FakeImageElement extends FakeElement {
      currentSrc = '';
      previousElementSibling = null;
      closest = vi.fn();
      private readonly attributes = new Map<string, string>();

      constructor(
        public src: string,
        private readonly rect: Rect,
      ) {
        super();
      }

      getBoundingClientRect() {
        return this.rect;
      }

      getAttribute(name: string) {
        return this.attributes.get(name) ?? null;
      }

      hasAttribute(name: string) {
        return this.attributes.has(name);
      }

      removeAttribute(name: string) {
        this.attributes.delete(name);
      }

      setAttribute(name: string, value: string) {
        this.attributes.set(name, value);
      }
    }

    const currentBody = Object.assign(new FakeElement(), {
      innerText: '侧边栏关闭前可见的推文正文',
    });
    const tweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => (
        selector === '[data-testid="tweetText"]' ? [currentBody] : []
      )),
    });
    const emptyTweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn(() => []),
    });
    const image = new FakeImageElement(
      'https://pbs.twimg.com/media/example?format=jpg&name=large',
      {
        left: 100,
        right: 900,
        top: 100,
        bottom: 700,
        width: 800,
        height: 600,
      },
    );
    let activeTweet: typeof tweet | null = tweet;
    const dialog = Object.assign(new FakeElement(), {
      contains: (element: unknown) => element === image,
      getBoundingClientRect: () => ({
        left: 0,
        right: 1000,
        top: 0,
        bottom: 800,
        width: 1000,
        height: 800,
      }),
      querySelector: vi.fn((selector: string) => (
        selector === 'article[data-testid="tweet"]' ? activeTweet : null
      )),
      querySelectorAll: vi.fn((selector: string) => (
        selector === 'img' ? [image] : []
      )),
    });
    image.closest.mockReturnValue(dialog);
    let timelineTweets: FakeElement[] = [];

    vi.stubGlobal('HTMLElement', FakeElement);
    vi.stubGlobal('HTMLImageElement', FakeImageElement);
    const locationState = {
      hostname: 'x.com',
      pathname: '/alice/status/123/photo/1',
    };
    vi.stubGlobal('location', locationState);
    vi.stubGlobal('document', {
      elementFromPoint: vi.fn(() => image),
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === '[aria-labelledby="modal-header"][role="dialog"]') return [dialog];
        if (selector === 'article[data-testid="tweet"]') return timelineTweets;
        return [];
      }),
    });
    vi.stubGlobal('window', {
      innerWidth: 1000,
      innerHeight: 800,
      getComputedStyle: vi.fn(() => ({
        display: 'block',
        visibility: 'visible',
      })),
    });

    const target = twitterAdapter.findImages()[0];
    activeTweet = null;

    expect(twitterAdapter.getTranslationContext?.(target)).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: '侧边栏关闭前可见的推文正文',
      },
    });

    locationState.pathname = '/bob/status/456/photo/1';
    const uncachedTarget = twitterAdapter.findImages()[0];
    expect(twitterAdapter.getTranslationContext?.(uncachedTarget)).toEqual({
      status: 'unavailable',
    });

    locationState.pathname = '/carol/status/789/photo/1';
    activeTweet = emptyTweet;
    const emptyTarget = twitterAdapter.findImages()[0];
    activeTweet = null;
    expect(twitterAdapter.getTranslationContext?.(emptyTarget)).toEqual({
      status: 'empty',
    });

    const unrelatedBody = Object.assign(new FakeElement(), {
      innerText: '不应作为上下文的其他推文',
    });
    const unrelatedStatusLink = {
      href: 'https://x.com/other/status/998',
      closest: vi.fn(() => null),
    };
    const unrelatedTweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === 'a[href*="/status/"]') return [unrelatedStatusLink];
        if (selector === '[data-testid="tweetText"]') return [unrelatedBody];
        return [];
      }),
    });
    const timelineBody = Object.assign(new FakeElement(), {
      innerText: 'timeline 中的当前推文正文',
    });
    const timelineQuotedBody = Object.assign(new FakeElement(), {
      innerText: 'timeline 中的引用推文正文',
    });
    const timelineQuoteCard = Object.assign(new FakeElement(), {
      contains: vi.fn((node: unknown) => node === timelineQuotedBody),
      querySelector: vi.fn(() => null),
    });
    const timelineStatusLink = {
      href: 'https://x.com/dave/status/999',
      closest: vi.fn(() => null),
    };
    const timelineQuotedStatusLink = {
      href: 'https://x.com/quoted/status/991',
      closest: vi.fn(() => timelineQuoteCard),
    };
    const timelineMediaImage = {
      src: 'https://pbs.twimg.com/media/example?format=jpg&name=small',
      currentSrc: '',
      closest: vi.fn(() => null),
    };
    const timelineTweet = Object.assign(new FakeElement(), {
      querySelectorAll: vi.fn((selector: string) => {
        if (selector === 'a[href*="/status/"]') {
          return [timelineQuotedStatusLink, timelineStatusLink];
        }
        if (selector === '[data-testid="tweetText"]') {
          return [timelineBody, timelineQuotedBody];
        }
        if (selector === '[role="link"]:has([data-testid="Tweet-User-Avatar"])') {
          return [timelineQuoteCard];
        }
        if (selector === 'img') return [timelineMediaImage];
        return [];
      }),
    });

    locationState.pathname = '/home';
    timelineTweets = [unrelatedTweet, timelineTweet];
    const timelineTarget = twitterAdapter.findImages()[0];
    timelineTweets = [];

    expect(twitterAdapter.getTranslationContext?.(timelineTarget)).toEqual({
      status: 'available',
      context: {
        source: 'x_tweet',
        currentTweetText: 'timeline 中的当前推文正文',
        quotedTweetText: 'timeline 中的引用推文正文',
      },
    });
  });
});
