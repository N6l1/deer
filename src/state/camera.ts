// Camera session: open a webcam, read what it offers, change settings live (guarded, dry-run aware), restore.

import { create } from 'zustand';
import {
  checkCamera, clampValue, diffValues, MockCameraModel, parseCameraLabel, readCaps, readValues, sortCameras, toConstraints,
  type CamCaps, type CamKey, type CamValues, type ModeKey, type RangeKey,
} from '../device/camera/controls';
import { useApp } from './store';
import { downloadJson } from './session';

export interface CameraSource {
  readonly kind: 'real' | 'mock';
  readonly label: string;
  readonly deviceId: string;
  readonly stream: MediaStream;
  getCapabilities(): Record<string, unknown>;
  getSettings(): Record<string, unknown>;
  applyConstraints(c: { advanced: Record<string, unknown>[] }): Promise<void>;
  stop(): void;
}

export interface CameraEntry {
  deviceId: string;
  label: string;
}

interface CamState {
  status: 'off' | 'starting' | 'live';
  kind?: 'real' | 'mock';
  cameras: CameraEntry[];
  deviceId?: string;
  label: string;
  caps: CamCaps | null;
  /** what the camera reports right now */
  device: CamValues;
  /** what the user picked (equals `device` unless dry-run held changes back) */
  draft: CamValues;
  /** values when the camera was opened, for the backup and "Restore" */
  original: CamValues;
  stream: MediaStream | null;
  error?: string;
}

export const useCam = create<CamState>(() => ({ status: 'off', cameras: [], label: '', caps: null, device: {}, draft: {}, original: {}, stream: null }));

const app = () => useApp.getState();
let source: CameraSource | null = null;
let backedUp = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let applying: Promise<void> = Promise.resolve();

export const isCameraSupported = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

// ---- sources ------------------------------------------------------------------------------------

async function openReal(deviceId?: string): Promise<CameraSource> {
  const supported = navigator.mediaDevices.getSupportedConstraints() as Record<string, boolean>;
  const video: Record<string, unknown> = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  if (deviceId) video.deviceId = { exact: deviceId };
  // Asking for pan/tilt/zoom: true requests the PTZ permission without moving the camera (web.dev "camera PTZ").
  for (const k of ['pan', 'tilt', 'zoom']) if (supported[k]) video[k] = true;
  const stream = await navigator.mediaDevices.getUserMedia({ video: video as MediaTrackConstraints, audio: false });
  const track = stream.getVideoTracks()[0];
  if (!track) throw new Error('The camera gave no video track.');
  return {
    kind: 'real',
    label: track.label,
    deviceId: (track.getSettings().deviceId as string | undefined) ?? deviceId ?? '',
    stream,
    getCapabilities: () => (track.getCapabilities?.() ?? {}) as Record<string, unknown>,
    getSettings: () => track.getSettings() as Record<string, unknown>,
    applyConstraints: (c) => track.applyConstraints(c as MediaTrackConstraints),
    stop: () => stream.getTracks().forEach((t) => t.stop()),
  };
}

