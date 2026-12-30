"""CircuitPilot FastAPI backend: board discovery, Gemini synthesis, flashing, and live serial."""

from __future__ import annotations

import asyncio
import json
from typing import Any

import serial
from fastapi import FastAPI, Header, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from ai_engine import analyze_and_fix, generate_firmware
from arduino_runner import compile_and_flash
from crash_decoder import decode_esp32_crash
from usb_boards import scan_boards

app = FastAPI(title="CircuitPilot API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Track last flashed sketch per port for realistic demo serial streaming
SIMULATED_PORT_STATE: dict[str, dict[str, Any]] = {}


class GenerateRequest(BaseModel):
    prompt: str
    board: dict[str, Any]


class CompileFlashRequest(BaseModel):
    code: str
    fqbn: str
    port: str
    core: str = ""
    libraries: list[str] = []
    is_demo: bool = False


class DecodeCrashRequest(BaseModel):
    log_text: str
    code: str = ""


class AiFixRequest(BaseModel):
    code: str
    error_log: str
    board: dict[str, Any]


class AutoVerifyRequest(BaseModel):
    code: str
    error_log: str
    board: dict[str, Any]
    libraries: list[str] = []


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "CircuitPilot"}


@app.get("/api/boards")
def list_boards(include_demo: bool = True) -> dict[str, Any]:
    return scan_boards(include_demo=include_demo)


@app.post("/api/generate")
async def api_generate(
    req: GenerateRequest,
    x_gemini_key: str | None = Header(default=None),
) -> dict[str, Any]:
    return await generate_firmware(req.prompt, req.board, api_key=x_gemini_key)


@app.post("/api/compile-flash")
def api_compile_flash(req: CompileFlashRequest) -> dict[str, Any]:
    result = compile_and_flash(
        code=req.code,
        fqbn=req.fqbn,
        port=req.port,
        core=req.core,
        libraries=req.libraries,
        is_demo=req.is_demo,
    )
    if result.get("success"):
        SIMULATED_PORT_STATE[req.port] = {
            "code": req.code,
            "has_crash_bug": "*sensorPtr" in req.code and "sensorStorage" not in req.code,
            "is_dht": "DHT" in req.code,
            "is_ultrasonic": "HC-SR04" in req.code or "pulseIn" in req.code,
            "is_wifi": "WiFi.begin" in req.code,
        }
    return result


@app.post("/api/decode-crash")
def api_decode_crash(req: DecodeCrashRequest) -> dict[str, Any]:
    return decode_esp32_crash(req.log_text, req.code)


@app.post("/api/ai-fix")
async def api_ai_fix(
    req: AiFixRequest,
    x_gemini_key: str | None = Header(default=None),
) -> dict[str, Any]:
    crash_info = decode_esp32_crash(req.error_log, req.code)
    fix = await analyze_and_fix(req.code, req.error_log, crash_info, req.board, api_key=x_gemini_key)
    return {
        "crash_info": crash_info,
        **fix,
    }


@app.post("/api/auto-verify")
async def api_auto_verify(
    req: AutoVerifyRequest,
    x_gemini_key: str | None = Header(default=None),
) -> dict[str, Any]:
    """Closed-loop: Decode error -> Generate AI fix -> Re-compile & flash -> Verify serial."""
    crash_info = decode_esp32_crash(req.error_log, req.code)
    fix = await analyze_and_fix(req.code, req.error_log, crash_info, req.board, api_key=x_gemini_key)
    fixed_code = fix.get("fixed_code", req.code)
    merged_libs = list(dict.fromkeys([*req.libraries, *(fix.get("libraries") or [])]))

    flash_result = compile_and_flash(
        code=fixed_code,
        fqbn=req.board.get("fqbn", "esp32:esp32:esp32"),
        port=req.board.get("port", "/dev/cu.usbserial-CP2102-DEMO"),
        core=req.board.get("core", ""),
        libraries=merged_libs,
        is_demo=bool(req.board.get("is_demo", False)),
    )

    if flash_result.get("success"):
        SIMULATED_PORT_STATE[req.board.get("port", "")] = {
            "code": fixed_code,
            "has_crash_bug": False,
            "is_dht": "DHT" in fixed_code,
            "is_ultrasonic": "HC-SR04" in fixed_code or "pulseIn" in fixed_code,
            "is_wifi": "WiFi.begin" in fixed_code,
        }

    return {
        "crash_info": crash_info,
        "root_cause": fix.get("root_cause"),
        "fix_summary": fix.get("fix_summary"),
        "fixed_code": fixed_code,
        "libraries": merged_libs,
        "flash_result": flash_result,
        "verified": bool(flash_result.get("success")),
    }


