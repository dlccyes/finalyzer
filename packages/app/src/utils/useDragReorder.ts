import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";

interface ActiveDrag {
  listKey: string;
  id: string;
  pointerId: number;
  startY: number;
  lastClientY: number;
  offsetY: number;
  order: string[];
  changed: boolean;
  onReorder: (orderedIds: string[]) => void;
  scrollParent: HTMLElement | null;
}

function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const style = window.getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 2) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

export function useDragReorder() {
  const itemElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const dragRef = useRef<ActiveDrag | null>(null);
  const rafRef = useRef<number | null>(null);

  const [draggingKey, setDraggingKey] = useState<{ listKey: string; id: string } | null>(null);
  const [activeOrder, setActiveOrder] = useState<{ listKey: string; ids: string[] } | null>(null);
  const [offsetY, setOffsetY] = useState(0);

  const elKey = (listKey: string, id: string) => `${listKey}::${id}`;

  const itemRef = useCallback(
    (listKey: string, id: string) => (el: HTMLElement | null) => {
      const k = elKey(listKey, id);
      if (el) itemElsRef.current.set(k, el);
      else itemElsRef.current.delete(k);
    },
    [],
  );

  const checkSwap = useCallback((st: ActiveDrag, clientY: number) => {
    st.offsetY = clientY - st.startY;
    const curIdx = st.order.indexOf(st.id);
    if (curIdx === -1) return;
    const curEl = itemElsRef.current.get(elKey(st.listKey, st.id));
    if (!curEl) {
      setOffsetY(st.offsetY);
      return;
    }
    const curRect = curEl.getBoundingClientRect();
    const curNaturalTop = curRect.top - st.offsetY;
    const curNaturalBottom = curRect.bottom - st.offsetY;

    if (curIdx > 0) {
      const prevId = st.order[curIdx - 1];
      const prevEl = itemElsRef.current.get(elKey(st.listKey, prevId));
      if (prevEl) {
        const prevRect = prevEl.getBoundingClientRect();
        if (clientY < prevRect.top + prevRect.height * 0.52) {
          const shift = curNaturalTop - prevRect.top;
          st.order[curIdx] = prevId;
          st.order[curIdx - 1] = st.id;
          st.startY -= shift;
          st.offsetY = clientY - st.startY;
          st.changed = true;
          setActiveOrder({ listKey: st.listKey, ids: [...st.order] });
          setOffsetY(st.offsetY);
          return;
        }
      }
    }

    if (curIdx < st.order.length - 1) {
      const nextId = st.order[curIdx + 1];
      const nextEl = itemElsRef.current.get(elKey(st.listKey, nextId));
      if (nextEl) {
        const nextRect = nextEl.getBoundingClientRect();
        if (clientY > nextRect.top + nextRect.height * 0.48) {
          const shift = nextRect.bottom - curNaturalBottom;
          st.order[curIdx] = nextId;
          st.order[curIdx + 1] = st.id;
          st.startY += shift;
          st.offsetY = clientY - st.startY;
          st.changed = true;
          setActiveOrder({ listKey: st.listKey, ids: [...st.order] });
          setOffsetY(st.offsetY);
          return;
        }
      }
    }

    setOffsetY(st.offsetY);
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const finishDrag = useCallback(() => {
    stopAutoScroll();
    const st = dragRef.current;
    dragRef.current = null;
    setDraggingKey(null);
    setOffsetY(0);
    setActiveOrder(null);
    document.body.classList.remove("is-reordering");
    if (st?.changed) {
      st.onReorder(st.order);
    }
  }, [stopAutoScroll]);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const st = dragRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      e.preventDefault();
      st.lastClientY = e.clientY;
      checkSwap(st, e.clientY);
    };
    const onPointerEnd = (e: PointerEvent) => {
      const st = dragRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      finishDrag();
    };
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerEnd);
    window.addEventListener("pointercancel", onPointerEnd);
    return () => {
      stopAutoScroll();
      document.body.classList.remove("is-reordering");
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerEnd);
      window.removeEventListener("pointercancel", onPointerEnd);
    };
  }, [checkSwap, finishDrag, stopAutoScroll]);

  const startDrag = useCallback(
    (
      listKey: string,
      id: string,
      ids: string[],
      onReorder: (orderedIds: string[]) => void,
      e: ReactPointerEvent<HTMLElement>,
    ) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (ids.length <= 1) return;
      e.preventDefault();
      e.stopPropagation();

      const itemEl = itemElsRef.current.get(elKey(listKey, id)) ?? null;
      const scrollParent = findScrollParent(itemEl ?? (e.currentTarget as HTMLElement));

      try {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      } catch {
        // Ignore if capture is unavailable
      }

      const st: ActiveDrag = {
        listKey,
        id,
        pointerId: e.pointerId,
        startY: e.clientY,
        lastClientY: e.clientY,
        offsetY: 0,
        order: [...ids],
        changed: false,
        onReorder,
        scrollParent,
      };
      dragRef.current = st;
      setDraggingKey({ listKey, id });
      setActiveOrder({ listKey, ids: [...ids] });
      setOffsetY(0);
      document.body.classList.add("is-reordering");

      const tickAutoScroll = () => {
        const cur = dragRef.current;
        if (!cur) return;
        const sp = cur.scrollParent;
        if (sp) {
          const rect = sp.getBoundingClientRect();
          const edge = 56;
          let speed = 0;
          if (cur.lastClientY < rect.top + edge) {
            speed = -Math.ceil(((rect.top + edge - cur.lastClientY) / edge) * 9);
          } else if (cur.lastClientY > rect.bottom - edge) {
            speed = Math.ceil(((cur.lastClientY - (rect.bottom - edge)) / edge) * 9);
          }
          if (speed !== 0) {
            const before = sp.scrollTop;
            sp.scrollTop = before + speed;
            const actual = sp.scrollTop - before;
            if (actual !== 0) {
              cur.startY -= actual;
              checkSwap(cur, cur.lastClientY);
            }
          }
        }
        rafRef.current = window.requestAnimationFrame(tickAutoScroll);
      };
      rafRef.current = window.requestAnimationFrame(tickAutoScroll);
    },
    [checkSwap],
  );

  const getOrdered = useCallback(
    <T,>(listKey: string, items: T[], getId: (item: T) => string): T[] => {
      if (!activeOrder || activeOrder.listKey !== listKey) return items;
      const map = new Map(items.map((it) => [getId(it), it]));
      const out: T[] = [];
      for (const id of activeOrder.ids) {
        const found = map.get(id);
        if (found) {
          out.push(found);
          map.delete(id);
        }
      }
      for (const rem of map.values()) out.push(rem);
      return out;
    },
    [activeOrder],
  );

  const isDragging = useCallback(
    (listKey: string, id: string) => draggingKey?.listKey === listKey && draggingKey?.id === id,
    [draggingKey],
  );

  const itemStyle = useCallback(
    (listKey: string, id: string): CSSProperties | undefined => {
      if (draggingKey?.listKey === listKey && draggingKey?.id === id) {
        return {
          transform: `translate3d(0, ${offsetY}px, 0)`,
          zIndex: 30,
          position: "relative",
        };
      }
      return undefined;
    },
    [draggingKey, offsetY],
  );

  return {
    itemRef,
    startDrag,
    getOrdered,
    isDragging,
    itemStyle,
    isActiveList: (listKey: string) => draggingKey?.listKey === listKey,
  };
}
