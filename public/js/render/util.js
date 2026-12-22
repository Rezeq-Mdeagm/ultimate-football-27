import * as THREE from 'three';
// Merge many boxes into one geometry. A box is {c: centre, s: size, tag} or a beam {a, b, w}.
export function mergeBoxes(list) {
  const P = [], N = [], T = [], U = [], I = [], m = new THREE.Matrix4(), v = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
  for (const b of list) {
    let c, s; q.identity(); if (b.a) { const A = new THREE.Vector3(...b.a), B = new THREE.Vector3(...b.b), d = B.clone().sub(A), l = d.length(); c = A.add(B).multiplyScalar(.5); s = [l, b.w, b.w]; q.setFromUnitVectors(X, d.normalize()); } else { c = new THREE.Vector3(...b.c); s = b.s; }
    const g = new THREE.BoxGeometry(...s), base = P.length / 3; m.compose(c, q, v.set(1, 1, 1)); for (let i = 0; i < 24; i++) { v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(m); n.fromBufferAttribute(g.attributes.normal, i).applyQuaternion(q); P.push(v.x, v.y, v.z); N.push(n.x, n.y, n.z); U.push(g.attributes.uv.getX(i), g.attributes.uv.getY(i)); T.push(b.tag || 0); } for (const i of g.index.array) I.push(base + i); g.dispose();
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('tag', new THREE.Float32BufferAttribute(T, 1)); g.setIndex(I); return g;
}
export const QUALITY = {
  low:    { name: 'Low', pitch: 2048, atlas: 256, crowd: 1.7, shadow: 1024, dpr: 1, aa: false, rain: 1200, blobs: true },
  medium: { name: 'Medium', pitch: 4096, atlas: 512, crowd: .95, shadow: 2048, dpr: 1.35, aa: true, rain: 2600, blobs: true },
  high:   { name: 'High', pitch: 4096, atlas: 1024, crowd: .62, shadow: 4096, dpr: 2, aa: true, rain: 4500, blobs: true },
};
