/**
 * Pure-TypeScript procedural animation clip generators (`Walk`, `Idle`, `Wave`
 * for humanoids; `Fly`, `Walk`, `Idle` for winged/quadruped creatures) and a
 * live color-coded 3D X-Ray skeleton overlay for Three.js `AnimationMixer`.
 */

import * as THREE from 'three';

import type {
  AnimationClipBundle,
  BoneSegment,
  CharacterFrame,
  ProceduralAnimationOptions,
  RiggedMeshResult,
  XRaySkeletonOverlay,
} from './RiggingTypes.js';

function deg(d: number): number {
  return (d * Math.PI) / 180;
}

function wrapDelta(a: number, b: number): number {
  return ((((a - b + 0.5) % 1.0) + 1.0) % 1.0) - 0.5;
}

function gaussBump(phase: number, center: number, sigma: number): number {
  const d = wrapDelta(phase, center) / sigma;
  return Math.exp(-d * d);
}

/** Composes world-space axis-angle rotations (first pair inner, later outer). */
function composeRotations(
  pairs: ReadonlyArray<readonly [THREE.Vector3, number]>
): THREE.Quaternion {
  const q = new THREE.Quaternion();
  const dq = new THREE.Quaternion();
  for (const [axis, angle] of pairs) {
    if (Math.abs(angle) > 1e-8) {
      dq.setFromAxisAngle(axis, angle);
      q.premultiply(dq);
    }
  }
  return q;
}

