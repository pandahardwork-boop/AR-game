import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GameConfig } from '../game/GameConfig';
import type { BlasterAnimState } from '../game/types';

// Reusable module-scope math objects (zero allocations in the render loop)
const _projVec = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface BlasterSceneCallbacks {
  onScreenShake?: (intensity: number) => void;
  onMuzzleWorldReady?: () => void;
}

/**
 * Transparent Three.js overlay rendering an original multi-part sci-fi AR blaster
 * held by an armored gloved hand with idle, draw, fire, reload, and empty animations.
 */
export class BlasterSceneController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private isSoftwareGl: boolean;

  private rootPivot: THREE.Group;
  private gunGroup: THREE.Group;
  private slideGroup: THREE.Group;
  private magGroup: THREE.Group;
  private leftHandGroup: THREE.Group;
  private triggerMesh: THREE.Mesh;
  private muzzleFlashGroup: THREE.Group;
  private muzzleLight: THREE.PointLight;
  private coreMat: THREE.MeshStandardMaterial;
  private ammoStripMat: THREE.MeshStandardMaterial;
  private muzzleAnchor: THREE.Object3D;
  private ejectAnchor: THREE.Object3D;

  // Animation state
  private animState: BlasterAnimState = 'draw';
  private animTime = 0;
  private drawProgress = 0;
  private firePulse = 0;
  private reloadElapsed = 0;
  private emptyPulse = 0;
  private isAiming = false;
  private ammoRatio = 1;
  private elapsedClock = 0;

  // Look / sway targets (normalized -1..1)
  private swayTargetX = 0;
  private swayTargetY = 0;
  private swayX = 0;
  private swayY = 0;
  private aimBlend = 0;
  private aimSensitivity = 1.0;

  // Loop management
  private frameId = 0;
  private lastTimestamp = 0;
  private disposed = false;
  private width = 1280;
  private height = 720;
  private muzzleScreen: ScreenPoint = { x: 640, y: 360 };
  private ejectScreen: ScreenPoint = { x: 740, y: 420 };
  private callbacks: BlasterSceneCallbacks;

  private resizeObserver: ResizeObserver;
  private onContextLost: (e: Event) => void;
  private onContextRestored: () => void;

  // Reusable texture references for clean disposal
  private createdTextures: THREE.Texture[] = [];

  constructor(container: HTMLElement, callbacks: BlasterSceneCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(
      GameConfig.AIM_FOV_BASE,
      this.width / this.height,
      0.05,
      20,
    );
    this.camera.position.set(0, 0, 0);

    const isMobile =
      window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && !isMobile,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(
      this.isSoftwareGl || isMobile ? 1 : Math.min(window.devicePixelRatio || 1, 1.5),
    );
    this.renderer.setSize(this.width, this.height);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.pointerEvents = 'none';

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // Environment map for metallic/glass reflections
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // 3-point warm/cool studio lighting matched to indoor room daylight
    const hemi = new THREE.HemisphereLight(0xd9ecff, 0x5c4734, 1.05);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(2.2, 3.0, 2.5);
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x5eead4, 0.9);
    rimLight.position.set(-2.5, 1.2, -2.0);
    this.scene.add(rimLight);

    this.muzzleLight = new THREE.PointLight(0xffb547, 0, 5.5, 2);
    this.muzzleLight.position.set(0.28, -0.02, -1.2);
    this.scene.add(this.muzzleLight);

    // Build original composite 3D sci-fi blaster & gloved hand
    this.rootPivot = new THREE.Group();
    this.gunGroup = new THREE.Group();
    this.slideGroup = new THREE.Group();
    this.magGroup = new THREE.Group();
    this.leftHandGroup = new THREE.Group();
    this.muzzleFlashGroup = new THREE.Group();
    this.muzzleAnchor = new THREE.Object3D();
    this.ejectAnchor = new THREE.Object3D();

    const brushedTex = this.createBrushedMetalTexture();
    const gripTex = this.createKnurledGripTexture();

    const polymerMat = new THREE.MeshStandardMaterial({
      color: 0x16191e,
      roughness: 0.78,
      metalness: 0.14,
    });

    const titaniumMat = new THREE.MeshStandardMaterial({
      color: 0x2b3038,
      map: brushedTex,
      roughness: 0.34,
      metalness: 0.86,
    });

    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x181c22,
      roughness: 0.38,
      metalness: 0.82,
    });

    const rubberMat = new THREE.MeshStandardMaterial({
      color: 0x111317,
      bumpMap: gripTex,
      bumpScale: 0.008,
      roughness: 0.94,
      metalness: 0.05,
    });

    const accentOrangeMat = new THREE.MeshStandardMaterial({
      color: 0xd9822b,
      roughness: 0.42,
      metalness: 0.25,
    });

    this.coreMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 0.8,
      roughness: 0.3,
      metalness: 0.2,
    });

    this.ammoStripMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      emissive: 0x94a3b8,
      emissiveIntensity: 0.65,
      roughness: 0.3,
      metalness: 0.15,
    });

    const gloveMat = new THREE.MeshStandardMaterial({
      color: 0x14171c,
      roughness: 0.86,
      metalness: 0.08,
    });

    const knuckleMat = new THREE.MeshStandardMaterial({
      color: 0x2b3038,
      roughness: 0.4,
      metalness: 0.55,
    });

    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x1c2026,
      roughness: 0.92,
      metalness: 0.04,
    });

    // --- 1. Lower Receiver / Frame ---
    const receiverShape = new THREE.Shape();
    receiverShape.moveTo(-0.04, -0.055);
    receiverShape.lineTo(0.24, -0.055);
    receiverShape.lineTo(0.27, -0.015);
    receiverShape.lineTo(0.27, 0.025);
    receiverShape.lineTo(-0.06, 0.025);
    receiverShape.lineTo(-0.08, -0.03);
    receiverShape.closePath();

    const receiverGeo = new THREE.ExtrudeGeometry(receiverShape, {
      depth: 0.072,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.006,
      bevelSegments: 2,
    });
    receiverGeo.center();
    const receiverMesh = new THREE.Mesh(receiverGeo, polymerMat);
    receiverMesh.rotation.y = Math.PI / 2;
    receiverMesh.position.set(0, -0.012, -0.14);
    this.gunGroup.add(receiverMesh);

    // Side safety orange racing stripe accent (original branding identity)
    const stripeGeo = new THREE.BoxGeometry(0.094, 0.016, 0.24);
    const stripeMesh = new THREE.Mesh(stripeGeo, accentOrangeMat);
    stripeMesh.position.set(0, -0.008, -0.19);
    this.gunGroup.add(stripeMesh);

    // Underbarrel tactical rail + stabilizer fins
    const railGeo = new THREE.BoxGeometry(0.056, 0.022, 0.22);
    const railMesh = new THREE.Mesh(railGeo, darkSteelMat);
    railMesh.position.set(0, -0.056, -0.26);
    this.gunGroup.add(railMesh);

    for (let i = 0; i < 4; i++) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.008, 0.014), titaniumMat);
      rib.position.set(0, -0.068, -0.19 - i * 0.042);
      this.gunGroup.add(rib);
    }

    // Trigger guard & trigger
    const guardBottom = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.012, 0.095), polymerMat);
    guardBottom.position.set(0, -0.088, -0.068);
    this.gunGroup.add(guardBottom);

    const guardFront = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.052, 0.014), polymerMat);
    guardFront.position.set(0, -0.064, -0.114);
    guardFront.rotation.x = 0.25;
    this.gunGroup.add(guardFront);

    this.triggerMesh = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.036, 0.014), accentOrangeMat);
    this.triggerMesh.position.set(0, -0.054, -0.058);
    this.triggerMesh.rotation.x = -0.22;
    this.gunGroup.add(this.triggerMesh);

    // --- 2. Grip ---
    const gripMesh = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.195, 0.088), rubberMat);
    gripMesh.position.set(0, -0.132, 0.018);
    gripMesh.rotation.x = -0.28;
    this.gunGroup.add(gripMesh);

    const backstrap = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.16, 0.024), titaniumMat);
    backstrap.position.set(0, -0.125, 0.062);
    backstrap.rotation.x = -0.28;
    this.gunGroup.add(backstrap);

    // --- 3. Removable Glowing Magazine ---
    const magBody = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.17, 0.064), darkSteelMat);
    magBody.position.set(0, -0.145, 0.024);
    magBody.rotation.x = -0.28;
    this.magGroup.add(magBody);

    const magBase = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.028, 0.084), accentOrangeMat);
    magBase.position.set(0, -0.228, 0.052);
    magBase.rotation.x = -0.28;
    this.magGroup.add(magBase);

    const magCell = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.085, 0.018), this.ammoStripMat);
    magCell.position.set(0, -0.162, 0.002);
    magCell.rotation.x = -0.28;
    this.magGroup.add(magCell);
    this.gunGroup.add(this.magGroup);

    // --- 4. Reciprocating Upper Slide Assembly ---
    const slideMain = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.078, 0.42), titaniumMat);
    slideMain.position.set(0, 0.052, -0.15);
    this.slideGroup.add(slideMain);

    const slideTopChamfer = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.022, 0.39), darkSteelMat);
    slideTopChamfer.position.set(0, 0.095, -0.152);
    this.slideGroup.add(slideTopChamfer);

    // Glowing plasma rails on both sides of the slide
    const leftCore = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.014, 0.24), this.coreMat);
    leftCore.position.set(-0.044, 0.056, -0.185);
    this.slideGroup.add(leftCore);

    const rightCore = leftCore.clone();
    rightCore.position.x = 0.044;
    this.slideGroup.add(rightCore);

    // Rear serrations
    for (let i = 0; i < 4; i++) {
      const serr = new THREE.Mesh(new THREE.BoxGeometry(0.093, 0.045, 0.009), darkSteelMat);
      serr.position.set(0, 0.052, -0.015 + i * 0.021);
      this.slideGroup.add(serr);
    }

    // Ejection port recess on right side
    const ejectPort = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.032, 0.075), rubberMat);
    ejectPort.position.set(0.041, 0.062, -0.1);
    this.slideGroup.add(ejectPort);

    // Clean tactical iron sights (rear notch + bright front dot, unobstructed view)
    const rearSightL = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.024, 0.018), darkSteelMat);
    rearSightL.position.set(-0.021, 0.114, 0.024);
    this.slideGroup.add(rearSightL);

    const rearSightR = rearSightL.clone();
    rearSightR.position.x = 0.021;
    this.slideGroup.add(rearSightR);

    const rearDotL = new THREE.Mesh(
      new THREE.CircleGeometry(0.0042, 10),
      new THREE.MeshBasicMaterial({ color: 0x34d399 }),
    );
    rearDotL.position.set(-0.021, 0.116, 0.034);
    this.slideGroup.add(rearDotL);

    const rearDotR = rearDotL.clone();
    rearDotR.position.x = 0.021;
    this.slideGroup.add(rearDotR);

    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.018), darkSteelMat);
    frontSight.position.set(0, 0.116, -0.335);
    this.slideGroup.add(frontSight);

    const frontDot = new THREE.Mesh(
      new THREE.CircleGeometry(0.0048, 10),
      new THREE.MeshBasicMaterial({ color: 0xfef08a }),
    );
    frontDot.position.set(0, 0.118, -0.325);
    this.slideGroup.add(frontDot);

    // Distinctive tan/orange rear slide backplate (matching video Glock backplate)
    const rearPlate = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.056, 0.014), accentOrangeMat);
    rearPlate.position.set(0, 0.062, 0.062);
    this.slideGroup.add(rearPlate);

    this.gunGroup.add(this.slideGroup);

    // --- 5. Vented Energy Barrel Shroud ---
    const barrelTube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.019, 0.022, 0.24, 16),
      darkSteelMat,
    );
    barrelTube.rotation.x = Math.PI / 2;
    barrelTube.position.set(0, 0.046, -0.44);
    this.gunGroup.add(barrelTube);

    const muzzleTip = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.021, 0.045, 8),
      accentOrangeMat,
    );
    muzzleTip.rotation.x = Math.PI / 2;
    muzzleTip.position.set(0, 0.046, -0.55);
    this.gunGroup.add(muzzleTip);

    const muzzleBore = new THREE.Mesh(
      new THREE.CircleGeometry(0.014, 12),
      new THREE.MeshBasicMaterial({ color: 0x0ea5e9 }),
    );
    muzzleBore.rotation.y = Math.PI;
    muzzleBore.position.set(0, 0.046, -0.573);
    this.gunGroup.add(muzzleBore);

    // Cooling collars
    for (let i = 0; i < 3; i++) {
      const collar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, 0.016, 12),
        titaniumMat,
      );
      collar.rotation.x = Math.PI / 2;
      collar.position.set(0, 0.046, -0.37 - i * 0.055);
      this.gunGroup.add(collar);
    }

    // --- 6. Sculpted Armored Gloved Hand & Forearm ---
    const palmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.112, 0.135, 0.125), gloveMat);
    palmMesh.position.set(0.012, -0.145, 0.055);
    palmMesh.rotation.x = -0.26;
    this.gunGroup.add(palmMesh);

    const knucklePlate = new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.04, 0.068), knuckleMat);
    knucklePlate.position.set(0.012, -0.115, 0.092);
    knucklePlate.rotation.x = -0.26;
    this.gunGroup.add(knucklePlate);

    // Wrapped fingers on left side
    for (let i = 0; i < 3; i++) {
      const finger = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.028, 0.072), gloveMat);
      finger.position.set(-0.048, -0.105 - i * 0.032, 0.015 + i * 0.01);
      finger.rotation.z = 0.18;
      this.gunGroup.add(finger);
    }

    // Thumb along frame side
    const thumb = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.032, 0.095), gloveMat);
    thumb.position.set(-0.056, -0.04, -0.012);
    thumb.rotation.x = 0.18;
    thumb.rotation.y = 0.15;
    this.gunGroup.add(thumb);

    // Wrist cuff & armored forearm extending back off-screen
    const wristCuff = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.072, 0.085, 14), knuckleMat);
    wristCuff.rotation.x = Math.PI / 2 - 0.18;
    wristCuff.position.set(0.028, -0.19, 0.155);
    this.gunGroup.add(wristCuff);

    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.092, 0.56, 14), sleeveMat);
    forearm.rotation.x = Math.PI / 2 - 0.22;
    forearm.rotation.z = -0.08;
    forearm.position.set(0.065, -0.255, 0.44);
    this.gunGroup.add(forearm);

    // Left support hand & sleeve (animates in during sideways tilt reload!)
    const leftPalm = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.105, 0.115), gloveMat);
    leftPalm.position.set(-0.075, -0.145, 0.03);
    leftPalm.rotation.z = -0.2;
    this.leftHandGroup.add(leftPalm);

    const leftKnuckle = new THREE.Mesh(new THREE.BoxGeometry(0.098, 0.034, 0.06), knuckleMat);
    leftKnuckle.position.set(-0.095, -0.118, 0.055);
    this.leftHandGroup.add(leftKnuckle);

    const leftForearm = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.086, 0.52, 12), sleeveMat);
    leftForearm.rotation.x = Math.PI / 2 - 0.18;
    leftForearm.rotation.z = 0.24;
    leftForearm.position.set(-0.18, -0.255, 0.36);
    this.leftHandGroup.add(leftForearm);
    this.gunGroup.add(this.leftHandGroup);

    // --- 7. Muzzle Flash Star Geometry ---
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffd56b,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const flashCoreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    for (let i = 0; i < 4; i++) {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.085), flashMat);
      plane.rotation.z = (Math.PI / 4) * i;
      this.muzzleFlashGroup.add(plane);
    }
    const coreFlash = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), flashCoreMat);
    this.muzzleFlashGroup.add(coreFlash);
    this.muzzleFlashGroup.position.set(0, 0.046, -0.63);
    this.muzzleFlashGroup.visible = false;
    this.gunGroup.add(this.muzzleFlashGroup);

    // Anchors for 2D particle overlay projection
    this.muzzleAnchor.position.set(0, 0.046, -0.59);
    this.gunGroup.add(this.muzzleAnchor);

    this.ejectAnchor.position.set(0.065, 0.068, -0.095);
    this.gunGroup.add(this.ejectAnchor);

    // Center-bottom tactical FPS stance (matches the uploaded video framing)
    this.rootPivot.position.set(0.08, -0.195, -0.37);
    this.rootPivot.rotation.set(0.015, -0.025, 0);
    this.rootPivot.add(this.gunGroup);
    this.scene.add(this.rootPivot);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.onContextLost = (event: Event) => {
      event.preventDefault();
      this.stopLoop();
    };
    this.onContextRestored = () => {
      if (!this.disposed) this.startLoop();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    this.lastTimestamp = performance.now();
    this.startLoop();
  }

  public setAiming(aiming: boolean): void {
    this.isAiming = aiming;
  }

  public setAimSensitivity(sens: number): void {
    this.aimSensitivity = Math.max(0.4, Math.min(2.2, sens));
  }

  public setSwayTarget(nx: number, ny: number): void {
    this.swayTargetX = THREE.MathUtils.clamp(nx, -1, 1);
    this.swayTargetY = THREE.MathUtils.clamp(ny, -1, 1);
  }

  public setAmmoRatio(ratio: number): void {
    this.ammoRatio = THREE.MathUtils.clamp(ratio, 0, 1);
    if (this.ammoRatio <= 0.001) {
      this.ammoStripMat.color.setHex(0xef4444);
      this.ammoStripMat.emissive.setHex(0xdc2626);
    } else if (this.ammoRatio <= 0.3) {
      this.ammoStripMat.color.setHex(0xf59e0b);
      this.ammoStripMat.emissive.setHex(0xd97706);
    } else {
      this.ammoStripMat.color.setHex(0xe2e8f0);
      this.ammoStripMat.emissive.setHex(0x94a3b8);
    }
  }

  public triggerDraw(): void {
    this.animState = 'draw';
    this.drawProgress = 0;
    this.animTime = 0;
  }

  public triggerFire(): void {
    this.firePulse = 1.0;
    this.animState = 'fire';
    this.animTime = 0;
    this.muzzleFlashGroup.rotation.z = Math.random() * Math.PI;
    this.callbacks.onScreenShake?.(1.0);
  }

  public triggerReload(): void {
    this.animState = 'reload';
    this.reloadElapsed = 0;
    this.animTime = 0;
  }

  public cancelReload(): void {
    if (this.animState === 'reload') {
      this.animState = 'idle';
      this.reloadElapsed = 0;
    }
  }

  public triggerEmpty(): void {
    this.emptyPulse = 1.0;
    if (this.animState !== 'reload') {
      this.animState = 'empty';
      this.animTime = 0;
    }
  }

  public getMuzzleScreenPos(): ScreenPoint {
    return this.muzzleScreen;
  }

  public getEjectionScreenPos(): ScreenPoint {
    return this.ejectScreen;
  }

  private handleResize(): void {
    if (this.disposed) return;
    this.width = Math.max(1, this.container.clientWidth);
    this.height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height);
  }

  private startLoop(): void {
    const tick = (now: number) => {
      if (this.disposed) return;
      const rawDt = (now - this.lastTimestamp) / 1000;
      this.lastTimestamp = now;
      const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

      this.update(dt);
      this.renderer.render(this.scene, this.camera);
      this.updateScreenAnchors();

      if (this.isSoftwareGl) {
        this.afterDraw(() => {
          if (!this.disposed) {
            this.frameId = requestAnimationFrame(tick);
          }
        });
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };
    this.frameId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.frameId) {
      cancelAnimationFrame(this.frameId);
      clearTimeout(this.frameId);
      this.frameId = 0;
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private update(dt: number): void {
    this.elapsedClock += dt;
    this.animTime += dt;

    // Exponentially damp aiming transition & FOV
    this.aimBlend = THREE.MathUtils.damp(this.aimBlend, this.isAiming ? 1 : 0, 12, dt);
    const targetFov = THREE.MathUtils.lerp(
      GameConfig.AIM_FOV_BASE,
      GameConfig.AIM_FOV_ZOOMED,
      this.aimBlend,
    );
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    // Damped pointer/touch sway scaled by sensitivity
    const swayScale = 0.032 * this.aimSensitivity * (1 - this.aimBlend * 0.65);
    this.swayX = THREE.MathUtils.damp(this.swayX, this.swayTargetX * swayScale, 8, dt);
    this.swayY = THREE.MathUtils.damp(this.swayY, this.swayTargetY * swayScale, 8, dt);

    // Base idle breathing
    const breathAmp = 1 - this.aimBlend * 0.72;
    const breathX = Math.sin(this.elapsedClock * 1.5) * 0.005 * breathAmp;
    const breathY = Math.sin(this.elapsedClock * 3.0) * 0.006 * breathAmp;

    // Hip vs ADS center tactical stance (matches video iron-sight alignment)
    const basePosX = THREE.MathUtils.lerp(0.08, 0.0, this.aimBlend);
    const basePosY = THREE.MathUtils.lerp(-0.195, -0.125, this.aimBlend);
    const basePosZ = THREE.MathUtils.lerp(-0.37, -0.295, this.aimBlend);
    const baseRotY = THREE.MathUtils.lerp(-0.025, 0.0, this.aimBlend);

    // Draw offset
    let drawY = 0;
    let drawPitch = 0;
    if (this.animState === 'draw') {
      this.drawProgress = Math.min(1, this.drawProgress + dt * 2.8);
      const ease = 1 - Math.pow(1 - this.drawProgress, 3);
      drawY = (1 - ease) * -0.34;
      drawPitch = (1 - ease) * -0.75;
      if (this.drawProgress >= 1) {
        this.animState = 'idle';
      }
    }

    // Recoil kick & slide snap
    let recoilZ = 0;
    let recoilY = 0;
    let recoilPitch = 0;
    let slideBack = 0;
    if (this.firePulse > 0.001) {
      this.firePulse = Math.max(0, this.firePulse - dt * 6.5);
      const k = Math.pow(this.firePulse, 1.4);
      recoilZ = k * 0.095;
      recoilY = k * 0.022;
      recoilPitch = k * 0.24;
      slideBack = k * 0.075;
    }

    // Muzzle flash visibility (brief 55ms punch)
    const showFlash = this.firePulse > 0.62;
    this.muzzleFlashGroup.visible = showFlash;
    if (showFlash) {
      const fScale = 0.8 + (this.firePulse - 0.62) * 1.4;
      this.muzzleFlashGroup.scale.set(fScale, fScale, fScale * 1.2);
      this.muzzleLight.intensity = 6.5 * ((this.firePulse - 0.62) / 0.38);
      this.coreMat.emissiveIntensity = 4.2;
    } else {
      this.muzzleLight.intensity = THREE.MathUtils.damp(this.muzzleLight.intensity, 0, 22, dt);
      this.coreMat.emissiveIntensity = THREE.MathUtils.damp(
        this.coreMat.emissiveIntensity,
        this.ammoRatio > 0 ? 1.5 : 0.35,
        14,
        dt,
      );
    }

    // Dry click twitch
    let emptyPitch = 0;
    if (this.emptyPulse > 0.001) {
      this.emptyPulse = Math.max(0, this.emptyPulse - dt * 9.0);
      emptyPitch = -Math.sin(this.emptyPulse * Math.PI) * 0.045;
    }

    // Two-hand sideways tilt reload choreography (exact video style!)
    let reloadRoll = 0;
    let reloadPitch = 0;
    let reloadYaw = 0;
    let reloadX = 0;
    let reloadY = 0;
    let magDropY = 0;
    let magDropZ = 0;
    let reloadSlideRack = 0;
    let leftHandX = 0;
    let leftHandY = 0;
    let leftHandZ = 0;

    if (this.animState === 'reload') {
      this.reloadElapsed += dt * 1000;
      const t = Math.min(1, this.reloadElapsed / GameConfig.RELOAD_MS);

      if (t < 0.22) {
        // Tilt pistol boldly sideways right-up to expose magwell
        const p = t / 0.22;
        reloadRoll = p * 0.72;
        reloadPitch = -p * 0.26;
        reloadYaw = -p * 0.28;
        reloadX = -p * 0.05;
        reloadY = p * 0.055;
        leftHandX = -p * 0.04;
        leftHandY = -p * 0.08;
      } else if (t < 0.48) {
        // Left hand pulls out spent magazine
        const p = (t - 0.22) / 0.26;
        reloadRoll = 0.72;
        reloadPitch = -0.26 - p * 0.06;
        reloadYaw = -0.28;
        reloadX = -0.05;
        reloadY = 0.055;
        magDropY = -p * 0.44;
        magDropZ = p * 0.14;
        leftHandX = -0.04 - p * 0.02;
        leftHandY = -0.08 - p * 0.26;
        leftHandZ = p * 0.06;
      } else if (t < 0.74) {
        // Left hand seats fresh magazine cleanly upward
        const p = (t - 0.48) / 0.26;
        const ease = 1 - Math.pow(1 - p, 2);
        reloadRoll = 0.72;
        reloadPitch = -0.32 + ease * 0.14;
        reloadYaw = -0.28;
        reloadX = -0.05;
        reloadY = 0.055 + (p > 0.85 ? (p - 0.85) * 0.18 : 0);
        magDropY = -(1 - ease) * 0.44;
        magDropZ = (1 - ease) * 0.14;
        leftHandX = THREE.MathUtils.lerp(-0.06, 0.0, ease);
        leftHandY = THREE.MathUtils.lerp(-0.34, -0.01, ease);
        leftHandZ = THREE.MathUtils.lerp(0.06, 0.0, ease);
      } else if (t < 0.92) {
        // Left hand sweeps up to rack the slide back & release
        const p = (t - 0.74) / 0.18;
        reloadRoll = THREE.MathUtils.lerp(0.72, 0.12, p);
        reloadPitch = THREE.MathUtils.lerp(-0.18, 0.05, p);
        reloadYaw = THREE.MathUtils.lerp(-0.28, 0, p);
        reloadX = THREE.MathUtils.lerp(-0.05, 0, p);
        reloadY = THREE.MathUtils.lerp(0.055, 0, p);
        reloadSlideRack = Math.sin(p * Math.PI) * 0.075;
        leftHandX = 0.02 * Math.sin(p * Math.PI);
        leftHandY = 0.12 * Math.sin(p * Math.PI);
        leftHandZ = 0.04 * Math.sin(p * Math.PI);
      } else {
        const p = (t - 0.92) / 0.08;
        reloadRoll = THREE.MathUtils.lerp(0.12, 0, p);
        reloadPitch = THREE.MathUtils.lerp(0.05, 0, p);
      }

      if (t >= 1) {
        this.animState = 'idle';
        this.reloadElapsed = 0;
      }
    } else if (this.animState === 'fire' && this.firePulse <= 0.02) {
      this.animState = 'idle';
    } else if (this.animState === 'empty' && this.emptyPulse <= 0.02) {
      this.animState = 'idle';
    }

    // Apply composed transforms
    this.rootPivot.position.set(
      basePosX + breathX + this.swayX + reloadX,
      basePosY + breathY + this.swayY + drawY + recoilY + reloadY,
      basePosZ + recoilZ,
    );

    this.rootPivot.rotation.set(
      0.015 + drawPitch + recoilPitch + reloadPitch + emptyPitch - this.swayY * 1.4,
      baseRotY + reloadYaw - this.swayX * 1.8,
      reloadRoll - this.swayX * 0.8,
    );

    this.slideGroup.position.z = Math.max(slideBack, reloadSlideRack);
    this.magGroup.position.set(0, magDropY, magDropZ);
    this.leftHandGroup.position.set(leftHandX, leftHandY, leftHandZ);
    this.triggerMesh.rotation.x = -0.22 + this.firePulse * 0.35;
  }

  private updateScreenAnchors(): void {
    this.gunGroup.updateMatrixWorld(true);

    _projVec.setFromMatrixPosition(this.muzzleAnchor.matrixWorld);
    _projVec.project(this.camera);
    this.muzzleScreen.x = (_projVec.x * 0.5 + 0.5) * this.width;
    this.muzzleScreen.y = (-_projVec.y * 0.5 + 0.5) * this.height;

    _projVec.setFromMatrixPosition(this.ejectAnchor.matrixWorld);
    _projVec.project(this.camera);
    this.ejectScreen.x = (_projVec.x * 0.5 + 0.5) * this.width;
    this.ejectScreen.y = (-_projVec.y * 0.5 + 0.5) * this.height;
  }

  private createBrushedMetalTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#8b98a8';
      ctx.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y++) {
        const v = 122 + Math.floor((Math.random() - 0.5) * 34);
        ctx.fillStyle = `rgb(${v}, ${v + 6}, ${v + 12})`;
        ctx.fillRect(0, y, 256, 1);
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    this.createdTextures.push(tex);
    return tex;
  }

  private createKnurledGripTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#404040';
      ctx.fillRect(0, 0, 128, 128);
      ctx.strokeStyle = '#c8c8c8';
      ctx.lineWidth = 2;
      for (let i = -128; i < 256; i += 12) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i + 128, 128);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(i + 128, 0);
        ctx.lineTo(i, 128);
        ctx.stroke();
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 3);
    this.createdTextures.push(tex);
    return tex;
  }

  public dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    for (const tex of this.createdTextures) {
      tex.dispose();
    }
    this.createdTextures = [];
    if (this.scene.environment) {
      this.scene.environment.dispose();
      this.scene.environment = null;
    }
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
