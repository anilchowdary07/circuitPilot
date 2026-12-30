"""USB VID/PID board identification and serial port discovery."""

from __future__ import annotations

import json
import shutil
import subprocess
from typing import Any

import serial.tools.list_ports

# Known USB VID:PID mappings for official & clone Arduino / ESP32 boards
USB_CHIP_DB: dict[tuple[int, int], dict[str, str]] = {
    (0x2341, 0x0043): {
        "board_name": "Arduino Uno R3",
        "fqbn": "arduino:avr:uno",
        "core": "arduino:avr",
        "chip": "ATmega328P (ATmega16U2 USB)",
        "family": "arduino",
        "default_baud": "9600",
    },
    (0x2341, 0x0001): {
        "board_name": "Arduino Uno",
        "fqbn": "arduino:avr:uno",
        "core": "arduino:avr",
        "chip": "ATmega328P",
        "family": "arduino",
        "default_baud": "9600",
    },
    (0x2341, 0x0042): {
        "board_name": "Arduino Mega 2560",
        "fqbn": "arduino:avr:mega",
        "core": "arduino:avr",
        "chip": "ATmega2560",
        "family": "arduino",
        "default_baud": "9600",
    },
    (0x1A86, 0x7523): {
        "board_name": "Arduino Nano / Uno (CH340 Clone)",
        "fqbn": "arduino:avr:nano:cpu=atmega328old",
        "core": "arduino:avr",
        "chip": "CH340G USB-UART",
        "family": "arduino",
        "default_baud": "115200",
    },
    (0x10C4, 0xEA60): {
        "board_name": "ESP32 DevKit V1 (CP2102)",
        "fqbn": "esp32:esp32:esp32",
        "core": "esp32:esp32",
        "chip": "ESP32-WROOM-32 + CP2102",
        "family": "esp32",
        "default_baud": "115200",
    },
    (0x1A86, 0x55D4): {
        "board_name": "ESP32 / ESP32-C3 (CH9102)",
        "fqbn": "esp32:esp32:esp32",
        "core": "esp32:esp32",
        "chip": "ESP32 + CH9102F",
        "family": "esp32",
        "default_baud": "115200",
    },
    (0x303A, 0x1001): {
        "board_name": "ESP32-S3 / C3 Native USB (JTAG)",
        "fqbn": "esp32:esp32:esp32s3",
        "core": "esp32:esp32",
        "chip": "ESP32-S3 Native CDC",
        "family": "esp32",
        "default_baud": "115200",
    },
    (0x0403, 0x6001): {
        "board_name": "Arduino Nano / Pro Mini (FT232R)",
        "fqbn": "arduino:avr:nano",
        "core": "arduino:avr",
        "chip": "FTDI FT232RL",
        "family": "arduino",
        "default_baud": "9600",
    },
}

DEMO_BOARDS: list[dict[str, Any]] = [
    {
        "id": "demo-esp32",
        "port": "/dev/cu.usbserial-CP2102-DEMO",
        "board_name": "ESP32 DevKit V1 (CP2102)",
        "fqbn": "esp32:esp32:esp32",
        "core": "esp32:esp32",
        "chip": "ESP32-WROOM-32 + CP2102",
        "family": "esp32",
        "vid": "0x10C4",
        "pid": "0xEA60",
        "default_baud": 115200,
        "is_demo": True,
        "status": "connected",
        "pinout_summary": "LED_BUILTIN=GPIO2 | I2C: SDA=GPIO21, SCL=GPIO22 | SPI: MOSI=23, MISO=19, SCK=18 | ADC1: GPIO32-39",
    },
    {
        "id": "demo-uno",
        "port": "/dev/cu.usbmodem14101-DEMO",
        "board_name": "Arduino Uno R3",
        "fqbn": "arduino:avr:uno",
        "core": "arduino:avr",
        "chip": "ATmega328P (16MHz)",
        "family": "arduino",
        "vid": "0x2341",
        "pid": "0x0043",
        "default_baud": 9600,
        "is_demo": True,
        "status": "connected",
        "pinout_summary": "LED_BUILTIN=D13 | I2C: SDA=A4, SCL=A5 | PWM: D3, D5, D6, D9, D10, D11 | Analog: A0-A5",
    },
    {
        "id": "demo-nano-ch340",
        "port": "/dev/cu.wchusbserial1420-DEMO",
        "board_name": "Arduino Nano (CH340 Clone)",
        "fqbn": "arduino:avr:nano:cpu=atmega328old",
        "core": "arduino:avr",
        "chip": "ATmega328P + CH340G",
        "family": "arduino",
        "vid": "0x1A86",
        "pid": "0x7523",
        "default_baud": 115200,
        "is_demo": True,
        "status": "connected",
        "pinout_summary": "LED_BUILTIN=D13 | I2C: SDA=A4, SCL=A5 | PWM: D3, D5, D6, D9, D10, D11 | Old Bootloader 57600",
    },
]


