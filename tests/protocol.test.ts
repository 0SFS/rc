import { describe, expect, it } from "vitest";
import {
  MAX_MESSAGE_BYTES, NEUTRAL_CONTROLS, isAiming, isCameraAim, isCentered, isControls, isCounter, isEngineStatus,
  isControlTrace, isHapticFeedback, isProtocolVersionMismatch, neutralize, parseMessage, phoneAttitude,
  type AircraftStatus, type ControlSurfaceState, type RemoteMessage,
} from "../src/protocol";
import { toDroneMotorStatus } from "../src/engineStatus";

const controls: ControlSurfaceState = {
  elevator: -0.3, aileron: 0.4, rudder: -0.5, throttle: 0.83, pitchTrim: 0.2, rollTrim: -0.1, flaps: 1 / 3, brake: 0,
};
const status: AircraftStatus = {
  owner: "local", paused: false, viewMode: "third", controls, airspeedKts: 110, altitudeFt: 4321, headingDeg: 231,
};
const droneMotors = {
  aircraftId: "dji-mini2", label: "DJI Mini 2", hoverRpm: 12500, maxRpm: 24000, simTimeS: 123.4567,
  source: "simulated" as const,
  motors: [
    { position: "front-left" as const, rpm: 12601, direction: 1 as const },
    { position: "front-right" as const, rpm: 12599, direction: -1 as const },
    { position: "rear-left" as const, rpm: 12605, direction: -1 as const },
    { position: "rear-right" as const, rpm: 12604, direction: 1 as const },
  ],
  orbs: { fps: 1000, turnsPerSecond: 2, maxPatternStep: .45, pixelRatio: 2, renderer: "auto" as const },
};
const envelope = { v: 1 as const, session: "flight-session", epoch: 3 };
const frame = { ...envelope, type: "controls" as const, seq: 123, lease: 4, controls };
const accepted: RemoteMessage[] = [
  { v: 1, type: "hello", secret: "a".repeat(43) },
  { v: 1, type: "reject", reason: "Reload both devices." },
  { ...envelope, type: "welcome", streamId: 1, status },
  { ...envelope, type: "ready" },
  { ...envelope, type: "status", status, message: "Phone paired · Desktop controls" },
  { ...envelope, type: "handoff", controls: neutralize(controls), lease: 5, requestId: 6 },
  { ...envelope, type: "handoffAck", requestId: 6 },
  { ...envelope, type: "granted", requestId: 6, status: { ...status, owner: "phone" } },
  { ...envelope, type: "granted", requestId: 7, status: { ...status, owner: "phone", paused: true }, resume: true },
  { ...envelope, type: "status", status: { ...status, handBack: "now" }, message: "Desktop hidden · Simulation paused" },
  { ...envelope, type: "heartbeat", lease: 13, status: { ...status, handBack: "idle" } },
  { ...envelope, type: "heartbeat", lease: 14, status: { ...status, owner: "phone", blend: "computer" } },
  { ...envelope, type: "heartbeat", lease: 15, status: { ...status, autoFlaps: true } },
  { ...envelope, type: "heartbeat", lease: 16, status: { ...status, autoTrim: { pitch: true, roll: false } } },
  { ...envelope, type: "action", id: 1, lease: 2, action: "requestControl" },
  { ...envelope, type: "action", id: 2, lease: 3, action: "releaseControl" },
  { ...envelope, type: "action", id: 3, lease: 3, action: "setPaused", value: true },
  { ...envelope, type: "action", id: 4, lease: 3, action: "setPaused", value: false },
  { ...envelope, type: "action", id: 5, lease: 3, action: "setViewMode", value: "first" },
  { ...envelope, type: "action", id: 6, lease: 3, action: "setViewMode", value: "third" },
  { ...envelope, type: "action", id: 7, lease: 3, action: "shutdownEngine" },
  { ...envelope, type: "action", id: 8, lease: 3, action: "setPriority", value: "phone" },
  { ...envelope, type: "action", id: 9, lease: 3, action: "setPriority", value: "computer" },
  { ...envelope, type: "action", id: 10, lease: 3, action: "setAutoFlaps", value: true },
  { ...envelope, type: "action", id: 11, lease: 3, action: "setAutoFlaps", value: false },
  { ...envelope, type: "action", id: 12, lease: 3, action: "setPitchAutoTrim", value: true },
  { ...envelope, type: "action", id: 13, lease: 3, action: "setRollAutoTrim", value: false },
  { ...envelope, type: "action", id: 14, lease: 3, action: "requestControl", input: 1 },
  { ...envelope, type: "ack", id: 2, ok: false, message: "Center controls to take over.", status },
  frame,
  { ...frame, seq: 124, camera: { yaw: -1, pitch: 0.25 } },
  { ...frame, seq: 125, camera: { yaw: 0, pitch: 0, zoom: 1.5 } },
  { ...frame, seq: 126, camera: { yaw: 0.012, pitch: 0 },
    trace: { at: 1234.5, by: 0, gated: 1, buf: 0, cam: [[1230.1, 1231.2, 12, 0, 2]], ctl: [[1229.9, 1230.4]], drop: [0, 0, 0] } },
  { ...frame, seq: 127, starter: 1 },
  { ...frame, seq: 128, input: 1 },
  { ...envelope, type: "heartbeat", lease: 9,
    status: { ...status, engine: { phase: "RUNNING", n1: 72.4, n2: 88.1, thrustLbf: 1180, fuelFlowPph: 412 } } },
  { ...envelope, type: "heartbeat", lease: 10, status: { ...status, engine: { phase: "OFF" } } },
  { ...envelope, type: "heartbeat", lease: 12,
    status: { ...status, engine: { phase: "MOTORING", n2: 12.5, state: "starting", start: 0.21, blocked: "No fuel on board" } } },
  { ...envelope, type: "heartbeat", lease: 7 },
  { ...envelope, type: "heartbeat", lease: 11, trace: 1 },
  { ...envelope, type: "heartbeat", lease: 8, status, appliedSeq: 123, receiveToApplyMs: 3.1 },
  { ...envelope, type: "ping", id: 8, sentAt: 1432.45 },
  { ...envelope, type: "pong", id: 8, sentAt: 1432.45 },
];

