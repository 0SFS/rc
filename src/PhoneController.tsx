import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from "react";
import { loadQuadcopter } from "./drone/loadQuadcopter";
import type { InputTiming, PhoneControllerClient } from "./phoneControllerClient";
import type { LoadPhoneAttitude, PhoneAttitudeRenderer } from "./phoneAttitudeInstrument";
import { PhoneBrake, PhoneCameraPad, PhoneStick, type PhoneStickInstrument, type PhoneCameraPadProps } from "./PhoneStick";
import { PhoneQrScanner } from "./PhoneQrScanner";
import { PhoneEngine } from "./PhoneEngine";
import { PhoneThrottle } from "./PhoneThrottle";
import { PhoneViewSwitch } from "./PhoneViewSwitch";
import { PhoneFullscreenButton, PhoneFullscreenPrompt } from "./PhoneFullscreenPrompt";
import { useFullscreenOffer } from "./useFullscreenOffer";
import { PhoneSettings } from "./PhoneSettings";
import { PhoneYaw } from "./PhoneYaw";
import { PhoneControlRange } from "./PhoneControlRange";
import type { SliderPress } from "./sliderPointer";
import type { GridPosition, YawSettings } from "./phoneSettingsStore";
import { ConnectionDiagnosticsPanel } from "./ConnectionDiagnosticsPanel";
import { PhoneBrowserData } from "./PhoneBrowserData";
import "./styles/flightControls.css";
import "./phone.css";
import { readPhoneControlLayout, savePhoneControlLayout, type PhoneControlLayout } from "./phoneControlLayout";

/**
 * The same controls as the desktop HUD, in the same places, drawn by the same
 * rules — `src/styles/flightControls.css` is shared with the desktop flight HUD, and
 * the class names here are the HUD's own. Only placement and touch sizing
 * belong to the phone, so a change to how a lever or the trim square looks
 * lands on both screens at once.
 *
 * `onPair` takes a pairing link read by the page's own QR scanner, which a
 * session that has ended offers as the way back. `loadAttitude` brings the
 * flight's attitude indicator to the pitch/roll pad; without it the pad stays
 * plain.
 */
