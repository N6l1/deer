// Webcam controls (Logitech Brio, C920, C922, StreamCam, …) through the browser's standard
// Media Capture and Image Capture constraints. No raw USB bytes are ever sent: the browser turns each
// constraint into the camera's standard UVC control. See docs/CAMERA.md.

export const RANGE_KEYS = [
  'zoom', 'pan', 'tilt',
  'focusDistance',
  'exposureTime', 'exposureCompensation', 'iso',
  'colorTemperature',
  'brightness', 'contrast', 'saturation', 'sharpness',
] as const;
export const MODE_KEYS = ['focusMode', 'exposureMode', 'whiteBalanceMode'] as const;

export type RangeKey = (typeof RANGE_KEYS)[number];
export type ModeKey = (typeof MODE_KEYS)[number];
export type CamKey = RangeKey | ModeKey | 'torch';

export interface RangeCap {
  min: number;
  max: number;
  step: number;
}

export interface CamCaps {
  ranges: Partial<Record<RangeKey, RangeCap>>;
  modes: Partial<Record<ModeKey, string[]>>;
  torch: boolean;
}

export type CamValues = Partial<Record<RangeKey, number>> & Partial<Record<ModeKey, string>> & { torch?: boolean };

/** A manual value only takes effect when its mode is "manual" (Image Capture spec). */
export const MANUAL_MODE_FOR: Partial<Record<RangeKey, ModeKey>> = {
  focusDistance: 'focusMode',
  exposureTime: 'exposureMode',
  iso: 'exposureMode',
  colorTemperature: 'whiteBalanceMode',
};

const VALID_MODES = ['none', 'manual', 'single-shot', 'continuous'];

const isRange = (v: unknown): v is RangeCap =>
  !!v && typeof v === 'object' && typeof (v as RangeCap).min === 'number' && typeof (v as RangeCap).max === 'number' && (v as RangeCap).max > (v as RangeCap).min;

/** Pick the controls this camera actually offers out of `track.getCapabilities()`. */
export function readCaps(raw: Record<string, unknown>): CamCaps {
  const caps: CamCaps = { ranges: {}, modes: {}, torch: false };
  for (const k of RANGE_KEYS) {
    const r = raw[k];
    if (isRange(r)) caps.ranges[k] = { min: r.min, max: r.max, step: typeof r.step === 'number' && r.step > 0 ? r.step : 1 };
  }
  for (const k of MODE_KEYS) {
    const m = raw[k];
    if (Array.isArray(m)) {
      const list = m.filter((x): x is string => typeof x === 'string' && VALID_MODES.includes(x));
      if (list.length) caps.modes[k] = list;
    }
  }
  const torch = raw.torch;
  caps.torch = torch === true || (Array.isArray(torch) && torch.includes(true));
  return caps;
}

/** Current values from `track.getSettings()`, limited to the controls in `caps`. */
export function readValues(settings: Record<string, unknown>, caps: CamCaps): CamValues {
  const v: CamValues = {};
  for (const k of RANGE_KEYS) if (caps.ranges[k] && typeof settings[k] === 'number') v[k] = settings[k] as number;
  for (const k of MODE_KEYS) if (caps.modes[k] && typeof settings[k] === 'string') v[k] = settings[k] as string;
  if (caps.torch && typeof settings.torch === 'boolean') v.torch = settings.torch;
  return v;
}

/** Snap a value to the camera's range and step. */
export function clampValue(v: number, cap: RangeCap): number {
  const c = Math.max(cap.min, Math.min(cap.max, v));
  const snapped = cap.min + Math.round((c - cap.min) / cap.step) * cap.step;
  return Math.max(cap.min, Math.min(cap.max, Number(snapped.toFixed(6))));
}

/** Keys whose value differs between two value sets. */
export function diffValues(from: CamValues, to: CamValues): CamValues {
  const out: CamValues = {};
  for (const k of Object.keys(to) as CamKey[]) if (to[k] !== undefined && to[k] !== from[k]) (out as Record<string, unknown>)[k] = to[k];
  return out;
}

/**
 * Turn changed values into an `applyConstraints` argument. A manual value (focus distance, exposure time, ISO,
 * colour temperature) also switches its mode to "manual" when the camera allows it, or the camera would ignore it.
 */
export function toConstraints(changes: CamValues, caps: CamCaps): { advanced: Record<string, unknown>[] } {
  const set: Record<string, unknown> = { ...changes };
  for (const k of RANGE_KEYS) {
    const mode = MANUAL_MODE_FOR[k];
    if (changes[k] !== undefined && mode && changes[mode] === undefined && caps.modes[mode]?.includes('manual')) set[mode] = 'manual';
  }
  return { advanced: [set] };
}

export type CamGuardResult = { ok: true; label: string } | { ok: false; reason: string };

/**
 * Allow-list for camera constraints, the camera equivalent of the HID guards: only known controls the
 * camera reported, only values inside its range, only modes it listed.
 */
