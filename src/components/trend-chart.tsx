/**
 * 近 6 个月销售 / 采购趋势图（ECharts 按需引入，仅注册柱状图所需模块以控制包体积）。
 * 数值单位：分；坐标轴与提示框统一经 domain/money 格式化，不在组件内自行 toFixed。
 */
import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { EChartsOption } from 'echarts';
import { formatMoney } from '../domain/money';
import type { TrendPoint } from '../domain/reports';

echarts.use([BarChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

export function TrendChart({ data }: { data: TrendPoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ReturnType<typeof echarts.init> | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const chart = echarts.init(el);
    chartRef.current = chart;
    const observer = new ResizeObserver(() => {
      chart.resize();
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const option: EChartsOption = {
      animationDuration: 250,
      color: ['#2563EB', '#CBD5E1'],
      legend: {
        top: 6,
        right: 12,
        itemWidth: 10,
        itemHeight: 10,
        itemGap: 16,
        icon: 'roundRect',
        textStyle: { color: '#64748B', fontSize: 12 },
      },
      grid: { left: 8, right: 12, top: 40, bottom: 4, containLabel: true },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow', shadowStyle: { color: 'rgba(15, 23, 42, 0.04)' } },
        borderColor: '#E5E7EB',
        backgroundColor: '#FFFFFF',
        textStyle: { color: '#1F2937', fontSize: 12 },
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { axisValue?: string } | undefined;
          const lines = list.map((item) => {
            const p = item as { seriesName?: string; value?: number; color?: string };
            const value = typeof p.value === 'number' ? p.value : 0;
            return `<div style="display:flex;align-items:center;gap:8px;justify-content:space-between;min-width:150px">
              <span><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${p.color ?? '#2563EB'};margin-right:6px"></span>${p.seriesName ?? ''}</span>
              <strong style="font-variant-numeric:tabular-nums">¥${formatMoney(value)}</strong>
            </div>`;
          });
          return `<div style="margin-bottom:4px;color:#64748B">${first?.axisValue ?? ''}</div>${lines.join('')}`;
        },
      },
      xAxis: {
        type: 'category',
        data: data.map((d) => d.label),
        axisLine: { lineStyle: { color: '#E2E8F0' } },
        axisTick: { show: false },
        axisLabel: { color: '#64748B', fontSize: 12 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#F1F5F9' } },
        axisLabel: {
          color: '#64748B',
          fontSize: 12,
          formatter: (value: number) => formatMoney(value).replace(/\.00$/, ''),
        },
      },
      series: [
        {
          name: '销售额',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { borderRadius: [2, 2, 0, 0] },
          data: data.map((d) => d.sales),
        },
        {
          name: '采购额',
          type: 'bar',
          barMaxWidth: 18,
          itemStyle: { borderRadius: [2, 2, 0, 0] },
          data: data.map((d) => d.purchase),
        },
      ],
    };
    chart.setOption(option, true);
  }, [data]);

  return (
    <div
      ref={containerRef}
      className="chart-box"
      role="img"
      aria-label="近 6 个月销售额与采购额趋势柱状图"
    />
  );
}
