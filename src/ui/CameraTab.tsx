import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCam, startCamera, startMockCamera, stopCamera, setCam, flushCam, restoreCam, autoCam, camPending, isCameraSupported } from '../state/camera';
import { exposureMs, parseCameraLabel, type ModeKey, type RangeKey } from '../device/camera/controls';
import { useApp } from '../state/store';
import { useT, type StringKey } from '../i18n';
import { Badge, Button, Card, Toggle, cx } from './common';

export function CameraTab() {
  const t = useT();
  const s = useCam(useShallow((x) => ({ status: x.status, error: x.error, kind: x.kind })));
  // The camera is only on while this tab is open.
  useEffect(() => () => void stopCamera(), []);

  if (s.status !== 'live') {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-16 text-center">
        <CameraIcon />
        <h2 className="text-lg font-semibold">{s.status === 'starting' ? t('connecting') : t('camNone')}</h2>
        <p className="text-sm text-mute">{t('camIntro')}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" disabled={!isCameraSupported() || s.status === 'starting'} onClick={() => void startCamera()}>{t('camStart')}</Button>
          <Button variant="solid" onClick={() => void startMockCamera()}>{t('camDemo')}</Button>
        </div>
        <p className="text-xs text-mute">{t('camPrivacy')}</p>
        {s.error && <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-300">{s.error}</p>}
      </div>
    );
  }
  return <CameraPanel />;
}

