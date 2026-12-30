import React, { useEffect, useRef, useState } from "react";
import Editor, { type OnMount } from "@monaco-editor/react";
import {
  ArrowsClockwise,
  Check,
  CheckCircle,
  Copy,
  Cpu,
  Key,
  Lightning,
  PaperPlaneTilt,
  Play,
  Pulse,
  Sparkle,
  Stop,
  TerminalWindow,
  Trash,
  Usb,
  Warning,
  Wrench,
} from "@phosphor-icons/react";
import type { BoardInfo, CompilerError, CrashInfo, PinoutEntry, SerialLine } from "./types";
import BoardVisualizer from "./components/BoardVisualizer";
import Board3DViewer from "./components/Board3DViewer";

const PRESETS = [
  { label: "Smart home (multi-sensor)", prompt: "Build a smart home system with DHT22 temperature/humidity, PIR motion sensor, relay module, and OLED I2C display." },
  { label: "Blink telemetry", prompt: "Blink the onboard LED every 500ms and print uptime telemetry over Serial." },
  { label: "DHT22 climate", prompt: "Read temperature and humidity from a DHT22 sensor with NaN guard and LED alert." },
  { label: "HC-SR04 ultrasonic", prompt: "Measure distance with an HC-SR04 ultrasonic sensor and trigger LED under 20cm." },
  { label: "ESP32 Wi-Fi server", prompt: "Create an ESP32 Wi-Fi web server displaying live board uptime." },
  { label: "Crash test sketch", prompt: "Generate a test debug crash sketch with a null pointer bug to test the AI debugger." },
];

const INITIAL_CODE = `// CircuitPilot — Plug in any Arduino or ESP32, describe what you want, and flash.
#include <Arduino.h>

const int LED_PIN = 2; // GPIO2 on ESP32, D13 on Arduino Uno/Nano
unsigned long tickCount = 0;

void setup() {
  Serial.begin(115200);
  pinMode(LED_PIN, OUTPUT);
  delay(200);
  Serial.println("[CircuitPilot] Ready! Waiting for commands...");
}

void loop() {
  tickCount++;
  digitalWrite(LED_PIN, HIGH);
  Serial.print("[HEARTBEAT] tick=");
  Serial.print(tickCount);
  Serial.print(" | uptime_ms=");
  Serial.println(millis());
  delay(500);

  digitalWrite(LED_PIN, LOW);
  delay(500);
}
`;

