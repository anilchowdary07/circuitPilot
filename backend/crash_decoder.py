"""Compiler error parser and ESP32 hex crash / Guru Meditation decoder."""

from __future__ import annotations

import re
from typing import Any

# Common ESP32 Guru Meditation / Reset reasons
EXCEPTION_REASONS: dict[str, dict[str, str]] = {
    "LoadProhibited": {
        "meaning": "Attempted to read from an invalid or NULL memory address (dereferenced a null/uninitialized pointer).",
        "likely_cause": "Uninitialized sensor/display object, out-of-bounds array read, or accessing a pointer before `.begin()` succeeded.",
    },
    "StoreProhibited": {
        "meaning": "Attempted to write to an invalid or read-only memory address.",
        "likely_cause": "Buffer overflow, writing past array bounds, or writing through a NULL pointer.",
    },
    "InstrFetchProhibited": {
        "meaning": "CPU tried to execute code from an invalid address (often an ISR missing IRAM_ATTR).",
        "likely_cause": "Interrupt handler (`attachInterrupt`) missing `IRAM_ATTR`, or corrupted function pointer.",
    },
    "IntegerDivideByZero": {
        "meaning": "Division or modulo by zero in firmware.",
        "likely_cause": "Sensor reading returned 0 (e.g., pulseIn timeout or disconnected sensor) and was used as a divisor.",
    },
    "IllegalInstruction": {
        "meaning": "Corrupted instruction or stack overflow.",
        "likely_cause": "Stack overflow in FreeRTOS task or deep recursion.",
    },
}

RESET_REASONS: list[tuple[str, str]] = [
    ("Brownout detector was triggered", "Power supply voltage dropped below ~2.43V (weak USB cable, Wi-Fi TX spike, or servo drawing power from 3.3V pin)."),
    ("TG0WDT_SYS_RESET", "Task/Interrupt Watchdog Timer reset — `loop()` or an ISR blocked for too long without `yield()` or `delay()`."),
    ("TG1WDT_SYS_RESET", "Timer Group 1 Watchdog reset — interrupt handler took too long or deadlocked."),
    ("RTCWDT_RTC_RESET", "RTC Watchdog reset — boot or flash initialization hung."),
]


def parse_compiler_errors(log_text: str) -> list[dict[str, Any]]:
    """Extract structured C++/Arduino compiler errors from arduino-cli output."""
    errors: list[dict[str, Any]] = []
    # Matches: /path/sketch.ino:14:5: error: 'dht' was not declared in this scope
    pattern = re.compile(r"([^\s:]+\.(?:ino|cpp|h|c)):(\d+):(\d+):\s*(error|fatal error|warning):\s*(.+)")
    for match in pattern.finditer(log_text):
        file_path, line, col, severity, message = match.groups()
        errors.append(
            {
                "file": file_path.split("/")[-1],
                "line": int(line),
                "column": int(col),
                "severity": severity,
                "message": message.strip(),
            }
        )
    return errors


def decode_esp32_crash(log_text: str, code: str = "") -> dict[str, Any]:
    """Decode ESP32 Guru Meditation errors, backtraces, watchdog resets, and compiler errors."""
    compiler_errors = parse_compiler_errors(log_text)

    guru_match = re.search(r"Guru Meditation Error:\s*Core\s*(\d+)\s*panic'ed\s*\(([^)]+)\)", log_text)
    backtrace_match = re.search(r"Backtrace:\s*((?:0x[0-9a-fA-F]+:0x[0-9a-fA-F]+\s*)+)", log_text)
    excvaddr_match = re.search(r"EXCVADDR\s*:\s*(0x[0-9a-fA-F]+)", log_text)
    pc_match = re.search(r"PC\s*:\s*(0x[0-9a-fA-F]+)", log_text)

    frames: list[dict[str, str]] = []
    if backtrace_match:
        pairs = re.findall(r"(0x[0-9a-fA-F]+):(0x[0-9a-fA-F]+)", backtrace_match.group(1))
        for idx, (pc_addr, sp_addr) in enumerate(pairs):
            frames.append({"frame": str(idx), "pc": pc_addr, "sp": sp_addr})

    reset_cause = None
    for needle, explanation in RESET_REASONS:
        if needle.lower() in log_text.lower():
            reset_cause = {"code": needle, "explanation": explanation}
            break

    exception_type = guru_match.group(2).strip() if guru_match else None
    core = int(guru_match.group(1)) if guru_match else None
    exception_info = EXCEPTION_REASONS.get(exception_type or "", {})

    # Heuristic line mapping against current sketch code
    suspected_lines: list[dict[str, Any]] = []
    if code:
        lines = code.splitlines()
        for idx, line_text in enumerate(lines, start=1):
            stripped = line_text.strip()
            if exception_type in ("LoadProhibited", "StoreProhibited") and ("->" in stripped or "*" in stripped or "nullptr" in stripped or "NULL" in stripped):
                suspected_lines.append({"line": idx, "code": stripped, "reason": "Pointer/null dereference candidate"})
            elif exception_type == "IntegerDivideByZero" and "/" in stripped and "//" not in stripped.split("/")[0]:
                suspected_lines.append({"line": idx, "code": stripped, "reason": "Division operation candidate"})
            elif exception_type == "InstrFetchProhibited" and "attachInterrupt" in stripped:
                suspected_lines.append({"line": idx, "code": stripped, "reason": "Interrupt handler (check IRAM_ATTR)"})
            elif reset_cause and "WDT" in reset_cause["code"] and ("while(" in stripped.replace(" ", "") or "for(;;)" in stripped.replace(" ", "")):
                suspected_lines.append({"line": idx, "code": stripped, "reason": "Blocking loop without yield()/delay()"})

    has_crash = bool(guru_match or reset_cause or compiler_errors or "abort()" in log_text)

    return {
        "has_crash": has_crash,
        "crash_category": (
            "compiler_error"
            if compiler_errors
            else ("esp32_panic" if guru_match else ("watchdog_or_brownout" if reset_cause else "unknown"))
        ),
        "core": core,
        "exception_type": exception_type,
        "pc": pc_match.group(1) if pc_match else None,
        "excvaddr": excvaddr_match.group(1) if excvaddr_match else None,
        "meaning": exception_info.get("meaning") or (reset_cause["explanation"] if reset_cause else None),
        "likely_cause": exception_info.get("likely_cause") or (reset_cause["explanation"] if reset_cause else None),
        "backtrace_frames": frames,
        "reset_cause": reset_cause,
        "compiler_errors": compiler_errors,
        "suspected_lines": suspected_lines[:5],
    }
