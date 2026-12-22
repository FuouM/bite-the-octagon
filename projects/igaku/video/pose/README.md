# Teto pose bridge (Pose-Bridge rig side)

This folder connects the Teto puppet to Pose-Bridge (the sibling repository `../Pose-Bridge`). Pose-Bridge fits SMPL-X and MANO with the DPoser-X priors. This folder holds only Teto's side.

## Files
- `export.ts`: writes Teto's body frames (Pose-Bridge `frames/1`) from `tetoBody`.
- `teto.map.json`: the rig map (Pose-Bridge `map/1`). It sets how Teto's joints and bone frames become SMPL-X targets, and what comes back.
- `import.ts`: turns Pose-Bridge rig records into TetoPose fields. It writes the rig library and prints the round trip.
- `hand_export.ts`: writes Teto's hand presets (Pose-Bridge `hands/1`) from `fingerJoints`.
- `hand_import.ts`: turns MANO finger directions into HandPose curl and spread. It adds the hand samples to the rig library.
- `run.ts`: runs all steps in order.

All outputs go to `projects/igaku/out/pose/` (git-ignored). `rig.ts` reads the rig library `poses.json` for `pose:<name>.<group>@<frame>`.

## Setup
1. Set up Pose-Bridge (its README). Its local config names the DPoser-X clone and the SMPL-X / MANO folder.
2. Optional environment:
   - `POSEBRIDGE`: the Pose-Bridge folder. Default: `../Pose-Bridge` next to this repository.
   - `POSEBRIDGE_PYTHON`: the python command. Default: `conda run --no-capture-output -n chanenv python`.

## Run order
```bash
bun projects/igaku/video/pose/run.ts            # all steps
bun projects/igaku/video/pose/run.ts fit report # some steps
```

| Step | Command | Output |
|---|---|---|
| export | `export.ts` | `frames.json` |
| fit | `posebridge fit` | `fit.json` |
| project | `posebridge project` | `proj.json` (`proj`, `den`) |
| report | `posebridge report --bin u` | `body_table.md` |
| import | `import.ts fit.json proj.json` | `poses.json`: `<name>.teto`, `.fit`, `.proj`, `.den`, and the round trip |
| sample | `posebridge sample` | `samples.json` |
| complete | `posebridge complete` (run at u 0.125 and 0.625: legs kept, then arms kept) | `comp_legs.json`, `comp_arms.json` |
| import-samples | `import.ts samples.json comp_*.json` | `poses.json`: `dposer.dposer`, `run0.125_legs.dposer`, ... |
| hand-export | `hand_export.ts` | `hands_in.json` |
| hands | `posebridge hands` | `hands.json` |
| hand-import | `hand_import.ts` | `poses.json`: `hands.dposer` |

Run `import` after `fit` and `project`. Run `complete` after `fit`. Run `hand-import` after `hands`.

## Check
```bash
PVE_NO_SERVE=1 PVE_ANGLE=gl bun run pve rig show pose:run.teto@0 pose:run.den@0 -p igaku --clean --set yaw=1 --sheet projects/igaku/out/pose/check.png
```

Reference numbers (Nov 2026): body prior score of the fits walk 0.0249, run 0.0257, sprint 0.0269, chorus_k0.5 0.0262, idle 0.0284. Fit residual mean 1.54 mm. FK against official SMPL-X 0.000 mm. Round trip Teto -> SMPL-X -> Teto mean 1.03 units.

## Frames and map
- Teto figure space: units, feet at y = 0, x = her left, y = down, z = her front. The map turns it into SMPL-X axes (y up) with `to_smplx`.
- Teto bends at one spine pivot (-606, near spine1). The neck and the shoulders hang on spine1 through the chest frame. The shrug moves the shoulder point in chest space (`shift`).
- The knee is a hinge (`legOf`). The map holds its axis on the hip and the knee. The elbows have no axis: Teto has no arm twist.
- The torso split over spine1/2/3, the collars, the toes and the wrists have no Teto counterpart. The prior fills them.
- Hand space (`packages/characters/teto/hand.ts`): thumb +x, fingers +y, palm +z. It maps onto the MANO right hand.
