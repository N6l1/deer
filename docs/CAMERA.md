# Logitech cameras (as used by DeerTune)

The **Camera** tab adjusts Logitech webcams (Brio, MX Brio, C920, C922, C930e, StreamCam, C270 and others) and any other USB (UVC) webcam.

## How it talks to the camera

Unlike the keyboards and mice, DeerTune does **not** send raw USB bytes to cameras. It opens the camera with `getUserMedia` and changes settings with the browser's standard [Media Capture / Image Capture](https://w3c.github.io/mediacapture-image/) constraints (`MediaStreamTrack.applyConstraints`). The browser translates each one into the camera's standard UVC control. Pan, tilt and zoom have been available in Chrome since version 87 ([web.dev: camera PTZ](https://web.dev/articles/camera-pan-tilt-zoom)).

| Control | Constraint | Unit |
|---|---|---|
| Zoom, pan, tilt | `zoom`, `pan`, `tilt` | camera units (zoom is shown relative to its minimum; pan/tilt in arc-seconds, shown as degrees) |
| Focus | `focusMode` (`continuous` / `manual` / `single-shot`), `focusDistance` | camera units |
| Exposure | `exposureMode`, `exposureTime`, `exposureCompensation`, `iso` | exposure time in 100 µs units (shown as ms); compensation in EV |
| White balance | `whiteBalanceMode`, `colorTemperature` | kelvin |
| Image | `brightness`, `contrast`, `saturation`, `sharpness` | camera units |
| Light | `torch` | on/off (only cameras that report one) |

Only the controls the camera reports in `track.getCapabilities()` are shown, with the camera's own ranges and steps. Chrome or Edge on Windows, macOS or ChromeOS expose the most; Firefox and Safari expose few or none.

A manual value (focus distance, exposure time, ISO, colour temperature) is sent together with its mode set to `manual`, because the spec says the value is ignored while the mode is automatic.

Logitech cameras are recognised by the `(046d:pppp)` USB IDs that Chrome appends to camera labels, or by name when the IDs are missing, and listed first.

## Safety

The same rules as the rest of DeerTune apply (`src/device/camera/controls.ts`, `src/state/camera.ts`):

- **Allow-list** (`checkCamera`): only the controls above, only ones the camera reported, only values inside its range, only modes it listed. Anything else (resolution, device ID, unknown keys) is blocked and logged.
- **Dry-run**: while dry-run is on, camera changes on a real camera are only written to the log.
- **Backup**: before the first real change, the camera's settings at the moment it was opened are saved to your downloads as JSON. **Restore original** puts them back.
- Every change is logged and the settings are read back from the camera afterwards.
- **Privacy**: the video never leaves the tab. DeerTune doesn't record or upload anything, and the camera is turned off when you leave the Camera tab. **Snapshot** saves a PNG to your own downloads.

## Not available

Logitech-only features use Logitech's private UVC extension-unit controls, which browsers don't expose: **HDR, RightLight, field-of-view presets (65° / 78° / 90°), the status LED, anti-flicker, and the camera's saved profiles**. Use Logi Tune or G HUB for those. Zoom and pan cover most framing needs.
