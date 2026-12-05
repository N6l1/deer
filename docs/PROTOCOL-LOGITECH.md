# Logitech PRO X2 SUPERSTRIKE / PRO X SUPERLIGHT 2 / PRO X SUPERLIGHT protocol (as used by DeerTune)

DeerTune talks to the PRO X2 SUPERSTRIKE, PRO X SUPERLIGHT 2 and the original PRO X SUPERLIGHT with Logitech's HID++ 2.0 protocol over WebHID. The panel adapts to the features the connected mouse reports: click tuning appears only when 0x1B0C is present, and the polling rate uses 0x8061 when the mouse has it, otherwise 0x8060. Every request it can send is listed here. Anything else is refused by `checkHidpp` in `src/device/logitech/transport.ts`.

Sources:

| Tag | Source | How it was derived |
|---|---|---|
| **SOL** | [pwr-Solaar/Solaar](https://github.com/pwr-Solaar/Solaar) (GPL-2.0), `settings_templates.py`, `hidpp20.py`, and the device dump `docs/devices/PRO X 2 Superstrike 40BD.txt` | Linux Logitech manager; the 0x1B0C encoding was fixed after hardware testing (issue #3202). Facts only; no code was copied. |
| **KZ** | [kazehana99k/…SUPERSTRIKE…](https://github.com/kazehana99k/Logitech-PRO-X2-SUPERSTRIKE-Linux-haptics-actuation-control-) `PROTOCOL.md` | USB captures of G HUB, tested on one unit |

## Device

| | |
|---|---|
| Vendor ID | `0x046D` |
| LIGHTSPEED receivers | `0xC54D` (SUPERSTRIKE, SUPERLIGHT 2) and `0xC547` (SUPERLIGHT) *(SOL `base_usb.py`)*. A receiver can hold several paired devices, so DeerTune **pings slots 1–6** and uses the first one with a polling-rate or click-tuning feature. The SUPERSTRIKE is in slot `0x01` *(KZ)*; Solaar's SUPERLIGHT dump shows slot `0x02` *(SOL)* |
| USB cable | SUPERSTRIKE `0xC0A8`, SUPERLIGHT 2 `0xC09B`, SUPERLIGHT `0xC094` (Solaar "usbid"). Device index `0xFF`; DeerTune falls back to `0x01` if that doesn't answer *(SOL, KZ)* |
| SUPERLIGHT 2 | WPID `40A9`; it reports its name as "PRO X 2". Features per Solaar's dump: DPI `0x2202` @9, report rate `0x8061` @11, onboard profiles `0x8100` @12; no 0x1B0C *(SOL `docs/devices/PRO X 2 40A9.text`)* |
| SUPERLIGHT | WPID `4093`; it reports its name as "PRO X Wireless" (shown as PRO X SUPERLIGHT). Features per Solaar's dump: name `0x0005` @3, battery `0x1004` @6, onboard profiles `0x8100` @8, **report rate `0x8060` @10**, **DPI `0x2201` @11** (also `0x8070` @7 and `0x8110` @9, which DeerTune never touches) *(SOL `docs/devices/PRO X Wireless 4093.txt`)* |
| Wireless PID / protocol | WPID `40BD`, HID++ 4.2 *(SOL)* |
| Interface | vendor usage page `0xFF00`. DeerTune uses **long reports, report ID `0x11`** (20 bytes) *(KZ)* |

### Finding the mouse behind a receiver

Ping is IRoot fn 1 with params `[0, 0, mark]`; a HID++ 2.0 device answers `[protoMajor, protoMinor, mark]` *(SOL `base.ping`)*. For an empty or sleeping slot the **receiver** answers with a HID++ 1.0 error on the **short report `0x10`**: `[slot, 8F, 00, fn|swid, code]`, where `08` = unknown device (nothing paired there) and `09` = resource error (paired but asleep or out of range) *(SOL)*. DeerTune listens on report `0x10` only for these errors. If no slot answers, it asks you to wake the mouse.

**Close Logitech G HUB first.** It holds the HID++ channel, and requests then fail with error `0x08` (busy) *(KZ)*.

## Framing

Request (19 bytes after the report ID): `[deviceIndex, featureIndex, fn << 4 | swid, params…]`. DeerTune's software ID is `0x0A`. Replies echo the first three bytes. An error reply is `[deviceIndex, FF, featureIndex, fn|swid, code]`, with codes 1 unknown, 2 invalid argument, 3 out of range, 4 hardware, 5 internal, 6 invalid feature index, 7 invalid function, 8 busy, 9 unsupported.

Feature indexes are looked up at run time with IRoot (`featureIndex 0`, fn 0, params `[idHi, idLo]` → `[index, type, version]`). Solaar's dump shows them as name `3`, battery `6`, DPI `9`, SUPERSTRIKE tuning `12`, report rate `13`, onboard profiles `14`, but DeerTune never assumes them.

## Requests DeerTune sends

| Feature | fn | Params → reply | Use |
|---|---|---|---|
| ROOT `0x0000` | 0 | `[idHi, idLo]` → `[index, …]` | find features (only the ones listed here) |
| | 1 | `[0, 0, mark]` → `[major, minor, mark]` | ping, to find which receiver slot holds the mouse |
| DEVICE NAME `0x0005` | 0 / 1 | — → `[len]`; `[offset]` → ASCII | name |
| UNIFIED BATTERY `0x1004` | 1 | → `[percent, levelFlags, status]` | battery. Status 1, 2 or 4 = charging, 3 = full *(SOL)* |
| EXTENDED DPI `0x2202` | 5 | `[0]` → `[sensor, xHi, xLo, …, yHi, yLo, …, lod]` | current DPI, **read-only** *(SOL `dpi_extended`)* |
| ADJUSTABLE DPI `0x2201` | 2 | `[0]` → `[sensor, dpiHi, dpiLo, defaultHi, defaultLo]` | current DPI on the SUPERLIGHT, **read-only**. 0 means "default", so the default is shown *(SOL `AdjustableDpi`, read fn 0x20)* |
| REPORT RATE `0x8060` | 0 | → `[flags]`, bit i = an interval of (i+1) ms is supported | which polling rates to offer on the SUPERLIGHT *(SOL `ReportRate`)* |
| | 1 | → `[ms]` | current interval; 1 ms = 1000 Hz … 8 ms = 125 Hz *(SOL, read fn 0x10)* |
| | **2** | `[ms]` | **set polling rate**, 1..8 ms *(SOL, write fn 0x20)* |
| EXTENDED REPORT RATE `0x8061` | 1 | → 2-byte big-endian flags, bit i = index i supported | which polling rates to offer *(SOL)* |
| | 2 | → `[index]`, 0..6 = 125, 250, 500, 1000, 2000, 4000, 8000 Hz | current polling rate *(SOL)* |
| | **3** | `[index]` | **set polling rate**, index 0..6 *(SOL `ExtendedReportRate`, write fn 0x30)* |
| ONBOARD PROFILES `0x8100` | 2 | → `[mode]`, 1 = onboard, 2 = host | current mode |
| | 4 | → `[profileHi, profileLo]` | active onboard profile, remembered before leaving onboard mode |
| | **1** | `[02]` / `[01]` | **switch to software (host) mode** / back to onboard *(SOL `OnboardProfiles.write`)* |
| | **3** | `[profileHi, profileLo]` | **re-activate the remembered profile** (1–5) after switching back *(SOL)* |
| **SUPERSTRIKE TUNING `0x1B0C`** | 0 | → `[flags, buttons=3, maxAct<<2 (0x28), maxRt<<2 (0x14), maxHaptics<<2 (0x14), …]` | capabilities. Only buttons 0 and 1 (left/right) are user-accessible *(SOL, KZ)* |
| | 2 | `[button]` → `[button, act, rt, haptics]` | read tuning |
| | **1** | `[button, act, rt, haptics]` | **write tuning** |

### Tuning byte encoding *(SOL, after the fix for issue #3202; matches KZ samples)*

- `act` = level × 4, with level 1 (shallowest) … 10 (deepest).
- `rt` = level × 4 **OR the firmware flag in bit 0**, which must be read and written back unchanged; level 1 … 5. (KZ's sample `0x09` = level 2 with the flag set.)
- `haptics` = level × 4, level 0 (off) … 5.
- Any other bit pattern is rejected by the mouse with INVALID_ARGUMENT. DeerTune's guard rejects it before sending.
- DeerTune always reads first, then writes, then reads back to confirm.

## Not implemented

- **DPI writes.** DPI is shown read-only.
- **Onboard profile memory** (0x8100 fn 5–8, sector reads/writes): blocked. DeerTune never edits the profiles stored in the mouse.

## Polling rate and onboard profiles

Solaar documents that while an onboard profile is active, the profile controls the report rate, and changes from the host may be ignored or only temporary. Solaar's report-rate setting says it "may need Onboard Profiles set to Disable to be effective". So DeerTune:

1. Writes the rate (0x8061 fn 3, or 0x8060 fn 2 on the SUPERLIGHT), then reads it back.
2. If the mouse kept its profile's rate while in onboard mode, it says so and offers **Switch to software mode** (0x8100 fn 1 `[02]`). Before switching, it records the active profile (fn 4) and includes it in the pre-write backup.
3. **Back to onboard profile N** sends fn 1 `[01]`, then fn 3 with the remembered profile, which restores G HUB's settings.

In software mode the mouse may go back to its onboard profile after it reconnects. That behaviour isn't documented for these mice.
- **0x1B0C fn 3/4**: KZ saw fn 3 with `01 3c` / `00 3c`, possibly a global rapid-trigger toggle. Not decoded, so it's blocked.
- **Button remapping and onboard profile editing**: blocked.
- **DEVICE RESET (0x1802), FORCE PAIRING (0x1500), OOB STATE (0x1805)** and every feature not listed above: blocked.