describe("phone protocol parsing", () => {
  it("requires an explicit connected device for priority changes", () => {
    for (const value of [undefined, null, true, "local", "first", 1]) {
      expect(parseMessage({ ...envelope, type: "action", id: 3, lease: 4, action: "setPriority", value })).toBeNull();
    }
  });
  it("carries optional actual positions independently of commands, including reflex flaps", () => {
    const actualControls = { throttle: .4, flaps: -.1, rudder: .25, pitchTrim: -.3, rollTrim: .2 };
    const heartbeat = { ...envelope, type: "heartbeat", lease: 1, status: { ...status, actualControls } };
    expect(parseMessage(heartbeat)).toEqual(heartbeat);
    expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1, status })).toEqual({ ...envelope, type: "heartbeat", lease: 1, status });
    expect(parseMessage({ ...heartbeat, status: { ...status, actualControls: { flaps: 1 } } })).toMatchObject({
      status: { controls, actualControls: { flaps: 1 } },
    });
  });

  it("drops malformed actual telemetry without losing valid positions, ownership or leases", () => {
    const heartbeat = { ...envelope, type: "heartbeat", lease: 1, status };
    for (const actualControls of [null, [], "positions", {}, { throttle: -0.1 }, { flaps: 1.1 }, { rudder: -1.1 },
      { pitchTrim: "0" }, { rollTrim: Infinity }, { throttle: NaN }, { elevator: .3 }]) {
      expect(parseMessage({ ...heartbeat, status: { ...status, actualControls } })).toEqual(heartbeat);
    }
    expect(parseMessage({ ...heartbeat, status: { ...status, actualControls: { throttle: "0.4", flaps: -.1, rudder: 2 } } })).toMatchObject({
      lease: 1, status: { owner: status.owner, actualControls: { flaps: -.1 } },
    });
    expect(parseMessage({ ...envelope, type: "granted", requestId: 4, status: { ...status, owner: "phone", actualControls: null } })).toMatchObject({
      type: "granted", requestId: 4, status: { owner: "phone" },
    });
  });

  it("accepts the optional throttle brake range without requiring it from older hosts", () => {
    for (const throttleBrakeRange of [undefined, false, true]) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, throttleBrakeRange } })).not.toBeNull();
    }
    for (const throttleBrakeRange of [null, 1, "yes"]) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, throttleBrakeRange } })).toBeNull();
    }
  });

  it("accepts the optional brake retention setting and rejects nonboolean values", () => {
    for (const keepSliderBrakes of [undefined, false, true]) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, keepSliderBrakes } })).not.toBeNull();
    }
    for (const keepSliderBrakes of [null, 1, "yes"]) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, keepSliderBrakes } })).toBeNull();
    }
  });

  it("accepts an optional afterburner detent within the throttle's travel", () => {
    for (const afterburnerDetent of [undefined, 0, 0.99, 1]) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, afterburnerDetent } })).not.toBeNull();
    }
    for (const afterburnerDetent of [null, -0.1, 1.5, Number.NaN, "0.99"]) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, afterburnerDetent } })).toBeNull();
    }
  });

  it("accepts where the spool diagram is shown and rejects any other place", () => {
    for (const widget of [undefined, "fly-ui", "engine-tab"] as const) {
      expect(isEngineStatus({ phase: "RUNNING", widget })).toBe(true);
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 1,
        status: { ...status, engine: { phase: "RUNNING", widget } } })).not.toBeNull();
    }
    for (const widget of [null, "hud", "fly ui", ""]) {
      expect(isEngineStatus({ phase: "RUNNING", widget })).toBe(false);
    }
  });

  it("accepts an optional six-digit aircraft afterburner accent and rejects arbitrary colors", () => {
    for (const afterburnerColor of [undefined, "#ff9450", "#A0B1C2"]) {
      expect(isEngineStatus({ phase: "RUNNING", afterburnerColor })).toBe(true);
    }
    for (const afterburnerColor of [null, 1, "orange", "#f90", "ff9450", "#ff945000", "#gg9450", "#ff9450;"]) {
      expect(isEngineStatus({ phase: "RUNNING", afterburnerColor })).toBe(false);
    }
  });

  it("validates per-row blade counts without requiring them from older hosts", () => {
    const rotorBlades = { outer: 28, inner: 40, outerEstimated: false, innerEstimated: true };
    expect(isEngineStatus({ phase: "RUNNING", rotorBlades })).toBe(true);
    expect(isEngineStatus({ phase: "RUNNING", rotorBlades: { ...rotorBlades, outer: 2, inner: null } })).toBe(true);
    expect(isEngineStatus({ phase: "RUNNING" })).toBe(true);
    for (const invalid of [null, [], {}, { ...rotorBlades, outer: 0 }, { ...rotorBlades, outer: 129 },
      { ...rotorBlades, outer: 1.5 }, { ...rotorBlades, outer: "28" }, { ...rotorBlades, inner: 0 },
      { ...rotorBlades, inner: 129 }, { ...rotorBlades, inner: NaN }, { ...rotorBlades, inner: 4.1 },
      { ...rotorBlades, inner: undefined }, { ...rotorBlades, outerEstimated: 1 }, { ...rotorBlades, innerEstimated: "yes" }]) {
      expect(isEngineStatus({ phase: "RUNNING", rotorBlades: invalid }), JSON.stringify(invalid)).toBe(false);
    }
    expect(isEngineStatus({ phase: "RUNNING", rotorBlades: { ...rotorBlades, outer: 1, inner: 128 } })).toBe(true);
  });

  it("carries explicit engine type, native limits, simulation time and bounded orb budgets", () => {
    const orbs = { fps: 30, turnsPerSecond: 2, pixelRatio: 2, renderer: "auto" };
    expect(isEngineStatus({ phase: "RUNNING", kind: "piston", simTimeS: 12.125, rpm: 1350, maxRpm: 2700, orbs })).toBe(true);
    for (const fps of [60, 120, 144, 240, 1000]) {
      expect(isEngineStatus({ phase: "RUNNING", orbs: { ...orbs, fps } })).toBe(true);
    }
    for (const maxPatternStep of [0.05, 0.45, 0.49]) {
      expect(isEngineStatus({ phase: "RUNNING", orbs: { ...orbs, maxPatternStep } })).toBe(true);
    }
    for (const maxPatternStep of [0, 0.049, 0.5, NaN, Infinity, null, "0.45"]) {
      expect(isEngineStatus({ phase: "RUNNING", orbs: { ...orbs, maxPatternStep } })).toBe(false);
    }
    expect(isEngineStatus({ phase: "RUNNING", kind: "turbine", maxN1: 100, maxN2: 110 })).toBe(true);
    for (const invalid of [{ kind: "jet" }, { simTimeS: -1 }, { simTimeS: Infinity }, { maxN1: 0 },
      { maxN2: -100 }, { maxRpm: NaN }, { orbs: { ...orbs, fps: 1001 } },
      { orbs: { ...orbs, turnsPerSecond: 4.1 } }, { orbs: { ...orbs, pixelRatio: 0.5 } },
      { orbs: { ...orbs, renderer: "canvas2d" } }]) {
      expect(isEngineStatus({ phase: "RUNNING", ...invalid })).toBe(false);
    }
  });

  it.each(accepted)("accepts $type as JSON or decoded PeerJS data", (message) => {
    expect(parseMessage(message)).toEqual(message);
    expect(parseMessage(JSON.stringify(message))).toEqual(message);
  });

  it("rejects malformed JSON, primitives, arrays, unsupported versions, and unknown message types", () => {
    for (const input of ["{", "null", "[]", "123", "true", "", null, undefined, 123, false, [],
      { ...frame, v: 2 }, { ...frame, v: "1" }, { ...frame, type: "invented" }, { type: "ready" },
      { ...frame, session: "" }, { ...frame, session: "a".repeat(129) }]) {
      expect(parseMessage(input), JSON.stringify(input)).toBeNull();
    }
  });

  it("rejects missing controls, every invalid range, nonfinite values, and nonnumeric values", () => {
    for (const key of Object.keys(controls)) {
      const signed = ["elevator", "aileron", "rudder", "pitchTrim", "rollTrim"].includes(key);
      for (const invalid of [1.001, signed ? -1.001 : -0.001, NaN, Infinity, -Infinity, "0", null, undefined]) {
        const value = { ...controls, [key]: invalid };
        expect(isControls(value), `${key}: ${String(invalid)}`).toBe(false);
        expect(parseMessage({ ...frame, controls: value })).toBeNull();
      }
      expect(isControls({ ...controls, [key]: signed ? -1 : 0 })).toBe(true);
      expect(isControls({ ...controls, [key]: 1 })).toBe(true);
    }
    expect(parseMessage({ ...frame, controls: undefined })).toBeNull();
    expect(parseMessage({ ...frame, controls: [] })).toBeNull();
  });

  it("rejects fractional, negative, nonnumeric, and unsafe counters on all counter-bearing messages", () => {
    for (const message of accepted) {
      for (const key of ["epoch", "streamId", "seq", "lease", "requestId", "id", "appliedSeq"] as const) {
        if (!(key in message)) continue;
        for (const invalid of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, "0", null]) {
          expect(parseMessage({ ...message, [key]: invalid }), `${message.type}.${key}: ${String(invalid)}`).toBeNull();
        }
        expect(parseMessage({ ...message, [key]: 0 })).not.toBeNull();
      }
    }
  });

  it("validates SCTP stream IDs, telemetry, action values, and pairing secrets", () => {
    const action = { ...envelope, type: "action", id: 1, lease: 2 };
    const invalid = [
      { v: 1, type: "hello", secret: "a".repeat(42) },
      { v: 1, type: "hello", secret: "a".repeat(44) },
      { v: 1, type: "hello", secret: `${"a".repeat(42)}+` },
      { v: 1, type: "reject", reason: "" },
      { v: 1, type: "reject", reason: "a".repeat(257) },
      { ...envelope, type: "welcome", streamId: 65535, status },
      { ...envelope, type: "status", status, message: "" },
      { ...envelope, type: "ack", status, message: "Applied", id: 1, ok: 1 },
      { ...envelope, type: "heartbeat", lease: 0, receiveToApplyMs: -1 },
      { ...envelope, type: "heartbeat", lease: 0, receiveToApplyMs: Infinity },
      { ...envelope, type: "ping", id: 0, sentAt: -1 },
      { ...envelope, type: "pong", id: 0, sentAt: Infinity },
      { ...action, action: "requestControl", value: true },
      { ...action, action: "releaseControl", value: false },
      { ...action, action: "setPaused" },
      { ...action, action: "setPaused", value: "false" },
      { ...action, action: "setViewMode", value: "cockpit" },
      { ...action, action: "setViewMode", value: true },
      { ...action, action: "reset" },
      { ...action, action: "shutdownEngine", value: true },
      { ...action, action: "setAutoFlaps" },
      { ...action, action: "setAutoFlaps", value: "on" },
      { ...action, action: "setPitchAutoTrim" },
      { ...action, action: "setRollAutoTrim", value: 1 },
    ];
    for (const value of invalid) expect(parseMessage(value), JSON.stringify(value)).toBeNull();
    expect(parseMessage({ ...envelope, type: "welcome", streamId: 65534, status })).not.toBeNull();
    for (const [key, value] of Object.entries({
      owner: "spectator", paused: "false", viewMode: "cockpit", controls: null,
      airspeedKts: Infinity, altitudeFt: "4321", headingDeg: NaN, autoFlaps: 1,
    })) {
      expect(parseMessage({ ...envelope, type: "heartbeat", lease: 0, status: { ...status, [key]: value } })).toBeNull();
    }
    for (const autoTrim of [true, null, { pitch: true }, { pitch: "on", roll: false }, { pitch: true, roll: 0 }]) {
      const value = { ...envelope, type: "heartbeat", lease: 0, status: { ...status, autoTrim } };
      expect(parseMessage(value), JSON.stringify(autoTrim)).toBeNull();
    }
  });

  it("drops a malformed trace on its own: measurement never costs a frame its controls or a heartbeat its lease", () => {
    const trace = { at: 1, by: 1, gated: 0, buf: 0, cam: [], ctl: [], drop: [0, 0, 0] };
    expect(isControlTrace(trace)).toBe(true);
    for (const bad of [null, [], { ...trace, by: 3 }, { ...trace, at: NaN }, { ...trace, gated: -1 }, { ...trace, buf: -1 },
      { ...trace, cam: [[1, 2, 3, 4]] }, { ...trace, ctl: [[1, "2"]] }, { ...trace, drop: [0, 0] },
      { ...trace, cam: Array.from({ length: 9 }, () => [1, 2, 3, 4, 5]) }]) {
      expect(isControlTrace(bad), JSON.stringify(bad)).toBe(false);
      expect(parseMessage({ ...frame, trace: bad })).toEqual(frame);
    }
    const heartbeat = { ...envelope, type: "heartbeat", lease: 7 };
    for (const bad of [true, 2, "1", {}]) expect(parseMessage({ ...heartbeat, trace: bad })).toEqual(heartbeat);
  });

  it("drops a malformed camera aim without costing the frame its control surfaces", () => {
    for (const camera of [{ yaw: 1.001, pitch: 0 }, { yaw: 0, pitch: -1.001 }, { yaw: NaN, pitch: 0 },
      { yaw: 0, pitch: Infinity }, { yaw: "0", pitch: 0 }, { yaw: 0 }, { pitch: 0 }, [0, 0], null, 1,
      // A pinch cannot more than double or halve the view in a single frame.
      { yaw: 0, pitch: 0, zoom: 0.49 }, { yaw: 0, pitch: 0, zoom: 2.01 },
      { yaw: 0, pitch: 0, zoom: 0 }, { yaw: 0, pitch: 0, zoom: -1 }, { yaw: 0, pitch: 0, zoom: NaN }]) {
      expect(isCameraAim(camera), JSON.stringify(camera)).toBe(false);
      // The aim is a view, not a surface: the frame still flies the aircraft.
      expect(parseMessage({ ...frame, camera })).toEqual(frame);
    }
    expect(isCameraAim({ yaw: -1, pitch: 1 })).toBe(true);
    expect(isCameraAim({ yaw: 0, pitch: 0, zoom: 0.5 })).toBe(true);
    expect(isAiming({ yaw: 0, pitch: 0 })).toBe(false);
    expect(isAiming({ yaw: 0, pitch: 0, zoom: 1 })).toBe(false);
    expect(isAiming(undefined)).toBe(false);
    expect(isAiming({ yaw: 0, pitch: -0.01 })).toBe(true);
    expect(isAiming({ yaw: 0, pitch: 0, zoom: 1.01 })).toBe(true);
  });

  it("keeps a camera total whose finger count is malformed, without the count", () => {
    const aim = { yaw: 0.2, pitch: -0.1, zoom: 0.3, t: 1234.5 };
    // From a phone that counts the fingers on its pad, and from one that predates the count.
    for (const down of [0, 1, 2, 10]) expect(parseMessage({ ...frame, aim: { ...aim, down } })).toEqual({ ...frame, aim: { ...aim, down } });
    expect(parseMessage({ ...frame, aim })).toEqual({ ...frame, aim });
    for (const down of [-1, 11, 1.5, Infinity, "1", null, true, {}]) {
      expect(parseMessage({ ...frame, aim: { ...aim, down } }), JSON.stringify(down)).toEqual({ ...frame, aim });
    }
  });

  it("rejects a status whose engine reading is malformed, and accepts one with values absent", () => {
    for (const engine of [{ phase: "" }, { phase: "running" }, { phase: "A".repeat(17) }, { phase: "OFF!" },
      { phase: 1 }, { phase: "OFF", n1: "72" }, { phase: "OFF", n2: NaN }, { phase: "OFF", thrustLbf: Infinity },
      { phase: "OFF", fuelFlowPph: null }, { phase: "OFF", rpm: "2400" }, { phase: "OFF", fuelFlowGph: -Infinity },
      { phase: "OFF", state: "off" }, { phase: "OFF", state: 1 }, { phase: "OFF", start: 1.01 }, { phase: "OFF", start: -0.1 },
      { phase: "OFF", start: NaN }, { phase: "OFF", blocked: "" }, { phase: "OFF", blocked: "<b>No fuel</b>" },
      { phase: "OFF", blocked: "a".repeat(61) }, { phase: "OFF", blocked: 0 },
      {}, null, []]) {
      expect(isEngineStatus(engine), JSON.stringify(engine)).toBe(false);
      expect(parseMessage({ ...envelope, type: "status", message: "Phone controls", status: { ...status, engine } })).toBeNull();
    }
    expect(isEngineStatus({ phase: "WINDMILLING" })).toBe(true);
    expect(isEngineStatus({ phase: "OFF", n1: -0.4 })).toBe(true);
    expect(isEngineStatus({ phase: "RUNNING", rpm: 2400, thrustLbf: 310, fuelFlowPph: 60, fuelFlowGph: 9.2 })).toBe(true);
    expect(isEngineStatus({ phase: "OFF", state: "stopped", start: 0 })).toBe(true);
  });

  it("drops a malformed offer or resume on its own: neither ever costs a status its message", () => {
    for (const handBack of ["later", true, 1, null, ""]) {
      const parsed = parseMessage({ ...envelope, type: "status", message: "Desktop controls", status: { ...status, handBack } });
      expect(parsed, JSON.stringify(handBack)).toEqual({ ...envelope, type: "status", message: "Desktop controls", status });
    }
    for (const blend of ["desktop", true, 0, null]) {
      const parsed = parseMessage({ ...envelope, type: "status", message: "Phone controls", status: { ...status, blend } });
      expect(parsed, JSON.stringify(blend)).toEqual({ ...envelope, type: "status", message: "Phone controls", status });
    }
    const granted = { ...envelope, type: "granted", requestId: 6, status: { ...status, owner: "phone" } } as const;
    for (const resume of [false, 1, "true", null]) expect(parseMessage({ ...granted, resume })).toEqual(granted);
  });

  it("drops a starter flag that is anything but 1 without costing the frame its controls", () => {
    for (const starter of [0, true, "1", 2, null]) expect(parseMessage({ ...frame, starter })).toEqual(frame);
  });

  it("drops an input mark that is anything but 1 without costing the frame its controls or the action itself", () => {
    const action = { ...envelope, type: "action", id: 4, lease: 3, action: "setPaused", value: true };
    for (const input of [0, true, "1", 2, null]) {
      expect(parseMessage({ ...frame, input })).toEqual(frame);
      expect(parseMessage({ ...action, input })).toEqual(action);
    }
  });

  it("carries the phone controller's settings both ways, bounded, with no epoch to match", () => {
    const settings = { grid: "top", yawRelease: "hold", yawReturnMs: 450, haptics: true, attitude: false, sliders: "grab", twoFingers: "zoom" };
    const message = { v: 1, type: "settings", session: "s", epoch: 0, settings, rev: 3 };
    expect(parseMessage(message)).toEqual(message);
    // A peer that predates the attitude indicator's, the sliders' or the camera pad's setting is read with its default.
    const older: Partial<typeof settings> = { ...settings };
    delete older.attitude;
    delete older.sliders;
    delete older.twoFingers;
    expect(parseMessage({ ...message, settings: older })).toEqual({ ...message, settings: { ...older, attitude: true, sliders: "jump", twoFingers: "both" } });
    expect(parseMessage({ ...message, settings: { ...settings, attitude: "off" } })).toBeNull();
    expect(parseMessage({ ...message, settings: { ...settings, sliders: "tap" } })).toBeNull();
    expect(parseMessage({ ...message, settings: { ...settings, twoFingers: "orbit" } })).toBeNull();
    expect(parseMessage({ ...message, initial: true })).toEqual({ ...message, initial: true });
    // Only `true` means initial; anything else is an ordinary change.
    expect(parseMessage({ ...message, initial: "yes" })).toEqual(message);
    for (const bad of [
      { ...settings, grid: "left" }, { ...settings, yawRelease: "spring" }, { ...settings, yawReturnMs: 1501 },
      { ...settings, yawReturnMs: -1 }, { ...settings, yawReturnMs: Number.NaN }, { ...settings, haptics: "on" },
      { grid: "top", yawRelease: "hold", yawReturnMs: 0 },
    ]) expect(parseMessage({ ...message, settings: bad })).toBeNull();
    for (const rev of [-1, 1.5, "3", undefined]) expect(parseMessage({ ...message, rev })).toBeNull();
  });

  it("carries the phone's attitude indicator, its view optional, and drops anything out of bounds", () => {
    const attitude = {
      rollRad: .1, pitchRad: -.05, headingRad: 3.1, northVelocityFps: 120.5, eastVelocityFps: -3.25, verticalSpeedFps: 8,
      aileron: .2, elevator: -.4,
    };
    const message = { v: 1, type: "attitude", session: "s", epoch: 2, attitude };
    expect(parseMessage(message)).toEqual(message);
    const view = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    expect(parseMessage({ ...message, attitude: { ...attitude, view } })).toEqual({ ...message, attitude: { ...attitude, view } });
    for (const bad of [
      { ...attitude, rollRad: Number.NaN }, { ...attitude, pitchRad: 20 }, { ...attitude, northVelocityFps: 1e6 },
      { ...attitude, aileron: 1.5 }, { ...attitude, elevator: "0" }, { ...attitude, view: view.slice(1) },
      { ...attitude, view: [...view.slice(1), 2] }, { rollRad: 0, pitchRad: 0, headingRad: 0 },
    ]) expect(parseMessage({ ...message, attitude: bad })).toBeNull();
    // The corner readings, each but airspeed optional, as the flight's own chips are.
    const readings = { iasKt: 148, altitudeFt: -120, aoaDeg: 4.5, tints: { ias: .25, aoa: 1, vs: -.6 } };
    // Rolling tail first reads a little below zero, and the frame still carries its attitude.
    for (const good of [readings, { iasKt: -1 }, { iasKt: 148, tints: {} }]) {
      expect(parseMessage({ ...message, attitude: { ...attitude, readings: good } })).toEqual({ ...message, attitude: { ...attitude, readings: good } });
    }
    for (const bad of [
      {}, { iasKt: -2e5 }, { iasKt: 2e5 }, { ...readings, altitudeFt: "4250" }, { ...readings, altitudeFt: 2e7 },
      { ...readings, aoaDeg: 200 }, { ...readings, tints: { ias: 1.5 } }, { ...readings, tints: { vs: -2 } }, { ...readings, tints: null },
    ]) expect(parseMessage({ ...message, attitude: { ...attitude, readings: bad } }), JSON.stringify(bad)).toBeNull();
  });

  it("rounds the attitude for the wire far below what the pad shows, and keeps a frame with its view short", () => {
    const state = {
      rollRad: 0.123456789, pitchRad: -0.0000149, headingRad: 6.2831, northVelocityFps: 345.6789,
      eastVelocityFps: -0.004, verticalSpeedFps: 12.345,
    };
    const view = Array.from({ length: 9 }, (_, index) => Math.sin(index + 0.123456789));
    const rounded = phoneAttitude(state, { aileron: 0.98765, elevator: -0.33333 }, view);
    expect(rounded).toMatchObject({
      rollRad: 0.1235, pitchRad: -0, headingRad: 6.2831, northVelocityFps: 345.68, eastVelocityFps: -0,
      verticalSpeedFps: 12.35, aileron: 0.988, elevator: -0.333,
    });
    expect(rounded.view).toEqual(view.map(value => Math.round(value * 1e4) / 1e4));
    expect("view" in phoneAttitude(state, { aileron: 0, elevator: 0 }, null)).toBe(false);
    // Readings as the pad writes them, and what is unknown left out rather than sent as null.
    expect(phoneAttitude(state, { aileron: 0, elevator: 0 }, null, {
      iasKt: 147.6, altitudeFt: 4250.4, aoaDeg: 4.567, tints: { ias: .333, aoa: 1.4, vs: -1.7 },
    }).readings).toEqual({ iasKt: 148, altitudeFt: 4250, aoaDeg: 4.6, tints: { ias: .35, aoa: 1, vs: -1 } });
    expect(phoneAttitude(state, { aileron: 0, elevator: 0 }, null, {
      iasKt: 90, altitudeFt: null, aoaDeg: Number.NaN, tints: { ias: null, aoa: null, vs: null },
    }).readings).toEqual({ iasKt: 90 });
    expect("readings" in phoneAttitude(state, { aileron: 0, elevator: 0 }, null)).toBe(false);
    const wire = JSON.stringify({ v: 1, type: "attitude", session: "x".repeat(36), epoch: 99, attitude: rounded });
    expect(wire.length).toBeLessThan(400);
    expect(parseMessage(wire)).not.toBeNull();
  });

  it("enforces UTF-8 bytes, including the exact 2 KiB boundary", () => {
    const base = JSON.stringify({ ...frame, padding: "" });
    const remaining = MAX_MESSAGE_BYTES - new TextEncoder().encode(base).byteLength;
    const exact = JSON.stringify({ ...frame, padding: "x".repeat(remaining) });
    expect(new TextEncoder().encode(exact).byteLength).toBe(MAX_MESSAGE_BYTES);
    expect(parseMessage(exact)).not.toBeNull();
    expect(parseMessage(JSON.stringify({ ...frame, padding: "x".repeat(remaining + 1) }))).toBeNull();
    const unicode = JSON.stringify({ ...frame, padding: "😀".repeat(Math.floor(remaining / 4) + 1) });
    expect(unicode.length).toBeLessThan(MAX_MESSAGE_BYTES);
    expect(new TextEncoder().encode(unicode).byteLength).toBeGreaterThan(MAX_MESSAGE_BYTES);
    expect(parseMessage(unicode)).toBeNull();
  });

  it("fails closed for unencodable values and copies incoming objects", () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    expect(parseMessage(cycle)).toBeNull();
    expect(parseMessage({ ...frame, seq: 1n })).toBeNull();
    const input = { ...frame, controls: { ...controls } };
    const parsed = parseMessage(input);
    input.controls.throttle = 0;
    expect(parsed).toEqual(frame);
  });
});

