"""Arduino CLI compile & flash runner with simulated fallback for demo mode."""

from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from crash_decoder import parse_compiler_errors


def _run_cmd(cmd: list[str], timeout: int = 120) -> tuple[int, str, str]:
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    return proc.returncode, proc.stdout, proc.stderr


def _simulate_compile_and_flash(code: str, fqbn: str, port: str, libraries: list[str]) -> dict[str, Any]:
    """Simulate realistic Arduino CLI compile & upload checks when hardware/CLI is absent."""
    logs: list[str] = [
        f"[CircuitPilot] Target FQBN: {fqbn}",
        f"[CircuitPilot] Target Port: {port}",
    ]
    if libraries:
        logs.append(f"[arduino-cli] Checking libraries: {', '.join(libraries)} ... OK")

    # Detect intentional/common syntax or logic bugs for demo & testing
    lines = code.splitlines()
    errors: list[dict[str, Any]] = []

    if "setup()" not in code:
        errors.append({"file": "sketch.ino", "line": 1, "column": 1, "severity": "error", "message": "undefined reference to `setup'"})
    if "loop()" not in code:
        errors.append({"file": "sketch.ino", "line": 1, "column": 1, "severity": "error", "message": "undefined reference to `loop'"})

    # Check for missing semicolons on obvious statements or intentional syntax error markers
    for idx, raw in enumerate(lines, start=1):
        stripped = raw.strip()
        if "SYNTAX_ERROR" in stripped or "MISSING_LIB" in stripped:
            errors.append(
                {
                    "file": "sketch.ino",
                    "line": idx,
                    "column": 3,
                    "severity": "error",
                    "message": f"'{stripped}' was not declared in this scope",
                }
            )
        elif stripped.startswith("Serial.println(") and not stripped.endswith(";") and not stripped.endswith("{"):
            errors.append(
                {
                    "file": "sketch.ino",
                    "line": idx,
                    "column": len(raw) + 1,
                    "severity": "error",
                    "message": "expected ';' before '}' token",
                }
            )

    if errors:
        for err in errors:
            logs.append(f"sketch.ino:{err['line']}:{err['column']}: {err['severity']}: {err['message']}")
        logs.append("[arduino-cli] Compilation failed (exit status 1).")
        return {
            "success": False,
            "simulated": True,
            "stage": "compile",
            "logs": "\n".join(logs),
            "compiler_errors": errors,
            "flash_bytes": 0,
        }

    is_esp32 = "esp32" in fqbn.lower()
    sketch_bytes = 248320 if is_esp32 else 3412
    max_bytes = 1310720 if is_esp32 else 32256
    pct = round((sketch_bytes / max_bytes) * 100, 1)

    logs.extend(
        [
            f"[arduino-cli] Sketch uses {sketch_bytes} bytes ({pct}%) of program storage space. Maximum is {max_bytes} bytes.",
            f"[esptool/avrdude] Connecting to {port}...",
            "[esptool/avrdude] Writing at 0x00010000... (100%)",
            f"[CircuitPilot] Hard resetting via RTS pin... Upload complete on {port}!",
        ]
    )

    return {
        "success": True,
        "simulated": True,
        "stage": "done",
        "logs": "\n".join(logs),
        "compiler_errors": [],
        "flash_bytes": sketch_bytes,
    }


def compile_and_flash(
    code: str,
    fqbn: str,
    port: str,
    core: str = "",
    libraries: list[str] | None = None,
    is_demo: bool = False,
) -> dict[str, Any]:
    """Compile and upload an Arduino/ESP32 sketch using arduino-cli (or simulate in demo mode)."""
    libs = libraries or []
    cli = shutil.which("arduino-cli")

    if is_demo or not cli or "-DEMO" in port:
        return _simulate_compile_and_flash(code, fqbn, port, libs)

    logs: list[str] = []
    # Ensure core is installed if specified
    if core:
        rc, out, err = _run_cmd([cli, "core", "list"])
        if core not in out:
            logs.append(f"[arduino-cli] Installing missing core {core}...")
            rc_inst, out_inst, err_inst = _run_cmd([cli, "core", "install", core], timeout=180)
            logs.append(out_inst or err_inst)
            if rc_inst != 0:
                return {
                    "success": False,
                    "simulated": False,
                    "stage": "core_install",
                    "logs": "\n".join(logs),
                    "compiler_errors": [],
                }

    # Install requested libraries
    for lib in libs:
        if lib.strip():
            rc_lib, out_lib, err_lib = _run_cmd([cli, "lib", "install", lib.strip()], timeout=60)
            logs.append(f"[arduino-cli] lib install {lib}: {(out_lib or err_lib).strip()}")

    with tempfile.TemporaryDirectory(prefix="circuitpilot_") as tmpdir:
        sketch_dir = Path(tmpdir) / "sketch"
        sketch_dir.mkdir(parents=True, exist_ok=True)
        sketch_file = sketch_dir / "sketch.ino"
        sketch_file.write_text(code, encoding="utf-8")

        # Compile
        rc_comp, out_comp, err_comp = _run_cmd(
            [cli, "compile", "--fqbn", fqbn, str(sketch_dir)],
            timeout=120,
        )
        combined_comp = "\n".join(part for part in [out_comp, err_comp] if part.strip())
        logs.append(combined_comp)

        if rc_comp != 0:
            return {
                "success": False,
                "simulated": False,
                "stage": "compile",
                "logs": "\n".join(logs),
                "compiler_errors": parse_compiler_errors(combined_comp),
            }

        # Upload
        rc_up, out_up, err_up = _run_cmd(
            [cli, "upload", "-p", port, "--fqbn", fqbn, str(sketch_dir)],
            timeout=120,
        )
        combined_up = "\n".join(part for part in [out_up, err_up] if part.strip())
        logs.append(combined_up)

        return {
            "success": rc_up == 0,
            "simulated": False,
            "stage": "done" if rc_up == 0 else "upload",
            "logs": "\n".join(logs),
            "compiler_errors": [],
        }