/** A simulated Logitech Brio: a canvas scene that reacts to the same settings a real camera would. */
function openMock(): CameraSource {
  const model = new MockCameraModel();
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext('2d')!;
  let raf = 0;
  const num = (k: string) => Number(model.settings[k]);
  const draw = (t: number) => {
    const s = model.settings;
    const W = canvas.width;
    const H = canvas.height;
    const autoExp = s.exposureMode === 'continuous';
    const exposure = autoExp ? 1 + num('exposureCompensation') * 0.15 : Math.min(2, 0.35 + num('exposureTime') / 400);
    const blur = s.focusMode === 'continuous' ? 0 : Math.min(12, Math.abs(num('focusDistance') - 30) / 12);
    const k = s.whiteBalanceMode === 'continuous' ? 0 : (num('colorTemperature') - 5000) / 2500; // <0 warm, >0 cool
    ctx.save();
    ctx.filter = [
      `brightness(${((num('brightness') / 128) * exposure).toFixed(3)})`,
      `contrast(${(num('contrast') / 128).toFixed(3)})`,
      `saturate(${(num('saturation') / 128).toFixed(3)})`,
      `blur(${blur.toFixed(1)}px)`,
    ].join(' ');
    const z = num('zoom') / 100;
    ctx.setTransform(z, 0, 0, z, W / 2 - (W / 2) * z - (num('pan') / 36000) * W * 0.25 * z, H / 2 - (H / 2) * z + (num('tilt') / 36000) * H * 0.25 * z);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#2b3446');
    g.addColorStop(1, '#141820');
    ctx.fillStyle = g;
    ctx.fillRect(-W, -H, W * 3, H * 3);
    // desk + lamp + a "person" silhouette
    ctx.fillStyle = '#3a2a20';
    ctx.fillRect(-W, H * 0.78, W * 3, H);
    ctx.fillStyle = '#ffb347';
    ctx.beginPath();
    ctx.arc(W * 0.85, H * 0.25, 40 + 6 * Math.sin(t / 700), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c98f6a';
    ctx.beginPath();
    ctx.arc(W / 2, H * 0.42, H * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#3b5f8f';
    ctx.beginPath();
    ctx.ellipse(W / 2, H * 0.86, H * 0.28, H * 0.26, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = '#ff5a1f';
    ctx.fillRect(W * 0.12, H * 0.6, 90, 90);
    ctx.fillStyle = '#e8eef7';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText('DeerTune demo camera', W * 0.08, H * 0.12);
    ctx.restore();
    if (k) {
      ctx.fillStyle = k < 0 ? `rgba(255,140,40,${Math.min(0.35, -k * 0.3)})` : `rgba(80,150,255,${Math.min(0.35, k * 0.3)})`;
      ctx.fillRect(0, 0, W, H);
    }
    // sharpness is hard to fake; show it as a subtle grain amount
    const sharp = num('sharpness') / 255;
    ctx.fillStyle = `rgba(255,255,255,${(sharp * 0.05).toFixed(3)})`;
    for (let i = 0; i < 120; i++) ctx.fillRect((i * 97 + t / 3) % W, (i * 53) % H, 2, 2);
    raf = requestAnimationFrame(draw);
  };
  raf = requestAnimationFrame(draw);
  const stream = canvas.captureStream(30);
  return {
    kind: 'mock',
    label: model.label,
    deviceId: 'mock-brio',
    stream,
    getCapabilities: () => model.getCapabilities(),
    getSettings: () => model.getSettings(),
    applyConstraints: (c) => model.applyConstraints(c),
    stop: () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
    },
  };
}

// ---- session ------------------------------------------------------------------------------------

export function adopt(src: CameraSource) {
  if (timer) clearTimeout(timer);
  timer = null;
  source = src;
  backedUp = false;
  const caps = readCaps(src.getCapabilities());
  const device = readValues(src.getSettings(), caps);
  useCam.setState({
    status: 'live', kind: src.kind, deviceId: src.deviceId, label: src.label, caps, device, draft: { ...device }, original: { ...device }, stream: src.stream, error: undefined,
  });
  const n = Object.keys(caps.ranges).length + Object.keys(caps.modes).length + (caps.torch ? 1 : 0);
  app().addLog({ dir: 'info', hex: '', label: `camera: ${src.label} offers ${n} control(s): ${[...Object.keys(caps.modes), ...Object.keys(caps.ranges)].join(', ') || 'none'}` });
}

async function listCameras(): Promise<CameraEntry[]> {
  const all = await navigator.mediaDevices.enumerateDevices();
  return sortCameras(all.filter((d) => d.kind === 'videoinput').map((d) => ({ deviceId: d.deviceId, label: d.label || 'Camera' })));
}

/** Turn a camera on. With no id, opens the default camera, then switches to a Logitech one if there is one. */
export async function startCamera(deviceId?: string) {
  await stopCamera();
  useCam.setState({ status: 'starting', error: undefined });
  try {
    let src = await openReal(deviceId);
    const cameras = await listCameras();
    if (!deviceId) {
      const logi = cameras.find((c) => parseCameraLabel(c.label).logitech);
      if (logi && logi.deviceId !== src.deviceId && !parseCameraLabel(src.label).logitech) {
        src.stop();
        src = await openReal(logi.deviceId);
      }
    }
    adopt(src);
    useCam.setState({ cameras });
  } catch (e) {
    const err = e as DOMException;
    const msg =
      err?.name === 'NotAllowedError' ? 'Camera permission was blocked. Allow the camera for this site in the address bar, then try again.'
        : err?.name === 'NotFoundError' ? 'No camera found. Plug the webcam in and try again.'
          : err?.name === 'NotReadableError' ? 'The camera is busy. Close other apps that use it (Zoom, Teams, Logi Tune, OBS) and try again.'
            : String(err?.message ?? e);
    useCam.setState({ status: 'off', error: msg });
    app().toast(msg, 'error');
  }
}

export async function startMockCamera() {
  await stopCamera();
  adopt(openMock());
  useCam.setState({ cameras: [{ deviceId: 'mock-brio', label: 'Logitech BRIO (046d:085e)' }] });
  app().toast('Demo camera: a simulated Logitech Brio. Nothing leaves this page.', 'info');
}

export async function stopCamera() {
  if (timer) clearTimeout(timer);
  timer = null;
  source?.stop();
  source = null;
  useCam.setState({ status: 'off', stream: null, caps: null, device: {}, draft: {}, original: {}, kind: undefined });
}

/** Change one control. Applied ~100 ms later, merged with any other change made in between. */
export function setCam(key: CamKey, value: number | string | boolean) {
  const { caps, draft } = useCam.getState();
  if (!caps) return;
  let v = value;
  if (typeof v === 'number') {
    const cap = caps.ranges[key as RangeKey];
    if (!cap) return;
    v = clampValue(v, cap);
  }
  useCam.setState({ draft: { ...draft, [key]: v } });
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void flushCam(), 100);
}

/** Send whatever differs between the draft and the camera. */
export function flushCam(): Promise<void> {
  applying = applying.then(async () => {
    const src = source;
    const { caps, draft, device, original, label } = useCam.getState();
    if (!src || !caps) return;
    const changes = diffValues(device, draft);
    if (!Object.keys(changes).length) return;
    const c = toConstraints(changes, caps);
    const v = checkCamera(c, caps);
    if (!v.ok) {
      app().addLog({ dir: 'blocked', hex: '', label: `camera: ${v.reason}` });
      app().toast(`Blocked: ${v.reason}`, 'warn');
      useCam.setState({ draft: { ...device } });
      return;
    }
    if (app().settings.dryRun && src.kind === 'real') {
      app().addLog({ dir: 'dry', hex: '', label: `camera: ${v.label}` });
      return;
    }
    if (!backedUp && src.kind === 'real') {
      downloadJson(`deertune-camera-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`, {
        app: 'DeerTune', kind: 'camera-pre-change-backup', createdAt: new Date().toISOString(), camera: parseCameraLabel(label), settings: original,
      });
      app().toast('Camera settings backed up to your downloads before the first change.', 'ok');
    }
    backedUp = true;
    app().addLog({ dir: 'out', hex: '', label: `camera: ${v.label}` });
    try {
      await src.applyConstraints(c);
    } catch (e) {
      app().addLog({ dir: 'info', hex: '', label: `camera: refused (${String((e as Error).message ?? e)})` });
      app().toast('The camera refused that setting.', 'warn');
    }
    const now = readValues(src.getSettings(), caps);
    useCam.setState((s) => {
      const d: Record<string, unknown> = { ...s.draft };
      const cur = s.draft as Record<string, unknown>;
      // what we just sent: take the camera's answer, unless the user moved it again meanwhile
      for (const k of Object.keys(changes)) if (cur[k] === (changes as Record<string, unknown>)[k]) d[k] = now[k as CamKey];
      // untouched controls follow the camera (e.g. focus mode flipping to manual with a focus distance)
      for (const k of Object.keys(now)) if (!(k in changes) && cur[k] === (device as Record<string, unknown>)[k]) d[k] = now[k as CamKey];
      return { device: now, draft: d as CamValues };
    });
  });
  return applying;
}

/** Put every control back to what it was when the camera was opened. */
export async function restoreCam() {
  const { original, draft } = useCam.getState();
  useCam.setState({ draft: { ...draft, ...original } });
  await flushCam();
}

/** Auto focus, exposure and white balance (the modes the camera calls "continuous"). */
export async function autoCam() {
  const { caps, draft } = useCam.getState();
  if (!caps) return;
  const next: CamValues = { ...draft };
  for (const k of ['focusMode', 'exposureMode', 'whiteBalanceMode'] as ModeKey[]) if (caps.modes[k]?.includes('continuous')) next[k] = 'continuous';
  if (caps.ranges.exposureCompensation) next.exposureCompensation = clampValue(0, caps.ranges.exposureCompensation);
  useCam.setState({ draft: next });
  await flushCam();
}

export const camPending = (s: CamState) => Object.keys(diffValues(s.device, s.draft)).length;
