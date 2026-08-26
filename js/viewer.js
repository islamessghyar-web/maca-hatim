/**
 * Three.js 3D Viewer + Animation system
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

export class Viewer {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0c10);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10000);
    this.camera.position.set(3, 2, 5);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;

    // Lights
    const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
    this.scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xffffff, 1.5);
    dir.position.set(5, 10, 7);
    dir.castShadow = true;
    this.scene.add(dir);
    const fill = new THREE.DirectionalLight(0x88aaff, 0.4);
    fill.position.set(-5, 3, -5);
    this.scene.add(fill);

    // Grid + ground
    this.grid = new THREE.GridHelper(20, 20, 0x333333, 0x222222);
    this.scene.add(this.grid);

    this.clock = new THREE.Clock();
    this.mixer = null;
    this.currentAction = null;
    this.model = null;
    this.gltf = null;
    this.animationData = null;
    this.speed = 1;

    this._onResize = this._onResize.bind(this);
    window.addEventListener("resize", this._onResize);
    this._onResize();

    this.animate = this.animate.bind(this);
    this.renderer.setAnimationLoop(this.animate);
  }

  _onResize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  animate() {
    const delta = this.clock.getDelta() * this.speed;
    if (this.mixer) this.mixer.update(delta);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  async loadModel(fileOrUrl) {
    // Clear previous
    if (this.model) {
      this.scene.remove(this.model);
      this.model = null;
    }
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.currentAction = null;
    this.animationData = null;

    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/");
    loader.setDRACOLoader(draco);

    let gltf;
    if (typeof fileOrUrl === "string") {
      gltf = await loader.loadAsync(fileOrUrl);
    } else {
      const url = URL.createObjectURL(fileOrUrl);
      try {
        gltf = await loader.loadAsync(url);
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    this.gltf = gltf;
    this.model = gltf.scene;
    this.scene.add(this.model);

    // Auto-center and scale if huge
    const box = new THREE.Box3().setFromObject(this.model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);

    // If model is very large (Blender units ~1000), scale it down for viewing
    if (maxDim > 50) {
      const scale = 5 / maxDim;
      this.model.scale.setScalar(scale);
      // recompute
      box.setFromObject(this.model);
      box.getCenter(center);
    }

    this.model.position.sub(center); // center at origin
    // Raise a bit so feet touch grid
    const newBox = new THREE.Box3().setFromObject(this.model);
    this.model.position.y -= newBox.min.y;

    // Frame camera
    const finalSize = newBox.getSize(new THREE.Vector3());
    const dist = Math.max(finalSize.x, finalSize.y, finalSize.z) * 2.2;
    this.camera.position.set(dist * 0.8, dist * 0.5, dist);
    this.controls.target.set(0, finalSize.y * 0.4, 0);
    this.controls.update();

    // Collect bones & objects
    const bones = [];
    const objects = [];
    this.model.traverse((obj) => {
      if (obj.isBone) bones.push(obj.name);
      if (obj.isMesh || obj.isGroup) objects.push(obj.name || obj.type);
    });

    return {
      bones: [...new Set(bones)],
      objects: [...new Set(objects)].filter(Boolean).slice(0, 30),
      size: maxDim,
      hasAnimations: gltf.animations?.length > 0
    };
  }

  /**
   * Apply AI-generated animation data
   */
  applyAnimationData(data) {
    if (!this.model || !data?.tracks) return null;

    this.animationData = data;

    // Stop previous
    if (this.mixer) {
      this.mixer.stopAllAction();
    }
    this.mixer = new THREE.AnimationMixer(this.model);

    const tracks = [];

    for (const t of data.tracks) {
      let targetName = "";
      if (t.target === "root") {
        targetName = this.model.name || "";
      } else if (t.target.startsWith("bone:")) {
        targetName = t.target.slice(5);
      } else if (t.target.startsWith("object:")) {
        targetName = t.target.slice(7);
      } else {
        targetName = t.target;
      }

      // Find the object
      let targetObj = this.model;
      if (targetName) {
        const found = this.model.getObjectByName(targetName);
        if (found) targetObj = found;
      }

      const path = targetObj === this.model ? t.property : `${targetName}.${t.property}`;
      // For bones/objects we need the full path relative to the mixer root
      // Three.js AnimationClip uses the name hierarchy.

      let TypedTrack;
      let valueSize;
      if (t.property === "position" || t.property === "scale") {
        TypedTrack = THREE.VectorKeyframeTrack;
        valueSize = 3;
      } else if (t.property === "rotation") {
        TypedTrack = THREE.QuaternionKeyframeTrack;
        valueSize = 4;
      } else {
        continue;
      }

      // Build track name that Three understands
      // For root we use ".position" etc.
      let trackName;
      if (t.target === "root" || !targetName) {
        trackName = `.${t.property}`;
      } else {
        // Try to find the path
        trackName = `${targetName}.${t.property}`;
      }

      try {
        const track = new TypedTrack(trackName, t.times, t.values);
        tracks.push(track);
      } catch (e) {
        console.warn("Track creation failed", trackName, e);
      }
    }

    if (tracks.length === 0) {
      // Fallback: simple rotation on root
      const times = [0, data.duration || 4];
      const values = [0, 0, 0, 1, 0, 1, 0, 0]; // identity -> 90 deg Y
      tracks.push(new THREE.QuaternionKeyframeTrack(".quaternion", times, values));
    }

    const clip = new THREE.AnimationClip(data.name || "AI_Anim", data.duration || -1, tracks);
    this.currentAction = this.mixer.clipAction(clip);
    this.currentAction.setLoop(data.loop ? THREE.LoopRepeat : THREE.LoopOnce);
    this.currentAction.clampWhenFinished = true;
    this.currentAction.play();

    return clip;
  }

  play() {
    if (this.currentAction) {
      this.currentAction.paused = false;
      this.currentAction.play();
    }
  }

  pause() {
    if (this.currentAction) this.currentAction.paused = true;
  }

  reset() {
    if (this.currentAction) {
      this.currentAction.reset();
      this.currentAction.play();
    }
  }

  setSpeed(s) {
    this.speed = s;
  }

  getAnimationJSON() {
    return this.animationData;
  }

  generatePlayCanvasCode() {
    if (!this.animationData) return "// لا يوجد تحريك بعد";
    const d = this.animationData;
    return `// PlayCanvas Animation Script - Generated by AI 3D Animator
// Attach this script to an entity that has a model component with the same hierarchy.

var AiAnim = pc.createScript('aiAnim');

AiAnim.prototype.initialize = function () {
    this.duration = ${d.duration || 4};
    this.time = 0;
    this.loop = ${!!d.loop};

    // Simple root rotation example (customize per track)
    this.entity.setLocalEulerAngles(0, 0, 0);
};

AiAnim.prototype.update = function (dt) {
    this.time += dt;
    if (this.loop) {
        this.time = this.time % this.duration;
    } else if (this.time > this.duration) {
        return;
    }

    var t = this.time / this.duration;
    // Example continuous Y rotation
    this.entity.setLocalEulerAngles(0, t * 360, 0);

    // TODO: Expand with the tracks from the JSON:
    // ${JSON.stringify(d.tracks, null, 2).split("\n").join("\n    // ")}
};
`;
  }

  generateThreeCode() {
    if (!this.animationData) return "// لا يوجد تحريك بعد";
    return `// Three.js AnimationClip - Generated by AI 3D Animator
import * as THREE from "three";

const animationData = ${JSON.stringify(this.animationData, null, 2)};

function createClipFromData(data) {
  const tracks = data.tracks.map(t => {
    const name = t.target === "root" ? \`.\${t.property}\` : \`\${t.target.replace(/^(bone:|object:)/, "")}.\${t.property}\`;
    if (t.property === "rotation") {
      return new THREE.QuaternionKeyframeTrack(name, t.times, t.values);
    }
    return new THREE.VectorKeyframeTrack(name, t.times, t.values);
  });
  return new THREE.AnimationClip(data.name || "AI_Anim", data.duration, tracks);
}

// Usage after loading your GLTF:
// const clip = createClipFromData(animationData);
// const mixer = new THREE.AnimationMixer(gltf.scene);
// mixer.clipAction(clip).play();
`;
  }

  dispose() {
    window.removeEventListener("resize", this._onResize);
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
  }
}
