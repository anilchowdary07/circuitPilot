import React, { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ArrowsOutCardinal, CaretLeft, CaretRight, Play, Pause, Eye } from "@phosphor-icons/react";
import type { BoardInfo, PinoutEntry } from "../types";

interface Board3DViewerProps {
  board: BoardInfo | undefined;
  pinout: PinoutEntry[];
  ledOn: boolean;
  rxPulse: boolean;
  hasCrash: boolean;
}

interface SensorModuleDef {
  id: string;
  name: string;
  kind: "dht" | "pir" | "relay" | "oled" | "led";
  zPos: number;
  color: number;
}

interface WireStep {
  id: number;
  fromPin: string;
  toModule: string;
  toPin: string;
  functionDesc: string;
  color: string;
  boardSide: "left" | "right";
  pinIndex: number;
  moduleIndex: number;
  modulePinOffset: number;
}

function createTextSprite(text: string, bgHex = "#18181b", borderHex = "#3f3f46", textHex = "#f4f4f5"): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = bgHex;
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(4, 4, 248, 56, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = textHex;
  ctx.font = "600 24px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text.slice(0, 18), 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.95, 0.24, 1);
  return sprite;
}

function buildModulesAndWires(isEsp32: boolean, pinout: PinoutEntry[]): {
  modules: SensorModuleDef[];
  wires: WireStep[];
} {
  const palette = ["#34d399", "#38bdf8", "#eab308", "#a78bfa", "#fb7185"];
  const modulesMap = new Map<string, SensorModuleDef>();

  const inferModule = (fn: string): { key: string; name: string; kind: SensorModuleDef["kind"]; color: number } => {
    const l = fn.toLowerCase();
    if (l.includes("dht")) return { key: "dht", name: "DHT22", kind: "dht", color: 0x0ea5e9 };
    if (l.includes("pir") || l.includes("motion")) return { key: "pir", name: "PIR Motion", kind: "pir", color: 0xf59e0b };
    if (l.includes("relay")) return { key: "relay", name: "Relay 5V", kind: "relay", color: 0x2563eb };
    if (l.includes("oled") || l.includes("ssd1306") || l.includes("sda") || l.includes("scl"))
      return { key: "oled", name: "OLED I2C", kind: "oled", color: 0x18181b };
    if (l.includes("hc-sr04") || l.includes("trig") || l.includes("echo"))
      return { key: "ultrasonic", name: "HC-SR04", kind: "pir", color: 0x0284c7 };
    return { key: "led", name: "Status LED", kind: "led", color: 0x27272a };
  };

  // Collect unique modules from pinout
  pinout.forEach((p) => {
    const m = inferModule(p.function);
    if (!modulesMap.has(m.key)) {
      modulesMap.set(m.key, {
        id: m.key,
        name: m.name,
        kind: m.kind,
        zPos: 0,
        color: m.color,
      });
    }
  });

  if (modulesMap.size === 0) {
    modulesMap.set("led", { id: "led", name: "Status LED", kind: "led", zPos: 0, color: 0x27272a });
  }

  const modules = Array.from(modulesMap.values());
  const spacing = 1.35;
  const startZ = -((modules.length - 1) * spacing) / 2;
  modules.forEach((m, i) => {
    m.zPos = startZ + i * spacing;
  });

  const wires: WireStep[] = [];
  const hasPower = pinout.some((p) => p.pin.includes("3.3V") || p.pin.includes("5V"));
  const hasGnd = pinout.some((p) => p.pin.includes("GND"));

  if (!hasPower) {
    wires.push({
      id: wires.length + 1,
      fromPin: isEsp32 ? "3V3" : "5V",
      toModule: modules[0].name,
      toPin: "VCC",
      functionDesc: isEsp32 ? "3.3V power rail to sensor bus" : "5V power rail to sensor bus",
      color: "#ef4444",
      boardSide: "left",
      pinIndex: isEsp32 ? 0 : 3,
      moduleIndex: 0,
      modulePinOffset: -0.18,
    });
  }

  if (!hasGnd) {
    wires.push({
      id: wires.length + 1,
      fromPin: "GND",
      toModule: modules[0].name,
      toPin: "GND",
      functionDesc: "Common ground return",
      color: "#71717a",
      boardSide: "right",
      pinIndex: isEsp32 ? 9 : 4,
      moduleIndex: 0,
      modulePinOffset: 0.0,
    });
  }

  pinout.forEach((p, idx) => {
    const mInfo = inferModule(p.function);
    const modIdx = Math.max(0, modules.findIndex((m) => m.id === mInfo.key));
    const upper = p.pin.toUpperCase();
    const isPower = upper.includes("3.3V") || upper.includes("5V") || upper.includes("3V3");
    const isGnd = upper.includes("GND");
    const side: "left" | "right" = isPower ? "left" : idx % 2 === 0 ? "right" : "left";
    const pinIdx = isPower ? (isEsp32 ? 0 : 3) : isGnd ? (isEsp32 ? 9 : 4) : Math.min(8, 1 + idx * 2);

    const pinParts = p.function.split("·");
    const targetPinName = pinParts.length > 1 ? pinParts[1].trim().split(" ")[0] : isPower ? "VCC" : isGnd ? "GND" : "SIG";

    wires.push({
      id: wires.length + 1,
      fromPin: p.pin,
      toModule: modules[modIdx].name,
      toPin: targetPinName,
      functionDesc: p.function,
      color: isPower ? "#ef4444" : isGnd ? "#71717a" : palette[idx % palette.length],
      boardSide: side,
      pinIndex: pinIdx,
      moduleIndex: modIdx,
      modulePinOffset: 0.18 + (idx % 2) * 0.12,
    });
  });

  return { modules, wires };
}

