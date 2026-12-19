import { useEffect, useState } from "react";

export interface VisibleArea {
  readonly top: number;
  readonly height: number;
}

const read = (): VisibleArea | null => {
  const viewport = typeof window === "undefined" ? undefined : window.visualViewport;
  return viewport ? { top: viewport.offsetTop, height: viewport.height } : null;
};

export function useVisualViewport(active: boolean) {
  const [area, setArea] = useState<VisibleArea | null>(read);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const update = () => setArea({ top: viewport.offsetTop, height: viewport.height });
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, [active]);
  return area;
}
