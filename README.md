# CircuitPilot

> **Plug in any Arduino or ESP32. Describe what you want to build in plain English. Watch it wire itself in 3D, flash in one click, and debug its own crashes.**

**Live Demo:** [https://aiide-iota.vercel.app](https://aiide-iota.vercel.app)

---

## Why We Built This (The Beginner Hardware Wall)

Getting started with hardware feels **hard, fragile, and intimidating** compared to web or app development. Before a beginner can even blink an LED, they hit five walls:

1. **Port & Clone Chip Guesswork:** Low-cost clone boards (`CH340`, `CP2102`, `CH9102`) show up as cryptic `/dev/cu.usbserial-*` or `COM` ports with no clue which board or baud rate to pick.
2. **Wiring Confusion:** Beginners constantly bounce between blurry pinout PDFs and breadboards, terrified of plugging `3.3V` or `GPIO` into the wrong pin and frying a sensor.
3. **Broken C++ Dependencies:** Missing board cores (`esp32:esp32`, `arduino:avr`) and conflicting library versions break builds before a single line of logic runs.
4. **Cryptic Crash Logs:** When an ESP32 crashes, it dumps raw hex memory addresses (`Guru Meditation Error: Core 1 panic'ed (LoadProhibited) Backtrace: 0x400d14a5:0x3ffb2270...`) instead of telling you which line or pointer failed.
5. **Disconnected AI Chatbots:** Standard AI chatbots spit out static code snippets without knowing your board, port, pinout, compiler errors, or live serial output.

**CircuitPilot removes all of that friction in one closed-loop workspace.**

---

## What Makes CircuitPilot Mind-Blowing

### 1. Zero-Config USB & Clone Detection
Plug in an official Arduino Uno, Nano, or a \$4 CH340/CP2102 ESP32 clone. CircuitPilot inspects USB `VID:PID` tables and `arduino-cli` manifests to automatically identify the exact board, chip, FQBN, baud rate, and pinout—and includes **Simulated Demo Boards** so anyone can test without hardware.

### 2. Interactive 3D Board & Step-by-Step Wiring Guide
Instead of reading confusing text pinouts, CircuitPilot renders an **interactive 3D model of your Arduino Uno or ESP32** alongside your sensors (e.g., a full **Smart Home** setup with `DHT22`, `PIR Motion`, `Relay 5V`, and `OLED I2C`):
- **Animated One-by-One Connections:** Watch each jumper wire animate into place one step at a time (`3.3V → VCC`, `GND → GND`, `GPIO4 → DHT22 DATA`, `GPIO13 → PIR OUT`, `GPIO26 → Relay IN`, `GPIO21/22 → OLED SDA/SCL`).
- **Floating 3D Pin-Name Badges:** Every connected board pin and sensor pin is labeled directly in 3D space so beginners never miswire a circuit.
- **Drag to Orbit & Zoom:** Inspect your circuit from any angle with live-synced `PWR`, `RX`, and `IO2` 3D LEDs.

### 3. Plain-English to Working Firmware
Describe what you want—*"Build a smart home system with DHT22, PIR motion, relay, and OLED"*—and CircuitPilot synthesizes clean, compilable Arduino C++ code, lists the exact libraries needed, and maps every pin automatically (powered by **Gemini 2.5 Flash** with an instant built-in **Demo AI** mode).

### 4. Live Hardware Twin & Real-Time Telemetry
A live PCB twin in the sidebar pulses its `RX` and `IO2` LEDs in sync with incoming serial frames while plotting real-time **Free Heap (KB)** and **Sensor/Rail** sparklines, Flash memory usage, and frame counts.

### 5. Closed-Loop AI Debugger (Self-Healing Hardware)
Most AI tools stop at generating code. CircuitPilot **checks its work on real hardware**:
- **Watches Live Serial & Compiler Logs:** Catches C++ syntax errors and ESP32 `Guru Meditation` / `Watchdog` / `Brownout` panics the moment they happen.
- **Decodes Hex Backtraces:** Maps `LoadProhibited`, `StoreProhibited`, `IntegerDivideByZero`, and `Backtrace` addresses back to the exact root cause and suspected source lines.
- **One-Click Fix, Re-Flash & Verify:** Patches the firmware in the Monaco editor, re-flashes the board, and confirms clean serial telemetry automatically.

---

## 5-Step Workflow

| Step | What Happens |
| :--- | :--- |
| **01 · Plug** | Connect any Arduino or ESP32 over USB (or choose a built-in simulated board). |
| **02 · Detect** | Auto-identifies board model, USB-UART chip (`CP2102`/`CH340`), FQBN, and baud rate. |
| **03 · Generate** | Plain-English prompt → C++ `.ino` firmware, libraries, and 3D step-by-step wiring. |
| **04 · Flash** | One-click compile & upload with live flash progress bar and memory stats. |
| **05 · Debug** | Live serial monitor + ESP32 crash decoder + automated AI patch & re-flash loop. |

> **Tip for Judges & Demo Viewers:** Click **Run live demo** in the top bar on [https://aiide-iota.vercel.app](https://aiide-iota.vercel.app) to watch the entire 5-step crash-and-self-heal loop run automatically in ~8 seconds.

---

## Tech Stack

- **Frontend:** React, TypeScript, Vite, `@monaco-editor/react`, Three.js (`OrbitControls`), Phosphor Icons, Geist & Geist Mono typography
- **Backend:** Python, FastAPI, `pyserial`, `httpx`, `arduino-cli` wrapper
- **AI Engine:** Google Gemini (`gemini-2.5-flash`) + deterministic offline Demo AI fallback
- **Deployment:** Vercel (Static Vite CDN + Python Serverless Functions)

---

## Run Locally

```bash
# 1. Clone the repository
git clone https://github.com/anilchowdary07/circuitPilot.git
cd circuitPilot

# 2. Set up Python backend
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt

# 3. Set up Frontend
cd frontend && npm install && cd ..

# 4. (Optional) Add your Gemini API key for live AI synthesis
export GEMINI_API_KEY="your-key-here"

# 5. Start both backend (port 8000) and frontend (port 5173)
./start.sh
```