export default function Board3DViewer({ board, pinout, ledOn, rxPulse, hasCrash }: Board3DViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const isEsp32 = board?.family !== "arduino";

  const { modules, wires: wireSteps } = useMemo(() => buildModulesAndWires(isEsp32, pinout), [isEsp32, pinout]);
  const [visibleCount, setVisibleCount] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);

  const ledMeshRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const rxMeshRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const autoRotateRef = useRef<boolean>(autoRotate);
  autoRotateRef.current = autoRotate;

  useEffect(() => {
    setVisibleCount(1);
    setIsPlaying(true);
  }, [isEsp32, pinout]);

  useEffect(() => {
    if (!isPlaying) return;
    if (visibleCount >= wireSteps.length) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setVisibleCount((c) => Math.min(wireSteps.length, c + 1));
    }, 1350);
    return () => window.clearTimeout(timer);
  }, [isPlaying, visibleCount, wireSteps.length]);

  useEffect(() => {
    if (ledMeshRef.current) {
      ledMeshRef.current.emissive.setHex(hasCrash ? 0xf87171 : ledOn ? 0x38bdf8 : 0x09090b);
      ledMeshRef.current.emissiveIntensity = hasCrash || ledOn ? 2.2 : 0.1;
    }
  }, [ledOn, hasCrash]);

  useEffect(() => {
    if (rxMeshRef.current) {
      rxMeshRef.current.emissive.setHex(rxPulse ? 0xeab308 : 0x09090b);
      rxMeshRef.current.emissiveIntensity = rxPulse ? 2.0 : 0.1;
    }
  }, [rxPulse]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 360;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050507);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(3.6, 4.3, 5.8);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.autoRotate = autoRotateRef.current;
    controls.autoRotateSpeed = 0.7;
    controls.target.set(0.6, 0.25, 0);

    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(5, 8, 6);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x34d399, 0.45);
    rimLight.position.set(-5, 3, -4);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(16, 32, 0x27272a, 0x18181b);
    grid.position.y = -0.35;
    scene.add(grid);

    const boardGroup = new THREE.Group();
    boardGroup.position.set(-1.35, 0, 0);
    scene.add(boardGroup);

    const pinPositions: Record<string, THREE.Vector3> = {};

    if (isEsp32) {
      const pcb = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 0.12, 4.1),
        new THREE.MeshStandardMaterial({ color: 0x141418, roughness: 0.45, metalness: 0.2 })
      );
      boardGroup.add(pcb);

      const shield = new THREE.Mesh(
        new THREE.BoxGeometry(1.35, 0.22, 1.45),
        new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.25, metalness: 0.85 })
      );
      shield.position.set(0, 0.17, -1.15);
      boardGroup.add(shield);

      const usb = new THREE.Mesh(
        new THREE.BoxGeometry(0.65, 0.18, 0.48),
        new THREE.MeshStandardMaterial({ color: 0xa1a1aa, roughness: 0.25, metalness: 0.9 })
      );
      usb.position.set(0, 0.15, 1.9);
      boardGroup.add(usb);

      const pinGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.28, 10);
      const goldMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.85, roughness: 0.2 });

      for (let i = 0; i < 10; i++) {
        const z = -1.45 + i * 0.32;
        const leftPin = new THREE.Mesh(pinGeo, goldMat);
        leftPin.position.set(-0.88, 0.18, z);
        boardGroup.add(leftPin);
        pinPositions[`left-${i}`] = new THREE.Vector3(-1.35 - 0.88, 0.3, z);

        const rightPin = new THREE.Mesh(pinGeo, goldMat);
        rightPin.position.set(0.88, 0.18, z);
        boardGroup.add(rightPin);
        pinPositions[`right-${i}`] = new THREE.Vector3(-1.35 + 0.88, 0.3, z);
      }

      const pwrLed = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.06, 0.1),
        new THREE.MeshStandardMaterial({ color: 0x34d399, emissive: 0x34d399, emissiveIntensity: 1.6 })
      );
      pwrLed.position.set(-0.45, 0.09, 1.55);
      boardGroup.add(pwrLed);

      const rxMat = new THREE.MeshStandardMaterial({ color: 0xeab308, emissive: 0x09090b });
      rxMeshRef.current = rxMat;
      const rxLed = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.1), rxMat);
      rxLed.position.set(0.45, 0.09, 1.55);
      boardGroup.add(rxLed);

      const usrMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.5 });
      ledMeshRef.current = usrMat;
      const usrLed = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.12), usrMat);
      usrLed.position.set(0.45, 0.09, 0.55);
      boardGroup.add(usrLed);

      const boardLabel = createTextSprite("ESP32 DevKit V1", "#09090b", "#34d399", "#f4f4f5");
      boardLabel.position.set(0, 0.55, -2.25);
      boardGroup.add(boardLabel);
    } else {
      const pcb = new THREE.Mesh(
        new THREE.BoxGeometry(2.7, 0.12, 3.6),
        new THREE.MeshStandardMaterial({ color: 0x0c5f6e, roughness: 0.4, metalness: 0.15 })
      );
      boardGroup.add(pcb);

      const usb = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.52, 0.85),
        new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.2, metalness: 0.9 })
      );
      usb.position.set(-0.65, 0.32, 1.55);
      boardGroup.add(usb);

      const dc = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.48, 0.8),
        new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 })
      );
      dc.position.set(0.72, 0.3, 1.55);
      boardGroup.add(dc);

      const mcu = new THREE.Mesh(
        new THREE.BoxGeometry(0.55, 0.18, 1.75),
        new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.5 })
      );
      mcu.position.set(0.25, 0.15, -0.35);
      boardGroup.add(mcu);

      const headerMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.6 });
      const leftStrip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 2.5), headerMat);
      leftStrip.position.set(-1.12, 0.18, -0.2);
      boardGroup.add(leftStrip);

      const rightStrip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, 2.5), headerMat);
      rightStrip.position.set(1.12, 0.18, -0.2);
      boardGroup.add(rightStrip);

      for (let i = 0; i < 10; i++) {
        const z = -1.3 + i * 0.25;
        pinPositions[`left-${i}`] = new THREE.Vector3(-1.35 - 1.12, 0.3, z);
        pinPositions[`right-${i}`] = new THREE.Vector3(-1.35 + 1.12, 0.3, z);
      }

      const rxMat = new THREE.MeshStandardMaterial({ color: 0xeab308, emissive: 0x09090b });
      rxMeshRef.current = rxMat;
      const rxLed = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.1), rxMat);
      rxLed.position.set(-0.2, 0.09, 0.85);
      boardGroup.add(rxLed);

      const usrMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 1.5 });
      ledMeshRef.current = usrMat;
      const usrLed = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.12), usrMat);
      usrLed.position.set(0.55, 0.09, 0.85);
      boardGroup.add(usrLed);

      const boardLabel = createTextSprite("Arduino Uno R3", "#09090b", "#38bdf8", "#f4f4f5");
      boardLabel.position.set(0, 0.55, -2.05);
      boardGroup.add(boardLabel);
    }

    // Render multiple distinct 3D sensor/actuator modules
    modules.forEach((mod) => {
      const modGroup = new THREE.Group();
      modGroup.position.set(2.3, 0, mod.zPos);
      scene.add(modGroup);

      const base = new THREE.Mesh(
        new THREE.BoxGeometry(1.3, 0.12, 0.95),
        new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.5 })
      );
      modGroup.add(base);

      if (mod.kind === "pir") {
        const dome = new THREE.Mesh(
          new THREE.SphereGeometry(0.32, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2),
          new THREE.MeshStandardMaterial({ color: 0xe4e4e7, roughness: 0.35 })
        );
        dome.position.set(0.15, 0.06, 0);
        modGroup.add(dome);
      } else if (mod.kind === "oled") {
        const screen = new THREE.Mesh(
          new THREE.BoxGeometry(0.8, 0.08, 0.65),
          new THREE.MeshStandardMaterial({ color: 0x09090b, emissive: 0x0284c7, emissiveIntensity: 0.35 })
        );
        screen.position.set(0.15, 0.1, 0);
        modGroup.add(screen);
      } else {
        const block = new THREE.Mesh(
          new THREE.BoxGeometry(0.68, 0.32, 0.62),
          new THREE.MeshStandardMaterial({ color: mod.color, roughness: 0.4, metalness: 0.2 })
        );
        block.position.set(0.15, 0.22, 0);
        modGroup.add(block);
      }

      // Header pins on left edge of module
      for (let p = -1; p <= 1; p++) {
        const pin = new THREE.Mesh(
          new THREE.CylinderGeometry(0.03, 0.03, 0.22, 8),
          new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.85 })
        );
        pin.position.set(-0.5, 0.15, p * 0.18);
        modGroup.add(pin);
      }

      const modLabel = createTextSprite(mod.name, "#18181b", "#3f3f46", "#f4f4f5");
      modLabel.position.set(0.25, 0.62, 0);
      modGroup.add(modLabel);
    });

    // Render active 3D jumper wires + 3D pin name sprites one by one
    wireSteps.slice(0, visibleCount).forEach((w, idx) => {
      const start = pinPositions[`${w.boardSide}-${w.pinIndex}`] || new THREE.Vector3(-0.3, 0.3, 0);
      const targetMod = modules[w.moduleIndex] || modules[0];
      const end = new THREE.Vector3(2.3 - 0.5, 0.26, targetMod.zPos + w.modulePinOffset);

      const mid1 = new THREE.Vector3(start.x + 0.65, 1.15 + idx * 0.14, start.z);
      const mid2 = new THREE.Vector3(end.x - 0.65, 1.15 + idx * 0.14, end.z);

      const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
      const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.032, 8, false);
      const isLatest = idx === visibleCount - 1;
      const wireMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(w.color),
        emissive: new THREE.Color(w.color),
        emissiveIntensity: isLatest ? 0.9 : 0.28,
        roughness: 0.3,
      });
      scene.add(new THREE.Mesh(tubeGeo, wireMat));

      // Floating 3D pin-name badge above the board pin
      const boardPinBadge = createTextSprite(w.fromPin, "#000000", w.color, "#ffffff");
      boardPinBadge.scale.set(0.72, 0.19, 1);
      boardPinBadge.position.set(start.x + (w.boardSide === "left" ? -0.35 : 0.35), 0.65 + (idx % 2) * 0.22, start.z);
      scene.add(boardPinBadge);

      // Floating 3D pin-name badge above the sensor pin
      const sensorPinBadge = createTextSprite(w.toPin, "#000000", w.color, "#34d399");
      sensorPinBadge.scale.set(0.62, 0.17, 1);
      sensorPinBadge.position.set(end.x - 0.2, 0.58 + (idx % 2) * 0.2, end.z);
      scene.add(sensorPinBadge);

      if (isLatest) {
        const ringGeo = new THREE.SphereGeometry(0.085, 16, 16);
        const ringMat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(w.color),
          emissive: new THREE.Color(w.color),
          emissiveIntensity: 1.8,
        });
        const sMarker = new THREE.Mesh(ringGeo, ringMat);
        sMarker.position.copy(start);
        scene.add(sMarker);

        const eMarker = new THREE.Mesh(ringGeo, ringMat);
        eMarker.position.copy(end);
        scene.add(eMarker);
      }
    });

    let frameId = 0;
    const animate = () => {
      frameId = requestAnimationFrame(animate);
      controls.autoRotate = autoRotateRef.current;
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(frameId);
      window.removeEventListener("resize", handleResize);
      controls.dispose();
      renderer.dispose();
    };
  }, [isEsp32, modules, wireSteps, visibleCount]);

  const currentStep = wireSteps[visibleCount - 1];

  return (
    <div className="cp-3d-wrap">
      <div className="cp-3d-toolbar">
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="cp-label">
            3D wiring guide · {isEsp32 ? "ESP32 DevKit V1" : "Arduino Uno R3"} · {modules.length} module{modules.length > 1 ? "s" : ""}
          </span>
          <span className="cp-status-tag live tabular">
            Connection {visibleCount} / {wireSteps.length}
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <button
            className="btn-secondary"
            onClick={() => {
              setIsPlaying(false);
              setVisibleCount((c) => Math.max(1, c - 1));
            }}
            disabled={visibleCount <= 1}
          >
            <CaretLeft size={13} />
          </button>

          <button
            className="btn-secondary"
            onClick={() => {
              if (!isPlaying && visibleCount >= wireSteps.length) setVisibleCount(1);
              setIsPlaying((p) => !p);
            }}
          >
            {isPlaying ? <Pause size={13} /> : <Play size={13} weight="fill" />}
            <span>{isPlaying ? "Pause" : "Play steps"}</span>
          </button>

          <button
            className="btn-secondary"
            onClick={() => {
              setIsPlaying(false);
              setVisibleCount((c) => Math.min(wireSteps.length, c + 1));
            }}
            disabled={visibleCount >= wireSteps.length}
          >
            <CaretRight size={13} />
          </button>

          <button
            className="btn-secondary"
            onClick={() => {
              setIsPlaying(false);
              setVisibleCount(wireSteps.length);
            }}
          >
            <Eye size={13} />
            <span>Show all</span>
          </button>

          <button
            className={autoRotate ? "btn-accent" : "btn-secondary"}
            onClick={() => setAutoRotate((r) => !r)}
            title="Toggle 3D orbit rotation"
          >
            <ArrowsOutCardinal size={13} />
            <span>Orbit</span>
          </button>
        </div>
      </div>

      <div className="cp-3d-stage">
        <div ref={mountRef} className="cp-3d-canvas" />

        <div className="cp-3d-steps">
          <div className="cp-label" style={{ marginBottom: 6 }}>Step-by-step connections</div>
          {wireSteps.map((step, idx) => {
            const shown = idx < visibleCount;
            const active = idx === visibleCount - 1;
            return (
              <button
                key={step.id}
                className={`cp-3d-step-item ${shown ? "is-shown" : ""} ${active ? "is-current" : ""}`}
                onClick={() => {
                  setIsPlaying(false);
                  setVisibleCount(idx + 1);
                }}
              >
                <span className="cp-wire-swatch" style={{ background: step.color }} />
                <div style={{ textAlign: "left", flex: 1 }}>
                  <div className="mono" style={{ fontSize: 11, fontWeight: 600, color: "var(--text-primary)" }}>
                    {step.fromPin} → {step.toModule} · {step.toPin}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>{step.functionDesc}</div>
                </div>
              </button>
            );
          })}

          {currentStep && (
            <div className="cp-3d-callout">
              Connect <strong className="mono">{currentStep.fromPin}</strong> to{" "}
              <strong className="mono">{currentStep.toModule} ({currentStep.toPin})</strong> — {currentStep.functionDesc}.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
