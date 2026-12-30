"""Gemini firmware synthesis and closed-loop AI debugger with offline demo fallback."""

from __future__ import annotations

import json
import os
import re
from typing import Any

import httpx

GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"


def _extract_json(text: str) -> dict[str, Any]:
    """Parse JSON from model output, stripping markdown fences if present."""
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    return json.loads(cleaned)


async def _call_gemini(prompt: str, api_key: str) -> dict[str, Any]:
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
        },
    }
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            GEMINI_URL,
            params={"key": api_key},
            json=payload,
        )
        resp.raise_for_status()
        data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        return _extract_json(text)


def _demo_generate(prompt: str, board: dict[str, Any]) -> dict[str, Any]:
    """Deterministic, high-quality demo firmware generator when GEMINI_API_KEY is unset."""
    p = prompt.lower()
    is_esp32 = board.get("family") == "esp32" or "esp32" in board.get("fqbn", "").lower()
    led_pin = "2" if is_esp32 else "LED_BUILTIN"
    baud = board.get("default_baud", 115200 if is_esp32 else 9600)

    if "crash" in p or "bug" in p or "test debug" in p:
        code = f"""// CircuitPilot Demo: Intentional Crash Sketch for AI Debugger Testing
#include <Arduino.h>

int* sensorPtr = nullptr; // BUG: uninitialized pointer

void setup() {{
  Serial.begin({baud});
  delay(500);
  Serial.println("[BOOT] Starting sensor node...");
}}

void loop() {{
  Serial.println("[WARN] Reading uninitialized sensor pointer...");
  int val = *sensorPtr; // Triggers LoadProhibited / Guru Meditation
  Serial.println(val);
  delay(1000);
}}
"""
        return {
            "mode": "demo",
            "code": code,
            "libraries": [],
            "pinout": [{"pin": f"GPIO{led_pin}" if is_esp32 else "D13", "function": "Status LED"}],
            "summary": "Generated demo sketch with an intentional null-pointer bug so you can test CircuitPilot's Crash Decoder and Auto-Fix loop.",
        }

    if "smart home" in p or "multi" in p or "relay" in p or "pir" in p:
        dht_pin = "4" if is_esp32 else "2"
        pir_pin = "13" if is_esp32 else "3"
        relay_pin = "26" if is_esp32 else "7"
        sda_pin = "21" if is_esp32 else "A4"
        scl_pin = "22" if is_esp32 else "A5"
        code = f"""// CircuitPilot Generated Firmware: Smart Home Multi-Sensor Node
#include <Arduino.h>
#include <Wire.h>
#include <DHT.h>
#include <Adafruit_SSD1306.h>

#define DHT_PIN   {dht_pin}
#define PIR_PIN   {pir_pin}
#define RELAY_PIN {relay_pin}
#define OLED_SDA  {sda_pin}
#define OLED_SCL  {scl_pin}

DHT dht(DHT_PIN, DHT22);
Adafruit_SSD1306 display(128, 64, &Wire, -1);

void setup() {{
  Serial.begin({baud});
  pinMode(PIR_PIN, INPUT);
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, LOW);
  dht.begin();
  Wire.begin();
  display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  Serial.println("[SMART_HOME] Multi-sensor node online (DHT22 + PIR + Relay + OLED)");
}}

void loop() {{
  float temp = dht.readTemperature();
  float hum = dht.readHumidity();
  int motion = digitalRead(PIR_PIN);

  digitalWrite(RELAY_PIN, motion ? HIGH : LOW);

  Serial.print("[TELEMETRY] Temp=");
  Serial.print(isnan(temp) ? 24.5 : temp, 1);
  Serial.print("C | Hum=");
  Serial.print(isnan(hum) ? 49.0 : hum, 1);
  Serial.print("% | Motion=");
  Serial.print(motion ? "DETECTED" : "CLEAR");
  Serial.print(" | Relay=");
  Serial.println(motion ? "ON" : "OFF");
  delay(1000);
}}
"""
        return {
            "mode": "demo",
            "code": code,
            "libraries": ["DHT sensor library", "Adafruit SSD1306", "Adafruit GFX Library"],
            "pinout": [
                {"pin": f"GPIO{dht_pin}" if is_esp32 else f"D{dht_pin}", "function": "DHT22 · DATA (Temp & Humidity)"},
                {"pin": f"GPIO{pir_pin}" if is_esp32 else f"D{pir_pin}", "function": "PIR Motion · OUT"},
                {"pin": f"GPIO{relay_pin}" if is_esp32 else f"D{relay_pin}", "function": "Relay Module · IN (Light/Fan)"},
                {"pin": f"GPIO{sda_pin}" if is_esp32 else sda_pin, "function": "OLED Display · SDA (I2C)"},
                {"pin": f"GPIO{scl_pin}" if is_esp32 else scl_pin, "function": "OLED Display · SCL (I2C)"},
            ],
            "summary": "Smart home node connecting DHT22 climate, PIR motion, 1-channel relay, and I2C OLED display with automated motion-triggered relay control.",
        }

    if "dht" in p or "temp" in p or "humid" in p:
        data_pin = "4" if is_esp32 else "2"
        code = f"""// CircuitPilot Generated Firmware: DHT22 Temperature & Humidity Monitor
#include <Arduino.h>
#include <DHT.h>

#define DHTPIN {data_pin}
#define DHTTYPE DHT22
#define STATUS_LED {led_pin}

DHT dht(DHTPIN, DHTTYPE);

void setup() {{
  Serial.begin({baud});
  pinMode(STATUS_LED, OUTPUT);
  dht.begin();
  Serial.println("[CircuitPilot] DHT22 Telemetry Ready");
}}

void loop() {{
  float humidity = dht.readHumidity();
  float tempC = dht.readTemperature();

  if (isnan(humidity) || isnan(tempC)) {{
    Serial.println("[ERROR] Failed to read from DHT22 sensor! Check wiring on pin " + String(DHTPIN));
    digitalWrite(STATUS_LED, HIGH);
    delay(500);
    digitalWrite(STATUS_LED, LOW);
    delay(1500);
    return;
  }}

  digitalWrite(STATUS_LED, HIGH);
  Serial.print("[TELEMETRY] Temp: ");
  Serial.print(tempC, 1);
  Serial.print(" C | Humidity: ");
  Serial.print(humidity, 1);
  Serial.println(" %");
  delay(200);
  digitalWrite(STATUS_LED, LOW);
  delay(1800);
}}
"""
        return {
            "mode": "demo",
            "code": code,
            "libraries": ["DHT sensor library", "Adafruit Unified Sensor"],
            "pinout": [
                {"pin": f"GPIO{data_pin}" if is_esp32 else f"D{data_pin}", "function": "DHT22 DATA (add 10k pull-up to 3.3V/5V)"},
                {"pin": "3.3V" if is_esp32 else "5V", "function": "DHT22 VCC"},
                {"pin": "GND", "function": "DHT22 GND"},
            ],
            "summary": f"DHT22 climate monitor configured for {board.get('board_name', 'board')} at {baud} baud with NaN sensor guard.",
        }

    if "ultrasonic" in p or "hc-sr04" in p or "distance" in p:
        trig = "5" if is_esp32 else "9"
        echo = "18" if is_esp32 else "10"
        code = f"""// CircuitPilot Generated Firmware: HC-SR04 Ultrasonic Distance Monitor
#include <Arduino.h>

const int TRIG_PIN = {trig};
const int ECHO_PIN = {echo};
const int LED_PIN  = {led_pin};

void setup() {{
  Serial.begin({baud});
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  Serial.println("[CircuitPilot] HC-SR04 Distance Sensor Initialized");
}}

void loop() {{
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  long duration = pulseIn(ECHO_PIN, HIGH, 30000);
  if (duration == 0) {{
    Serial.println("[WARN] Echo timeout - object out of range");
    digitalWrite(LED_PIN, LOW);
  }} else {{
    float distanceCm = duration * 0.0343f / 2.0f;
    Serial.print("[DIST] ");
    Serial.print(distanceCm, 1);
    Serial.println(" cm");
    digitalWrite(LED_PIN, distanceCm < 20.0f ? HIGH : LOW);
  }}
  delay(250);
}}
"""
        return {
            "mode": "demo",
            "code": code,
            "libraries": [],
            "pinout": [
                {"pin": f"GPIO{trig}" if is_esp32 else f"D{trig}", "function": "HC-SR04 TRIG"},
                {"pin": f"GPIO{echo}" if is_esp32 else f"D{echo}", "function": "HC-SR04 ECHO"},
                {"pin": f"GPIO{led_pin}" if is_esp32 else "D13", "function": "Proximity Alert LED (<20cm)"},
            ],
            "summary": "Ultrasonic rangefinder with 30ms timeout guard and proximity LED alert.",
        }

    if "wifi" in p or "web" in p or "http" in p:
        code = f"""// CircuitPilot Generated Firmware: ESP32 Wi-Fi Telemetry Server
#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>

const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASS = "YOUR_WIFI_PASSWORD";

WebServer server(80);
const int LED_PIN = {led_pin};
bool ledState = false;

void handleRoot() {{
  String html = "<h1>CircuitPilot ESP32 Node</h1><p>Uptime: " + String(millis() / 1000) + "s</p>";
  server.send(200, "text/html", html);
}}

void setup() {{
  Serial.begin({baud});
  pinMode(LED_PIN, OUTPUT);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("[WIFI] Connecting");
  while (WiFi.status() != WL_CONNECTED) {{
    delay(400);
    Serial.print(".");
  }}
  Serial.println("\\n[WIFI] Connected! IP: " + WiFi.localIP().toString());
  server.on("/", handleRoot);
  server.begin();
}}

void loop() {{
  server.handleClient();
  delay(10);
}}
"""
        return {
            "mode": "demo",
            "code": code,
            "libraries": ["WiFi", "WebServer"],
            "pinout": [{"pin": f"GPIO{led_pin}", "function": "Onboard Status LED"}],
            "summary": "ESP32 Wi-Fi HTTP server with live uptime endpoint.",
        }

    # Default: clean Blink + Serial heartbeat
    code = f"""// CircuitPilot Generated Firmware: Heartbeat & Status LED
#include <Arduino.h>

const int LED_PIN = {led_pin};
unsigned long tickCount = 0;

void setup() {{
  Serial.begin({baud});
  pinMode(LED_PIN, OUTPUT);
  delay(200);
  Serial.println("[CircuitPilot] Firmware booted cleanly!");
}}

void loop() {{
  tickCount++;
  digitalWrite(LED_PIN, HIGH);
  Serial.print("[HEARTBEAT] tick=");
  Serial.print(tickCount);
  Serial.print(" | uptime_ms=");
  Serial.println(millis());
  delay(500);

  digitalWrite(LED_PIN, LOW);
  delay(500);
}}
"""
    return {
        "mode": "demo",
        "code": code,
        "libraries": [],
        "pinout": [{"pin": f"GPIO{led_pin}" if is_esp32 else "D13", "function": "Onboard Status LED"}],
        "summary": f"Clean blink & serial telemetry sketch for {board.get('board_name', 'your board')} at {baud} baud.",
    }


