<script lang="ts">
  import Icon from '#lib/shared/Icon.svelte';
  import { FOCUS_INSET, PRESS } from '#lib/shared/control-states.js';
  import type {
    Map as MapLibre,
    Marker,
    GeoJSONSource,
    LngLatLike,
    StyleSpecification
  } from 'maplibre-gl';
  import { Effect } from 'effect';
  import { tick, untrack, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { SvelteMap } from 'svelte/reactivity';
  import { Button } from '@ui-sdk/svelte/button';
  import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger
  } from '@ui-sdk/svelte/popover';
  import type { LatLon } from '#lib/shared/lat-lon.js';
  import {
    coastBounds,
    loadCoast,
    readCoast,
    type Coast,
    type Bounds
  } from './coast';
  import { accuracyArea } from './accuracy';
  import { clearShift, overlapOf, type Rect } from './clear-shift';
  import {
    ACCURACY_SOURCE,
    TRACK_SOURCE,
    trackData,
    type TrackPoint,
    coastStyle,
    baseStyle,
    isOverlay,
    noBaseStyle,
    SEA_LAYER,
    seaColor,
    streetPaint,
    tileOutage,
    type Accuracy,
    type Outage,
    type Theme
  } from './base-style';
  import { MAX_ZOOM, spotsAt, zoomToSeparate, type Spot } from './groups';
  import type { Camera, MapPlace, MyPosition } from './types';

  const SHOW_ZOOM = 15;
  const MY_EXTENT = { left: 30, right: 30, up: 30, down: 30 };
  const zoomOptions = () =>
    matchMedia('(prefers-reduced-motion: reduce)').matches
      ? { duration: 0 }
      : { duration: 160, easing: (t: number) => 1 - (1 - t) ** 3 };
  const OVERVIEW_MAX_ZOOM = 17;
  const ME_ORDER = 1;
  const MIN_ZOOM = 0;
  const MIN_FIT_SPAN = 48;
  const CLEAR_GAP = 8;
  const FOCUS_REACH = 11;
  const ICON_BUTTON = `flex h-11 w-full touch-manipulation landscape-map:w-11 items-center justify-center ${FOCUS_INSET} ${PRESS} active:bg-muted`;
  const CREDITS_HOLD_MS = 5000;
  const CONTEXT_RESTORE_MS = 5000;
  const CREDIT_LINK = `flex min-h-11 items-center px-3 text-base underline underline-offset-3 ${FOCUS_INSET}`;
  const SAFE_EDGE_SLACK = 1 + 1e-6;
  const MOUNT_REACH = 2;
  const MOUNT_MARGIN_PX = 2048;
  const TILE_PX = 512;
  const OUTAGE_NOTICE: Record<Outage, string> = {
    offline: 'Map offline',
    unexplained: "Map can't load",
    'not-answering': 'Map service not answering'
  };

  let {
    camera = $bindable(null),
    places,
    track = [],
    me,
    locate = true,
    headingDeg = null,
    show,
    selected = $bindable(null),
    keepSelectionOnPan,
    onshown,
    label,
    face,
    beside,
    onactivate,
    controls,
    wideControls = false,
    crewShown = false,
    failure,
    status = null,
    keepClear = null,
    fitLabel = 'Show all gear',
    active = true
  }: {
    camera?: Camera | null;
    places: MapPlace[];
    track?: readonly TrackPoint[];
    me: MyPosition | null;
    locate?: boolean;
    headingDeg?: number | null;
    show: string | null;
    selected?: string | null;
    keepSelectionOnPan: boolean;
    onshown: () => void;
    label: (spot: Spot) => string;
    face: Snippet<[spot: Spot, selected: boolean]>;
    beside?: Snippet<[spot: Spot]>;
    onactivate: (spot: Spot) => void;
    controls?: Snippet;
    wideControls?: boolean;
    crewShown?: boolean;
    failure?: Snippet;
    status?: string | null;
    keepClear?: string | null;
    fitLabel?: string;
    active?: boolean;
  } = $props();

  type Renderer = typeof import('./renderer');

  let container = $state<HTMLDivElement>();
  let renderer = $state.raw<Renderer | 'idle' | 'loading'>('idle');
  let map: MapLibre | null = null;
  let coast = $state.raw<Coast | null>(null);
  let manual: Coast | null = null;
  let readTile: Awaited<ReturnType<typeof loadCoast>> | null = null;
  const protocol = 'krab' + crypto.randomUUID().replaceAll('-', '');
  let inBounds = $state(false);
  const checkArea = () => {
    if (!coast || !map) return;
    const at = map.getCenter().wrap();
    const [w, s, e, n] = coastBounds(coast.clip);
    inBounds =
      map.getZoom() >= 6 &&
      at.lat >= s &&
      at.lat <= n &&
      at.lng >= w &&
      at.lng <= e;
  };
  export const viewport = (): Bounds | null => {
    const bounds = map?.getBounds();
    return bounds
      ? [
          bounds.getWest(),
          bounds.getSouth(),
          bounds.getEast(),
          bounds.getNorth()
        ]
      : null;
  };
  const focusArea = (area: Coast) => {
    const [w, s, e, n] = coastBounds(area.clip);
    leaveOverview();
    map?.fitBounds(
      [
        [w, s],
        [e, n]
      ],
      { padding: 24, duration: 0 }
    );
  };
  export const showCoast = (area: Coast | null) => {
    manual = area;
    if (!map) {
      if (area) openMap();
      return;
    }
    if (area) focusArea(area);
    void apply();
  };
  let ready = $state(false);
  let failed = $state(false);
  let availability = $state<'available' | Outage>('available');
  let loadingStyle = $state(false);
  let online = $state(true);
  let generation = 0;
  let request: AbortController | null = null;
  let awaitingStyle = false;
  let baseSources = new Set<string>();
  let appliedStyle: string | null = null;
  let staleStyle = false;
  let asleep = false;
  let creditsHold: ReturnType<typeof setTimeout> | undefined;
  let reachable = $state.raw<((at: LatLon) => boolean) | null>(null);
  let culledAt: { at: LatLon; zoom: number } | null = null;
  let focusedKey = $state<string | null>(null);
  let zoom = $state(camera?.zoom ?? 2);
  let overview = untrack(() => camera === null);
  let framePending = false;
  let topCapsule = $state<HTMLDivElement>();
  let cameraCapsule = $state<HTMLDivElement>();
  let notice = $state<HTMLDivElement>();
  let statusNote = $state<HTMLParagraphElement>();
  const statusCover = $derived(status ? statusNote : undefined);
  const noticeText = $derived.by(() => {
    if (coast) return inBounds ? 'Saved map' : 'Outside saved map';
    if (!online && availability === 'unexplained') return OUTAGE_NOTICE.offline;
    if (availability !== 'available') return OUTAGE_NOTICE[availability];
    return loadingStyle ? 'Loading map' : null;
  });
  const canRetry = $derived(
    !loadingStyle &&
      online &&
      (availability === 'unexplained' || availability === 'not-answering')
  );
  let root = $state<HTMLDivElement>();
  let chip = $state<HTMLButtonElement>();
  let creditsFolded = $state(false);
  const foldCredits = () => {
    creditsFolded = true;
  };
  const isSelected = (ids: string[]) =>
    selected !== null && ids.includes(selected);
  let latest: Accuracy = accuracyArea(null, 0, false);
  let theme: Theme = 'light';
  const paintTheme = (target: MapLibre | null) => {
    const style = target?.getStyle();
    if (!target || !style) return;
    if (target.getLayer(SEA_LAYER))
      target.setPaintProperty(SEA_LAYER, 'background-color', seaColor(theme));
    for (const { id, property, value } of streetPaint(style.layers, theme))
      target.setPaintProperty(id, property, value);
  };
  const markers = new SvelteMap<string, Marker>();
  const triggers = new SvelteMap<string, HTMLButtonElement>();

  const accuracy = $derived(
    me?.current
      ? accuracyArea(me.at, me.accuracyM, me.rough)
      : accuracyArea(null, 0, false)
  );

  const featured = $derived(
    [selected, keepClear].filter((id): id is string => id !== null)
  );
  const spots = $derived(spotsAt(places, zoom, featured));
  const pinned = $derived(
    new Set([...featured, ...(show === null ? [] : [show])])
  );
  const isPinned = (spot: Spot) =>
    spot.key === focusedKey || spot.ids.some((id) => pinned.has(id));
  const mounted = $derived.by(() => {
    const inReach = reachable;
    if (!inReach) return spots;
    return spots.filter((spot) => inReach(spot.at) || isPinned(spot));
  });
  const reach = $derived(
    [
      ...places.map(({ leading }) => leading(places.length - 1)),
      ...(me ? [MY_EXTENT] : [])
    ].reduce(
      (most, box) => ({
        up: Math.max(most.up, box.up),
        down: Math.max(most.down, box.down),
        side: Math.max(most.side, box.left, box.right)
      }),
      { up: 0, down: 0, side: 0 }
    )
  );
  const spotOf = $derived(
    new Map(spots.flatMap((spot) => spot.ids.map((id) => [id, spot] as const)))
  );

  const lngLat = (at: LatLon): LngLatLike => [at.lon, at.lat];

  const lonSpan = (lons: number[]) => {
    const sorted = [...lons].sort((a, b) => a - b);
    const gapAfter = (index: number) =>
      (sorted[(index + 1) % sorted.length] ?? 0) -
      (sorted[index] ?? 0) +
      360 * Number(index === sorted.length - 1);
    const widest = sorted.reduce(
      (best, _, index) => (gapAfter(index) > gapAfter(best) ? index : best),
      sorted.length - 1
    );
    const west = sorted[(widest + 1) % sorted.length] ?? 0;
    const east = sorted[widest] ?? 0;
    return { west, east: east < west ? east + 360 : east };
  };

  const squeeze = (
    near: { cover: number; reach: number },
    far: { cover: number; reach: number },
    size: number
  ) => {
    const room = Math.max(0, size - MIN_FIT_SPAN);
    const cover = near.cover + far.cover;
    const reach = near.reach + far.reach;
    if (cover + reach <= room) {
      return [near.cover + near.reach, far.cover + far.reach] as const;
    }
    if (cover <= room) {
      const share = (room - cover) / reach;
      return [
        near.cover + near.reach * share,
        far.cover + far.reach * share
      ] as const;
    }
    const scale = room / cover;
    return [near.cover * scale, far.cover * scale] as const;
  };

  const safeArea = () => {
    const area = container?.getBoundingClientRect();
    if (!area) return 0;
    const credits = chip?.getBoundingClientRect();
    const controlsLeft = Math.min(
      ...[topCapsule, cameraCapsule, statusCover].flatMap((cover) =>
        cover ? [cover.getBoundingClientRect().left] : []
      )
    );
    const told = notice?.getBoundingClientRect();
    const [up, down] = squeeze(
      { cover: told ? told.bottom - area.top + CLEAR_GAP : 0, reach: reach.up },
      {
        cover: credits ? area.bottom - credits.top + CLEAR_GAP : 0,
        reach: reach.down
      },
      area.height
    );
    const [left, right] = squeeze(
      { cover: 0, reach: reach.side },
      {
        cover: Number.isFinite(controlsLeft)
          ? area.right - controlsLeft + CLEAR_GAP
          : 0,
        reach: reach.side
      },
      area.width
    );
    return { top: up, bottom: down, left, right };
  };

  const fitCanvas = () => {
    const canvas = map?.getCanvas();
    if (
      canvas &&
      container &&
      (canvas.clientWidth !== container.clientWidth ||
        canvas.clientHeight !== container.clientHeight)
    )
      map?.resize();
  };

  const marginOf = (size: number) =>
    Math.max(MOUNT_REACH * size, MOUNT_MARGIN_PX);

  const cull = () => {
    if (!map || !active) return;
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    const at = map.getCenter();
    const zoomNow = map.getZoom();
    const halfLon =
      ((width / 2 + marginOf(width)) / (TILE_PX * 2 ** zoomNow)) * 360;
    const north = map.unproject([width / 2, -marginOf(height)]).lat;
    const south = map.unproject([width / 2, height + marginOf(height)]).lat;
    culledAt = { at: { lat: at.lat, lon: at.lng }, zoom: zoomNow };
    reachable =
      halfLon >= 180
        ? (place) => place.lat <= north && place.lat >= south
        : (place) =>
            Math.abs(((((place.lon - at.lng) % 360) + 540) % 360) - 180) <=
              halfLon &&
            place.lat <= north &&
            place.lat >= south;
  };

  const cullIfFar = () => {
    if (!map || !culledAt) return;
    const { clientWidth: width, clientHeight: height } = map.getContainer();
    const was = map.project(lngLat(culledAt.at));
    if (
      Math.abs(map.getZoom() - culledAt.zoom) >= 1 ||
      Math.abs(was.x - width / 2) > marginOf(width) / 2 ||
      Math.abs(was.y - height / 2) > marginOf(height) / 2
    )
      cull();
  };

  const frame = () => {
    if (!map || !active) return;
    fitCanvas();
    const targets = [
      ...places.map((place) => place.at),
      ...track,
      ...(me ? [me.at] : [])
    ];
    if (targets.length === 0) return;
    const { west, east } = lonSpan(targets.map((at) => at.lon));
    const lats = targets.map((at) => at.lat);
    if (west === east && Math.min(...lats) === Math.max(...lats)) {
      map.jumpTo({ center: lngLat(targets[0]), zoom: SHOW_ZOOM });
    } else {
      map.fitBounds(
        [
          [west, Math.min(...lats)],
          [east, Math.max(...lats)]
        ],
        { padding: safeArea(), maxZoom: OVERVIEW_MAX_ZOOM, duration: 0 }
      );
    }
    settle();
    if (keepClear && !reveal(keepClear)) {
      separate(keepClear);
      reveal(keepClear);
    }
  };

  const frameSoon = async () => {
    await tick();
    if (overview) frame();
  };

  const outsideSafeArea = (padding: ReturnType<typeof safeArea>) => {
    const { clientWidth, clientHeight } = map?.getContainer() ?? {
      clientWidth: 0,
      clientHeight: 0
    };
    return ({ at }: MapPlace) => {
      if (!map || padding === 0) return false;
      const { lng } = map.getCenter();
      const point = map.project([
        at.lon + 360 * Math.round((lng - at.lon) / 360),
        at.lat
      ]);
      return (
        point.x < padding.left - SAFE_EDGE_SLACK ||
        point.y < padding.top - SAFE_EDGE_SLACK ||
        point.x > clientWidth - padding.right + SAFE_EDGE_SLACK ||
        point.y > clientHeight - padding.bottom + SAFE_EDGE_SLACK
      );
    };
  };

  const coversIn = (area: DOMRect, without?: HTMLElement): Rect[] =>
    [chip, topCapsule, cameraCapsule, notice, statusCover].flatMap(
      (element) => {
        const box =
          element === without ? undefined : element?.getBoundingClientRect();
        return box
          ? [
              {
                left: box.left - area.left - CLEAR_GAP,
                right: box.right - area.left + CLEAR_GAP,
                top: box.top - area.top - CLEAR_GAP,
                bottom: box.bottom - area.top + CLEAR_GAP
              }
            ]
          : [];
      }
    );

  const drawnOf = ({ at, box }: Pick<Spot, 'at' | 'box'>): Rect | null => {
    if (!map) return null;
    const { lng } = map.getCenter();
    const point = map.project([
      at.lon + 360 * Math.round((lng - at.lon) / 360),
      at.lat
    ]);
    return {
      left: point.x - box.left,
      right: point.x + box.right,
      top: point.y - box.up,
      bottom: point.y + box.down
    };
  };

  const shiftToClear = (
    drawn: Rect[],
    area: DOMRect,
    across: boolean,
    without?: HTMLElement
  ) =>
    clearShift(
      drawn,
      area,
      across,
      coversIn(area),
      without ? coversIn(area, without) : null
    );

  const clearOf = (cover: HTMLElement, across: boolean) => {
    if (!active) return;
    const area = container?.getBoundingClientRect();
    if (!area) return;
    const box = cover.getBoundingClientRect();
    const block = {
      left: box.left - area.left - CLEAR_GAP,
      right: box.right - area.left + CLEAR_GAP,
      top: box.top - area.top - CLEAR_GAP,
      bottom: box.bottom - area.top + CLEAR_GAP
    };
    const drawn = [
      ...spots,
      ...(me ? [{ at: me.at, box: MY_EXTENT }] : [])
    ].flatMap((spot) => {
      const shown = drawnOf(spot);
      return shown ? [shown] : [];
    });
    if (drawn.every((shown) => overlapOf(shown, block) === 0)) return;
    shiftBy(shiftToClear(drawn, area, across, cover));
  };

  const separate = (id: string) => {
    const place = places.find((candidate) => candidate.id === id);
    if (!map || !place || (spotOf.get(id)?.ids.length ?? 0) < 2) return;
    map.jumpTo({
      center: lngLat(place.at),
      zoom: zoomToSeparate(places, id, map.getZoom(), MAX_ZOOM)
    });
  };

  const moves = (
    shift: { dx: number; dy: number } | null
  ): shift is { dx: number; dy: number } =>
    shift !== null && (shift.dx !== 0 || shift.dy !== 0);

  const shiftBy = (shift: { dx: number; dy: number } | null) => {
    if (!map || !moves(shift)) return;
    const middle = map.project(map.getCenter());
    map.jumpTo({
      center: map.unproject([middle.x - shift.dx, middle.y - shift.dy])
    });
  };

  const hideOffscreen = () => {
    if (!active) return;
    const area = container?.getBoundingClientRect();
    if (!map || !area) return;
    for (const spot of mounted) {
      const node = markers.get(spot.key)?.getElement();
      const drawn = drawnOf(spot);
      if (!node || !drawn) continue;
      const away =
        drawn.right < 0 ||
        drawn.bottom < 0 ||
        drawn.left > area.width ||
        drawn.top > area.height;
      if (away && node.contains(document.activeElement)) {
        map.getCanvas().focus();
      }
      node.inert = away;
    }
  };

  const settle = () => {
    const area = container?.getBoundingClientRect();
    if (!area) return;
    const drawn = spots.map(drawnOf).filter((box) => box !== null);
    shiftBy(shiftToClear(drawn, area, false));
  };

  const revealDrawn = (drawn: Rect | null) => {
    const area = container?.getBoundingClientRect();
    if (!area || !drawn) return false;
    const shift = shiftToClear([drawn], area, true);
    shiftBy(shift);
    return shift?.hidden === 0;
  };

  const revealFocused = (event: FocusEvent) => {
    const area = container?.getBoundingClientRect();
    const target = event.target;
    if (
      !area ||
      !(target instanceof HTMLElement) ||
      !target.matches(':focus-visible')
    )
      return;
    const box = target.getBoundingClientRect();
    const key = target.closest<HTMLElement>('[data-place]')?.dataset['place'];
    const spot = spots.find((candidate) => candidate.key === key);
    const drawn = (spot && drawnOf(spot)) ?? {
      left: box.left - area.left,
      right: box.right - area.left,
      top: box.top - area.top,
      bottom: box.bottom - area.top
    };
    const shift = shiftToClear(
      [
        {
          left: Math.min(box.left - area.left, drawn.left) - FOCUS_REACH,
          right: Math.max(box.right - area.left, drawn.right) + FOCUS_REACH,
          top: Math.min(box.top - area.top, drawn.top) - FOCUS_REACH,
          bottom: Math.max(box.bottom - area.top, drawn.bottom) + FOCUS_REACH
        }
      ],
      area,
      true
    );
    if (moves(shift)) leaveOverview();
    shiftBy(shift);
  };

  const reveal = (id: string) => {
    const spot = spotOf.get(id);
    return revealDrawn(spot ? drawnOf(spot) : null);
  };

  const revealSoon = async (id: string) => {
    await tick();
    reveal(id);
  };

  const leaveOverview = () => {
    overview = false;
    framePending = false;
  };

  const showAll = () => {
    selected = null;
    overview = true;
    camera = null;
    frame();
  };

  const centreOn = (at: LatLon, atZoom = SHOW_ZOOM) => {
    leaveOverview();
    map?.jumpTo({
      center: lngLat(at),
      zoom: Math.max(map.getZoom(), atZoom)
    });
  };

  const startGeneration = () => {
    generation += 1;
    request?.abort();
    request = null;
    loadingStyle = false;
    awaitingStyle = false;
    baseSources = new Set();
    return generation;
  };

  const styleIdentity = (style: StyleSpecification) =>
    JSON.stringify({
      ...style,
      sources: { ...style.sources, [ACCURACY_SOURCE]: null }
    });

  const apply = async () => {
    if (!active) {
      staleStyle = true;
      return;
    }
    staleStyle = false;
    const current = startGeneration();
    const loading = new AbortController();
    request = loading;
    loadingStyle = true;
    const street =
      manual || !online ? null : await baseStyle(latest, theme, loading.signal);
    const area =
      manual ??
      (!street || street.outage ? await readCoast().catch(() => null) : null);
    const data = area ? await loadCoast(area).catch(() => null) : null;
    const next =
      area && data
        ? coastStyle(latest, theme, protocol, coastBounds(area.clip))
        : (street ?? (await baseStyle(latest, theme, loading.signal)));
    if (!map || current !== generation) return;
    readTile = data;
    coast = data ? area : null;
    if (coast) {
      availability = 'available';
      if (manual) focusArea(coast);
      checkArea();
    }
    request = null;
    loadingStyle = false;
    const sources = new Set(
      Object.keys(next.style.sources).filter((id) => !isOverlay(id))
    );
    const identity = styleIdentity(next.style);
    if (identity === appliedStyle && map.isStyleLoaded()) {
      baseSources = sources;
      for (const source of sources) map.refreshTiles(source);
    } else {
      map.setStyle(next.style, { diff: false });
      awaitingStyle = true;
      baseSources = sources;
      appliedStyle = identity;
    }
    if (next.outage) availability = next.outage;
  };

  const fallBack = () => {
    startGeneration();
    coast = null;
    readTile = null;
    appliedStyle = null;
    map?.setStyle(noBaseStyle(latest, theme), { diff: false });
    availability = 'not-answering';
  };

  const holdCredits = () => {
    clearTimeout(creditsHold);
    creditsHold = setTimeout(foldCredits, CREDITS_HOLD_MS);
  };

  const sleep = () => {
    asleep = true;
    clearTimeout(creditsHold);
    if (!request) return;
    startGeneration();
    staleStyle = true;
  };

  const wake = () => {
    if (!map || !asleep) return;
    asleep = false;
    fitCanvas();
    creditsFolded = false;
    holdCredits();
    cull();
    if (staleStyle || (online && availability !== 'available')) void apply();
    if (overview) void frameSoon();
    else void tick().then(hideOffscreen);
  };

  const fromBase = (sourceId: unknown) =>
    typeof sourceId === 'string' && baseSources.has(sourceId);

  type Placed = { at: LatLon; ids?: readonly string[] };

  const marker = (node: HTMLElement, shown: Placed) => {
    if (!map || typeof renderer !== 'object') return {};
    let current = shown;
    const placed = new renderer.Marker({ element: node })
      .setLngLat(lngLat(shown.at))
      .addTo(map);
    const id = node.dataset['place'];
    if (id) markers.set(id, placed);
    return {
      update: (next: Placed) => {
        current = next;
        placed.setLngLat(lngLat(next.at));
      },
      destroy: () => {
        const held = node.contains(document.activeElement)
          ? (current.ids ?? [])
          : [];
        if (id && markers.get(id) === placed) markers.delete(id);
        placed.remove();
        if (held.length > 0)
          void tick().then(() => {
            if (document.activeElement === document.body)
              (focusTarget(held) ?? canvas())?.focus();
          });
      }
    };
  };

  const trigger =
    (key: string): Attachment<HTMLButtonElement> =>
    (node) => {
      triggers.set(key, node);
      return () => {
        if (triggers.get(key) === node) triggers.delete(key);
      };
    };

  export const canvas = (): HTMLElement | null => map?.getCanvas() ?? null;

  export const focusTarget = (ids: readonly string[]): HTMLElement | null => {
    const shown = ids.flatMap((id) => {
      const spot = spotOf.get(id);
      const button = spot && triggers.get(spot.key);
      return button ? [button] : [];
    });
    if (shown.length === 0) return null;
    return shown.find((button) => !button.closest('[inert]')) ?? canvas();
  };

  const showPlace = async (id: string) => {
    const place = places.find((candidate) => candidate.id === id);
    fitCanvas();
    if (place && map) {
      const from = Math.max(map.getZoom(), SHOW_ZOOM);
      selected = id;
      centreOn(place.at, zoomToSeparate(places, id, from, MAX_ZOOM));
    }
    await tick();
    reveal(id);
    await tick();
    hideOffscreen();
    focusTarget([id])?.focus();
    onshown();
  };

  const openMap = () => {
    if (renderer !== 'idle') return;
    renderer = 'loading';
    void import('./renderer').then(
      (loaded) => {
        renderer = loaded;
      },
      () => {
        failed = true;
      }
    );
  };

  const changeZoom = (step: 1 | -1) => {
    if (step > 0 ? zoom >= MAX_ZOOM : zoom <= MIN_ZOOM) return;
    leaveOverview();
    if (!map) {
      zoom += step;
      openMap();
    } else if (step > 0) map.zoomIn(zoomOptions());
    else map.zoomOut(zoomOptions());
  };

  const mount = (loaded: Renderer) => {
    const host = container;
    if (!host) return;
    const scheme = matchMedia('(prefers-color-scheme: dark)');
    theme = scheme.matches ? 'dark' : 'light';
    const created = Effect.runSync(
      Effect.orElseSucceed(
        Effect.try(
          () =>
            new loaded.Map({
              container: host,
              style: noBaseStyle(latest, theme),
              center: camera ? lngLat(camera.center) : [0, 0],
              zoom,
              minZoom: MIN_ZOOM,
              maxZoom: MAX_ZOOM,
              bearing: 0,
              pitch: 0,
              maxPitch: 0,
              dragRotate: false,
              touchPitch: false,
              pitchWithRotate: false,
              rollEnabled: false,
              attributionControl: false,
              trackResize: false,
              locale: { 'Map.Title': 'Map view' }
            })
        ),
        () => null
      )
    );
    if (!created) {
      failed = true;
      return;
    }
    loaded.addProtocol(protocol, ({ url }) =>
      Promise.resolve({
        data: readTile?.(url.slice(protocol.length + 3)) ?? new ArrayBuffer(0)
      })
    );
    let contextLost = false;
    let restoreWait: ReturnType<typeof setTimeout> | undefined;
    const giveUpOnContext = () => {
      failed = true;
    };
    map = created;
    if (host.parentElement?.contains(document.activeElement))
      created.getCanvas().focus();
    created.touchZoomRotate.disableRotation();
    created.keyboard.disableRotation();
    created.on('webglcontextlost', () => {
      contextLost = true;
      clearTimeout(restoreWait);
      restoreWait = setTimeout(giveUpOnContext, CONTEXT_RESTORE_MS);
    });
    created.on('webglcontextrestored', () => {
      contextLost = false;
      clearTimeout(restoreWait);
      fitCanvas();
      if (overview) void frameSoon();
      else hideOffscreen();
    });
    created.on('error', (event) => {
      if (contextLost) {
        failed = true;
        return;
      }
      const sourceId = 'sourceId' in event ? event.sourceId : null;
      if (awaitingStyle && typeof sourceId !== 'string') {
        fallBack();
        return;
      }
      const outage = fromBase(sourceId) ? tileOutage(event.error) : null;
      if (outage) availability = outage;
    });
    created.on('data', (event) => {
      if (
        event.dataType === 'source' &&
        'tile' in event &&
        event.tile &&
        fromBase(event.sourceId)
      ) {
        availability = 'available';
      }
    });
    created.on('style.load', () => {
      awaitingStyle = false;
      paintTheme(created);
      void created
        .getSource<GeoJSONSource>(TRACK_SOURCE)
        ?.setData(trackData(track));
      void created.getSource<GeoJSONSource>(ACCURACY_SOURCE)?.setData(latest);
    });
    created.on('movestart', (event) => {
      if (!event.originalEvent) return;
      foldCredits();
      if (!keepSelectionOnPan) selected = null;
      leaveOverview();
    });
    created.on('move', () => {
      if (!active) return;
      cullIfFar();
      hideOffscreen();
    });
    created.on('resize', () => {
      if (!active) return;
      cull();
      if (overview) void frameSoon();
    });
    created.on('moveend', () => {
      checkArea();
      if (!active) return;
      cull();
      zoom = created.getZoom();
      if (overview) return;
      const center = created.getCenter();
      camera = { center: { lat: center.lat, lon: center.lng }, zoom };
    });
    const refit = new ResizeObserver(() => {
      if (active && overview) void frameSoon();
    });
    if (cameraCapsule) refit.observe(cameraCapsule);
    const sized = new ResizeObserver(() => {
      if (!active) return;
      fitCanvas();
      created.triggerRepaint();
    });
    sized.observe(host);
    online = navigator.onLine;
    const reconnect = () => {
      online = true;
      void apply();
    };
    const disconnect = () => {
      online = false;
      if (!coast)
        void readCoast().then(
          (area) => {
            if (area && !online && map) void apply();
          },
          () => undefined
        );
    };
    const rescheme = () => {
      theme = scheme.matches ? 'dark' : 'light';
      paintTheme(created);
    };
    const touched = (event: PointerEvent) => {
      if (event.target instanceof Node && chip?.contains(event.target)) return;
      foldCredits();
    };
    holdCredits();
    root?.addEventListener('pointerdown', touched);
    window.addEventListener('online', reconnect);
    window.addEventListener('offline', disconnect);
    scheme.addEventListener('change', rescheme);
    framePending = overview;
    ready = true;
    cull();
    void apply();
    return () => {
      clearTimeout(creditsHold);
      clearTimeout(restoreWait);
      root?.removeEventListener('pointerdown', touched);
      startGeneration();
      refit.disconnect();
      sized.disconnect();
      window.removeEventListener('online', reconnect);
      window.removeEventListener('offline', disconnect);
      scheme.removeEventListener('change', rescheme);
      markers.clear();
      loaded.removeProtocol(protocol);
      created.remove();
      map = null;
    };
  };

  $effect(() => {
    if (active && (camera || me || places.length > 0 || track.length))
      untrack(openMap);
  });

  $effect(() => {
    const loaded = renderer;
    if (typeof loaded === 'object') return untrack(() => mount(loaded));
  });

  $effect(() => {
    if (!ready) return;
    if (active) untrack(wake);
    else untrack(sleep);
  });

  $effect(() => {
    if (ready)
      void map
        ?.getSource<GeoJSONSource>(TRACK_SOURCE)
        ?.setData(trackData(track));
  });

  $effect(() => {
    latest = accuracy;
    if (ready) {
      void map?.getSource<GeoJSONSource>(ACCURACY_SOURCE)?.setData(latest);
    }
  });

  $effect(() => {
    const drawn = places;
    if (!ready || (!me && drawn.length === 0 && !track.length)) return;
    untrack(() => {
      if (
        framePending ||
        (overview &&
          selected === null &&
          drawn.some(outsideSafeArea(safeArea())))
      ) {
        framePending = false;
        void frameSoon();
      }
    });
  });

  let lastCrewShown = untrack(() => crewShown);
  let suppressTopCover = false;

  $effect.pre(() => {
    if (crewShown === lastCrewShown) return;
    lastCrewShown = crewShown;
    suppressTopCover = true;
    const frameId = requestAnimationFrame(() => {
      suppressTopCover = false;
    });
    return () => {
      cancelAnimationFrame(frameId);
    };
  });

  const followCover = (
    shown: HTMLElement | undefined,
    across: boolean,
    guarded = false
  ) => {
    if (!shown) return;
    const watch = new ResizeObserver(() => {
      if (!active || (guarded && suppressTopCover)) return;
      if (overview) void frameSoon();
      else clearOf(shown, across);
    });
    watch.observe(shown);
    return () => {
      watch.disconnect();
      if (active && overview && !(guarded && suppressTopCover)) {
        void frameSoon();
      }
    };
  };

  $effect(() => followCover(notice, false));

  $effect(() => followCover(topCapsule, true, true));

  $effect(() => followCover(statusCover, true));

  $effect(() => {
    const id = keepClear;
    if (!ready || !active || !id) return;
    untrack(() => {
      if (overview) void revealSoon(id);
    });
  });

  $effect(() => {
    if (ready && mounted.length > 0) {
      untrack(() => void tick().then(hideOffscreen));
    }
  });

  $effect(() => {
    if (ready && active && show) {
      const id = show;
      untrack(() => void showPlace(id));
    }
  });

  $effect(() => {
    if (failed && active && show !== null) untrack(onshown);
  });
