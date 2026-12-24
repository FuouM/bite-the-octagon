// Teto as a target of `pve track`: the retarget of the engine (`retarget2d`) on her proportions, her face and hands
// from the track. The bake stores these fields as the pose channel `teto` of a track; a scene samples them with
// `Mocap.pose<TetoPose>('teto', u)` and lays them over its own base pose (expression, hair, breath).
import { Body } from '@pve/engine/figure/body';
import { MOCAP_BODY_FIELDS, MOCAP_PART_FIELDS, mocapParts, plantTrack, retarget2d, type MocapRig } from '@pve/engine/figure/mocap';
import { TETO_PROPORTIONS, type TetoPose } from './character';

/** Her height in figure units, the feet to the top of the head. */
const TETO_HEIGHT = 1010;

const body = new Body<TetoPose>(TETO_PROPORTIONS);

export const TETO_MOCAP: MocapRig<TetoPose> = {
  rig: 'teto',
  fields: [...MOCAP_BODY_FIELDS, ...MOCAP_PART_FIELDS],
  pose: (rec) => ({ ...retarget2d(body, rec, TETO_HEIGHT), ...mocapParts(rec) }),
  plant: (poses, c) => plantTrack(body, poses, c, TETO_HEIGHT),
};