describe("phone control helpers", () => {
  it("neutralizes only transient controls without mutating the source", () => {
    const original = { ...controls, brake: 1 };
    expect(neutralize(original)).toEqual({ ...controls, elevator: 0, aileron: 0, rudder: 0, brake: 0 });
    expect(original).toEqual({ ...controls, brake: 1 });
  });

  it("requires centered sticks and a fully released brake while retaining arbitrary persistent settings", () => {
    expect(isCentered(neutralize(controls))).toBe(true);
    expect(isCentered({ ...NEUTRAL_CONTROLS, elevator: 0.03, aileron: -0.03, rudder: 0.03 })).toBe(true);
    for (const key of ["elevator", "aileron", "rudder"]) {
      expect(isCentered({ ...NEUTRAL_CONTROLS, [key]: 0.031 })).toBe(false);
      expect(isCentered({ ...NEUTRAL_CONTROLS, [key]: -0.031 })).toBe(false);
    }
    expect(isCentered({ ...NEUTRAL_CONTROLS, brake: 0.001 })).toBe(false);
  });

  it("permits safe nonnegative counters including zero", () => {
    expect(isCounter(0)).toBe(true);
    expect(isCounter(Number.MAX_SAFE_INTEGER)).toBe(true);
    for (const value of [-1, 0.1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, "1", null]) {
      expect(isCounter(value)).toBe(false);
    }
  });
});