export function checkCamera(c: { advanced: Record<string, unknown>[] }, caps: CamCaps): CamGuardResult {
  if (!Array.isArray(c.advanced) || c.advanced.length !== 1) return { ok: false, reason: 'exactly one constraint set expected' };
  const set = c.advanced[0]!;
  const parts: string[] = [];
  for (const [k, v] of Object.entries(set)) {
    if ((RANGE_KEYS as readonly string[]).includes(k)) {
      const cap = caps.ranges[k as RangeKey];
      if (!cap) return { ok: false, reason: `${k} is not offered by this camera` };
      if (typeof v !== 'number' || !Number.isFinite(v) || v < cap.min || v > cap.max) return { ok: false, reason: `${k} must be ${cap.min}..${cap.max}` };
    } else if ((MODE_KEYS as readonly string[]).includes(k)) {
      if (typeof v !== 'string' || !caps.modes[k as ModeKey]?.includes(v)) return { ok: false, reason: `${k} "${String(v)}" is not offered by this camera` };
    } else if (k === 'torch') {
      if (!caps.torch || typeof v !== 'boolean') return { ok: false, reason: 'torch is not offered by this camera' };
    } else return { ok: false, reason: `${k} is not on the allow-list` };
    parts.push(`${k} ${String(v)}`);
  }
  if (!parts.length) return { ok: false, reason: 'nothing to change' };
  return { ok: true, label: parts.join(', ') };
}

export const LOGITECH_USB_VENDOR = 0x046d;

/**
 * Chrome adds "(vvvv:pppp)" to camera labels, e.g. "Logitech BRIO (046d:085e)". Use it to tell Logitech cameras apart;
 * fall back to the name when the IDs aren't there (Firefox, some macOS builds).
 */
export function parseCameraLabel(label: string): { name: string; vendorId?: number; productId?: number; logitech: boolean } {
  const m = /\s*\(([0-9a-f]{4}):([0-9a-f]{4})\)\s*$/i.exec(label);
  const name = (m ? label.slice(0, m.index) : label).trim() || 'Camera';
  const vendorId = m ? parseInt(m[1]!, 16) : undefined;
  const productId = m ? parseInt(m[2]!, 16) : undefined;
  const logitech = vendorId === LOGITECH_USB_VENDOR || /\blogi(tech)?\b|\bbrio\b|\bstreamcam\b|\bC9[0-9]{2}[a-z]?\b|\bC[2-6][0-9]{2}\b/i.test(name);
  return { name, vendorId, productId, logitech };
}

/** Logitech first, then the rest in the browser's order. */
export function sortCameras<T extends { label: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => Number(parseCameraLabel(b.label).logitech) - Number(parseCameraLabel(a.label).logitech));
}

/** Exposure time is in 100 µs units (Image Capture spec). */
export const exposureMs = (v: number) => v / 10;

// ---- Mock camera model (no DOM; the canvas renderer lives in the state layer) -------------------

/** Capabilities shaped like a Logitech Brio as Chrome reports it. Simulated, for the demo and tests. */
export const MOCK_BRIO_CAPS = {
  zoom: { min: 100, max: 500, step: 1 },
  pan: { min: -36000, max: 36000, step: 3600 },
  tilt: { min: -36000, max: 36000, step: 3600 },
  focusDistance: { min: 0, max: 255, step: 5 },
  focusMode: ['manual', 'continuous'],
  exposureMode: ['manual', 'continuous'],
  exposureTime: { min: 3, max: 2047, step: 1 },
  exposureCompensation: { min: -2, max: 2, step: 0.25 },
  whiteBalanceMode: ['manual', 'continuous'],
  colorTemperature: { min: 2800, max: 7500, step: 10 },
  brightness: { min: 0, max: 255, step: 1 },
  contrast: { min: 0, max: 255, step: 1 },
  saturation: { min: 0, max: 255, step: 1 },
  sharpness: { min: 0, max: 255, step: 1 },
} as const;

export class MockCameraModel {
  readonly label = 'Logitech BRIO (046d:085e)';
  settings: Record<string, number | string | boolean> = {
    zoom: 100, pan: 0, tilt: 0, focusDistance: 30, focusMode: 'continuous', exposureMode: 'continuous', exposureTime: 156,
    exposureCompensation: 0, whiteBalanceMode: 'continuous', colorTemperature: 4000, brightness: 128, contrast: 128, saturation: 128, sharpness: 128,
  };
  applied: Record<string, unknown>[] = [];
  getCapabilities(): Record<string, unknown> {
    return JSON.parse(JSON.stringify(MOCK_BRIO_CAPS)) as Record<string, unknown>;
  }
  getSettings(): Record<string, unknown> {
    return { ...this.settings };
  }
  async applyConstraints(c: { advanced?: Record<string, unknown>[] }) {
    const set = c.advanced?.[0] ?? {};
    this.applied.push(set);
    const caps = readCaps(this.getCapabilities());
    for (const [k, v] of Object.entries(set)) {
      const cap = caps.ranges[k as RangeKey];
      if (cap && typeof v === 'number') this.settings[k] = clampValue(v, cap);
      else if (typeof v === 'string' && caps.modes[k as ModeKey]?.includes(v)) this.settings[k] = v;
    }
  }
}