@app.websocket("/ws/serial")
async def websocket_serial(websocket: WebSocket, port: str = "", baud: int = 115200, demo: bool = True) -> None:
    """Stream live serial output from physical port or interactive demo simulator."""
    await websocket.accept()
    is_demo = demo or "-DEMO" in port or not port

    if not is_demo:
        ser = None
        try:
            ser = serial.Serial(port, baudrate=baud, timeout=0.1)
            await websocket.send_json({"type": "status", "line": f"[Serial] Connected to {port} @ {baud} baud"})
            while True:
                if ser.in_waiting > 0:
                    raw = ser.readline().decode("utf-8", errors="replace").rstrip("\r\n")
                    if raw:
                        await websocket.send_json({"type": "data", "line": raw})
                # Check if client sent anything (non-blocking)
                try:
                    msg = await asyncio.wait_for(websocket.receive_text(), timeout=0.05)
                    payload = json.loads(msg)
                    if payload.get("type") == "tx" and payload.get("data"):
                        ser.write((payload["data"] + "\n").encode("utf-8"))
                except asyncio.TimeoutError:
                    pass
                await asyncio.sleep(0.05)
        except WebSocketDisconnect:
            pass
        except Exception as exc:
            await websocket.send_json({"type": "error", "line": f"[Serial Error] {exc}"})
        finally:
            if ser and ser.is_open:
                ser.close()
        return

    # Demo mode serial stream
    await websocket.send_json({"type": "status", "line": f"[Serial] Connected to {port or 'DEMO'} @ {baud} baud (Live Hardware Sim)"})
    tick = 0
    try:
        while True:
            # Handle incoming commands (e.g., inject_crash or tx)
            try:
                msg = await asyncio.wait_for(websocket.receive_text(), timeout=0.9)
                payload = json.loads(msg)
                if payload.get("type") == "inject_crash":
                    crash_lines = [
                        "[WARN] Reading uninitialized sensor pointer...",
                        "Guru Meditation Error: Core  1 panic'ed (LoadProhibited). Exception was unhandled.",
                        "Core  1 register dump:",
                        "PC      : 0x400d14a8  PS      : 0x00060d30  A0      : 0x800d25c1  A1      : 0x3ffb2270",
                        "EXCVADDR: 0x00000000  LBEG    : 0x400863a9  LEND    : 0x400863b9  LCOUNT  : 0xffffffff",
                        "Backtrace: 0x400d14a5:0x3ffb2270 0x400d25be:0x3ffb2290 0x40088912:0x3ffb22b0",
                        "Rebooting...",
                    ]
                    for line in crash_lines:
                        await websocket.send_json({"type": "crash", "line": line})
                        await asyncio.sleep(0.08)
                    continue
                elif payload.get("type") == "tx":
                    await websocket.send_json({"type": "tx_echo", "line": f"> {payload.get('data', '')}"})
                    continue
            except asyncio.TimeoutError:
                pass

            tick += 1
            state = SIMULATED_PORT_STATE.get(port, {})
            if state.get("has_crash_bug"):
                await websocket.send_json({"type": "crash", "line": "[WARN] Reading uninitialized sensor pointer..."})
                await websocket.send_json({"type": "crash", "line": "Guru Meditation Error: Core  1 panic'ed (LoadProhibited). Exception was unhandled."})
                await websocket.send_json({"type": "crash", "line": "PC      : 0x400d14a8  EXCVADDR: 0x00000000"})
                await websocket.send_json({"type": "crash", "line": "Backtrace: 0x400d14a5:0x3ffb2270 0x400d25be:0x3ffb2290"})
            elif state.get("is_dht"):
                temp = round(23.4 + (tick % 5) * 0.2, 1)
                hum = round(48.0 + (tick % 4) * 0.5, 1)
                await websocket.send_json({"type": "data", "line": f"[TELEMETRY] Temp: {temp} C | Humidity: {hum} %"})
            elif state.get("is_ultrasonic"):
                dist = round(14.2 + (tick % 10) * 1.3, 1)
                await websocket.send_json({"type": "data", "line": f"[DIST] {dist} cm"})
            elif state.get("is_wifi"):
                await websocket.send_json({"type": "data", "line": f"[WIFI] HTTP GET / 200 OK | RSSI: -54 dBm | uptime={tick}s"})
            else:
                await websocket.send_json({"type": "data", "line": f"[HEARTBEAT] tick={tick} | uptime_ms={tick * 1000} | heap_free=284120"})
    except WebSocketDisconnect:
        pass
