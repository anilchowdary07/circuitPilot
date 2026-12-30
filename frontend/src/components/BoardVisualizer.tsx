import React from "react";
import type { BoardInfo, PinoutEntry } from "../types";

interface BoardVisualizerProps {
  board: BoardInfo | undefined;
  pinout: PinoutEntry[];
  serialConnected: boolean;
  isFlashing: boolean;
  flashProgress: number;
  hasCrash: boolean;
  rxPulse: boolean;
  ledOn: boolean;
  heapHistory: number[];
  tempHistory: number[];
  flashBytes: number;
  rxCount: number;
}

function Sparkline({
  data,
  color,
  height = 38,
}: {
  data: number[];
  color: string;
  height?: number;
}) {
  if (data.length < 2) return null;
  const width = 160;
  const min = Math.min(...data) * 0.96;
  const max = Math.max(...data) * 1.04 || 1;
  const range = max - min || 1;

  const points = data
    .map((v, i) => {
      const x = (i / (data.length - 1)) * width;
      const y = height - ((v - min) / range) * (height - 6) - 3;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const areaPoints = `0,${height} ${points} ${width},${height}`;

  return (
    <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
      <polygon points={areaPoints} fill={color} fillOpacity="0.12" />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export default function BoardVisualizer({
  board,
  pinout,
  serialConnected,
  isFlashing,
  flashProgress,
  hasCrash,
  rxPulse,
  ledOn,
  heapHistory,
  tempHistory,
  flashBytes,
  rxCount,
}: BoardVisualizerProps) {
  const isEsp32 = board?.family === "esp32";
  const latestHeap = heapHistory[heapHistory.length - 1] ?? 284;
  const latestTemp = tempHistory[tempHistory.length - 1] ?? 24.2;
  const maxFlash = isEsp32 ? 1310720 : 32256;
  const usedFlash = flashBytes || (isEsp32 ? 248320 : 3412);
  const flashPct = Math.min(100, Math.round((usedFlash / maxFlash) * 1000) / 10);

  const leftPins = isEsp32
    ? ["3V3", "EN", "VP", "VN", "GPIO34", "GPIO32", "GPIO33", "GPIO25", "GPIO26", "GPIO27"]
    : ["IOREF", "RESET", "3.3V", "5V", "GND", "VIN", "A0", "A1", "A2", "A3"];

  const rightPins = isEsp32
    ? ["GPIO23", "GPIO22", "TX0", "RX0", "GPIO21", "GPIO18", "GPIO5", "GPIO4", "GPIO2", "GND"]
    : ["D13", "D12", "D11", "D10", "D9", "D8", "D7", "D5", "D4", "D2"];

  const activePinNames = pinout.map((p) => p.pin.toUpperCase());

  const isPinActive = (pinName: string) =>
    activePinNames.some((ap) => ap.includes(pinName.toUpperCase()));

  return (
    <div className="cp-visualizer">
      {/* Hardware PCB Diagram */}
      <div className="cp-pcb-card">
        <div className="cp-pcb-top">
          <span className="cp-label">Live hardware twin</span>
          <span className={`cp-status-tag ${hasCrash ? "crash" : serialConnected ? "live" : "sim"}`}>
            {hasCrash ? "PANIC HALT" : serialConnected ? "STREAMING" : "STANDBY"}
          </span>
        </div>

        <div className="cp-pcb-board">
          {/* Left Pin Header */}
          <div className="cp-pin-col">
            {leftPins.map((pin) => {
              const active = isPinActive(pin);
              return (
                <div key={pin} className={`cp-gpio ${active ? "is-active" : ""}`}>
                  <span className="cp-gpio-dot" />
                  <span className="cp-gpio-name">{pin}</span>
                </div>
              );
            })}
          </div>

          {/* Center MCU Package */}
          <div className="cp-mcu-center">
            <div className="cp-usb-port">USB-C</div>
            <div className={`cp-mcu-chip ${isFlashing ? "is-flashing" : ""} ${hasCrash ? "is-crash" : ""}`}>
              <div className="cp-mcu-title">{isEsp32 ? "ESP-WROOM-32" : "ATmega328P"}</div>
              <div className="cp-mcu-sub">{isEsp32 ? "240 MHz Dual-Core" : "16 MHz AVR"}</div>
              <div className="cp-led-row">
                <span className="cp-led-item">
                  <span className="cp-led pwr is-on" /> PWR
                </span>
                <span className="cp-led-item">
                  <span className={`cp-led rx ${rxPulse ? "is-on" : ""}`} /> RX
                </span>
                <span className="cp-led-item">
                  <span className={`cp-led usr ${ledOn ? "is-on" : ""} ${hasCrash ? "is-err" : ""}`} /> IO2
                </span>
              </div>
            </div>

            {/* Flash Progress Bar */}
            {isFlashing ? (
              <div className="cp-flash-bar-wrap">
                <div className="cp-flash-bar-track">
                  <div className="cp-flash-bar-fill" style={{ width: `${flashProgress}%` }} />
                </div>
                <span className="tabular" style={{ fontSize: 11, color: "var(--accent)" }}>
                  Flashing 0x00010000... {flashProgress}%
                </span>
              </div>
            ) : (
              <div className="cp-flash-stats tabular">
                <span>Flash: {(usedFlash / 1024).toFixed(1)} KB ({flashPct}%)</span>
                <span>RX: {rxCount} frames</span>
              </div>
            )}
          </div>

          {/* Right Pin Header */}
          <div className="cp-pin-col align-right">
            {rightPins.map((pin) => {
              const active = isPinActive(pin);
              return (
                <div key={pin} className={`cp-gpio ${active ? "is-active" : ""}`}>
                  <span className="cp-gpio-name">{pin}</span>
                  <span className="cp-gpio-dot" />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Real-Time Telemetry Sparklines */}
      <div className="cp-telemetry-grid">
        <div className="cp-metric-card">
          <div className="cp-metric-head">
            <span className="cp-label">Free Heap</span>
            <span className="cp-metric-val tabular">{latestHeap.toFixed(0)} KB</span>
          </div>
          <Sparkline data={heapHistory} color="#34d399" />
        </div>

        <div className="cp-metric-card">
          <div className="cp-metric-head">
            <span className="cp-label">Sensor / Rail</span>
            <span className="cp-metric-val tabular">
              {hasCrash ? "FAULT" : `${latestTemp.toFixed(1)} °C`}
            </span>
          </div>
          <Sparkline data={tempHistory} color={hasCrash ? "#f87171" : "#eab308"} />
        </div>
      </div>
    </div>
  );
}
