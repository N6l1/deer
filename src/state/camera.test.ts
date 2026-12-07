import { beforeEach, describe, expect, it } from 'vitest';
import { MockCameraModel } from '../device/camera/controls';
import { adopt, flushCam, setCam, useCam, type CameraSource } from './camera';
import { useApp } from './store';

function fake(kind: 'real' | 'mock') {
  const m = new MockCameraModel();
  const src: CameraSource = {
    kind, label: m.label, deviceId: 'x', stream: null as unknown as MediaStream,
    getCapabilities: () => m.getCapabilities(), getSettings: () => m.getSettings(), applyConstraints: (c) => m.applyConstraints(c), stop: () => undefined,
  };
  return { m, src };
}

describe('camera session', () => {
  beforeEach(() => useApp.setState((s) => ({ settings: { ...s.settings, dryRun: true }, log: [] })));

  it('dry-run with a real camera: logs the change, sends nothing', async () => {
    const { m, src } = fake('real');
    adopt(src);
    setCam('brightness', 200);
    await flushCam();
    expect(m.applied).toHaveLength(0);
    expect(useCam.getState().draft.brightness).toBe(200);
    expect(useCam.getState().device.brightness).toBe(128);
    expect(useApp.getState().log.some((l) => l.dir === 'dry' && /brightness 200/.test(l.label))).toBe(true);
  });

  it('applies, reads back, and follows the mode the camera switched to', async () => {
    const { m, src } = fake('mock');
    adopt(src);
    setCam('focusDistance', 100);
    await flushCam();
    expect(m.applied[0]).toEqual({ focusDistance: 100, focusMode: 'manual' });
    expect(useCam.getState().device).toMatchObject({ focusDistance: 100, focusMode: 'manual' });
    expect(useCam.getState().draft).toMatchObject({ focusDistance: 100, focusMode: 'manual' });
  });

  it('clamps out-of-range input before it reaches the guard', async () => {
    const { m, src } = fake('mock');
    adopt(src);
    setCam('zoom', 10_000);
    await flushCam();
    expect(m.applied[0]).toEqual({ zoom: 500 });
  });
});
