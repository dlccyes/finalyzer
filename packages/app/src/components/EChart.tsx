import { useEffect, useRef } from "react";
import * as echarts from "echarts";
import type { ECharts, EChartsCoreOption } from "echarts";

interface EChartProps {
  option: EChartsCoreOption;
  height?: number | string;
  className?: string;
  onColumnClick?: (index: number) => void;
  columnCount?: number;
  onSliceClick?: (dataIndex: number) => void;
}

export function cssVar(name: string): string {
  if (typeof document === "undefined") return "";
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function EChart({
  option,
  height = 240,
  className = "",
  onColumnClick,
  columnCount = 0,
  onSliceClick,
}: EChartProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const colClickRef = useRef(onColumnClick);
  const colCountRef = useRef(columnCount);
  const sliceClickRef = useRef(onSliceClick);
  const touchActiveRef = useRef(false);
  const lastTouchEndRef = useRef(0);

  colClickRef.current = onColumnClick;
  colCountRef.current = columnCount;
  sliceClickRef.current = onSliceClick;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const chart = echarts.init(el);
    chartRef.current = chart;

    const hideTimers: number[] = [];
    const clearHideTimers = () => {
      while (hideTimers.length > 0) {
        const id = hideTimers.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
    };
    const hideTipNow = () => {
      if (chart.isDisposed()) return;
      chart.dispatchAction({ type: "hideTip" });
      chart.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
    };

    const onTouchStart = () => {
      touchActiveRef.current = true;
      clearHideTimers();
    };
    const onTouchEnd = () => {
      if (!touchActiveRef.current) return;
      touchActiveRef.current = false;
      lastTouchEndRef.current = Date.now();
      hideTipNow();
      clearHideTimers();
      hideTimers.push(
        window.setTimeout(() => {
          if (!touchActiveRef.current) hideTipNow();
        }, 0),
        window.setTimeout(() => {
          if (!touchActiveRef.current) hideTipNow();
        }, 120),
      );
    };
    const onMouseLeave = () => {
      hideTipNow();
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("mouseleave", onMouseLeave);
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      clearHideTimers();
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("mouseleave", onMouseLeave);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, true);
    chart.resize();
    if (!touchActiveRef.current && Date.now() - lastTouchEndRef.current < 500) {
      chart.dispatchAction({ type: "hideTip" });
      chart.dispatchAction({ type: "updateAxisPointer", currTrigger: "leave" });
    }
  }, [option]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    chart.getZr().off("click");
    if (colClickRef.current && colCountRef.current > 0) {
      chart.getZr().on("click", (e: { offsetX: number; offsetY: number }) => {
        const pt = [e.offsetX, e.offsetY];
        if (!chart.containPixel("grid", pt)) return;
        const coord = chart.convertFromPixel({ gridIndex: 0 }, pt);
        const idx = Math.round(Array.isArray(coord) ? coord[0] : coord);
        if (idx >= 0 && idx < colCountRef.current) {
          colClickRef.current?.(idx);
        }
      });
    }

    chart.off("click");
    if (sliceClickRef.current) {
      chart.on("click", (params: { dataIndex?: number }) => {
        if (typeof params.dataIndex === "number") {
          sliceClickRef.current?.(params.dataIndex);
        }
      });
    }
  }, [option, columnCount, Boolean(onColumnClick), Boolean(onSliceClick)]);

  return (
    <div
      ref={hostRef}
      className={`echart-host ${className}`}
      style={{ height: typeof height === "number" ? `${height}px` : height, width: "100%" }}
    />
  );
}
