// Draws a ship cut open, for ship3d.ts. The graphics card leaves out what is behind the
// section, and hatches the cut faces as Autodesk Fusion does.
import {
  type Box3, BufferAttribute, BufferGeometry, DoubleSide, FrontSide, LineBasicMaterial, LineSegments, type Material, Plane,
  type Side, Vector3,
} from 'three'
import type { Cut } from './edit.ts'

/** Metres. Many models stick out of their cells by a few millimetres. Without this they
 *  would all be cut open when the section runs along them. */
const SLACK = 0.02
/** How far around a block its cut face goes. Less than SLACK, or blocks that end at the section would get one. */
const AROUND = SLACK / 2

/** Looking into a cut block shows its inside. That is painted as if it were the cut face:
 *  for closed shapes, both cover the same part of the screen. Many models are open, so it
 *  also has to be seen through the section, where the block is. */
const INSIDE = /* glsl */ `
#if NUM_CLIPPING_PLANES > 0
  gl_FragDepth = gl_FragCoord.z;
  if (!gl_FrontFacing) {
    vec4 cut = clippingPlanes[0];
    // How far along the line of sight the section is.
    float far = cut.w / dot(cut.xyz, vClipPosition);
    vec3 at = mix(vEye, vSpot, far);
    if (cut.w >= 0.0 || any(lessThan(at, blockFrom)) || any(greaterThan(at, blockTo))) discard;
    // It is as near as the section. The inside itself touches the next block.
    vec4 face = projectionMatrix * vec4(-far * vClipPosition, 1.0);
    gl_FragDepth = face.z / face.w * 0.5 + 0.5;
    // The section runs along two axes of the ship, so this gives lines at 45 degrees.
    float across = dot(cameraPosition - far * vClipPosition * mat3(viewMatrix), vec3(1.0)) * 2.5;
    float wide = fwidth(across);
    float line = 1.0 - smoothstep(0.1 - wide, 0.1 + wide, abs(fract(across) - 0.5));
    // From far away the lines would flicker.
    line = mix(line, 0.2, smoothstep(0.3, 0.8, wide));
    // The edges of the block, as wide as a pixel or two. Blocks that touch would melt into one
    // without them. Along the third axis of the block, all of the face is the same.
    vec3 pixel = fwidth(at), size = blockTo - blockFrom;
    vec3 flat3 = step(pixel, vec3(0.05 * max(pixel.x, max(pixel.y, pixel.z)))) * 1e6;
    vec3 inner = (min(at - blockFrom, blockTo - at) - AROUND) / max(pixel, vec3(1e-6)) + flat3;
    vec3 seen = size / max(pixel, vec3(1e-6)) + flat3;
    float edge = 1.0 - smoothstep(0.6, 1.6, min(inner.x, min(inner.y, inner.z)));
    line = max(line * 0.6, edge * smoothstep(3.0, 12.0, min(seen.x, min(seen.y, seen.z))));
    gl_FragColor = vec4(mix(vec3(0.62, 0.36, 0.15), vec3(0.06, 0.03, 0.01), line), 1.0);
  }
#endif
`
/** The eye and the point that is drawn, as seen from the block. */
const SPOTS = /* glsl */ `
#ifdef USE_INSTANCING
  vEye = (cameraPosition - instanceMatrix[3].xyz) * mat3(instanceMatrix);
#endif
  vSpot = position;
`
type Six = readonly number[]
const hatch = ([x0, y0, z0, x1, y1, z1]: Six): Material['onBeforeCompile'] => (shader) => {
  shader.uniforms.blockFrom = { value: new Vector3(x0, y0, z0).subScalar(AROUND) }
  shader.uniforms.blockTo = { value: new Vector3(x1, y1, z1).addScalar(AROUND) }
  const both = 'varying vec3 vEye;\nvarying vec3 vSpot;\n'
  shader.vertexShader = both + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>\n${SPOTS}`)
  shader.fragmentShader = `${both}uniform mat4 projectionMatrix;\nuniform vec3 blockFrom;\nuniform vec3 blockTo;\n`
    + shader.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>\n${INSIDE.replace('AROUND', String(AROUND))}`)
}

export class Cutaway {
  /** Shows where the section is. */
  readonly rim = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: '#ffb300' }))
  private plane = new Plane()
  private on = false
  /** All materials of the ship, and which of their sides are drawn without a section. */
  private sides = new Map<Material, Side>()

  constructor() { this.rim.visible = this.rim.frustumCulled = false }

  /** box is where the block is around its zero point. */
  add(m: Material, box: Six) {
    if (this.sides.has(m)) return
    this.sides.set(m, m.side)
    // What is drawn from both sides already is a sheet or glass, without an inside. The others
    // keep this without a section, too: three.js would not set its values a second time.
    if (m.side === FrontSide) m.onBeforeCompile = hatch(box)
    if (this.on) this.apply(m)
  }
  /** For a material that is thrown away. */
  remove(m: Material) { this.sides.delete(m) }
  private apply(m: Material) {
    m.clippingPlanes = this.on ? [this.plane] : null
    m.side = this.on ? DoubleSide : this.sides.get(m)!
    m.needsUpdate = true
  }
  /** Makes a copy of a material that the section does not cut. */
  whole(m: Material) {
    const copy = m.clone()
    copy.side = this.sides.get(m) ?? m.side
    copy.clippingPlanes = null
    return copy
  }

  /** cell is the size of one in metres, bounds is the whole ship. */
  set(cut: Cut | undefined, cell: number, bounds: Box3) {
    if (cut) {
      // Cell 0 is around the zero point.
      const at = (cut.at - 0.5) * cell + cut.side * SLACK
      this.plane.normal.set(0, 0, 0).setComponent(cut.axis, -cut.side)
      this.plane.constant = cut.side * at
      const { min, max } = bounds.clone().expandByScalar(cell), [u, v] = [0, 1, 2].filter((a) => a !== cut.axis)
      const corners = [[min, min], [max, min], [max, max], [min, max]].map(([a, b]) =>
        new Vector3().setComponent(cut.axis, at).setComponent(u, a.getComponent(u)).setComponent(v, b.getComponent(v)))
      const points = corners.flatMap((c, n) => [...c.toArray(), ...corners[(n + 1) % 4].toArray()])
      this.rim.geometry.dispose()
      this.rim.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
    }
    this.rim.visible = !!cut
    if (this.on === !!cut) return
    this.on = !!cut
    for (const m of this.sides.keys()) this.apply(m)
  }
}