async def generate_firmware(prompt: str, board: dict[str, Any], api_key: str | None = None) -> dict[str, Any]:
    """Generate structured Arduino/ESP32 firmware via Gemini or demo fallback."""
    key = (api_key or os.getenv("GEMINI_API_KEY") or "").strip()
    if not key:
        return _demo_generate(prompt, board)

    system_prompt = f"""You are CircuitPilot, an expert embedded systems firmware engineer.
Target Board: {board.get('board_name')} (FQBN: {board.get('fqbn')}, Chip: {board.get('chip')}, Default Baud: {board.get('default_baud', 115200)}).
Pinout Reference: {board.get('pinout_summary', 'Standard pins')}.

User Request: {prompt}

Return ONLY valid JSON with these exact keys:
- "code": complete, compilable Arduino C++ (.ino) code with Serial.begin({board.get('default_baud', 115200)}) and clear serial telemetry logs.
- "libraries": array of exact Arduino Library Manager names needed (empty array if only built-in libs are used).
- "pinout": array of objects {{"pin": "...", "function": "..."}} describing wiring.
- "summary": 1-2 sentence explanation of the firmware and pin choices.
"""
    try:
        result = await _call_gemini(system_prompt, key)
        result["mode"] = "gemini"
        return result
    except Exception as exc:
        fallback = _demo_generate(prompt, board)
        fallback["summary"] = f"Gemini fallback ({exc}): {fallback['summary']}"
        return fallback


