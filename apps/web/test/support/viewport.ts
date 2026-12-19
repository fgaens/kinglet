export interface Viewport {
  readonly width: number;
  readonly height: number;
  readonly pointer: "coarse" | "fine";
}

export const viewports = {
  phonePortrait: { width: 390, height: 844, pointer: "coarse" },
  phoneLandscape: { width: 844, height: 390, pointer: "coarse" },
  padPortrait: { width: 820, height: 1180, pointer: "coarse" },
  padSplit: { width: 590, height: 820, pointer: "coarse" },
  padLandscape: { width: 1180, height: 820, pointer: "coarse" },
  desktopNarrow: { width: 900, height: 700, pointer: "fine" },
  desktop: { width: 1280, height: 800, pointer: "fine" },
  desktopTiny: { width: 560, height: 800, pointer: "fine" },
} as const satisfies Record<string, Viewport>;

type Listener = (event: MediaQueryListEvent) => void;

const features = (viewport: Viewport, feature: string) => {
  const match = /^\(\s*([a-z-]+)\s*:\s*([^)]+?)\s*\)$/.exec(feature.trim());
  if (match === null) return false;
  const [, name, value] = match;
  switch (name) {
    case "max-width":
      return viewport.width <= Number.parseFloat(value!);
    case "min-width":
      return viewport.width >= Number.parseFloat(value!);
    case "max-height":
      return viewport.height <= Number.parseFloat(value!);
    case "min-height":
      return viewport.height >= Number.parseFloat(value!);
    case "pointer":
    case "any-pointer":
      return viewport.pointer === value;
    case "hover":
      return (viewport.pointer === "fine") === (value === "hover");
    default:
      return false;
  }
};

export const matches = (viewport: Viewport, query: string) =>
  query
    .split(",")
    .some((part) => part.split(/\s+and\s+/).every((feature) => features(viewport, feature)));

let current: Viewport | null = null;
const listeners = new Map<string, Set<Listener>>();
const original = {
  matchMedia: Object.getOwnPropertyDescriptor(window, "matchMedia"),
  innerWidth: Object.getOwnPropertyDescriptor(window, "innerWidth"),
  innerHeight: Object.getOwnPropertyDescriptor(window, "innerHeight"),
  visualViewport: Object.getOwnPropertyDescriptor(window, "visualViewport"),
};

const mediaList = (query: string): MediaQueryList => {
  const set = listeners.get(query) ?? new Set<Listener>();
  listeners.set(query, set);
  const list = {
    media: query,
    get matches() {
      return current !== null && matches(current, query);
    },
    onchange: null,
    addEventListener: (_type: string, listener: Listener) => set.add(listener),
    removeEventListener: (_type: string, listener: Listener) => set.delete(listener),
    addListener: (listener: Listener) => set.add(listener),
    removeListener: (listener: Listener) => set.delete(listener),
    dispatchEvent: () => true,
  };
  return list as unknown as MediaQueryList;
};

const visualViewport = (viewport: Viewport) =>
  Object.assign(new EventTarget(), {
    width: viewport.width,
    height: viewport.height,
    offsetTop: 0,
    offsetLeft: 0,
    pageTop: 0,
    pageLeft: 0,
    scale: 1,
    onresize: null,
    onscroll: null,
  });

export const setViewport = (viewport: Viewport) => {
  const before = current;
  current = viewport;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: mediaList,
  });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: viewport.width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: viewport.height });
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: visualViewport(viewport),
  });
  for (const [query, set] of listeners) {
    const now = matches(viewport, query);
    if (before !== null && matches(before, query) === now) continue;
    for (const listener of set)
      listener({ matches: now, media: query } as unknown as MediaQueryListEvent);
  }
  window.dispatchEvent(new Event("resize"));
};

export const resetViewport = () => {
  current = null;
  listeners.clear();
  for (const [key, descriptor] of Object.entries(original)) {
    if (descriptor === undefined) Reflect.deleteProperty(window, key);
    else Object.defineProperty(window, key, descriptor);
  }
};