describe("protocol version mismatch classification", () => {
  it("identifies incompatible bounded envelopes without accepting their authority", () => {
    for (const message of [
      { v: 0, type: "hello" }, { v: 2, type: "welcome" }, { ...frame, v: 2 },
      { v: Number.MAX_SAFE_INTEGER, type: "futureMessage" },
    ]) {
      expect(isProtocolVersionMismatch(message)).toBe(true);
      expect(isProtocolVersionMismatch(JSON.stringify(message))).toBe(true);
      expect(parseMessage(message)).toBeNull();
    }
    expect(isProtocolVersionMismatch(frame)).toBe(false);
  });

  it("does not misclassify malformed, oversized, or nonnumeric version envelopes", () => {
    const circular: Record<string, unknown> = { v: 2, type: "hello" };
    circular.self = circular;
    for (const value of [null, undefined, "{", [], 2, circular,
      { v: "2", type: "hello" }, { v: -1, type: "hello" }, { v: 1.1, type: "hello" },
      { v: Number.MAX_SAFE_INTEGER + 1, type: "hello" }, { v: Infinity, type: "hello" },
      { v: 2 }, { v: 2, type: "" }, { v: 2, type: "x".repeat(65) },
      { v: 2, type: "hello", padding: "x".repeat(MAX_MESSAGE_BYTES) },
      { v: 2, type: "hello", padding: "😀".repeat(600) },
    ]) expect(isProtocolVersionMismatch(value)).toBe(false);
  });
});