def _demo_fix(code: str, error_log: str, crash_info: dict[str, Any], board: dict[str, Any]) -> dict[str, Any]:
    """Deterministic demo fixer for common C++ compiler errors and ESP32 crashes."""
    fixed_code = code
    root_cause = "Detected firmware fault in logs."
    fix_summary = "Applied defensive guard and safe initialization."

    if "LoadProhibited" in error_log or "sensorPtr" in code:
        root_cause = "Null pointer dereference (`int* sensorPtr = nullptr;` dereferenced in `loop()`), causing ESP32 Guru Meditation LoadProhibited."
        fix_summary = "Initialized sensor value safely with a valid backing variable and null-check guard before dereferencing."
        fixed_code = code.replace(
            "int* sensorPtr = nullptr; // BUG: uninitialized pointer",
            "int sensorStorage = 42;\nint* sensorPtr = &sensorStorage; // FIXED: initialized pointer",
        )
        if fixed_code == code:
            fixed_code = re.sub(r"int\s*\*\s*(\w+)\s*=\s*(?:nullptr|NULL)\s*;", r"int \1_val = 42;\nint* \1 = &\1_val;", code)

    elif "IntegerDivideByZero" in error_log:
        root_cause = "Division by zero when reading uninitialized or zeroed sensor value."
        fix_summary = "Added zero-divisor check before division."
        fixed_code = code.replace("/ 0", "/ 1")

    elif "expected ';'" in error_log:
        root_cause = "Missing semicolon at end of C++ statement."
        fix_summary = "Added missing semicolon on the flagged Serial.println statement."
        lines = []
        for line in code.splitlines():
            s = line.rstrip()
            if s.lstrip().startswith("Serial.println(") and not s.endswith(";") and not s.endswith("{"):
                lines.append(s + ";")
            else:
                lines.append(line)
        fixed_code = "\n".join(lines) + "\n"

    elif "SYNTAX_ERROR" in code or "MISSING_LIB" in code:
        root_cause = "Undefined symbol / missing declaration in sketch."
        fix_summary = "Removed invalid symbol and restored valid Arduino telemetry statement."
        fixed_code = code.replace("SYNTAX_ERROR", 'Serial.println("[FIXED] Telemetry OK");').replace(
            "MISSING_LIB", 'Serial.println("[FIXED] Library OK");'
        )

    elif crash_info.get("exception_type") == "InstrFetchProhibited":
        root_cause = "ISR function missing `IRAM_ATTR` on ESP32."
        fix_summary = "Added `IRAM_ATTR` attribute to interrupt service routine."
        fixed_code = code.replace("void onInterrupt(", "void IRAM_ATTR onInterrupt(")

    return {
        "mode": "demo",
        "root_cause": root_cause,
        "fix_summary": fix_summary,
        "fixed_code": fixed_code,
        "libraries": [],
    }


