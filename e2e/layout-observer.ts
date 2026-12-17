import type { Page } from '@playwright/test';

export type LayoutShift = {
  kind: 'element' | 'text';
  label: string;
  dx: number;
  dy: number;
  px: number;
  from: [number, number];
  to: [number, number];
  scrolled: [number, number];
  at: number;
};

export type LayoutReport = {
  unexpectedShiftPx: number;
  shifts: LayoutShift[];
  focusLosses: { lost: string; now: string; at: number }[];
  nativeCLS: number | 'unsupported';
  clsSources: string[];
  permitted: Record<string, number>;
  samples: number;
  tracked: number;
  interLoaded: boolean;
  interRendered: boolean;
};

type Observer = {
  report: () => LayoutReport;
  reset: () => void;
  settle: (frames: number) => Promise<void>;
  permit: (name: string, selector: string) => void;
  revoke: (name: string) => void;
};

type Tracked = { label: string; x: number; y: number; sx: number; sy: number };

const install = () => {
  const TRACK =
    'button, a[href], input, textarea, select, label, h1, h2, h3, p, li, dt, dd, img, svg, [role="tab"], [role="radio"], [role="status"], [role="alert"], [role="dialog"], [role="alertdialog"]';
  const CONTROL =
    'button, a[href], input, textarea, select, label, li, [role="tab"], [role="radio"]';
  const IGNORED =
    '.maplibregl-canvas-container, .maplibregl-marker, .maplibregl-control-container, .maplibregl-popup, .sr-only';
  const GEOMETRY =
    /^(?:transform|translate|rotate|scale|top|left|right|bottom|inset|width|height|margin|padding|all)/;

  const tracked = new Map<Node, Tracked>();
  const changed = new Set<Node>();
  const permits = new Map<string, string>();
  const permitted: Record<string, number> = {};
  let shifts: LayoutShift[] = [];
  let focusLosses: LayoutReport['focusLosses'] = [];
  let samples = 0;
  let pending = 0;
  let scheduled = false;
  let focused: Element | null = null;
  const clsEntries: PerformanceEntry[] = [];

  const supported =
    typeof PerformanceObserver !== 'undefined' &&
    PerformanceObserver.supportedEntryTypes.includes('layout-shift');
  const cls = supported
    ? new PerformanceObserver((list) => {
        clsEntries.push(...list.getEntries());
      })
    : null;
  cls?.observe({ type: 'layout-shift', buffered: true });

  const labelOf = (node: Node) => {
    const element = node instanceof Element ? node : node.parentElement;
    const role = element?.getAttribute('role');
    const name =
      element?.getAttribute('aria-label') ??
      (node.textContent ?? '').trim().replaceAll(/\s+/g, ' ');
    return `${element?.tagName.toLowerCase() ?? '#text'}${role ? `[${role}]` : ''}${node instanceof Text ? '#text' : ''} "${name.slice(0, 40)}"`;
  };

  const elementOf = (node: Node) =>
    node instanceof Element ? node : node.parentElement;

  const animated = () => {
    const moving = new Set<Element>();
    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || !effect.target) continue;
      if (animation.playState !== 'running') continue;
      const properties =
        animation instanceof CSSTransition
          ? [animation.transitionProperty]
          : effect.getKeyframes().flatMap((frame) => Object.keys(frame));
      if (properties.some((property) => GEOMETRY.test(property)))
        moving.add(effect.target);
    }
    return moving;
  };

  const exempt = (node: Node, moving: Set<Element>) => {
    if (changed.has(node)) return 'changed';
    const element = elementOf(node);
    if (!element) return 'changed';
    for (const [name, selector] of permits)
      if (element.closest(selector)) return name;
    for (let at: Element | null = element; at; at = at.parentElement)
      if (moving.has(at)) return 'animating';
    return null;
  };

  const scrollOf = (node: Node) => {
    let sx = window.scrollX;
    let sy = window.scrollY;
    for (let at = elementOf(node); at; at = at.parentElement) {
      sx += at.scrollLeft;
      sy += at.scrollTop;
    }
    return { sx, sy };
  };

  const rectOf = (node: Node) => {
    if (node instanceof Element) return node.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect();
  };

  const visible = (node: Node) => {
    const element = elementOf(node);
    if (!element?.isConnected || element.closest(IGNORED)) return false;
    if (!element.checkVisibility({ visibilityProperty: true })) return false;
    const rect = rectOf(node);
    return rect.width > 0 && rect.height > 0;
  };

  const candidates = () => {
    const nodes: Node[] = [...document.querySelectorAll(TRACK)];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT
    );
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      if ((node.nodeValue ?? '').trim() !== '') nodes.push(node);
    return nodes;
  };

  const resize = new ResizeObserver(() => {
    schedule(3);
  });

  const sample = () => {
    samples += 1;
    const moving = animated();
    const seen = new Set<Node>();
    for (const node of candidates()) {
      if (!visible(node)) continue;
      seen.add(node);
      const rect = rectOf(node);
      const { sx, sy } = scrollOf(node);
      const now = { label: labelOf(node), x: rect.x, y: rect.y, sx, sy };
      const before = tracked.get(node);
      tracked.set(node, now);
      if (!before) {
        if (node instanceof Element) resize.observe(node);
        continue;
      }
      const reason = exempt(node, moving);
      if (reason !== null) {
        if (reason !== 'changed' && reason !== 'animating')
          permitted[reason] = (permitted[reason] ?? 0) + 1;
        continue;
      }
      const rawX = now.x - before.x;
      const rawY = now.y - before.y;
      const dx =
        Math.abs(rawX) <= Math.abs(rawX + now.sx - before.sx)
          ? rawX
          : rawX + now.sx - before.sx;
      const dy =
        Math.abs(rawY) <= Math.abs(rawY + now.sy - before.sy)
          ? rawY
          : rawY + now.sy - before.sy;
      const px = Math.max(Math.abs(dx), Math.abs(dy));
      if (px > 0)
        shifts.push({
          kind: node instanceof Element ? 'element' : 'text',
          label: now.label,
          dx,
          dy,
          px,
          from: [before.x, before.y],
          to: [now.x, now.y],
          scrolled: [now.sx - before.sx, now.sy - before.sy],
          at: performance.now()
        });
    }
    for (const node of tracked.keys())
      if (!seen.has(node)) {
        tracked.delete(node);
        if (node instanceof Element) resize.unobserve(node);
      }
    changed.clear();
    const active = document.activeElement;
    if (focused && !focused.isConnected)
      focusLosses.push({
        lost: labelOf(focused),
        now: active ? labelOf(active) : 'none',
        at: performance.now()
      });
    focused = active;
  };

  const frame = () => {
    scheduled = false;
    sample();
    pending -= 1;
    if (pending > 0) {
      scheduled = true;
      requestAnimationFrame(frame);
    }
  };

  const schedule = (frames: number) => {
    pending = Math.max(pending, frames);
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(frame);
  };

  const affected = (record: MutationRecord): Node[] => {
    const target = record.target;
    if (record.type === 'characterData')
      return [target, ...(target.parentElement ? [target.parentElement] : [])];
    if (record.type === 'childList')
      return [
        target,
        ...[...target.childNodes].filter((child) => child instanceof Text)
      ];
    if (!(target instanceof Element) || !target.matches(CONTROL)) return [];
    const inside: Node[] = [];
    const walker = document.createTreeWalker(target);
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      inside.push(node);
    return inside;
  };

  const note = (records: MutationRecord[]) => {
    for (const record of records)
      for (const node of affected(record)) changed.add(node);
    schedule(3);
  };

  new MutationObserver(note).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true
  });
  addEventListener(
    'focusin',
    (event) => {
      focused = event.target instanceof Element ? event.target : null;
    },
    { capture: true }
  );
  document.fonts.addEventListener('loadingdone', () => {
    schedule(3);
  });
  addEventListener('resize', () => {
    schedule(3);
  });
  addEventListener(
    'scroll',
    () => {
      schedule(2);
    },
    { capture: true, passive: true }
  );

  const widthIn = (family: string) => {
    const probe = document.createElement('span');
    probe.textContent = 'Drop pot · Gear · Past trips';
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:600 17px ${family}`;
    document.body.append(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width;
  };

  const interFaces = () =>
    [...document.fonts].filter((face) =>
      face.family.replaceAll(/['"]/g, '').includes('Inter Variable')
    );

  const observer: Observer = {
    report: () => {
      if (cls) clsEntries.push(...cls.takeRecords());
      const counted = clsEntries.filter(
        (entry) =>
          !(entry as PerformanceEntry & { hadRecentInput: boolean })
            .hadRecentInput
      ) as (PerformanceEntry & {
        value: number;
        sources: {
          node?: Node | null;
          previousRect: DOMRectReadOnly;
          currentRect: DOMRectReadOnly;
        }[];
      })[];
      const box = ({ x, y, width, height }: DOMRectReadOnly) =>
        `${String(x)},${String(y)} ${String(width)}x${String(height)}`;
      return {
        unexpectedShiftPx: Math.max(0, ...shifts.map(({ px }) => px)),
        shifts: [...shifts].sort((a, b) => b.px - a.px).slice(0, 20),
        focusLosses,
        nativeCLS: cls
          ? counted.reduce((sum, entry) => sum + entry.value, 0)
          : 'unsupported',
        clsSources: counted.flatMap((entry) =>
          entry.sources.map(
            (source) =>
              `${source.node ? labelOf(source.node) : 'unknown'} ${box(source.previousRect)} -> ${box(source.currentRect)} at ${String(Math.round(entry.startTime))}`
          )
        ),
        permitted: { ...permitted },
        samples,
        tracked: tracked.size,
        interLoaded: interFaces().some((face) => face.status === 'loaded'),
        interRendered:
          getComputedStyle(document.body).fontFamily.includes(
            'Inter Variable Web'
          ) &&
          widthIn('"Inter Variable Web", monospace') !== widthIn('monospace')
      };
    },
    reset: () => {
      if (cls) cls.takeRecords();
      clsEntries.length = 0;
      shifts = [];
      focusLosses = [];
      for (const key of Object.keys(permitted))
        Reflect.deleteProperty(permitted, key);
    },
    settle: (frames) =>
      new Promise<void>((done) => {
        schedule(frames);
        const wait = () => {
          if (pending > 0) requestAnimationFrame(wait);
          else done();
        };
        requestAnimationFrame(wait);
      }),
    permit: (name, selector) => {
      permits.set(name, selector);
    },
    revoke: (name) => {
      permits.delete(name);
    }
  };
  Object.assign(window, { krabLayout: observer });
  schedule(3);
};

export const observeLayout = (page: Page) => page.addInitScript(install);

export const settleLayout = (page: Page, frames = 4) =>
  page.evaluate(
    (count) =>
      (window as unknown as { krabLayout: Observer }).krabLayout.settle(count),
    frames
  );

export const layoutReport = async (page: Page) => {
  await settleLayout(page);
  return page.evaluate(() =>
    (window as unknown as { krabLayout: Observer }).krabLayout.report()
  );
};

export const resetLayout = async (page: Page) => {
  await settleLayout(page);
  await page.evaluate(() => {
    (window as unknown as { krabLayout: Observer }).krabLayout.reset();
  });
};

export const permitLayout = (page: Page, name: string, selector: string) =>
  page.evaluate(
    ([key, scope]) => {
      (window as unknown as { krabLayout: Observer }).krabLayout.permit(
        key,
        scope
      );
    },
    [name, selector] as const
  );

export const revokeLayout = (page: Page, name: string) =>
  page.evaluate((key) => {
    (window as unknown as { krabLayout: Observer }).krabLayout.revoke(key);
  }, name);