</script>

<div
  bind:this={root}
  class="chart-map relative isolate grid min-h-56 flex-1 grid-rows-[auto_1fr] overflow-hidden bg-map-sea [container:map/size] compact:min-h-30"
>
  <div class="absolute inset-0">
    <div bind:this={container} class="size-full"></div>
    {#if !ready && !failed}
      <section
        aria-label="Map view"
        class="absolute inset-0 grid place-items-center tiny-map:place-items-start tiny-map:p-3"
      >
        <Button
          class="min-h-11 rounded-control border border-input bg-card px-4 text-base font-semibold text-foreground shadow-xs {FOCUS_INSET} {PRESS} active:bg-muted"
          aria-disabled={renderer !== 'idle'}
          onclick={openMap}
          >{renderer === 'idle' ? 'Browse map' : 'Loading map'}</Button
        >
      </section>
    {/if}
  </div>

  {#if failed}
    <div
      class="relative col-start-1 row-start-1 m-3 flex flex-col items-start gap-2 self-start rounded-control border border-input bg-card px-4 py-3 text-base"
    >
      <p>This phone can't show maps</p>
      {@render failure?.()}
    </div>
  {/if}

  {#if ready}
    {#each mounted as spot (spot.key)}
      <div class="contents">
        <div
          data-place={spot.key}
          style:z-index={spot.priority}
          use:marker={spot}
          onfocusin={(event) => {
            focusedKey = spot.key;
            revealFocused(event);
          }}
          onfocusout={(event) => {
            if (
              !(event.relatedTarget instanceof Node) ||
              !event.currentTarget.contains(event.relatedTarget)
            )
              focusedKey = null;
          }}
        >
          <Button
            class="group grid size-11 place-items-center focus-visible:outline-none"
            aria-label={label(spot)}
            aria-haspopup="dialog"
            aria-current={isSelected(spot.ids) || undefined}
            {@attach trigger(spot.key)}
            onclick={() => {
              onactivate(spot);
            }}
          >
            {@render face(spot, isSelected(spot.ids))}
          </Button>
          {@render beside?.(spot)}
        </div>
      </div>
    {/each}

    {#if me}
      <div class="contents">
        <div
          class="pointer-events-none size-15"
          style:z-index={ME_ORDER}
          role="img"
          aria-label={me.label}
          use:marker={me}
        >
          <svg width="60" height="60" viewBox="-8 -8 60 60" aria-hidden="true">
            {#if headingDeg !== null}
              <defs>
                <radialGradient
                  id="heading-cone"
                  cx="22"
                  cy="22"
                  r="21"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop
                    offset="0.3"
                    style:stop-color="var(--position)"
                    stop-opacity="0.4"
                  />
                  <stop
                    offset="1"
                    style:stop-color="var(--position)"
                    stop-opacity="0"
                  />
                </radialGradient>
              </defs>
              <path
                d="M22 22 11.5 3.8a21 21 0 0 1 21 0Z"
                fill="url(#heading-cone)"
                style:transform={`rotate(${String(headingDeg)}deg)`}
                style:transform-origin="22px 22px"
              />
            {/if}
            {#if me.courseDeg !== null}
              <path
                d="M22 22 13 2a20 20 0 0 1 18 0Z"
                class="fill-position"
                fill-opacity="0.35"
                style:transform={`rotate(${String(Math.round(me.courseDeg))}deg)`}
                style:transform-origin="22px 22px"
              />
            {/if}
            {#if me.current}
              <circle
                cx="22"
                cy="22"
                r="27"
                fill="none"
                class="stroke-map-paper"
                stroke-width="5"
              />
              <circle
                cx="22"
                cy="22"
                r="27"
                fill="none"
                class="stroke-position"
                stroke-width="2.5"
              />
              <circle
                cx="22"
                cy="22"
                r="8"
                class="fill-position stroke-map-paper"
                stroke-width="3"
              />
            {:else}
              <circle
                cx="22"
                cy="22"
                r="8"
                fill="none"
                class="stroke-map-paper"
                stroke-width="7"
              />
              <circle
                cx="22"
                cy="22"
                r="8"
                fill="none"
                class="stroke-position"
                stroke-width="3"
              />
            {/if}
          </svg>
        </div>
      </div>
    {/if}
  {/if}

  {#if !failed}
    {#if noticeText}
      <div
        bind:this={notice}
        role={active ? 'status' : undefined}
        class={[
          'z-10 col-start-1 row-start-1 m-3 flex max-w-[calc(100%-5.5rem)] flex-wrap items-center gap-x-1 self-start justify-self-start rounded-control border border-input bg-card px-2.5 py-1.5 text-sm leading-tight font-medium text-foreground shadow-xs',
          wideControls
            ? 'landscape-map:max-w-[calc(100%-11.5rem)]'
            : 'landscape-map:max-w-[calc(100%-8.5rem)]'
        ]}
      >
        <p>{noticeText}</p>
        {#if coast && online}
          <Button
            class="-my-1.5 min-h-11 px-2 text-sm font-semibold text-primary-ink underline {FOCUS_INSET}"
            onclick={() => {
              showCoast(null);
            }}>Live map</Button
          >
        {:else if canRetry}
          <Button
            class="-my-1.5 -mr-1.5 flex min-h-11 touch-manipulation items-center rounded-control px-2 text-sm font-semibold text-primary-ink underline underline-offset-4 {FOCUS_INSET} {PRESS} active:bg-muted"
            onclick={() => {
              void apply();
            }}>Retry map</Button
          >
        {/if}
      </div>
    {/if}

    {#if controls}
      <div
        bind:this={topCapsule}
        class="relative z-10 col-start-1 row-start-1 m-3 mb-0 self-start justify-self-end rounded-control border border-input bg-card text-foreground shadow-xs"
      >
        <div
          class="flex min-w-11 flex-col overflow-hidden rounded-control landscape-map:flex-row"
        >
          {@render controls()}
        </div>
        <div
          class="pointer-events-none absolute right-full bottom-0 mr-3 flex h-11 items-center"
        >
          <p
            bind:this={statusNote}
            role={active ? 'status' : undefined}
            class={status &&
              'rounded-control border border-input bg-card px-2.5 py-1.5 text-sm leading-tight font-medium whitespace-nowrap text-foreground shadow-xs'}
          >
            {status ?? ''}
          </p>
        </div>
      </div>
    {/if}

    <div
      bind:this={cameraCapsule}
      class="z-10 col-start-1 row-span-2 row-start-1 m-3 self-end justify-self-end overflow-hidden rounded-control border border-input bg-card text-foreground shadow-xs"
    >
      <div class="flex min-w-11 flex-col landscape-map:flex-row">
        <Button
          class="{ICON_BUTTON} aria-disabled:text-muted-foreground aria-disabled:active:bg-transparent"
          aria-label={track.length ? 'Show full track' : fitLabel}
          aria-disabled={places.length || track.length ? undefined : 'true'}
          onclick={() => {
            if (places.length || track.length) showAll();
          }}
        >
          <Icon name="show-all" />
        </Button>
        {#if locate}
          <Button
            class="{ICON_BUTTON} aria-disabled:text-muted-foreground aria-disabled:active:bg-transparent"
            aria-label="Centre on my position"
            aria-disabled={ready && me?.current ? undefined : 'true'}
            onclick={() => {
              if (!ready || !me?.current) return;
              centreOn(me.at);
              revealDrawn(drawnOf({ at: me.at, box: MY_EXTENT }));
            }}
          >
            <Icon name="centre" />
          </Button>
        {/if}
        <span
          class="mx-2 h-px bg-border landscape-map:mx-0 landscape-map:my-2 landscape-map:h-auto landscape-map:w-px"
          aria-hidden="true"
        ></span>
        <Button
          class="{ICON_BUTTON} aria-disabled:text-muted-foreground aria-disabled:active:bg-transparent"
          aria-label="Zoom in"
          aria-disabled={zoom >= MAX_ZOOM}
          onclick={() => {
            changeZoom(1);
          }}
        >
          <Icon name="plus" size={20} />
        </Button>
        <Button
          class="{ICON_BUTTON} aria-disabled:text-muted-foreground aria-disabled:active:bg-transparent"
          aria-label="Zoom out"
          aria-disabled={zoom <= MIN_ZOOM}
          onclick={() => {
            changeZoom(-1);
          }}
        >
          <Icon name="minus" size={20} />
        </Button>
      </div>
    </div>

    <div
      class={[
        'relative z-10 col-start-1 row-span-2 row-start-1 m-3 max-w-[calc(100%-5.5rem)] self-end justify-self-start landscape-map:max-w-[max(7.5rem,100%-13.5rem)]',
        !creditsFolded &&
          'stacked-credits:mb-15.5 stacked-credits:max-w-[calc(100%-4.5rem)] stacked-credits:tiny-map:self-start'
      ]}
    >
      <Popover onOpenChange={foldCredits}>
        <PopoverTrigger
          {@attach (node: HTMLButtonElement) => {
            chip = node;
          }}
          class="grid min-h-11 max-w-full min-w-11 touch-manipulation place-items-center rounded-control border border-input bg-card text-xs font-medium text-balance wrap-anywhere text-muted-foreground shadow-xs {creditsFolded
            ? 'w-11'
            : 'px-3 @max-[22rem]/map:tiny-map:px-1'} {FOCUS_INSET} {PRESS} active:bg-muted"
          aria-label={creditsFolded ? 'Map credits' : undefined}
        >
          {#if creditsFolded}
            <Icon
              name="info"
              class="transition-opacity duration-80 ease-out motion-reduce:transition-none starting:opacity-0"
            />
          {:else}
            © OpenMapTiles © OpenStreetMap
          {/if}
        </PopoverTrigger>
        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          class="max-h-(--available-height) w-max max-w-(--available-width) overflow-y-auto overscroll-contain rounded-control border border-input bg-card py-1 text-foreground shadow-xs transition-opacity duration-80 ease-out motion-reduce:transition-none starting:opacity-0"
        >
          <PopoverTitle class="sr-only">Map credits</PopoverTitle>
          <ul>
            <li>
              <a
                class={CREDIT_LINK}
                href="https://openfreemap.org/"
                target="_blank"
                rel="noreferrer">OpenFreeMap</a
              >
            </li>
            <li>
              <a
                class={CREDIT_LINK}
                href="https://www.openmaptiles.org/"
                target="_blank"
                rel="noreferrer">© OpenMapTiles</a
              >
            </li>
            <li>
              <a
                class={CREDIT_LINK}
                href="https://www.openstreetmap.org/copyright"
                target="_blank"
                rel="noreferrer">© OpenStreetMap contributors</a
              >
            </li>
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  {/if}
</div>
