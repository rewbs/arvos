/** The smallest useful film with Three.js: many copies of one shape, shadows, a shader written in TSL, and motion that comes from the score. */
import * as THREE from "./three.webgpu.min.js";
import { openStage } from "./three_stage.js";

const { color, float, mix, normalWorld, positionLocal, sin, uniform, vec3 } = THREE.TSL;
const PILLARS = 48, RINGS = 3, GATHER = 0.12, FADE = 0.55;

export async function create({ device, format, score, controls }) {
  const stage = await openStage(THREE, { device, format }, { grade: "return c / (1. + 0.35 * c);" });
  stage.renderer.shadowMap.enabled = true;

  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 80);
  scene.background = new THREE.Color(0x0b1020);
  const sun = new THREE.DirectionalLight(0xffc890, 5);
  sun.position.set(-6, 5, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 0.5, far: 25 });
  scene.add(sun, new THREE.HemisphereLight(0x5577cc, 0x201510, 1.2));

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x28304a, roughness: 0.9 }));
  floor.receiveShadow = true;
  const pillars = new THREE.InstancedMesh(new THREE.BoxGeometry(0.26, 1, 0.26).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xd8dcec, roughness: 0.45 }), PILLARS * RINGS);
  pillars.castShadow = pillars.receiveShadow = true;
  pillars.frustumCulled = false;

  // `since` counts from the first section and not from the start of the film, so a longer intro moves the stripes and doesn't change them.
  const glow = uniform(0), since = uniform(0), skin = new THREE.MeshStandardNodeMaterial({ roughness: 0.25 });
  const stripes = sin(positionLocal.y.mul(9).add(since.mul(2))).mul(0.5).add(0.5);
  skin.colorNode = mix(color(0xff5a2a), color(0x7a1cff), stripes);
  skin.emissiveNode = skin.colorNode.mul(glow);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.8, 48, 32), skin);
  ball.castShadow = true;
  scene.add(floor, pillars, ball);

  // The plain version, for an AI video model to paint over: twelve broad pillars and the ball in flat greys, and nothing else.
  const grey = (light) => { const flat = new THREE.MeshBasicNodeMaterial(); flat.colorNode = vec3(normalWorld.dot(vec3(-0.5, 0.7, 0.5)).mul(0.35).add(0.65).mul(float(light))); return flat; };
  const FEW = 12, empty = new THREE.Color(0x2c2c2c), night = scene.background, balls = [skin, grey(1.1)];
  const blocks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 1, 0.8).translate(0, 0.5, 0), grey(0.4), FEW);
  blocks.frustumCulled = false;
  scene.add(blocks);

  let kicks, loud, lead, from, height;
  const read = (score, controls) => {
    kicks = score.hits("kick");
    loud = score.signal("loud");
    // The light follows the melody a little smoothed. Note by note, a fast one would flash more than three times a second.
    const { at } = score.signal("lead");
    lead = (now) => [-0.2, -0.1, 0, 0.1, 0.2].reduce((sum, off) => sum + at(now + off) / 5, 0);
    from = score.sections[0]?.time_sec ?? score.bars[0] ?? 0;
    height = controls.height;
  };
  /** How far a kick lifts what the wave reaches `late` seconds after it: a dip just before, then up and slowly back. */
  const liftAt = (now, late) => {
    let lift = 0;
    for (const [at, strength] of kicks) {
      const age = now - at - late;
      if (age > -GATHER && age < FADE * 6) lift += strength * (age < 0 ? -0.35 * Math.sin((Math.PI * (age + GATHER)) / GATHER) : Math.min(1, age / 0.03) * Math.exp(-age / FADE));
    }
    return lift > 0 ? 1.4 * (1 - Math.exp(-lift / 1.4)) : lift;   // many kicks at once lift hardly further than one, so a fast roll doesn't flicker
  };

  const place = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  const show = (now, plain = false) => {
    // Set for both versions every time, so that neither leaves anything behind for the other.
    floor.visible = pillars.visible = !plain;
    blocks.visible = plain;
    ball.material = balls[plain ? 1 : 0];
    scene.background = plain ? empty : night;
    for (let i = 0; i < FEW; i++) {
      const angle = (i / FEW) * 2 * Math.PI, tall = Math.max(0.05, 0.6 + height * liftAt(now, (i % 3) * 0.09));
      place.compose(new THREE.Vector3(Math.cos(angle) * 3.2, 0, Math.sin(angle) * 3.2), turn.setFromAxisAngle(up, -angle), new THREE.Vector3(1, tall, 1));
      blocks.setMatrixAt(i, place);
    }
    blocks.instanceMatrix.needsUpdate = true;
    for (let ring = 0; ring < RINGS; ring++) {
      const tall = Math.max(0.05, 0.5 + 0.25 * ring + height * liftAt(now, ring * 0.09));
      for (let i = 0; i < PILLARS; i++) {
        const angle = (i / PILLARS) * 2 * Math.PI, far = 2.2 + ring * 0.9;
        place.compose(new THREE.Vector3(Math.cos(angle) * far, 0, Math.sin(angle) * far), turn.setFromAxisAngle(up, -angle), new THREE.Vector3(1, tall, 1));
        pillars.setMatrixAt(ring * PILLARS + i, place);
      }
    }
    pillars.instanceMatrix.needsUpdate = true;
    glow.value = 0.35 + 0.9 * lead(now);
    ball.scale.setScalar(0.75 + 0.45 * lead(now));
    ball.position.y = 1.1 + 0.5 * loud.at(now);
    since.value = now - from;
    const around = since.value * 0.12;
    camera.position.set(Math.sin(around) * 10, 4.6, Math.cos(around) * 10);
    camera.lookAt(0, 0.9, 0);
    stage.render(scene, camera);
  };

  read(score, controls);
  await stage.warmUp(show);
  await stage.warmUp((now) => show(now, true));
  return {
    update: ({ score, controls }) => read(score, controls),
    setFrameControls: (controls) => { height = controls.height; },
    draw: (frame, out) => stage.draw(frame, out, (now) => show(now, frame.plain)),
  };
}