function sampleClip(
  name: string,
  fps: number,
  numSteps: number,
  boneNames: readonly string[],
  rootBoneName: string,
  rootRestPos: THREE.Vector3,
  poseFn: (phase: number) => {
    rots: Record<string, THREE.Quaternion>;
    rootDelta: THREE.Vector3;
  }
): THREE.AnimationClip {
  const times = new Float32Array(numSteps + 1);
  for (let i = 0; i <= numSteps; i++) times[i] = i / fps;

  const rootPosVals = new Float32Array((numSteps + 1) * 3);
  const quatValsMap = new Map<string, Float32Array>();
  const prevQuatMap = new Map<string, THREE.Quaternion>();
  for (const bn of boneNames) {
    quatValsMap.set(bn, new Float32Array((numSteps + 1) * 4));
  }

  const identityQ = new THREE.Quaternion();

  for (let step = 0; step <= numSteps; step++) {
    // Exact periodicity: final keyframe uses exact phase 0.0.
    const phase = step === numSteps ? 0.0 : step / numSteps;
    const {rots, rootDelta} = poseFn(phase);

    rootPosVals[step * 3 + 0] = rootRestPos.x + rootDelta.x;
    rootPosVals[step * 3 + 1] = rootRestPos.y + rootDelta.y;
    rootPosVals[step * 3 + 2] = rootRestPos.z + rootDelta.z;

    for (const bn of boneNames) {
      const q = (rots[bn] ?? identityQ).clone().normalize();
      const prev = prevQuatMap.get(bn);
      if (prev && q.dot(prev) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prevQuatMap.set(bn, q.clone());
      const arr = quatValsMap.get(bn)!;
      arr[step * 4 + 0] = q.x;
      arr[step * 4 + 1] = q.y;
      arr[step * 4 + 2] = q.z;
      arr[step * 4 + 3] = q.w;
    }
  }

  const tracks: THREE.KeyframeTrack[] = [];
  if (rootBoneName && boneNames.includes(rootBoneName)) {
    tracks.push(
      new THREE.VectorKeyframeTrack(
        `${rootBoneName}.position`,
        times,
        rootPosVals
      )
    );
  }
  for (const bn of boneNames) {
    tracks.push(
      new THREE.QuaternionKeyframeTrack(
        `${bn}.quaternion`,
        times,
        quatValsMap.get(bn)!
      )
    );
  }
  return new THREE.AnimationClip(name, numSteps / fps, tracks);
}

/**
 * Generates seamless looping humanoid/chibi `Walk`, `Idle`, and `Wave`
 * `THREE.AnimationClip`s auto-adapted to rest A-pose/T-pose arm angles and
 * limb proportions.
 */
export function buildHumanoidAnimationClips(
  rigResult: RiggedMeshResult,
  options: ProceduralAnimationOptions = {}
): AnimationClipBundle {
  const walkScale = options.walkScale ?? 1.0;
  const armRelaxDeg = options.armRelaxDeg ?? 24.0;
  const fps = options.fps ?? 30;

  const {bones, boneMap, frame, proportions} = rigResult;
  const {charHeight, legLen, hipSpacing, restArmAnglesRad} = proportions;
  const {up, left, right, forward} = frame;

  const boneNames = bones.map((b) => b.name);
  const hipsRestPos =
    boneMap.get('hips')?.position.clone() ?? new THREE.Vector3();

  const targetHang = deg(armRelaxDeg);
  const armRelaxL = Math.max(
    0,
    Math.min((restArmAnglesRad.l ?? deg(35)) - targetHang, deg(52))
  );
  const armRelaxR = Math.max(
    0,
    Math.min((restArmAnglesRad.r ?? deg(35)) - targetHang, deg(52))
  );

  const legRatio = legLen / Math.max(charHeight, 1e-4);
  const strideMod = walkScale * Math.max(0.76, Math.min(1.15, legRatio / 0.28));

  const walkClip = sampleClip(
    'Walk',
    fps,
    36,
    boneNames,
    'hips',
    hipsRestPos,
    (phase) => {
      const tau = 2 * Math.PI * phase;
      const rots: Record<string, THREE.Quaternion> = {};

      const bounce = -Math.cos(2 * tau - 0.35) * (0.068 * legLen * strideMod);
      const baseDrop = -0.025 * legLen * strideMod;
      const latShift = Math.sin(tau) * (0.16 * hipSpacing * strideMod);
      const rootDelta = new THREE.Vector3()
        .addScaledVector(up, bounce + baseDrop)
        .addScaledVector(left, latShift);

      const hipYaw = -Math.cos(tau) * deg(7.0 * strideMod);
      const hipRoll = Math.sin(tau) * deg(4.2 * strideMod);
      const hipPitch = -deg(2.5) + Math.cos(2 * tau) * deg(1.5);
      rots.hips = composeRotations([
        [right, hipPitch],
        [forward, hipRoll],
        [up, hipYaw],
      ]);

      const torsoYaw = Math.cos(tau) * deg(8.5 * strideMod);
      const torsoRoll = -Math.sin(tau) * deg(3.5 * strideMod);
      const torsoLean = -deg(4.5 * strideMod);
      rots.spine = composeRotations([
        [right, torsoLean * 0.55],
        [forward, torsoRoll * 0.5],
        [up, torsoYaw * 0.45],
      ]);
      rots.chest = composeRotations([
        [right, torsoLean * 0.45],
        [forward, torsoRoll * 0.5],
        [up, torsoYaw * 0.55],
      ]);

      const headYaw = -torsoYaw * 0.35;
      const headBob =
        Math.cos(2 * tau - 0.85) * deg(3.8 * strideMod) + deg(2.5);
      const headTilt = Math.sin(tau - 0.25) * deg(3.2 * strideMod);
      rots.neck = composeRotations([
        [right, headBob * 0.35],
        [forward, headTilt * 0.3],
        [up, headYaw * 0.4],
      ]);
      rots.head = composeRotations([
        [right, headBob * 0.65],
        [forward, headTilt * 0.7],
        [up, headYaw * 0.6],
      ]);

      for (const [side, offset] of [
        ['l', 0.0],
        ['r', 0.5],
      ] as const) {
        const p = (phase + offset) % 1.0;
        const t = 2 * Math.PI * p;
        const hipSwing = deg(26.0 * strideMod) * Math.cos(t) + deg(2.5);
        const swingBell = gaussBump(p, 0.72, 0.16);
        const stanceBump = gaussBump(p, 0.1, 0.12);
        const kneeFlex = Math.max(
          0,
          deg(46.0 * strideMod) * swingBell + deg(10.0 * strideMod) * stanceBump
        );
        const footPitch =
          deg(10.0) * gaussBump(p, 0.02, 0.1) -
          deg(16.0) * gaussBump(p, 0.5, 0.12) +
          deg(8.0) * swingBell;
        const splay = (side === 'l' ? 1 : -1) * deg(2.5) * swingBell;
        rots[`upper_leg_${side}`] = composeRotations([
          [right, hipSwing],
          [forward, splay],
        ]);
        rots[`lower_leg_${side}`] = composeRotations([[right, -kneeFlex]]);
        rots[`foot_${side}`] = composeRotations([[right, footPitch]]);
      }

      for (const [side, legOffset] of [
        ['l', 0.0],
        ['r', 0.5],
      ] as const) {
        const tArm = 2 * Math.PI * ((phase + legOffset + 0.5) % 1.0);
        const relax = side === 'l' ? armRelaxL : armRelaxR;
        const relaxSign = side === 'l' ? -1 : 1;
        const armSwing = deg(26.0 * strideMod) * Math.cos(tArm);
        const shFollow = deg(4.0 * strideMod) * Math.cos(tArm);
        const elbowFlex =
          deg(16.0) +
          deg(14.0 * strideMod) * (0.5 + 0.5 * Math.cos(tArm - 0.3));
        const wristFollow = deg(6.0) * Math.sin(tArm);

        rots[`shoulder_${side}`] = composeRotations([
          [up, (side === 'l' ? -1 : 1) * shFollow],
        ]);
        rots[`upper_arm_${side}`] = composeRotations([
          [forward, relaxSign * relax],
          [right, armSwing],
        ]);
        rots[`lower_arm_${side}`] = composeRotations([[right, elbowFlex]]);
        rots[`hand_${side}`] = composeRotations([[right, wristFollow]]);
      }

      return {rots, rootDelta};
    }
  );

  const idleClip = sampleClip(
    'Idle',
    fps,
    60,
    boneNames,
    'hips',
    hipsRestPos,
    (phase) => {
      const tau = 2 * Math.PI * phase;
      const breath = Math.sin(tau);
      const sway = Math.sin(tau);
      const rots: Record<string, THREE.Quaternion> = {};
      const rootDelta = new THREE.Vector3()
        .addScaledVector(up, 0.012 * legLen * breath)
        .addScaledVector(left, 0.04 * hipSpacing * sway);

      rots.hips = composeRotations([[forward, deg(1.5) * sway]]);
      rots.spine = composeRotations([[right, deg(2.2) * breath]]);
      rots.chest = composeRotations([[right, deg(2.8) * breath]]);
      rots.neck = composeRotations([[up, deg(4.5) * Math.sin(tau - 0.4)]]);
      rots.head = composeRotations([
        [right, -deg(2.5) * breath],
        [forward, deg(4.0) * Math.sin(tau)],
        [up, deg(6.0) * Math.sin(tau - 0.4)],
      ]);
      for (const side of ['l', 'r'] as const) {
        const relax = side === 'l' ? armRelaxL : armRelaxR;
        const relaxSign = side === 'l' ? -1 : 1;
        rots[`upper_arm_${side}`] = composeRotations([
          [forward, relaxSign * (relax - deg(2.5) * breath)],
          [right, deg(3.0) * breath],
        ]);
        rots[`lower_arm_${side}`] = composeRotations([
          [right, deg(12.0 + 3.0 * breath)],
        ]);
      }
      return {rots, rootDelta};
    }
  );

  const waveClip = sampleClip(
    'Wave',
    fps,
    60,
    boneNames,
    'hips',
    hipsRestPos,
    (phase) => {
      const tau = 2 * Math.PI * phase;
      const env = Math.pow(Math.sin(Math.PI * phase), 1.4);
      const osc = Math.sin(3 * tau) * env;
      const rots: Record<string, THREE.Quaternion> = {};
      const rootDelta = new THREE.Vector3().addScaledVector(
        up,
        0.03 * legLen * env * (0.5 + 0.5 * Math.cos(2 * tau))
      );

      rots.hips = composeRotations([[forward, -deg(3.0) * env]]);
      rots.spine = composeRotations([[forward, deg(5.0) * env]]);
      rots.chest = composeRotations([
        [forward, deg(4.0) * env],
        [up, deg(6.0) * env],
      ]);
      rots.head = composeRotations([
        [forward, deg(7.0) * env],
        [right, deg(4.0) * env],
        [up, -deg(5.0) * env],
      ]);
      rots.upper_arm_l = composeRotations([
        [forward, -armRelaxL],
        [right, deg(5.0) * env],
      ]);
      rots.lower_arm_l = composeRotations([[right, deg(14.0)]]);
      const raiseAng =
        Math.max(0, deg(122.0) - (restArmAnglesRad.r ?? deg(35))) * env;
      rots.upper_arm_r = composeRotations([
        [forward, armRelaxR * (1 - env) - raiseAng + deg(12.0) * osc],
        [right, deg(18.0) * env],
      ]);
      rots.lower_arm_r = composeRotations([
        [right, deg(14.0) * (1 - env) + deg(24.0) * env],
        [forward, deg(22.0) * osc],
      ]);
      rots.hand_r = composeRotations([[forward, deg(15.0) * osc]]);
      return {rots, rootDelta};
    }
  );

  return {
    clips: [walkClip, idleClip, waveClip],
    clipMap: {Walk: walkClip, Idle: idleClip, Wave: waveClip},
    defaultClipName: 'Walk',
    info: {
      fps,
      topology: 'humanoid',
      clips: {Walk: 36, Idle: 60, Wave: 60},
      restArmAnglesDeg: {
        l: +THREE.MathUtils.radToDeg(restArmAnglesRad.l ?? 0).toFixed(2),
        r: +THREE.MathUtils.radToDeg(restArmAnglesRad.r ?? 0).toFixed(2),
      },
      armRelaxAppliedDeg: {
        l: +THREE.MathUtils.radToDeg(armRelaxL).toFixed(2),
        r: +THREE.MathUtils.radToDeg(armRelaxR).toFixed(2),
      },
      legLen: +legLen.toFixed(5),
      strideMod: +strideMod.toFixed(4),
    },
  };
}

function measureWingRestElevation(
  wingBoneNames: readonly string[],
  segMap: Map<string, BoneSegment>,
  frame: CharacterFrame,
  side: 'l' | 'r'
): number {
  if (wingBoneNames.length === 0) return 0;
  const firstSeg = segMap.get(wingBoneNames[0]);
  const lastSeg = segMap.get(wingBoneNames[wingBoneNames.length - 1]);
  if (!firstSeg || !lastSeg) return 0;
  const v = new THREE.Vector3().subVectors(lastSeg.tail, firstSeg.head);
  const lat = v.dot(frame.left) * (side === 'l' ? 1 : -1);
  const elev = v.dot(frame.up);
  return Math.atan2(elev, Math.max(lat, 1e-4));
}

function measureLegHeight(
  legNames: readonly string[],
  segMap: Map<string, BoneSegment>,
  frame: CharacterFrame
): number | null {
  if (legNames.length === 0) return null;
  const first = segMap.get(legNames[0]);
  const last = segMap.get(legNames[legNames.length - 1]);
  if (!first || !last) return null;
  return Math.max(
    Math.abs(first.head.dot(frame.up) - last.tail.dot(frame.up)),
    0.02
  );
}

/**
 * Generates seamless looping creature animations (`Fly`, `Walk`, `Idle` for
 * winged creatures, or `Walk`, `Idle` for wingless quadrupeds).
 */
export function buildCreatureAnimationClips(
  rigResult: RiggedMeshResult,
  options: ProceduralAnimationOptions = {}
): AnimationClipBundle {
  const fps = options.fps ?? 30;
  const flyScale = options.flyScale ?? 1.0;
  const walkScale = options.walkScale ?? 1.0;

  const {bones, rootBone, boneSegments, frame, proportions, chains} = rigResult;
  const {up, left, right, forward} = frame;
  const charExtent = proportions.charExtent || proportions.charHeight || 0.42;

  const boneNames = bones.map((b) => b.name);
  const segMap = new Map(boneSegments.map((s) => [s.name, s]));
  const rootName = rootBone?.name ?? boneNames[0];
  const rootRestPos = rootBone?.position.clone() ?? new THREE.Vector3();

  const trunk = chains.trunk ?? [];
  const neck = chains.neck ?? [];
  const head = chains.head ?? [];
  const tail = chains.tail ?? [];
  const wingL = chains.wing_l ?? [];
  const wingR = chains.wing_r ?? [];
  const frontLegL = chains.front_leg_l ?? [];
  const frontLegR = chains.front_leg_r ?? [];
  const backLegL = chains.back_leg_l ?? [];
  const backLegR = chains.back_leg_r ?? [];

  const hasWings = wingL.length > 0 || wingR.length > 0;
  const isQuadruped =
    (frontLegL.length > 0 || frontLegR.length > 0) &&
    (backLegL.length > 0 || backLegR.length > 0);

  const wingElevL = measureWingRestElevation(wingL, segMap, frame, 'l');
  const wingElevR = measureWingRestElevation(wingR, segMap, frame, 'r');
  const wingBiasL = THREE.MathUtils.clamp(
    deg(8) - wingElevL,
    deg(-28),
    deg(18)
  );
  const wingBiasR = THREE.MathUtils.clamp(
    deg(8) - wingElevR,
    deg(-28),
    deg(18)
  );

  const legHeights = [
    measureLegHeight(frontLegL, segMap, frame),
    measureLegHeight(frontLegR, segMap, frame),
    measureLegHeight(backLegL, segMap, frame),
    measureLegHeight(backLegR, segMap, frame),
  ].filter((v): v is number => v !== null);
  const avgLegH =
    legHeights.length > 0
      ? legHeights.reduce((a, b) => a + b, 0) / legHeights.length
      : 0.25 * charExtent;
  const legStrideScale =
    walkScale *
    THREE.MathUtils.clamp(avgLegH / (0.28 * charExtent), 0.72, 1.12);

  const applyLegWalk = (
    rots: Record<string, THREE.Quaternion>,
    legBones: readonly string[],
    phaseOffset: number,
    phase: number,
    isFront: boolean
  ): void => {
    if (legBones.length === 0) return;
    const p = (phase + phaseOffset) % 1.0;
    const t = 2 * Math.PI * p;
    const swingBell = gaussBump(p, 0.72, 0.16);
    const stanceBump = gaussBump(p, 0.12, 0.12);

    const hipSwing =
      deg((isFront ? 20.0 : 22.0) * legStrideScale) * Math.cos(t) +
      deg(isFront ? 2.0 : 1.0);
    rots[legBones[0]] = composeRotations([[right, hipSwing]]);

    if (legBones.length >= 2) {
      const bend = Math.max(
        0,
        deg(32.0 * legStrideScale) * swingBell + deg(6.0) * stanceBump
      );
      rots[legBones[1]] = composeRotations([[right, -bend]]);
    }
    if (legBones.length >= 3) {
      const pawPitch =
        deg(8.0) * gaussBump(p, 0.02, 0.1) -
        deg(14.0) * gaussBump(p, 0.5, 0.12) +
        deg(10.0) * swingBell;
      rots[legBones[2]] = composeRotations([[right, pawPitch]]);
    }
    if (legBones.length >= 4) {
      rots[legBones[3]] = composeRotations([[right, deg(6.0) * swingBell]]);
    }
  };

  const flyClip = hasWings
    ? sampleClip('Fly', fps, 40, boneNames, rootName, rootRestPos, (phase) => {
        const tau = 2 * Math.PI * phase;
        const rots: Record<string, THREE.Quaternion> = {};

        const hoverY =
          Math.sin(tau - 0.75) * (0.048 * charExtent * flyScale) +
          0.055 * charExtent;
        const hoverFwd = Math.cos(tau - 0.3) * (0.012 * charExtent * flyScale);
        const rootDelta = new THREE.Vector3()
          .addScaledVector(up, hoverY)
          .addScaledVector(forward, hoverFwd);

        const bodyPitch =
          deg(7.5 * flyScale) + Math.sin(tau - 0.35) * deg(3.8 * flyScale);
        if (trunk.length > 0) {
          rots[trunk[0]] = composeRotations([[right, bodyPitch]]);
          for (let i = 1; i < trunk.length; i++) {
            const frac = i / trunk.length;
            const spineFlex = Math.sin(tau - 0.5 * frac) * deg(3.0 * flyScale);
            rots[trunk[i]] = composeRotations([[right, spineFlex]]);
          }
        }

        for (const [side, wBones, restBias] of [
          ['l', wingL, wingBiasL],
          ['r', wingR, wingBiasR],
        ] as const) {
          if (wBones.length === 0) continue;
          const upSign = side === 'l' ? 1 : -1;
          for (let i = 0; i < wBones.length; i++) {
            const lag = i * 0.13;
            const tW = tau - 2 * Math.PI * lag;
            if (i === 0) {
              const flap =
                Math.cos(tW) * deg(30.0 * flyScale) + restBias * 0.55;
              const feather = -Math.sin(tW) * deg(11.0 * flyScale);
              const sweep = -Math.cos(tW) * deg(8.0 * flyScale) * upSign;
              rots[wBones[i]] = composeRotations([
                [forward, upSign * flap],
                [right, feather],
                [up, sweep],
              ]);
            } else if (i === 1) {
              const elbowFlap = Math.cos(tW) * deg(22.0 * flyScale) - deg(4.0);
              const sweep = Math.sin(tW) * deg(9.0 * flyScale) * upSign;
              rots[wBones[i]] = composeRotations([
                [forward, upSign * elbowFlap],
                [up, sweep],
              ]);
            } else {
              const tipFlap = Math.cos(tW) * deg(20.0 * flyScale);
              rots[wBones[i]] = composeRotations([[forward, upSign * tipFlap]]);
            }
          }
        }

        const nNeck = Math.max(neck.length, 1);
        for (let i = 0; i < neck.length; i++) {
          const lag = 0.1 + 0.08 * i;
          const pitch =
            (-bodyPitch * 0.55) / nNeck +
            Math.sin(tau - 2 * Math.PI * lag) * deg(4.2 * flyScale);
          rots[neck[i]] = composeRotations([[right, pitch]]);
        }
        for (let i = 0; i < head.length; i++) {
          const headPitch =
            -deg(3.0) - Math.sin(tau - 1.1) * deg(4.5 * flyScale);
          rots[head[i]] = composeRotations([[right, headPitch]]);
        }

        for (let i = 0; i < tail.length; i++) {
          const tTail = tau - i * 0.65;
          const ampV = deg((6.5 + 3.8 * i) * flyScale);
          const ampH = deg((3.5 + 2.2 * i) * flyScale);
          rots[tail[i]] = composeRotations([
            [right, -Math.sin(tTail) * ampV],
            [up, Math.cos(tTail - 0.5) * ampH],
          ]);
        }

        for (const [legBones, isFront] of [
          [frontLegL, true],
          [frontLegR, true],
          [backLegL, false],
          [backLegR, false],
        ] as const) {
          if (legBones.length === 0) continue;
          const bob = Math.sin(tau - 1.0) * deg(5.5 * flyScale);
          rots[legBones[0]] = composeRotations([
            [right, deg(isFront ? -14 : -22) + bob],
          ]);
          if (legBones.length >= 2) {
            rots[legBones[1]] = composeRotations([
              [right, deg(isFront ? -24 : -26) - bob * 0.6],
            ]);
          }
          if (legBones.length >= 3) {
            rots[legBones[2]] = composeRotations([[right, deg(-12)]]);
          }
        }

        return {rots, rootDelta};
      })
    : null;

  const walkClip = sampleClip(
    'Walk',
    fps,
    40,
    boneNames,
    rootName,
    rootRestPos,
    (phase) => {
      const tau = 2 * Math.PI * phase;
      const rots: Record<string, THREE.Quaternion> = {};

      const bounce = -Math.cos(2 * tau - 0.3) * (0.032 * avgLegH * walkScale);
      const latShift = Math.sin(tau) * (0.015 * charExtent * walkScale);
      const rootDelta = new THREE.Vector3()
        .addScaledVector(up, bounce)
        .addScaledVector(left, latShift);

      if (trunk.length > 0) {
        const rootYaw = -Math.cos(tau) * deg(4.5 * walkScale);
        const rootRoll = Math.sin(tau) * deg(3.0 * walkScale);
        rots[trunk[0]] = composeRotations([
          [up, rootYaw],
          [forward, rootRoll],
        ]);
        for (let i = 1; i < trunk.length; i++) {
          const counterYaw =
            Math.cos(tau) *
            deg((6.5 / Math.max(trunk.length - 1, 1)) * walkScale);
          const counterRoll =
            -Math.sin(tau) *
            deg((2.5 / Math.max(trunk.length - 1, 1)) * walkScale);
          rots[trunk[i]] = composeRotations([
            [up, counterYaw],
            [forward, counterRoll],
          ]);
        }
      }

      if (isQuadruped) {
        applyLegWalk(rots, frontLegL, 0.0, phase, true);
        applyLegWalk(rots, backLegR, 0.1, phase, false);
        applyLegWalk(rots, frontLegR, 0.5, phase, true);
        applyLegWalk(rots, backLegL, 0.6, phase, false);
      } else {
        const activeL = backLegL.length > 0 ? backLegL : frontLegL;
        const activeR = backLegR.length > 0 ? backLegR : frontLegR;
        applyLegWalk(rots, activeL, 0.0, phase, false);
        applyLegWalk(rots, activeR, 0.5, phase, false);
      }

      for (const [side, wBones] of [
        ['l', wingL],
        ['r', wingR],
      ] as const) {
        if (wBones.length === 0) continue;
        const upSign = side === 'l' ? 1 : -1;
        const walkBob = Math.sin(2 * tau - 0.5) * deg(5.5 * walkScale);
        const sway = Math.sin(tau) * deg(3.5 * walkScale);
        rots[wBones[0]] = composeRotations([
          [forward, upSign * (deg(4.0) + walkBob)],
          [up, -upSign * deg(6.0) + sway],
        ]);
        for (let i = 1; i < wBones.length; i++) {
          const lagBob =
            Math.sin(2 * tau - 0.5 - i * 0.45) * deg(5.0 * walkScale);
          rots[wBones[i]] = composeRotations([[forward, upSign * lagBob]]);
        }
      }

      for (let i = 0; i < neck.length; i++) {
        const bob = Math.cos(2 * tau - 0.6 - i * 0.25) * deg(3.2 * walkScale);
        const yaw = -Math.cos(tau) * deg(2.5 * walkScale);
        rots[neck[i]] = composeRotations([
          [right, bob],
          [up, yaw],
        ]);
      }
      for (let i = 0; i < head.length; i++) {
        const headBob = -Math.cos(2 * tau - 1.0) * deg(3.8 * walkScale);
        rots[head[i]] = composeRotations([[right, headBob]]);
      }

      for (let i = 0; i < tail.length; i++) {
        const tTail = tau - i * 0.55;
        const ampH = deg((7.0 + 3.5 * i) * walkScale);
        const ampV = deg((2.0 + 1.2 * i) * walkScale);
        rots[tail[i]] = composeRotations([
          [up, Math.sin(tTail) * ampH],
          [right, -Math.cos(2 * tau - i * 0.4) * ampV],
        ]);
      }

      return {rots, rootDelta};
    }
  );

  const idleClip = sampleClip(
    'Idle',
    fps,
    60,
    boneNames,
    rootName,
    rootRestPos,
    (phase) => {
      const tau = 2 * Math.PI * phase;
      const breath = Math.sin(tau);
      const lookEnv = gaussBump(phase, 0.38, 0.2);
      const rots: Record<string, THREE.Quaternion> = {};
      const rootDelta = new THREE.Vector3().addScaledVector(
        up,
        0.008 * charExtent * breath
      );

      if (trunk.length > 0) {
        rots[trunk[0]] = composeRotations([[right, deg(1.5) * breath]]);
        for (let i = 1; i < trunk.length; i++) {
          rots[trunk[i]] = composeRotations([
            [right, deg(2.2) * breath + deg(2.0) * lookEnv],
          ]);
        }
      }
      for (let i = 0; i < neck.length; i++) {
        const pitch = deg(3.5) * lookEnv - deg(1.8) * breath;
        const yaw = Math.sin(tau - 0.3) * deg(6.5 / Math.max(neck.length, 1));
        rots[neck[i]] = composeRotations([
          [right, pitch],
          [up, yaw],
        ]);
      }
      for (let i = 0; i < head.length; i++) {
        rots[head[i]] = composeRotations([
          [right, deg(7.5) * lookEnv - deg(2.0) * breath],
          [up, Math.sin(tau - 0.5) * deg(9.0)],
          [forward, Math.sin(tau) * deg(3.5)],
        ]);
      }
      for (const [side, wBones] of [
        ['l', wingL],
        ['r', wingR],
      ] as const) {
        if (wBones.length === 0) continue;
        const upSign = side === 'l' ? 1 : -1;
        rots[wBones[0]] = composeRotations([
          [forward, upSign * (deg(4.5) * breath + deg(5.0) * lookEnv)],
        ]);
        for (let i = 1; i < wBones.length; i++) {
          rots[wBones[i]] = composeRotations([
            [forward, upSign * deg(3.5) * Math.sin(tau - i * 0.4)],
          ]);
        }
      }
      for (let i = 0; i < tail.length; i++) {
        const tTail = tau - i * 0.6;
        rots[tail[i]] = composeRotations([
          [up, Math.sin(tTail) * deg(6.5 + 3.2 * i)],
          [right, -Math.cos(tTail) * deg(2.2 + 1.0 * i)],
        ]);
      }
      return {rots, rootDelta};
    }
  );

  const clips: THREE.AnimationClip[] = flyClip
    ? [flyClip, walkClip, idleClip]
    : [walkClip, idleClip];
  const clipMap: Record<string, THREE.AnimationClip> = {};
  for (const clip of clips) clipMap[clip.name] = clip;

  return {
    clips,
    clipMap,
    defaultClipName: flyClip ? 'Fly' : 'Walk',
    info: {
      fps,
      topology: hasWings
        ? isQuadruped
          ? 'winged_quadruped'
          : 'winged_biped'
        : isQuadruped
          ? 'quadruped'
          : 'creature',
      chainCounts: {
        trunk: trunk.length,
        neck: neck.length,
        head: head.length,
        tail: tail.length,
        wing_l: wingL.length,
        wing_r: wingR.length,
        front_leg_l: frontLegL.length,
        front_leg_r: frontLegR.length,
        back_leg_l: backLegL.length,
        back_leg_r: backLegR.length,
      },
      avgLegHeight: +avgLegH.toFixed(5),
    },
  };
}

/**
 * Generates topology-matched procedural `THREE.AnimationClip`s for any
 * {@link RiggedMeshResult} (`Walk`/`Idle`/`Wave` for humanoids; `Fly`/`Walk`/`Idle`
 * for winged/quadruped creatures).
 */
export function buildProceduralAnimationClips(
  rigResult: RiggedMeshResult,
  options: ProceduralAnimationOptions = {}
): AnimationClipBundle {
  return rigResult.topologyMode === 'humanoid'
    ? buildHumanoidAnimationClips(rigResult, options)
    : buildCreatureAnimationClips(rigResult, options);
}

/**
 * Creates a live color-coded 3D X-Ray skeleton overlay synchronized to
 * `rigResult.skeleton`. Call `overlay.update()` each frame after
 * `mixer.update(dt)`.
 *
 * Colors: green = trunk/neck/head, magenta = tail, cyan = anatomical left,
 * orange = anatomical right, yellow = joints.
 */
export function createXRaySkeletonOverlay(
  rigResult: RiggedMeshResult
): XRaySkeletonOverlay {
  const {boneMap, boneSegments, proportions} = rigResult;
  const h = proportions.charExtent || proportions.charHeight || 0.42;
  const rJoint = h * 0.015;
  const rBone = h * 0.007;

  const matMid = new THREE.MeshBasicMaterial({
    color: 0x22ff66,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const matTail = new THREE.MeshBasicMaterial({
    color: 0xe879f9,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const matLeft = new THREE.MeshBasicMaterial({
    color: 0x18c8ff,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const matRight = new THREE.MeshBasicMaterial({
    color: 0xff7718,
    depthTest: false,
    transparent: true,
    opacity: 0.95,
  });
  const matJoint = new THREE.MeshBasicMaterial({
    color: 0xfff038,
    depthTest: false,
    transparent: true,
    opacity: 1.0,
  });

  const sphereGeo = new THREE.SphereGeometry(rJoint, 12, 8);
  const cylGeo = new THREE.CylinderGeometry(rBone, rBone, 1.0, 8);

  const group = new THREE.Group();
  group.name = 'XRaySkeletonOverlay';
  group.renderOrder = 999;

  interface OverlayItem {
    bone: THREE.Bone;
    jointMesh: THREE.Mesh;
    tubes: Array<{localTail: THREE.Vector3; boneMesh: THREE.Mesh}>;
  }

  const items: OverlayItem[] = [];
  for (const seg of boneSegments) {
    const bone = boneMap.get(seg.name);
    if (!bone) continue;
    const ch = String(seg.chain ?? '');
    const mat =
      seg.name.endsWith('_l') || ch.endsWith('_l')
        ? matLeft
        : seg.name.endsWith('_r') || ch.endsWith('_r')
          ? matRight
          : ch === 'tail'
            ? matTail
            : matMid;

    const jointMesh = new THREE.Mesh(sphereGeo, matJoint);
    jointMesh.renderOrder = 1000;
    group.add(jointMesh);

    const segList =
      seg.segments && seg.segments.length > 0
        ? seg.segments
        : ([[seg.head, seg.tail]] as Array<[THREE.Vector3, THREE.Vector3]>);
    const tubes: Array<{localTail: THREE.Vector3; boneMesh: THREE.Mesh}> = [];
    for (const [sHead, sTail] of segList) {
      const localTail = sTail.clone().sub(sHead);
      const boneMesh = new THREE.Mesh(cylGeo, mat);
      boneMesh.renderOrder = 999;
      group.add(boneMesh);
      tubes.push({localTail, boneMesh});
    }
    items.push({bone, jointMesh, tubes});
  }

  const invGroupWorld = new THREE.Matrix4();
  const boneToGroup = new THREE.Matrix4();
  const pHead = new THREE.Vector3();
  const pTail = new THREE.Vector3();
  const vec = new THREE.Vector3();
  const upY = new THREE.Vector3(0, 1, 0);

  const update = (): void => {
    group.updateWorldMatrix(true, false);
    invGroupWorld.copy(group.matrixWorld).invert();
    for (const item of items) {
      item.bone.updateWorldMatrix(true, false);
      boneToGroup.multiplyMatrices(invGroupWorld, item.bone.matrixWorld);
      pHead.set(0, 0, 0).applyMatrix4(boneToGroup);
      item.jointMesh.position.copy(pHead);
      for (const t of item.tubes) {
        pTail.copy(t.localTail).applyMatrix4(boneToGroup);
        vec.subVectors(pTail, pHead);
        const len = Math.max(vec.length(), 1e-4);
        t.boneMesh.position.copy(pHead).addScaledVector(vec, 0.5);
        t.boneMesh.scale.set(1, len, 1);
        t.boneMesh.quaternion.setFromUnitVectors(upY, vec.divideScalar(len));
      }
    }
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    sphereGeo.dispose();
    cylGeo.dispose();
    matMid.dispose();
    matTail.dispose();
    matLeft.dispose();
    matRight.dispose();
    matJoint.dispose();
  };

  update();
  return {group, update, dispose};
}
