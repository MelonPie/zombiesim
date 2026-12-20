// Retarget an animation clip from one skinned glTF rig onto another that has the
// same bone NAMES but different bone axes and a different rest pose.
//
// Meshy's "mixamo" skeleton carries Mixamo's bone names, but its joints are
// rolled differently (a thigh is off by 180 degrees) and it is bound in an
// A-pose where Mixamo binds in a T-pose. Copying the rotation channels across,
// which is what import-characters.mjs does between two real Mixamo rigs, would
// twist every limb. So the motion is carried over in WORLD space instead: how
// far has the source bone turned away from its own bind pose, applied to the
// target bone's bind pose.
//
// Limbs are first swung onto the source's bind direction (ALIGN), which is what
// absorbs A-pose vs T-pose. Feet, hips, spine and head are not: both rigs are
// bound standing upright with flat feet, so their joint directions differ only
// by where each rigger put the joint, and "aligning" those would tip the foot.

import { Quaternion, Vector3, Matrix4 } from 'three';

const FPS = 30;
const ALIGN = /(Arm|ForeArm|UpLeg|Leg)$/;
const FOLLOW = { LeftHand: 'LeftForeArm', RightHand: 'RightForeArm' };

export const boneKey = (name) => name.replace(/^mixamorig\d*:?/, '');

function readRig(doc) {
  const skin = doc.getRoot().listSkins()[0];
  const joints = skin.listJoints();
  const ibm = skin.getInverseBindMatrices();
  const rig = { bones: new Map(), order: [] };
  const jointSet = new Set(joints);
  joints.forEach((node, i) => {
    const bind = new Matrix4().fromArray(ibm.getElement(i, [])).invert();
    const pos = new Vector3(), rot = new Quaternion(), scl = new Vector3();
    bind.decompose(pos, rot, scl);
    const parent = node.getParentNode();
    rig.bones.set(boneKey(node.getName()), {
      node, pos, rot,
      parent: jointSet.has(parent) ? boneKey(parent.getName()) : null,
    });
  });
  // parents before children
  const visit = (key) => {
    if (rig.order.includes(key)) return;
    const b = rig.bones.get(key);
    if (b.parent) visit(b.parent);
    rig.order.push(key);
  };
  for (const key of rig.bones.keys()) visit(key);
  return rig;
}

// Direction from a joint to its main child, in bind-pose world space.
const MAIN_CHILD = {
  LeftArm: 'LeftForeArm', LeftForeArm: 'LeftHand', RightArm: 'RightForeArm', RightForeArm: 'RightHand',
  LeftUpLeg: 'LeftLeg', LeftLeg: 'LeftFoot', RightUpLeg: 'RightLeg', RightLeg: 'RightFoot',
};
function bindDir(rig, key) {
  const a = rig.bones.get(key), b = rig.bones.get(MAIN_CHILD[key]);
  return a && b ? b.pos.clone().sub(a.pos).normalize() : null;
}

function sampler(channel) {
  const s = channel.getSampler();
  const times = s.getInput().getArray(), out = s.getOutput(), size = out.getElementSize();
  const cubic = s.getInterpolation() === 'CUBICSPLINE', step = s.getInterpolation() === 'STEP';
  const at = (i) => out.getElement(cubic ? i * 3 + 1 : i, []);
  return (t) => {
    let i = 0;
    while (i < times.length - 1 && times[i + 1] <= t) i++;
    const a = at(i);
    if (i >= times.length - 1 || step || t <= times[0]) return a;
    const f = (t - times[i]) / (times[i + 1] - times[i]), b = at(i + 1);
    if (size === 4) return new Quaternion(...a).slerp(new Quaternion(...b), f).toArray();
    return a.map((v, k) => v + (b[k] - v) * f);
  };
}

