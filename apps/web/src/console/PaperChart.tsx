import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineStyle, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type Time } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { api, type PaperPosition } from "../api";
import { openedBar, priceDecimals, toBars } from "./chartData";

/**
 * A live chart of one paper trade: five-minute candles from public market
 * data, with the entry, stop and target drawn across. Refreshes every 15
 * seconds while the trade is open. Drawn with TradingView's Lightweight
 * Charts (Apache-2.0), so you can scroll, zoom and hover for prices.
 */

const UP = "#3ddc97";
const DOWN = "#ff6b6b";

export function PaperChart({ p }: { p: PaperPosition }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<{ chart: IChartApi; candles: ISeriesApi<"Candlestick">; markers: ISeriesMarkersPluginApi<Time> } | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "empty" | "failed">("loading");
  const [bars, setBars] = useState(0);

  // One chart per trade, built once and removed when the card goes away.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof window.matchMedia !== "function") return;
    const decimals = priceDecimals(p.entry, p.stop, p.target);
    const c = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "rgba(0,0,0,0)" }, textColor: "#c9d1d9", attributionLogo: true },
      grid: { vertLines: { color: "rgba(255,255,255,0.05)" }, horzLines: { color: "rgba(255,255,255,0.05)" } },
      timeScale: { timeVisible: true, secondsVisible: false },
      rightPriceScale: { scaleMargins: { top: 0.1, bottom: 0.1 } },
    });
    const candles = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
      priceFormat: { type: "price", precision: decimals, minMove: 10 ** -decimals },
    });
    const line = (price: number, color: string, title: string) =>
      candles.createPriceLine({ price, color, title, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true });
    line(p.target, UP, "target");
    line(p.entry, "#6cb6ff", "entry");
    line(p.stop, DOWN, "stop");
    if (p.exitPrice != null) line(p.exitPrice, "#ffd166", "exit");
    chart.current = { chart: c, candles, markers: createSeriesMarkers(candles, []) };
    return () => { chart.current = null; c.remove(); };
  }, [p.id, p.entry, p.stop, p.target, p.exitPrice]);

  // Prices: once for a closed trade, every 15 seconds for an open one.
  useEffect(() => {
    let live = true;
    let first = true;
    const load = () => api.paperCandles(p.id).then((x) => {
      const ch = chart.current;
      if (!live) return;
      const bars = toBars(x.candles);
      if (!bars.length) { setState("empty"); return; }
      setState("ok");
      setBars(bars.length);
      if (!ch) return;
      ch.candles.setData(bars);
      const i = openedBar(bars, p.openedAt);
      if (i >= 0) {
        ch.markers.setMarkers([{
          time: bars[i]!.time, position: p.direction === "long" ? "belowBar" : "aboveBar",
          color: "#6cb6ff", shape: p.direction === "long" ? "arrowUp" : "arrowDown", text: "opened",
        }]);
      }
      if (first) { ch.chart.timeScale().fitContent(); first = false; }
    }, () => { if (live) setState((s) => (s === "ok" ? s : "failed")); });
    void load();
    const t = p.closedAt ? null : setInterval(load, 15_000);
    return () => { live = false; if (t) clearInterval(t); };
  }, [p.id, p.closedAt, p.openedAt, p.direction]);

  return (
    <figure className="paper-chart" aria-label={`${p.asset} live chart`}>
      <div ref={box} className="paper-chart-box" data-bars={bars} hidden={state === "failed" || state === "empty"} />
      {state === "failed" ? <p className="muted">No live prices right now.</p> : null}
      <figcaption className="muted">
        {p.asset} {p.direction}, 5-minute candles{p.closedAt ? "" : ", updates every 15 seconds"}. Paper only. Scroll to zoom, drag to pan.
        {" "}Chart by <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView</a> Lightweight Charts.
      </figcaption>
    </figure>
  );
}