export function PhoneController({ client, onPair, loadAttitude }: {
  client: PhoneControllerClient; onPair?(url: string): void; loadAttitude?: LoadPhoneAttitude;
}) {
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot);
  const [scanning, setScanning] = useState(false);
  const [quad, setQuad] = useState<((props: { client: PhoneControllerClient; locked: boolean; sliders: SliderPress; instrument?: PhoneStickInstrument; attitudeSide: "left" | "right"; camera: Omit<PhoneCameraPadProps, "disabled" | "background"> }) => ReactElement) | null>(null);
  const [controlLayout, setControlLayout] = useState(() => readPhoneControlLayout(typeof localStorage === "undefined" ? null : localStorage));
  const changeControlLayout = useCallback((next: PhoneControlLayout) => {
    client.cancelTransientControls();
    savePhoneControlLayout(typeof localStorage === "undefined" ? null : localStorage, next);
    setControlLayout(next);
  }, [client]);
  const status = state.status;
  useEffect(() => {
    if (status?.drone?.available !== true || quad) return;
    let live = true;
    void loadQuadcopter().then(loaded => { if (live) setQuad(() => loaded.default); });
    return () => { live = false; };
  }, [status?.drone?.available, quad]);
  const QuadControls = quad;
  const fullscreen = useFullscreenOffer();
  // The computer keeps these with its own settings; the client keeps this phone's copy.
  const { grid: gridPosition, yawRelease, yawReturnMs, attitude, sliders, twoFingers } = state.settings;
  const attitudeRenderer = useAttitudeRenderer(attitude ? loadAttitude : undefined);
  const instrument = useMemo((): PhoneStickInstrument | undefined =>
    attitude && attitudeRenderer ? { renderer: attitudeRenderer, source: client } : undefined, [attitude, attitudeRenderer, client]);
  const changeAttitude = useCallback((next: boolean) => client.updateSettings({ attitude: next }), [client]);
  // The pad writes airspeed and altitude on its corners once the computer sends them; their chips then go.
  const readingsArrived = useSyncExternalStore(client.subscribeAttitude, () => client.getAttitude()?.readings !== undefined);
  const padReadings = instrument !== undefined && readingsArrived;
  const moveGrid = useCallback((grid: GridPosition) => client.updateSettings({ grid }), [client]);
  const changeSliders = useCallback((next: SliderPress) => client.updateSettings({ sliders: next }), [client]);
  const changeTwoFingers = useCallback((next: typeof twoFingers) => client.updateSettings({ twoFingers: next }), [client]);
  const yaw = useMemo((): YawSettings => ({ release: yawRelease, returnMs: yawReturnMs }), [yawRelease, yawReturnMs]);
  const changeYaw = useCallback((settings: YawSettings) => client.updateSettings({ yawRelease: settings.release, yawReturnMs: settings.returnMs }), [client]);
  const rudder = useCallback((value: number) => client.updateControls({ rudder: value }), [client]);
  const stick = useCallback((x: number, y: number, input?: InputTiming) => client.updateControls({ aileron: x, elevator: -y }, input), [client]);
  // The desktop's own drag signs: right orbits right, down lifts the camera.
  const camera = useCallback((gesture: { yaw: number; pitch: number; zoom?: number }, input?: InputTiming) => client.nudgeCamera(gesture, input), [client]);
  const cameraFingers = useCallback((count: number, input?: InputTiming) => client.setCameraFingers(count, input), [client]);
  const brake = useCallback((held: boolean) => client.updateControls({ brake: held ? 1 : 0 }), [client]);
  const throttle = useCallback((value: number) => client.updateControls({ throttle: value }), [client]);
  const power = useCallback((command: { throttle: number; brake: number }) => client.updatePower(command), [client]);
  const starter = useCallback((held: boolean) => client.setStarterHeld(held), [client]);
  const shutdown = useCallback(() => { client.shutdownEngine(); }, [client]);
  const ended = state.phase === "error" || state.phase === "disconnected";
  const connected = state.phase === "ready";
  const locked = !state.canControl || (status?.drone?.available === true && !state.hostFresh);
  const phonePriority = status?.owner === "phone" && status.blend !== "computer";
  const owner = status?.owner === "phone" ? (phonePriority ? "Phone priority" : "Computer priority") : "Computer";
  const percent = (value: number) => `${Math.round(value * 100)}%`;
  // Fixed-width values keep a chip from resizing as its number grows.
  const pad = (value: string, width: number) => value.padStart(width, " ");
  const tape = (label: string, unit: string, value: string) => (
    <div className="flight-hud__tape" key={label}>
      <div className="flight-hud__tape-header">
        <span className="flight-hud__label">{label}</span>
        <span className="flight-hud__unit">{unit}</span>
      </div>
      <span className="flight-hud__value">{value}</span>
    </div>
  );
  // An absent `gearDown` means the host predates gear support; do not offer it.
  const isDrone = status?.drone?.available === true;
  const capabilities = status?.controlCapabilities;
  const available = (key: "flaps" | "pitchTrim" | "rollTrim" | "landingGear") => capabilities?.[key] ?? !isDrone;
  const gearKnown = status?.gearDown !== undefined;
  // Absent from a host without flap automation: no AUTO then.
  const autoFlaps = status?.autoFlaps;
  // The HUD's AUTO TRIM corner, from a host with trim assists; an older one gets the centring buttons.
  const autoTrim = status?.autoTrim;
  const autoTrimButton = (axis: "pitch" | "roll") => {
    const on = autoTrim![axis];
    // The HUD's own wording, as its corner says it.
    const title = on
      ? `Trim assist on — the ${axis} wheel cancels leftover moment in real time, including while you fly. Tap to turn off.`
      : `Trim assist off — tap to cancel leftover ${axis} moment on the trim wheel.`;
    const words = axis === "roll" ? <><span>TRIM</span><span>AUTO</span></> : <><span>AUTO</span><span>TRIM</span></>;
    return <button type="button" className={`flight-hud__auto-trim flight-hud__auto-trim--${axis}${on ? " is-on" : ""}`} disabled={locked}
      aria-pressed={on} aria-label={title} title={title} onClick={() => client.setAutoTrim(axis, !on)}>{words}</button>;
  };
  /**
   * The link chip says whose input has priority, at one fixed width, and the
   * client's full sentence goes to assistive tech. A link gone
   * quiet is the 🌐 chip's to show, as how long: who flies has not changed,
   * because the computer holds this phone's last command meanwhile.
   */
  const link = ended ? "OFFLINE" : !connected ? "PAIRING" : owner;
  // A host with no engine reading sends none; the throttle then keeps the whole column.
  const engine = status?.engine;
  const showEngineWidget = engine != null && engine.widget !== "engine-tab";
  const paused = status?.paused === true;
  const flying = connected && status?.owner === "phone";
  const scan = ended && onPair ? () => setScanning(true) : undefined;
  return <main className="phone-app">
    <PhoneFullscreenPrompt offer={fullscreen} />
    {scanning && onPair && <PhoneQrScanner onScan={onPair} onClose={() => setScanning(false)} />}
    <section className={`phone-controls phone-controls--grid-${gridPosition}${isDrone ? ' phone-controls--drone' : ''}`} data-attitude-side={isDrone ? controlLayout.droneAttitudeSide : controlLayout.planeAttitudeSide} aria-label="Aircraft controls">
      {isDrone ? (QuadControls ? <QuadControls key={status?.drone && "droneId" in status.drone ? status.drone.droneId : "pending"} client={client} locked={locked} sliders={sliders} instrument={instrument} attitudeSide={controlLayout.droneAttitudeSide} camera={{ onGesture: camera, onFingers: cameraFingers, twoFingers }} /> : <div role="status">Loading drone controls…</div>) : <>
      <div className="phone-cluster" key={`plane-${controlLayout.planeAttitudeSide}`} aria-label="Attitude, trim and flaps">
        {(available("pitchTrim") || available("rollTrim")) && (autoTrim ? <div className="flight-hud__auto-trims" role="group" aria-label="Trim assists">
          {available("rollTrim") && autoTrimButton("roll")}
          {available("pitchTrim") && autoTrimButton("pitch")}
        </div> : <div className="flight-hud__auto-trims" role="group" aria-label="Center trim">
          {available("rollTrim") && <button type="button" className="flight-hud__auto-trim flight-hud__auto-trim--roll" disabled={locked}
            aria-label="Center roll trim" onClick={() => client.updateControls({ rollTrim: 0 })}><span>ROLL</span></button>}
          {available("pitchTrim") && <button type="button" className="flight-hud__auto-trim flight-hud__auto-trim--pitch" disabled={locked}
            aria-label="Center pitch trim" onClick={() => client.updateControls({ pitchTrim: 0 })}><span>PITCH</span></button>}
        </div>)}
        {available("pitchTrim") && <label className="flight-hud__lever flight-hud__lever--pitch">
          <span className="flight-hud__lever-meta"><span>PITCH</span><output>{percent(state.controls.pitchTrim)}</output></span>
          <span className="flight-hud__lever-track">
            <PhoneControlRange orientation="vertical" actual={status?.actualControls?.pitchTrim} min="-1" max="1" step=".01" value={state.controls.pitchTrim} disabled={locked || autoTrim?.pitch === true}
              aria-label="Pitch trim" press={sliders} onValue={value => client.updateControls({ pitchTrim: value })} />
          </span>
        </label>}
        {/* Roll trim and the pad share a column of their own so the slider is
            exactly as wide as the square below it, in both orientations. */}
        <div className="phone-cluster__pad">
          {available("rollTrim") && <label className="flight-hud__slider-control flight-hud__slider-control--roll-trim">
            <span>ROLL</span>
            <PhoneControlRange orientation="horizontal" actual={status?.actualControls?.rollTrim} min="-1" max="1" step=".01" value={state.controls.rollTrim} disabled={locked || autoTrim?.roll === true}
              aria-label="Roll trim" press={sliders} onValue={value => client.updateControls({ rollTrim: value })} />
            <output>{percent(state.controls.rollTrim)}</output>
          </label>}
          <PhoneStick label="PITCH / ROLL" disabled={locked} onChange={stick} instrument={instrument} />
        </div>
        {/* A div, as the HUD's: a label would name its first control, AUTO, rather than the slider. */}
        {available("flaps") && <div className="flight-hud__lever flight-hud__lever--flaps">
          <span className="flight-hud__lever-meta">
            <span>FLAPS</span>
            {autoFlaps !== undefined && <button type="button" className={`flight-hud__auto-button${autoFlaps ? " is-on" : ""}`}
              disabled={locked} aria-pressed={autoFlaps} onClick={() => client.setAutoFlaps(!autoFlaps)}
              title={autoFlaps ? "Automatic flaps on. Move the slider to take over manually." : "Automatic flaps off. Tap to resume automatic control."}>AUTO</button>}
            <output>{percent(state.controls.flaps)}</output>
          </span>
          <span className="flight-hud__lever-track">
            <PhoneControlRange orientation="vertical" actual={status?.actualControls?.flaps} min="0" max="1" step=".01" value={state.controls.flaps} disabled={locked}
              aria-label="Flaps" press={sliders} onValue={value => client.updateControls({ flaps: value })} />
          </span>
        </div>}
      </div>
      <div className={`phone-yaw-throttle${showEngineWidget ? " phone-yaw-throttle--engine" : ""}`} aria-label={showEngineWidget ? "Yaw, engine, camera and throttle" : "Yaw, camera and throttle"}>
        {/* Rudder is a transient control by default: releasing it returns to
            centre, the way letting go of the desktop slider does. Settings →
            Yaw decides that, and how long the return takes. */}
        <PhoneYaw value={state.controls.rudder} actual={status?.actualControls?.rudder} disabled={locked} settings={yaw} press={sliders} onChange={rudder} />
        {/* The desktop HUD's engine widget, just above the throttle it answers to,
            notched into the camera pad's corner rather than widening the column. */}
        {showEngineWidget && engine && <PhoneEngine engine={engine} paused={status?.paused ?? true} />}
        {/* The slot the desktop HUD gives its engine monitor, spent on the view:
            the phone's engine widget sits over the throttle instead. */}
        {/* The view switch sits over the pad's corner, not inside it: a switch
            inside the pad's button would be a button in a button. */}
        <div className="phone-camera-slot">
          <PhoneCameraPad disabled={locked} onGesture={camera} onFingers={cameraFingers} twoFingers={twoFingers} />
          <PhoneViewSwitch mode={status?.viewMode} disabled={locked} onChange={mode => client.setViewMode(mode)} />
        </div>
        {/* The desktop HUD's own throttle lever, engine start and shutdown included. */}
        <PhoneThrottle value={state.controls.throttle} brake={state.leverBrake} brakeRange={status?.throttleBrakeRange === true}
          actualThrottle={status?.actualControls?.throttle}
          keepBrakes={status?.keepSliderBrakes === true} afterburnerDetent={status?.afterburnerDetent} engine={engine} disabled={locked} press={sliders}
          onChange={throttle} onPowerChange={power} onStartHold={starter} onShutdown={shutdown} />
      </div>
      </>}
      {/* Everything that is not a flight surface, in one chip grid at FOSS Earth
          HUD density: instruments first, then the buttons. Below the controls
          by default, above them if Settings says so; never a separate bar. */}
      <div className="phone-actions" aria-label="Instruments and buttons">
        {!padReadings && tape("IAS", "kt", status ? pad(String(Math.round(status.airspeedKts)), 3) : "---")}
        {!padReadings && tape("ALT", "ft", status ? pad(String(Math.round(status.altitudeFt)), 5) : "-----")}
        {tape("HDG", "°", status ? pad(String(Math.round(status.headingDeg) % 360), 3) : "---")}
        {available("landingGear") && <button type="button" className={`flight-hud__gear${status?.gearDown ? " is-down" : ""}`}
          disabled={locked || !gearKnown} onClick={() => client.setGearDown(!status?.gearDown)}
          aria-pressed={status?.gearDown === true}
          title={gearKnown ? (status?.gearDown ? "Landing gear down — tap to raise" : "Landing gear up — tap to lower")
            : "This simulator does not report gear position"}>G</button>}
        <span className={`phone-link${connected && state.hostFresh ? " phone-link--live" : ""}`}>
          <span className="phone-link__dot" aria-hidden="true" />{link}
          <span className="phone-sr-only" role="status">{state.message}</span>
        </span>
        {/* Both devices stay live. Take control selects this phone's priority
            without interrupting its stick, levers or camera. */}
        {flying ? <>
          {/* The flight page's own pause glyphs, lit while paused the way its bar lights. */}
          <button type="button" className="phone-pause" disabled={locked} aria-pressed={paused}
            aria-label={paused ? "Resume simulation" : "Pause simulation"} title={paused ? "Resume simulation" : "Pause simulation"}
            onClick={() => client.setPaused(!paused)}>{paused ? "▶" : "Ⅱ"}</button>
          <button type="button" disabled={locked} aria-pressed={phonePriority}
            title="Give this phone priority when both devices move a control. Both devices stay live."
            onClick={() => client.requestControl()}>Take control</button>
        </> : connected ? <button type="button" className="phone-primary" disabled={!state.canFly} title={state.message}
          onClick={() => client.requestControl()}>{state.requestingControl ? "Taking control…" : "Take control"}</button>
          : scan && <button type="button" className="phone-primary" onClick={scan}>Scan QR code</button>}
        <button type="button" className="phone-haptics" aria-pressed={state.hapticsEnabled} disabled={!state.hapticsSupported}
          title={state.hapticsSupported ? "Touchdown pulses while you fly" : "Unavailable on this device"}
          onClick={() => client.setHapticsEnabled(!state.hapticsEnabled)}>Haptics</button>
        <ConnectionDiagnosticsPanel log={client.log} transport={state.diagnostics} rttMs={state.rttMs} lostMs={state.lostMs}
          receiveToApplyMs={state.receiveToApplyMs} appliedSeq={state.appliedSeq} sendHz={state.sendHz} signalingAvailable={state.signalingAvailable}
          recovery={ended ? "On the computer, open the Remote Control tab and create a new QR, then scan it." : undefined}
          onScan={scan} />
        {/* Beside the round trip, how often this phone sends: the touch rate
            while a finger moves, the 60 Hz timer while none does. */}
        <span className="phone-rate" title="Control frames this phone sent in the last second">
          <span className="phone-rate__reading" aria-hidden="true">{state.sendHz === null ? "—" : `${state.sendHz}Hz`}</span>
          <span className="phone-sr-only">{state.sendHz === null ? "Not sending" : `${state.sendHz} control frames a second`}</span>
        </span>
        <PhoneFullscreenButton offer={fullscreen} />
        <PhoneSettings gridPosition={gridPosition} onGridPositionChange={moveGrid} yaw={yaw} onYawChange={changeYaw}
          attitude={attitude} onAttitudeChange={changeAttitude} sliders={sliders} onSlidersChange={changeSliders}
          twoFingers={twoFingers} onTwoFingersChange={changeTwoFingers} controlLayout={controlLayout} onControlLayoutChange={changeControlLayout} />
        <PhoneBrowserData />
        {/* Last in the grid. A chip like the rest, held rather than tapped. */}
        {!isDrone && <PhoneBrake disabled={locked} onChange={brake} />}
      </div>
    </section>
  </main>;
}

/** The attitude indicator's renderer, loaded the first time the pad wants it; null until then, or if it cannot load. */
function useAttitudeRenderer(load: LoadPhoneAttitude | undefined): PhoneAttitudeRenderer | null {
  const [loaded, setLoaded] = useState<{ load: LoadPhoneAttitude; renderer: PhoneAttitudeRenderer } | null>(null);
  useEffect(() => {
    if (!load) return;
    let live = true;
    load().then(renderer => { if (live) setLoaded({ load, renderer }); },
      (error: unknown) => { console.warn("Phone controller: the attitude indicator could not load; the pad stays plain.", error); });
    return () => { live = false; };
  }, [load]);
  return load && loaded?.load === load ? loaded.renderer : null;
}