describe("drone motor and capability status extensions", () => {
  const capabilities = { flaps: false, pitchTrim: false, rollTrim: false, landingGear: false };
  const heartbeat = { v: 1, session: "s", epoch: 2, type: "heartbeat", lease: 9 };

  it("accepts all four motor readings with or without animation settings", () => {
    const full = { ...heartbeat, status: { ...status, controlCapabilities: capabilities, droneMotors } };
    expect(parseMessage(full)).toEqual(full);
    const older: Partial<typeof droneMotors> = { ...droneMotors };
    delete older.orbs;
    expect(parseMessage({ ...full, status: { ...full.status, droneMotors: older } })).toMatchObject({ status: { droneMotors: older } });
  });

  it("drops each malformed extension independently", () => {
    const baseline = { ...heartbeat, status: { ...status, drone: { available: true } } };
    for (const bad of [null, {}, { ...capabilities, landingGear: "false" }, { ...capabilities, flaps: undefined }]) {
      expect(parseMessage({ ...baseline, status: { ...baseline.status, controlCapabilities: bad } })).toEqual(baseline);
    }
    for (const bad of [
      null, { ...droneMotors, motors: droneMotors.motors.slice(1) }, { ...droneMotors, source: "measured" },
      { ...droneMotors, simTimeS: -1 }, { ...droneMotors, maxRpm: 0 },
      { ...droneMotors, motors: droneMotors.motors.map(motor => ({ ...motor, position: "front-left" })) },
      { ...droneMotors, motors: droneMotors.motors.map(motor => ({ ...motor, rpm: -1 })) },
      { ...droneMotors, motors: droneMotors.motors.map(motor => ({ ...motor, direction: 0 })) },
      { ...droneMotors, orbs: { ...droneMotors.orbs, pixelRatio: 5 } },
    ]) expect(parseMessage({ ...baseline, status: { ...baseline.status, droneMotors: bad } })).toEqual(baseline);
    const motorOnly = { ...heartbeat, status: { ...status, droneMotors, controlCapabilities: capabilities } };
    expect(parseMessage({ ...motorOnly, status: { ...motorOnly.status, drone: { available: false } } })).toEqual(motorOnly);
  });

  it("rounds motor transport readings and fits a full drone heartbeat inside 2 KiB", () => {
    const reading = { ...droneMotors, hoverRpm: 12499.987654321, maxRpm: 23999.123456789,
      simTimeS: 123.4567890123, motors: droneMotors.motors.map(motor => ({ ...motor, rpm: motor.rpm + .123456789 })) };
    const rounded = toDroneMotorStatus(reading, droneMotors.orbs)!;
    expect(rounded).toMatchObject({ hoverRpm: 12500, maxRpm: 23999, simTimeS: 123.4568 });
    expect(rounded.motors.map(motor => motor.rpm)).toEqual(droneMotors.motors.map(motor => motor.rpm));
    expect(toDroneMotorStatus(null, droneMotors.orbs)).toBeUndefined();
    const full = {
      ...heartbeat, session: "x".repeat(36), epoch: 123456, lease: 123456, appliedSeq: 123456, receiveToApplyMs: 12.3456789,
      trace: 1, controlSend: "batch", feedback: { v: 1, id: 123456, pulseMs: 30, ttlMs: 90 },
      status: {
        ...status, owner: "phone", actualControls: { throttle: .5, flaps: 0, pitchTrim: 0, rollTrim: 0, rudder: .123456789012345 },
        airspeedKts: 12.12345678901234, altitudeFt: 12345.12345678901, headingDeg: 123.1234567890123,
        controlCapabilities: capabilities, droneMotors: rounded,
        drone: { available: true, droneId: "dji-mini2", yawAngleDeg: 123.123456789, gimbalPitchDeg: -45.123456789,
          gimbalRollDeg: .123456789, isSettled: false, isCapturing: true, capturePhase: "settling-zero-velocity",
          nodeIndex: 21, nodeCount: 22, flowConfidence: .123456789, flowSource: "visual", omegaVisualRadPerSec: .123456789 },
        blend: "computer", handBack: "idle", throttleBrakeRange: false, keepSliderBrakes: false,
      },
    };
    expect(new TextEncoder().encode(JSON.stringify(full)).length).toBeLessThan(MAX_MESSAGE_BYTES);
    expect(parseMessage(full)).toEqual(full);
    // Flight headings use 0..360. West must not erase the drone discriminator.
    for (const yawAngleDeg of [-180, 0, 180, 271, 360]) {
      const packet = { ...full, status: { ...full.status, drone: { ...full.status.drone, yawAngleDeg } } };
      expect(parseMessage(packet)).toEqual(packet);
    }

  });
});

describe("haptic feedback field", () => {
  const heartbeat = { v: 1, session: "s", epoch: 2, type: "heartbeat", lease: 9 };
  it("accepts bounded latest-value feedback and drops malformed feedback without rejecting the heartbeat", () => {
    const feedback = { v: 1, id: 3, pulseMs: 60, ttlMs: 90 };
    expect(parseMessage({ ...heartbeat, feedback })).toEqual({ ...heartbeat, feedback });
    expect(parseMessage({ ...heartbeat, feedback: { ...feedback, pulseMs: 0 } })).toMatchObject({ feedback: { pulseMs: 0 } });
    for (const bad of [
      { ...feedback, v: 2 }, { ...feedback, pulseMs: 61 }, { ...feedback, pulseMs: 1.5 }, { ...feedback, ttlMs: 0 },
      { ...feedback, ttlMs: 100 }, { ...feedback, id: -1 }, [1, 2, 3], "buzz",
    ]) {
      const parsed = parseMessage({ ...heartbeat, feedback: bad });
      expect(parsed).toEqual(heartbeat);
    }
    expect(isHapticFeedback(feedback)).toBe(true);
  });
});
