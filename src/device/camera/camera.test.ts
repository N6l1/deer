import { describe, expect, it } from 'vitest';
import {
  checkCamera, clampValue, diffValues, exposureMs, MockCameraModel, MOCK_BRIO_CAPS, parseCameraLabel, readCaps, readValues, sortCameras, toConstraints,
} from './controls';

const caps = readCaps(MOCK_BRIO_CAPS as unknown as Record<string, unknown>);

describe('camera labels', () => {
  it('reads the USB IDs Chrome appends and spots Logitech cameras', () => {
    expect(parseCameraLabel('Logitech BRIO (046d:085e)')).toEqual({ name: 'Logitech BRIO', vendorId: 0x046d, productId: 0x085e, logitech: true });
    expect(parseCameraLabel('HD Pro Webcam C920 (046d:082d)').logitech).toBe(true);
    expect(parseCameraLabel('Logi C270 HD WebCam').logitech).toBe(true);
    expect(parseCameraLabel('FaceTime HD Camera')).toMatchObject({ logitech: false, vendorId: undefined });
    expect(parseCameraLabel('Integrated Webcam (0c45:6a10)').logitech).toBe(false);
  });
  it('lists Logitech cameras first', () => {
    const list = sortCameras([{ label: 'Integrated Camera' }, { label: 'Logitech StreamCam (046d:0893)' }]);
    expect(list[0]!.label).toMatch(/StreamCam/);
  });
});

describe('camera capabilities', () => {
  it('keeps only real ranges and known modes', () => {
    const c = readCaps({ zoom: { min: 100, max: 500, step: 1 }, pan: { min: 0, max: 0 }, focusMode: ['manual', 'weird', 'continuous'], torch: [false], width: { min: 1, max: 4096 } });
    expect(Object.keys(c.ranges)).toEqual(['zoom']);
    expect(c.modes.focusMode).toEqual(['manual', 'continuous']);
    expect(c.torch).toBe(false);
  });
  it('reads values only for offered controls', () => {
    const v = readValues({ zoom: 200, iso: 100, focusMode: 'continuous', deviceId: 'x' }, caps);
    expect(v).toEqual({ zoom: 200, focusMode: 'continuous' });
  });
  it('clamps and snaps to the step', () => {
    expect(clampValue(9999, caps.ranges.zoom!)).toBe(500);
    expect(clampValue(-5, caps.ranges.brightness!)).toBe(0);
    expect(clampValue(5000, caps.ranges.pan!)).toBe(3600);
    expect(clampValue(0.3, caps.ranges.exposureCompensation!)).toBe(0.25);
    expect(exposureMs(156)).toBeCloseTo(15.6);
  });
});

describe('camera constraints and guard', () => {
  it('a manual value also switches its mode to manual', () => {
    expect(toConstraints({ focusDistance: 50 }, caps)).toEqual({ advanced: [{ focusDistance: 50, focusMode: 'manual' }] });
    expect(toConstraints({ colorTemperature: 5000, whiteBalanceMode: 'continuous' }, caps)).toEqual({ advanced: [{ colorTemperature: 5000, whiteBalanceMode: 'continuous' }] });
    expect(toConstraints({ brightness: 10 }, caps)).toEqual({ advanced: [{ brightness: 10 }] });
  });
  it('diffs only changed keys', () => {
    expect(diffValues({ zoom: 100, brightness: 128 }, { zoom: 100, brightness: 140 })).toEqual({ brightness: 140 });
  });
  it('allows known controls in range; blocks everything else', () => {
    expect(checkCamera({ advanced: [{ zoom: 200, focusMode: 'manual' }] }, caps)).toMatchObject({ ok: true });
    expect(checkCamera({ advanced: [{ zoom: 900 }] }, caps).ok).toBe(false);
    expect(checkCamera({ advanced: [{ iso: 100 }] }, caps).ok).toBe(false); // not offered by this camera
    expect(checkCamera({ advanced: [{ focusMode: 'single-shot' }] }, caps).ok).toBe(false);
    expect(checkCamera({ advanced: [{ torch: true }] }, caps).ok).toBe(false);
    expect(checkCamera({ advanced: [{ deviceId: 'other' }] }, caps).ok).toBe(false);
    expect(checkCamera({ advanced: [{ width: 4096 }] }, caps).ok).toBe(false);
    expect(checkCamera({ advanced: [{}] }, caps).ok).toBe(false);
    expect(checkCamera({ advanced: [{ zoom: 200 }, { zoom: 300 }] }, caps).ok).toBe(false);
  });
});

describe('mock Brio', () => {
  it('applies and clamps like a camera', async () => {
    const m = new MockCameraModel();
    await m.applyConstraints({ advanced: [{ zoom: 9999, focusMode: 'manual', focusDistance: 52 }] });
    expect(m.getSettings()).toMatchObject({ zoom: 500, focusMode: 'manual', focusDistance: 50 });
  });
});