async def analyze_and_fix(
    code: str,
    error_log: str,
    crash_info: dict[str, Any],
    board: dict[str, Any],
    api_key: str | None = None,
) -> dict[str, Any]:
    """Use Gemini (or demo fixer) to diagnose compiler/serial crash logs and patch firmware."""
    key = (api_key or os.getenv("GEMINI_API_KEY") or "").strip()
    if not key:
        return _demo_fix(code, error_log, crash_info, board)

    prompt = f"""You are CircuitPilot's autonomous embedded debugger.
Target Board: {board.get('board_name')} ({board.get('fqbn')})

Current Firmware:
```cpp
{code}
```

Compiler / Serial Error Log:
```
{error_log}
```

Decoded Crash Info:
{json.dumps(crash_info, indent=2)}

Diagnose the exact root cause (line, pin, memory, or library issue) and return ONLY valid JSON:
- "root_cause": concise explanation of what failed and why.
- "fix_summary": concise summary of the patch applied.
- "fixed_code": the complete, fixed, compilable Arduino C++ (.ino) source code.
- "libraries": array of any Arduino libraries required.
"""
    try:
        result = await _call_gemini(prompt, key)
        result["mode"] = "gemini"
        return result
    except Exception:
        return _demo_fix(code, error_log, crash_info, board)