def _query_arduino_cli_boards() -> dict[str, dict[str, str]]:
    """Query `arduino-cli board list --format json` if available."""
    cli = shutil.which("arduino-cli")
    if not cli:
        return {}
    try:
        proc = subprocess.run(
            [cli, "board", "list", "--format", "json"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        if proc.returncode != 0:
            return {}
        data = json.loads(proc.stdout or "{}")
        detected: dict[str, dict[str, str]] = {}
        for entry in data.get("detected_ports", []):
            port_info = entry.get("port", {})
            address = port_info.get("address")
            matching = entry.get("matching_boards") or []
            if address and matching:
                board = matching[0]
                detected[address] = {
                    "board_name": board.get("name", "Unknown Board"),
                    "fqbn": board.get("fqbn", ""),
                }
        return detected
    except Exception:
        return {}


def scan_boards(include_demo: bool = True) -> dict[str, Any]:
    """Scan physical USB serial ports and optionally append demo boards."""
    cli_boards = _query_arduino_cli_boards()
    physical: list[dict[str, Any]] = []

    for p in serial.tools.list_ports.comports():
        # Skip macOS Bluetooth/debug virtual ports unless they have USB VID/PID
        if p.vid is None and ("Bluetooth" in (p.description or "") or "debug-console" in p.device):
            continue

        vid_pid = (p.vid, p.pid) if (p.vid is not None and p.pid is not None) else None
        known = USB_CHIP_DB.get(vid_pid) if vid_pid else None
        cli_match = cli_boards.get(p.device)

        board_name = (
            (cli_match or {}).get("board_name")
            or (known or {}).get("board_name")
            or p.description
            or "Generic USB Serial Device"
        )
        fqbn = (cli_match or {}).get("fqbn") or (known or {}).get("fqbn") or "arduino:avr:uno"
        family = (known or {}).get("family") or ("esp32" if "esp32" in fqbn.lower() else "arduino")
        core = (known or {}).get("core") or ("esp32:esp32" if family == "esp32" else "arduino:avr")

        physical.append(
            {
                "id": f"usb-{p.device}",
                "port": p.device,
                "board_name": board_name,
                "fqbn": fqbn,
                "core": core,
                "chip": (known or {}).get("chip") or p.manufacturer or "USB-UART",
                "family": family,
                "vid": f"0x{p.vid:04X}" if p.vid is not None else "N/A",
                "pid": f"0x{p.pid:04X}" if p.pid is not None else "N/A",
                "default_baud": int((known or {}).get("default_baud", 115200)),
                "is_demo": False,
                "status": "connected",
                "pinout_summary": (
                    "ESP32 GPIO Matrix (LED=GPIO2, I2C=21/22)"
                    if family == "esp32"
                    else "Arduino Digital D0-D13, Analog A0-A5"
                ),
            }
        )

    boards = list(physical)
    if include_demo:
        boards.extend(DEMO_BOARDS)

    return {
        "arduino_cli_installed": shutil.which("arduino-cli") is not None,
        "physical_count": len(physical),
        "boards": boards,
    }