function CameraPanel() {
  const t = useT();
  const cam = useCam();
  const dry = useApp((x) => x.settings.dryRun);
  const video = useRef<HTMLVideoElement>(null);
  const info = parseCameraLabel(cam.label);
  const pending = camPending(cam);
  const caps = cam.caps!;
  const has = (k: RangeKey) => !!caps.ranges[k];
  const hasMode = (k: ModeKey) => !!caps.modes[k];
  const nothing = !Object.keys(caps.ranges).length && !Object.keys(caps.modes).length && !caps.torch;

  useEffect(() => {
    if (video.current && video.current.srcObject !== cam.stream) video.current.srcObject = cam.stream;
  }, [cam.stream]);

  const snapshot = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    c.toBlob((b) => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `deertune-snapshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, 'image/png');
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-semibold">{info.name}</h2>
                {info.logitech && <Badge tone="info">Logitech</Badge>}
                {cam.kind === 'mock' && <Badge tone="info">demo</Badge>}
              </div>
              <div className="text-xs text-mute">
                {info.vendorId !== undefined && `USB ${info.vendorId.toString(16).padStart(4, '0')}:${info.productId!.toString(16).padStart(4, '0')} · `}
                {t('camControls', { n: Object.keys(caps.ranges).length + Object.keys(caps.modes).length + (caps.torch ? 1 : 0) })}
              </div>
            </div>
            {cam.cameras.length > 1 && (
              <select aria-label={t('camPick')} value={cam.deviceId} onChange={(e) => void startCamera(e.target.value)} className="max-w-60 rounded-lg border border-line bg-panel px-2 py-1.5 text-sm">
                {cam.cameras.map((c) => <option key={c.deviceId} value={c.deviceId}>{parseCameraLabel(c.label).name}</option>)}
              </select>
            )}
            <Button variant="solid" onClick={snapshot}>{t('camSnapshot')}</Button>
            <Button variant="ghost" onClick={() => void stopCamera()}>{t('camOff')}</Button>
          </div>
          <video ref={video} autoPlay playsInline muted className="mt-3 aspect-video w-full rounded-xl border border-line bg-black object-contain" />
          <p className="mt-2 text-xs text-mute">{t('camPrivacy')}</p>
        </Card>
        {pending > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-sm text-sky-200">
            <span className="flex-1">{dry && cam.kind === 'real' ? t('camDry', { n: pending }) : t('camPendingN', { n: pending })}</span>
            {(!dry || cam.kind === 'mock') && <Button variant="primary" onClick={() => void flushCam()}>{t('camApplyNow')}</Button>}
            <Button variant="ghost" onClick={() => useCam.setState({ draft: { ...cam.device } })}>{t('cancel')}</Button>
          </div>
        )}
        <Card>
          <p className="text-sm text-mute">{info.logitech ? t('camLogiNote') : t('camOtherNote')}</p>
        </Card>
      </div>

      <div className="flex flex-col gap-4">
        {nothing && <Card><p className="text-sm text-mute">{t('camNoControls')}</p></Card>}
        {!nothing && (
          <div className="flex flex-wrap justify-end gap-2">
            {(hasMode('focusMode') || hasMode('exposureMode') || hasMode('whiteBalanceMode')) && <Button variant="solid" onClick={() => void autoCam()}>{t('camAutoAll')}</Button>}
            <Button variant="solid" onClick={() => void restoreCam()}>{t('camRestore')}</Button>
          </div>
        )}
        {(has('zoom') || has('pan') || has('tilt')) && (
          <Card title={t('camFraming')}>
            <CamRange k="zoom" label={t('camZoom')} fmt={(v) => (caps.ranges.zoom!.min > 0 ? `${(v / caps.ranges.zoom!.min).toFixed(1)}×` : String(v))} />
            <CamRange k="pan" label={t('camPan')} fmt={(v) => `${Math.round(v / 3600)}°`} />
            <CamRange k="tilt" label={t('camTilt')} fmt={(v) => `${Math.round(v / 3600)}°`} />
            {(has('pan') || has('tilt') || has('zoom')) && (
              <div className="mt-2 flex justify-end">
                <Button variant="ghost" onClick={() => {
                  for (const k of ['pan', 'tilt'] as RangeKey[]) if (has(k)) setCam(k, 0);
                  if (has('zoom')) setCam('zoom', caps.ranges.zoom!.min);
                }}>{t('camCenter')}</Button>
              </div>
            )}
          </Card>
        )}
        {(hasMode('focusMode') || has('focusDistance')) && (
          <Card title={t('camFocus')} right={<CamMode k="focusMode" />}>
            <CamRange k="focusDistance" label={t('camFocusDist')} hint={t('camFocusHint')} />
          </Card>
        )}
        {(hasMode('exposureMode') || has('exposureTime') || has('exposureCompensation')) && (
          <Card title={t('camExposure')} right={<CamMode k="exposureMode" />}>
            <CamRange k="exposureTime" label={t('camExpTime')} fmt={(v) => `${exposureMs(v).toFixed(1)} ms`} hint={t('camExpHint')} />
            <CamRange k="exposureCompensation" label={t('camExpComp')} fmt={(v) => `${v > 0 ? '+' : ''}${v} EV`} />
            <CamRange k="iso" label="ISO" />
          </Card>
        )}
        {(hasMode('whiteBalanceMode') || has('colorTemperature')) && (
          <Card title={t('camWhite')} right={<CamMode k="whiteBalanceMode" />}>
            <CamRange k="colorTemperature" label={t('camTemp')} fmt={(v) => `${v} K`} />
          </Card>
        )}
        {(has('brightness') || has('contrast') || has('saturation') || has('sharpness')) && (
          <Card title={t('camImage')}>
            <CamRange k="brightness" label={t('camBrightness')} />
            <CamRange k="contrast" label={t('camContrast')} />
            <CamRange k="saturation" label={t('camSaturation')} />
            <CamRange k="sharpness" label={t('camSharpness')} />
          </Card>
        )}
        {caps.torch && (
          <Card title={t('camLight')}>
            <div className="flex items-center justify-between text-sm">
              <span>{t('camTorch')}</span>
              <Toggle label={t('camTorch')} checked={!!cam.draft.torch} onChange={(v) => setCam('torch', v)} />
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

function CamRange({ k, label, fmt, hint }: { k: RangeKey; label: string; fmt?: (v: number) => string; hint?: string }) {
  const id = useId();
  const cap = useCam((s) => s.caps?.ranges[k]);
  const value = useCam((s) => s.draft[k]);
  const changed = useCam((s) => s.draft[k] !== s.device[k]);
  if (!cap) return null;
  const v = value ?? cap.min;
  return (
    <div className="py-1.5">
      <div className="mb-1 flex items-center justify-between text-sm">
        <label htmlFor={id} className={cx(changed && 'text-sky-300')}>{label}</label>
        <span className="num text-mute">{fmt ? fmt(v) : v}</span>
      </div>
      <input id={id} type="range" min={cap.min} max={cap.max} step={cap.step} value={v} onChange={(e) => setCam(k, Number(e.target.value))} className="h-1.5 w-full cursor-pointer accent-[#ff5a1f]" />
      {hint && <p className="mt-1 text-[11px] text-mute">{hint}</p>}
    </div>
  );
}

const MODE_LABEL: Record<string, StringKey> = { continuous: 'camAuto', manual: 'camManual', 'single-shot': 'camOnce' };

function CamMode({ k }: { k: ModeKey }) {
  const t = useT();
  const modes = useCam((s) => s.caps?.modes[k]);
  const value = useCam((s) => s.draft[k]);
  if (!modes?.length) return null;
  const order = ['continuous', 'single-shot', 'manual'];
  const shown = modes.filter((m) => m !== 'none').sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return (
    <div className="flex rounded-lg border border-line bg-panel p-0.5" role="group">
      {shown.map((m) => (
        <button key={m} type="button" aria-pressed={value === m} onClick={() => setCam(k, m)} className={cx('rounded-md px-2.5 py-0.5 text-xs font-medium', value === m ? 'grad text-white' : 'text-mute hover:text-ink')}>
          {MODE_LABEL[m] ? t(MODE_LABEL[m]) : m}
        </button>
      ))}
    </div>
  );
}

function CameraIcon(): ReactNode {
  return (
    <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden className="text-accent">
      <rect x="10" y="10" width="44" height="34" rx="10" stroke="currentColor" strokeWidth="3" />
      <circle cx="32" cy="27" r="9" stroke="currentColor" strokeWidth="3" />
      <circle cx="32" cy="27" r="3" fill="currentColor" />
      <path d="M22 44 18 54h28l-4-10" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
    </svg>
  );
}
