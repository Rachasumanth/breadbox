/**
 * Thin re-export wrapper preserving backwards compatibility for `apps/web/src/sim/render/*`.
 * Source of truth lives in `apps/web/src/render3d/proceduralRigs.ts` (pure `'three'`).
 */
export {
  RIG_CAMERA_FRAMING,
  createProceduralRig,
  createProceduralRigFromManifest,
  readRigType,
  readRigTypeFromDoc,
  type CreateRigOptions,
  type RigCameraFraming,
  type RigController,
  type RigDocLike,
  type RigLightCandidate,
  type RigManifestLike,
  type RigSimFrame,
  type SimRigType,
} from '../../render3d/proceduralRigs';