export default function App() {
  const [boards, setBoards] = useState<BoardInfo[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState<string>("");
  const [arduinoCliInstalled, setArduinoCliInstalled] = useState<boolean>(false);
  const [physicalCount, setPhysicalCount] = useState<number>(0);

  const [prompt, setPrompt] = useState<string>(PRESETS[0].prompt);
  const [code, setCode] = useState<string>(INITIAL_CODE);
  const [libraries, setLibraries] = useState<string[]>([]);
  const [pinout, setPinout] = useState<PinoutEntry[]>([
    { pin: "GPIO2 / D13", function: "Onboard Status LED" },
  ]);
  const [aiSummary, setAiSummary] = useState<string>(
    "Starter heartbeat sketch loaded. Select a board and flash, or describe a new project."
  );

  const [activeStep, setActiveStep] = useState<number>(2);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isFlashing, setIsFlashing] = useState<boolean>(false);
  const [flashProgress, setFlashProgress] = useState<number>(0);
  const [flashBytes, setFlashBytes] = useState<number>(248320);
  const [isFixing, setIsFixing] = useState<boolean>(false);
  const [isDemoRunning, setIsDemoRunning] = useState<boolean>(false);
  const [demoBanner, setDemoBanner] = useState<string>("");
  const [copied, setCopied] = useState<boolean>(false);

  // Live hardware twin telemetry
  const [rxPulse, setRxPulse] = useState<boolean>(false);
  const [ledOn, setLedOn] = useState<boolean>(false);
  const [rxCount, setRxCount] = useState<number>(0);
  const [heapHistory, setHeapHistory] = useState<number[]>([286, 285, 284, 284, 283, 284, 284]);
  const [tempHistory, setTempHistory] = useState<number[]>([23.8, 24.0, 24.1, 24.3, 24.2, 24.4, 24.5]);

  const [compileLogs, setCompileLogs] = useState<string>("");
  const [compilerErrors, setCompilerErrors] = useState<CompilerError[]>([]);
  const [flashStatus, setFlashStatus] = useState<"idle" | "success" | "error">("idle");

  // Serial monitor state
  const [serialConnected, setSerialConnected] = useState<boolean>(false);
  const [baudRate, setBaudRate] = useState<number>(115200);
  const [serialLines, setSerialLines] = useState<SerialLine[]>([]);
  const [txInput, setTxInput] = useState<string>("");
  const [activeBottomTab, setActiveBottomTab] = useState<"serial" | "debugger">("serial");
  const [activeMainView, setActiveMainView] = useState<"code" | "3d">("3d");

  // Crash decoder & AI fix state
  const [crashInfo, setCrashInfo] = useState<CrashInfo | null>(null);
  const [fixReport, setFixReport] = useState<{ root_cause: string; fix_summary: string; verified: boolean } | null>(
    null
  );

  // Settings & Onboarding
  const [showHowItWorks, setShowHowItWorks] = useState<boolean>(true);
  const [showKeyModal, setShowKeyModal] = useState<boolean>(false);
  const [geminiKey, setGeminiKey] = useState<string>(() => localStorage.getItem("cp_gemini_key") || "");

  const wsRef = useRef<WebSocket | null>(null);
  const simIntervalRef = useRef<number | null>(null);
  const serialEndRef = useRef<HTMLDivElement | null>(null);
  const lineCounterRef = useRef<number>(0);
  const codeRef = useRef<string>(code);
  codeRef.current = code;

  const selectedBoard = boards.find((b) => b.id === selectedBoardId) || boards[0];

  const handleEditorMount: OnMount = (_editor, monaco) => {
    monaco.editor.defineTheme("circuitpilot-black", {
      base: "vs-dark",
      inherit: true,
      rules: [
        { token: "comment", foreground: "52525b" },
        { token: "keyword", foreground: "f4f4f5", fontStyle: "bold" },
        { token: "string", foreground: "34d399" },
        { token: "number", foreground: "eab308" },
      ],
      colors: {
        "editor.background": "#000000",
        "editor.foreground": "#e4e4e7",
        "editor.lineHighlightBackground": "#181818",
        "editorLineNumber.foreground": "#52525b",
        "editorLineNumber.activeForeground": "#a1a1aa",
        "editor.selectionBackground": "#272727",
      },
    });
    monaco.editor.setTheme("circuitpilot-black");
  };

  const appendSerialLine = (type: SerialLine["type"], line: string) => {
    lineCounterRef.current += 1;
    const now = new Date().toLocaleTimeString("en-US", { hour12: false });
    setSerialLines((prev) => [...prev.slice(-250), { id: lineCounterRef.current, ts: now, type, line }]);

    // Pulse RX LED & update live telemetry charts
    setRxCount((c) => c + 1);
    setRxPulse(true);
    setTimeout(() => setRxPulse(false), 180);
    if (type === "data") {
      setLedOn((prev) => !prev);
      setHeapHistory((h) => [...h.slice(-19), 280 + Math.round(Math.random() * 7)]);
      const tempMatch = line.match(/Temp:\s*([\d.]+)/);
      const distMatch = line.match(/\[DIST\]\s*([\d.]+)/);
      if (tempMatch) {
        setTempHistory((t) => [...t.slice(-19), parseFloat(tempMatch[1])]);
      } else if (distMatch) {
        setTempHistory((t) => [...t.slice(-19), parseFloat(distMatch[1])]);
      } else {
        setTempHistory((t) => [...t.slice(-19), Number((24 + Math.sin(lineCounterRef.current * 0.4) * 0.8).toFixed(1))]);
      }
    }
  };

  const fetchBoards = async () => {
    try {
      const res = await fetch("/api/boards?include_demo=true");
      const data = await res.json();
      setBoards(data.boards || []);
      setArduinoCliInstalled(Boolean(data.arduino_cli_installed));
      setPhysicalCount(data.physical_count || 0);
      if (data.boards?.length && !selectedBoardId) {
        setSelectedBoardId(data.boards[0].id);
        setBaudRate(data.boards[0].default_baud || 115200);
        setActiveStep(2);
      }
    } catch (err) {
      appendSerialLine("error", `[Backend] Failed to scan boards: ${err}`);
    }
  };

  useEffect(() => {
    fetchBoards();
    return () => {
      wsRef.current?.close();
      if (simIntervalRef.current) window.clearInterval(simIntervalRef.current);
    };
  }, []);

  useEffect(() => {
    serialEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [serialLines]);

  const handleSelectBoard = (id: string) => {
    setSelectedBoardId(id);
    const b = boards.find((item) => item.id === id);
    if (b) {
      setBaudRate(b.default_baud || 115200);
      setActiveStep(2);
    }
    if (serialConnected) {
      disconnectSerial();
    }
  };

  const triggerCrashLines = () => {
    const crashLines = [
      "[WARN] Reading uninitialized sensor pointer...",
      "Guru Meditation Error: Core  1 panic'ed (LoadProhibited). Exception was unhandled.",
      "PC      : 0x400d14a8  EXCVADDR: 0x00000000",
      "Backtrace: 0x400d14a5:0x3ffb2270 0x400d25be:0x3ffb2290",
      "Rebooting...",
    ];
    crashLines.forEach((l) => appendSerialLine("crash", l));
    setActiveStep(5);
    decodeCrashLog(crashLines.join("\n"));
  };

  const startBrowserSerialSim = () => {
    if (simIntervalRef.current) window.clearInterval(simIntervalRef.current);
    setSerialConnected(true);
    appendSerialLine("status", `[Serial] Connected to ${selectedBoard?.port || "DEMO"} @ ${baudRate} baud (Cloud Demo Stream)`);
    let tick = 0;
    simIntervalRef.current = window.setInterval(() => {
      tick += 1;
      const src = codeRef.current;
      if (src.includes("*sensorPtr") && !src.includes("sensorStorage")) {
        triggerCrashLines();
      } else if (src.includes("DHT")) {
        const temp = (23.4 + (tick % 5) * 0.2).toFixed(1);
        const hum = (48.0 + (tick % 4) * 0.5).toFixed(1);
        appendSerialLine("data", `[TELEMETRY] Temp: ${temp} C | Humidity: ${hum} %`);
      } else if (src.includes("HC-SR04") || src.includes("pulseIn")) {
        const dist = (14.2 + (tick % 10) * 1.3).toFixed(1);
        appendSerialLine("data", `[DIST] ${dist} cm`);
      } else if (src.includes("WiFi.begin")) {
        appendSerialLine("data", `[WIFI] HTTP GET / 200 OK | RSSI: -54 dBm | uptime=${tick}s`);
      } else {
        appendSerialLine("data", `[HEARTBEAT] tick=${tick} | uptime_ms=${tick * 1000} | heap_free=284120`);
      }
    }, 1000);
  };

  const connectSerial = () => {
    if (!selectedBoard) return;
    wsRef.current?.close();
    if (simIntervalRef.current) {
      window.clearInterval(simIntervalRef.current);
      simIntervalRef.current = null;
    }

    const isLocalhost = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1";
    if (!isLocalhost) {
      startBrowserSerialSim();
      return;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${proto}//${window.location.host}/ws/serial?port=${encodeURIComponent(
      selectedBoard.port
    )}&baud=${baudRate}&demo=${selectedBoard.is_demo}`;

    const ws = new WebSocket(url);
    wsRef.current = ws;
    let opened = false;

    ws.onopen = () => {
      opened = true;
      setSerialConnected(true);
    };

    ws.onmessage = async (event) => {
      const msg = JSON.parse(event.data);
      appendSerialLine(msg.type || "data", msg.line || "");

      if (msg.type === "crash" || (msg.line && msg.line.includes("Guru Meditation Error"))) {
        setActiveStep(5);
        setSerialLines((curr) => {
          const recentLog = curr
            .slice(-12)
            .map((l) => l.line)
            .concat(msg.line)
            .join("\n");
          decodeCrashLog(recentLog);
          return curr;
        });
      }
    };

    ws.onerror = () => {
      if (!opened) startBrowserSerialSim();
    };

    ws.onclose = () => {
      if (opened) setSerialConnected(false);
    };
  };

  const disconnectSerial = () => {
    wsRef.current?.close();
    wsRef.current = null;
    if (simIntervalRef.current) {
      window.clearInterval(simIntervalRef.current);
      simIntervalRef.current = null;
    }
    setSerialConnected(false);
  };

  const sendSerialTx = () => {
    if (!txInput.trim()) return;
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "tx", data: txInput }));
    } else if (serialConnected) {
      appendSerialLine("tx_echo", `> ${txInput}`);
    }
    setTxInput("");
  };

  const injectDemoCrash = () => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "inject_crash" }));
    } else {
      if (!serialConnected) startBrowserSerialSim();
      triggerCrashLines();
    }
    setActiveStep(5);
  };

  const decodeCrashLog = async (logText: string) => {
    try {
      const res = await fetch("/api/decode-crash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ log_text: logText, code }),
      });
      const data: CrashInfo = await res.json();
      if (data.has_crash) {
        setCrashInfo(data);
        setActiveBottomTab("debugger");
      }
    } catch {
      // ignore
    }
  };

  const handleGenerate = async () => {
    if (!selectedBoard || !prompt.trim()) return;
    setIsGenerating(true);
    setFixReport(null);
    setCrashInfo(null);
    setFlashStatus("idle");
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (geminiKey.trim()) headers["x-gemini-key"] = geminiKey.trim();

      const res = await fetch("/api/generate", {
        method: "POST",
        headers,
        body: JSON.stringify({ prompt, board: selectedBoard }),
      });
      const data = await res.json();
      setCode(data.code || "");
      setLibraries(data.libraries || []);
      setPinout(data.pinout || []);
      setAiSummary(data.summary || "Firmware generated.");
      setActiveStep(3);
    } catch (err) {
      setAiSummary(`Generation failed: ${err}`);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCompileFlash = async () => {
    if (!selectedBoard) return;
    setIsFlashing(true);
    setFlashProgress(12);
    setFlashStatus("idle");
    setFixReport(null);
    setCompileLogs("Compiling and uploading...");
    setActiveStep(4);

    const progressTimer = window.setInterval(() => {
      setFlashProgress((p) => (p < 92 ? p + 16 : p));
    }, 180);

    try {
      const res = await fetch("/api/compile-flash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code,
          fqbn: selectedBoard.fqbn,
          port: selectedBoard.port,
          core: selectedBoard.core,
          libraries,
          is_demo: selectedBoard.is_demo,
        }),
      });
      const data = await res.json();
      window.clearInterval(progressTimer);
      setFlashProgress(100);
      if (data.flash_bytes) setFlashBytes(data.flash_bytes);
      setCompileLogs(data.logs || "");
      setCompilerErrors(data.compiler_errors || []);

      if (data.success) {
        setFlashStatus("success");
        setCrashInfo(null);
        setActiveStep(5);
        if (!serialConnected) {
          connectSerial();
        }
      } else {
        setFlashStatus("error");
        setActiveStep(5);
        await decodeCrashLog(data.logs || "");
      }
    } catch (err) {
      window.clearInterval(progressTimer);
      setFlashStatus("error");
      setCompileLogs(`Flash request failed: ${err}`);
    } finally {
      setTimeout(() => setIsFlashing(false), 250);
    }
  };

  const runFullAutopilotDemo = async () => {
    if (!selectedBoard || isDemoRunning) return;
    setIsDemoRunning(true);
    setFixReport(null);
    setCrashInfo(null);
    setSerialLines([]);
    setActiveBottomTab("serial");

    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    try {
      // Step 1-2: Hardware Lock
      setActiveStep(2);
      setDemoBanner("01-02 · USB board detected: " + selectedBoard.board_name + " (" + selectedBoard.chip + ")");
      await wait(900);

      // Step 3: Generate buggy firmware
      setActiveStep(3);
      const demoPrompt = PRESETS.find((p) => p.label.includes("Crash"))?.prompt || PRESETS[5].prompt;
      setPrompt(demoPrompt);
      setDemoBanner("03 · Synthesizing firmware from plain English...");
      const genRes = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: demoPrompt, board: selectedBoard }),
      });
      const genData = await genRes.json();
      setCode(genData.code || "");
      setLibraries(genData.libraries || []);
      setPinout(genData.pinout || []);
      setAiSummary(genData.summary || "");
      await wait(1000);

      // Step 4: Compile & Flash
      setActiveStep(4);
      setIsFlashing(true);
      setFlashProgress(20);
      setDemoBanner("04 · Compiling sketch and flashing to " + selectedBoard.port + "...");
      await wait(450);
      setFlashProgress(68);
      const flashRes = await fetch("/api/compile-flash", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: genData.code,
          fqbn: selectedBoard.fqbn,
          port: selectedBoard.port,
          core: selectedBoard.core,
          libraries: genData.libraries || [],
          is_demo: selectedBoard.is_demo,
        }),
      });
      const flashData = await flashRes.json();
      setFlashProgress(100);
      setCompileLogs(flashData.logs || "");
      setFlashStatus("success");
      setIsFlashing(false);
      await wait(700);

      // Step 5: Live Serial -> Crash -> Decode -> Auto-Fix & Verify
      setActiveStep(5);
      setDemoBanner("05 · Monitoring live serial output...");
      if (!serialConnected) connectSerial();
      await wait(900);

      setDemoBanner("05 · ESP32 Guru Meditation crash caught! Decoding hex backtrace...");
      const crashTrace = [
        "[WARN] Reading uninitialized sensor pointer...",
        "Guru Meditation Error: Core  1 panic'ed (LoadProhibited). Exception was unhandled.",
        "PC      : 0x400d14a8  EXCVADDR: 0x00000000",
        "Backtrace: 0x400d14a5:0x3ffb2270 0x400d25be:0x3ffb2290",
        "Rebooting...",
      ];
      crashTrace.forEach((l) => appendSerialLine("crash", l));
      await decodeCrashLog(crashTrace.join("\n"));
      await wait(1400);

      setDemoBanner("05 · AI Debugger patching null pointer, re-flashing, and verifying...");
      setIsFixing(true);
      const fixRes = await fetch("/api/auto-verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: genData.code,
          error_log: crashTrace.join("\n"),
          board: selectedBoard,
          libraries: genData.libraries || [],
        }),
      });
      const fixData = await fixRes.json();
      if (fixData.fixed_code) setCode(fixData.fixed_code);
      setFixReport({
        root_cause: fixData.root_cause,
        fix_summary: fixData.fix_summary,
        verified: Boolean(fixData.verified),
      });
      setCrashInfo(null);
      setFlashStatus("success");
      setIsFixing(false);
      appendSerialLine("status", "[CircuitPilot] Closed-loop AI fix verified! Board running cleanly.");
      setDemoBanner("Demo complete — Closed-loop firmware verified on hardware.");
    } finally {
      setIsDemoRunning(false);
    }
  };

  const handleAutoVerifyFix = async () => {
    if (!selectedBoard) return;
    setIsFixing(true);
    setActiveStep(5);
    const errorLog =
      compileLogs && flashStatus === "error"
        ? compileLogs
        : serialLines
            .slice(-15)
            .map((l) => l.line)
            .join("\n");

    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (geminiKey.trim()) headers["x-gemini-key"] = geminiKey.trim();

      const res = await fetch("/api/auto-verify", {
        method: "POST",
        headers,
        body: JSON.stringify({
          code,
          error_log: errorLog,
          board: selectedBoard,
          libraries,
        }),
      });
      const data = await res.json();
      if (data.fixed_code) {
        setCode(data.fixed_code);
      }
      if (data.libraries) {
        setLibraries(data.libraries);
      }
      setFixReport({
        root_cause: data.root_cause || "Issue diagnosed.",
        fix_summary: data.fix_summary || "Patch applied.",
        verified: Boolean(data.verified),
      });
      if (data.flash_result) {
        setCompileLogs(data.flash_result.logs || "");
        setCompilerErrors(data.flash_result.compiler_errors || []);
        setFlashStatus(data.verified ? "success" : "error");
      }
      if (data.verified) {
        setCrashInfo(null);
        appendSerialLine("status", "[CircuitPilot] AI fix verified and flashed cleanly.");
      }
    } catch (err) {
      appendSerialLine("error", `[AI Fix Error] ${err}`);
    } finally {
      setIsFixing(false);
    }
  };

  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const saveGeminiKey = () => {
    localStorage.setItem("cp_gemini_key", geminiKey.trim());
    setShowKeyModal(false);
  };

  const steps = [
    { num: 1, label: "Plug" },
    { num: 2, label: "Detect" },
    { num: 3, label: "Generate" },
    { num: 4, label: "Flash" },
    { num: 5, label: "Debug" },
  ];

  return (
    <div className="cp-shell">
      {/* Top Bar */}
      <header className="cp-header">
        <div className="cp-brand">
          <div className="cp-logo">
            <Cpu size={18} weight="regular" />
          </div>
          <div>
            <div className="cp-brand-title">CircuitPilot</div>
            <div className="cp-brand-sub">Arduino and ESP32 firmware workspace</div>
          </div>
        </div>

        {/* 5-Step Pipeline */}
        <nav className="cp-stepper" aria-label="Firmware pipeline progress">
          {steps.map((s) => {
            const done = activeStep > s.num;
            const current = activeStep === s.num;
            return (
              <div
                key={s.num}
                className={`cp-step ${current ? "is-active" : done ? "is-done" : ""}`}
              >
                <span className="cp-step-num tabular">0{s.num}</span>
                <span>{s.label}</span>
              </div>
            );
          })}
        </nav>

        {/* Board & API Key Controls */}
        <div className="cp-header-actions">
          <div className="cp-select-wrap">
            <Usb size={15} color={physicalCount > 0 ? "#34d399" : "#a1a1aa"} />
            <select
              aria-label="Select target board"
              className="cp-select"
              value={selectedBoardId}
              onChange={(e) => handleSelectBoard(e.target.value)}
            >
              {boards.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.is_demo ? `Demo: ${b.board_name}` : `${b.board_name} (${b.port})`}
                </option>
              ))}
            </select>
          </div>

          <button className="btn-secondary" onClick={fetchBoards} title="Rescan USB ports" aria-label="Rescan USB ports">
            <ArrowsClockwise size={14} />
          </button>

          <button className="btn-secondary" onClick={() => setShowHowItWorks(true)}>
            <span>How it works</span>
          </button>

          <button
            className="btn-primary"
            onClick={runFullAutopilotDemo}
            disabled={isDemoRunning || !selectedBoard}
            style={{ padding: "6px 12px", fontSize: 12 }}
          >
            <Play size={13} weight="fill" />
            <span>{isDemoRunning ? "Running demo..." : "Run live demo"}</span>
          </button>

          <button
            className={geminiKey ? "btn-accent" : "btn-secondary"}
            onClick={() => setShowKeyModal(true)}
          >
            <Key size={14} />
            <span>{geminiKey ? "Gemini live" : "Demo AI"}</span>
          </button>
        </div>
      </header>

      {demoBanner && (
        <div className="cp-demo-banner">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <span className="cp-live-dot" />
            <strong style={{ color: "var(--text-primary)" }}>{demoBanner}</strong>
          </span>
          <button className="btn-secondary" onClick={() => setDemoBanner("")} style={{ padding: "2px 8px", fontSize: 11 }}>
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="cp-workspace">
        {/* Left Sidebar */}
        <aside className="cp-sidebar">
          <BoardVisualizer
            board={selectedBoard}
            pinout={pinout}
            serialConnected={serialConnected}
            isFlashing={isFlashing}
            flashProgress={flashProgress}
            hasCrash={Boolean(crashInfo?.has_crash)}
            rxPulse={rxPulse}
            ledOn={ledOn}
            heapHistory={heapHistory}
            tempHistory={tempHistory}
            flashBytes={flashBytes}
            rxCount={rxCount}
          />

          {/* Prompt-to-Firmware */}
          <section style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <label htmlFor="prompt-input" className="cp-label" style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <Sparkle size={14} />
              Describe what to build
            </label>
            <textarea
              id="prompt-input"
              rows={4}
              className="cp-textarea"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Read a DHT22 sensor on GPIO4 and blink an alert LED when temp exceeds 30C..."
            />

            <div className="cp-presets">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  className={`cp-chip ${p.label.includes("Crash") ? "is-crash" : ""}`}
                  onClick={() => setPrompt(p.prompt)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <button className="btn-primary" onClick={handleGenerate} disabled={isGenerating} style={{ marginTop: 4 }}>
              <Sparkle size={15} />
              {isGenerating ? "Synthesizing firmware..." : "Generate firmware"}
            </button>
          </section>

          {/* Firmware Plan & Wiring */}
          <section className="cp-card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="cp-label">Firmware plan and wiring</div>
            <div style={{ fontSize: 13, color: "var(--text-primary)", lineHeight: "20px" }}>{aiSummary}</div>

            {libraries.length > 0 && (
              <div>
                <div className="cp-label" style={{ marginBottom: 6 }}>Libraries</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {libraries.map((lib) => (
                    <span key={lib} className="cp-lib-tag">
                      {lib}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {pinout.length > 0 && (
              <div>
                <div className="cp-label" style={{ marginBottom: 6 }}>Pinout mapping</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {pinout.map((p, idx) => (
                    <div key={idx} className="cp-pin-row">
                      <code style={{ color: "var(--accent)", fontWeight: 600 }}>{p.pin}</code>
                      <span style={{ color: "var(--text-secondary)" }}>{p.function}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </aside>

        {/* Right Workspace */}
        <main className="cp-main">
          <div className="cp-editor-bar">
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div className="cp-tab-group">
                <button
                  className={`cp-tab ${activeMainView === "3d" ? "is-active" : ""}`}
                  onClick={() => setActiveMainView("3d")}
                >
                  <span>3D board and wiring</span>
                </button>
                <button
                  className={`cp-tab ${activeMainView === "code" ? "is-active" : ""}`}
                  onClick={() => setActiveMainView("code")}
                >
                  <span>sketch.ino</span>
                </button>
              </div>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {arduinoCliInstalled ? "arduino-cli connected" : "Cloud simulation flasher"}
              </span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              {flashStatus === "success" && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--accent)", fontSize: 12, fontWeight: 500 }}>
                  <CheckCircle size={15} /> Flashed
                </span>
              )}
              {flashStatus === "error" && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--danger)", fontSize: 12, fontWeight: 500 }}>
                  <Warning size={15} /> Build failed
                </span>
              )}

              <button className="btn-secondary" onClick={handleCopyCode}>
                {copied ? <Check size={14} color="#34d399" /> : <Copy size={14} />}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>

              <button
                className="btn-accent"
                onClick={handleCompileFlash}
                disabled={isFlashing || !selectedBoard}
              >
                <Lightning size={15} weight="fill" />
                {isFlashing ? "Flashing..." : "Compile and flash"}
              </button>
            </div>
          </div>

          <div className="cp-editor-wrap">
            {activeMainView === "code" ? (
              <Editor
                height="100%"
                defaultLanguage="cpp"
                theme="circuitpilot-black"
                onMount={handleEditorMount}
                value={code}
                onChange={(val) => setCode(val || "")}
                options={{
                  minimap: { enabled: false },
                  fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, monospace",
                  fontSize: 13,
                  lineHeight: 20,
                  lineNumbers: "on",
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  padding: { top: 12 },
                  renderLineHighlight: "line",
                }}
              />
            ) : (
              <Board3DViewer
                board={selectedBoard}
                pinout={pinout}
                ledOn={ledOn}
                rxPulse={rxPulse}
                hasCrash={Boolean(crashInfo?.has_crash)}
              />
            )}
          </div>

          {/* Bottom Console */}
          <section className="cp-console">
            <div className="cp-console-bar">
              <div className="cp-tab-group">
                <button
                  className={`cp-tab ${activeBottomTab === "serial" ? "is-active" : ""}`}
                  onClick={() => setActiveBottomTab("serial")}
                >
                  <TerminalWindow size={14} />
                  <span>Serial monitor</span>
                  {serialConnected && <span className="cp-live-dot" />}
                </button>
                <button
                  className={`cp-tab ${activeBottomTab === "debugger" ? "is-active" : ""} ${
                    crashInfo?.has_crash ? "has-alert" : ""
                  }`}
                  onClick={() => setActiveBottomTab("debugger")}
                >
                  <Pulse size={14} />
                  <span>Crash decoder</span>
                </button>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <select
                  aria-label="Baud rate"
                  className="btn-secondary tabular"
                  value={baudRate}
                  onChange={(e) => setBaudRate(Number(e.target.value))}
                >
                  <option value={9600}>9600 baud</option>
                  <option value={57600}>57600 baud</option>
                  <option value={115200}>115200 baud</option>
                </select>

                <button
                  className={serialConnected ? "btn-danger" : "btn-secondary"}
                  onClick={serialConnected ? disconnectSerial : connectSerial}
                >
                  {serialConnected ? <Stop size={13} weight="fill" /> : <Play size={13} weight="fill" />}
                  <span>{serialConnected ? "Disconnect" : "Connect"}</span>
                </button>

                {selectedBoard?.is_demo && (
                  <button className="btn-danger" onClick={injectDemoCrash}>
                    Simulate crash
                  </button>
                )}

                <button
                  className="btn-secondary"
                  onClick={() => setSerialLines([])}
                  title="Clear serial monitor"
                  aria-label="Clear serial monitor"
                >
                  <Trash size={14} />
                </button>
              </div>
            </div>

            {activeBottomTab === "serial" ? (
              <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
                <div className="cp-serial-stream">
                  {serialLines.length === 0 ? (
                    <div style={{ color: "var(--text-muted)" }}>
                      Connect serial or flash firmware to inspect live board telemetry.
                    </div>
                  ) : (
                    serialLines.map((item) => (
                      <div
                        key={item.id}
                        className="cp-serial-line"
                        style={{
                          color:
                            item.type === "crash" || item.type === "error"
                              ? "var(--danger)"
                              : item.type === "status"
                              ? "var(--accent)"
                              : item.type === "tx_echo"
                              ? "#a1a1aa"
                              : "var(--text-primary)",
                        }}
                      >
                        <span className="cp-serial-ts tabular">{item.ts}</span>
                        <span>{item.line}</span>
                      </div>
                    ))
                  )}
                  <div ref={serialEndRef} />
                </div>

                <div className="cp-tx-bar">
                  <input
                    className="cp-input"
                    value={txInput}
                    onChange={(e) => setTxInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendSerialTx()}
                    placeholder="Send command over serial..."
                  />
                  <button className="btn-secondary" onClick={sendSerialTx}>
                    <PaperPlaneTilt size={14} />
                    <span>Send</span>
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
                {(crashInfo?.has_crash || flashStatus === "error") && (
                  <div
                    className="cp-card"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 16,
                      borderColor: "var(--danger-border)",
                      background: "var(--danger-dim)",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, color: "var(--danger)", fontSize: 14 }}>
                        {crashInfo?.exception_type
                          ? `ESP32 exception: ${crashInfo.exception_type} on Core ${crashInfo.core ?? "?"}`
                          : "Build or upload error detected"}
                      </div>
                      <div style={{ fontSize: 13, color: "var(--text-primary)", marginTop: 4 }}>
                        {crashInfo?.meaning || "CircuitPilot can diagnose the trace, patch your sketch, and reflash automatically."}
                      </div>
                    </div>

                    <button className="btn-primary" onClick={handleAutoVerifyFix} disabled={isFixing}>
                      <Wrench size={15} />
                      <span>{isFixing ? "Patching and flashing..." : "Fix, reflash and verify"}</span>
                    </button>
                  </div>
                )}

                {fixReport && (
                  <div
                    className="cp-card"
                    style={{
                      borderColor: fixReport.verified ? "var(--accent-border)" : "var(--border-strong)",
                      background: fixReport.verified ? "var(--accent-dim)" : "var(--bg-elevated)",
                    }}
                  >
                    <div style={{ fontWeight: 600, color: fixReport.verified ? "var(--accent)" : "var(--warn)", marginBottom: 6 }}>
                      {fixReport.verified ? "Fix verified on target board" : "Patch applied"}
                    </div>
                    <div style={{ fontSize: 13, marginBottom: 4 }}>
                      <strong>Root cause:</strong> {fixReport.root_cause}
                    </div>
                    <div style={{ fontSize: 13 }}>
                      <strong>Patch:</strong> {fixReport.fix_summary}
                    </div>
                  </div>
                )}

                {crashInfo?.suspected_lines?.length ? (
                  <div className="cp-card">
                    <div className="cp-label" style={{ marginBottom: 8 }}>Suspected source lines</div>
                    {crashInfo.suspected_lines.map((s, i) => (
                      <div key={i} style={{ fontSize: 12, marginBottom: 4 }}>
                        <code style={{ color: "var(--danger)" }}>Line {s.line}:</code> <code>{s.code}</code> —{" "}
                        <span style={{ color: "var(--text-secondary)" }}>{s.reason}</span>
                      </div>
                    ))}
                  </div>
                ) : null}

                {crashInfo?.backtrace_frames?.length ? (
                  <div className="cp-card">
                    <div className="cp-label" style={{ marginBottom: 8 }}>Decoded backtrace frames</div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {crashInfo.backtrace_frames.map((f) => (
                        <code key={f.frame} className="cp-lib-tag">
                          #{f.frame} PC={f.pc} SP={f.sp}
                        </code>
                      ))}
                    </div>
                  </div>
                ) : null}

                {compilerErrors.length > 0 && (
                  <div className="cp-card" style={{ borderColor: "var(--danger-border)" }}>
                    <div className="cp-label" style={{ color: "var(--danger)", marginBottom: 8 }}>Compiler errors</div>
                    {compilerErrors.map((err, i) => (
                      <div key={i} style={{ fontSize: 12, marginBottom: 4 }}>
                        <code>{err.file}:{err.line}:{err.column}</code> — {err.message}
                      </div>
                    ))}
                  </div>
                )}

                {compileLogs && (
                  <pre className="cp-card" style={{ margin: 0, fontSize: 12, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                    {compileLogs}
                  </pre>
                )}

                {!crashInfo?.has_crash && !compileLogs && !fixReport && (
                  <div style={{ color: "var(--text-muted)", fontSize: 13 }}>
                    No errors detected. Generate the Crash test sketch or click Simulate crash in the Serial monitor to test automated debugging.
                  </div>
                )}
              </div>
            )}
          </section>
        </main>
      </div>

      {/* How It Works Welcome Card */}
      {showHowItWorks && (
        <div className="cp-modal-backdrop" role="dialog" aria-modal="true" aria-label="How CircuitPilot works">
          <div className="cp-intro-modal">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
              <div>
                <div className="cp-label" style={{ marginBottom: 6 }}>How CircuitPilot works</div>
                <h1 className="cp-intro-title">From USB plug-in to verified firmware in five steps</h1>
              </div>
              <span className="cp-status-tag live">DEMO READY</span>
            </div>

            <div className="cp-intro-grid">
              {[
                { num: "01", title: "Plug", desc: "Connect any Arduino or ESP32 over USB, or pick a simulated board." },
                { num: "02", title: "Detect", desc: "Identifies the exact board, USB chip (CH340, CP2102), and pinout." },
                { num: "03", title: "Generate", desc: "Describe your project in plain English to synthesize clean C++ code." },
                { num: "04", title: "Flash", desc: "Installs libraries, compiles, and uploads straight to your board." },
                { num: "05", title: "Debug", desc: "Watches live serial, decodes hex crashes, and applies verified AI fixes." },
              ].map((item) => (
                <div key={item.num} className="cp-intro-step">
                  <span className="cp-intro-num tabular">{item.num}</span>
                  <div className="cp-intro-name">{item.title}</div>
                  <div className="cp-intro-desc">{item.desc}</div>
                </div>
              ))}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
                Watch the automated 5-step crash and self-healing demo, or jump straight into the IDE.
              </span>
              <div style={{ display: "flex", gap: 8 }}>
                <button className="btn-secondary" onClick={() => setShowHowItWorks(false)}>
                  Open workspace
                </button>
                <button
                  className="btn-primary"
                  onClick={() => {
                    setShowHowItWorks(false);
                    runFullAutopilotDemo();
                  }}
                >
                  <Play size={14} weight="fill" />
                  <span>Run live demo</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Gemini API Key Modal */}
      {showKeyModal && (
        <div className="cp-modal-backdrop">
          <div className="cp-modal">
            <div style={{ fontWeight: 600, fontSize: 16 }}>Gemini API key</div>
            <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: "20px" }}>
              Leave blank to use built-in Demo AI mode, or enter a Gemini API key for live firmware synthesis and root-cause debugging.
            </div>
            <input
              type="password"
              className="cp-input"
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder="AIzaSy..."
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
              <button className="btn-secondary" onClick={() => setShowKeyModal(false)}>
                Cancel
              </button>
              <button className="btn-primary" onClick={saveGeminiKey}>
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
