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

  colClickRef.current = onColumnClick;
  colCountRef.current = columnCount;
  sliceClickRef.current = onSliceClick;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const chart = echarts.init(el);
    chartRef.current = chart;

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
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