// Adds clip `clipName` of `srcDoc` to `dstDoc` as `outName`. Returns its length in seconds.
export function retargetClip(dstDoc, srcDoc, clipName, outName) {
  const src = readRig(srcDoc), dst = readRig(dstDoc);
  const anim = srcDoc.getRoot().listAnimations().find((a) => a.getName() === clipName);
  if (!anim) throw new Error(`no clip ${clipName}`);

  const tracks = new Map();
  let end = 0;
  for (const ch of anim.listChannels()) {
    const key = ch.getTargetNode() && boneKey(ch.getTargetNode().getName());
    if (!src.bones.has(key)) continue;
    const t = tracks.get(key) || {};
    t[ch.getTargetPath()] = sampler(ch);
    tracks.set(key, t);
    const times = ch.getSampler().getInput().getArray();
    end = Math.max(end, times[times.length - 1]);
  }

  const align = new Map();
  for (const key of dst.order) {
    if (!src.bones.has(key) || !ALIGN.test(key)) continue;
    const from = bindDir(dst, key), to = bindDir(src, key);
    if (from && to) align.set(key, new Quaternion().setFromUnitVectors(from, to));
  }
  for (const [hand, arm] of Object.entries(FOLLOW)) if (align.has(arm)) align.set(hand, align.get(arm));

  const frames = Math.max(2, Math.round(end * FPS) + 1);
  const times = new Float32Array(frames);
  const rotations = new Map(dst.order.filter((k) => src.bones.has(k)).map((k) => [k, new Float32Array(frames * 4)]));
  const hips = new Float32Array(frames * 3);
  const srcHip = src.bones.get('Hips'), dstHip = dst.bones.get('Hips');
  const scale = dstHip.pos.y / srcHip.pos.y;
  const hipRest = new Vector3(...srcHip.node.getTranslation());

  const q = new Quaternion();
  for (let f = 0; f < frames; f++) {
    const t = Math.min(end, f / FPS);
    times[f] = t;
    const srcWorld = new Map();
    for (const key of src.order) {
      const b = src.bones.get(key), tr = tracks.get(key);
      const local = new Quaternion(...(tr?.rotation ? tr.rotation(t) : b.node.getRotation()));
      srcWorld.set(key, b.parent ? srcWorld.get(b.parent).clone().multiply(local) : local);
    }
    const dstWorld = new Map();
    for (const key of dst.order) {
      const b = dst.bones.get(key);
      const parentWorld = b.parent ? dstWorld.get(b.parent) : new Quaternion();
      if (!src.bones.has(key)) { // a bone only the target has: hold its rest pose
        dstWorld.set(key, parentWorld.clone().multiply(new Quaternion(...b.node.getRotation())));
        continue;
      }
      const world = srcWorld.get(key).clone().multiply(src.bones.get(key).rot.clone().invert());
      if (align.has(key)) world.multiply(align.get(key));
      world.multiply(b.rot);
      dstWorld.set(key, world);
      q.copy(parentWorld).invert().multiply(world).normalize();
      const out = rotations.get(key);
      // keep neighbouring keys in the same hemisphere or linear playback spins
      if (f && q.x * out[f * 4 - 4] + q.y * out[f * 4 - 3] + q.z * out[f * 4 - 2] + q.w * out[f * 4 - 1] < 0) {
        q.set(-q.x, -q.y, -q.z, -q.w);
      }
      q.toArray(out, f * 4);
    }
    const p = tracks.get('Hips')?.translation?.(t) || hipRest.toArray();
    hips[f * 3] = dstHip.pos.x + (p[0] - srcHip.pos.x) * scale;
    hips[f * 3 + 1] = p[1] * scale;
    hips[f * 3 + 2] = dstHip.pos.z + (p[2] - srcHip.pos.z) * scale;
  }

  const buffer = dstDoc.getRoot().listBuffers()[0];
  const input = dstDoc.createAccessor().setType('SCALAR').setArray(times).setBuffer(buffer);
  const clip = dstDoc.createAnimation(outName);
  const add = (node, path, type, array) => {
    const s = dstDoc.createAnimationSampler().setInterpolation('LINEAR').setInput(input)
      .setOutput(dstDoc.createAccessor().setType(type).setArray(array).setBuffer(buffer));
    clip.addSampler(s).addChannel(dstDoc.createAnimationChannel().setSampler(s).setTargetNode(node).setTargetPath(path));
  };
  for (const [key, array] of rotations) add(dst.bones.get(key).node, 'rotation', 'VEC4', array);
  add(dstHip.node, 'translation', 'VEC3', hips);
  return end;
}
