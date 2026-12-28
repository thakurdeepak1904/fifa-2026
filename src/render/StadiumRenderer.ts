import * as THREE from 'three';
import { CameraMode, GraphicsQuality, KitColors, MatchState, PlayerState, StadiumData, TimeOfDay, Weather } from '../game/types';
import { PITCH } from '../game/constants';
import { createAdBoardTexture, createBallTexture, createCrowdTexture, createNetTexture, createPitchTexture } from './textures';

interface PlayerRig {
  root: THREE.Group;
  torso: THREE.Mesh;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  leftArm: THREE.Mesh;
  rightArm: THREE.Mesh;
  ring: THREE.Mesh;
  chargeArc: THREE.Mesh;
}

export class StadiumRenderer {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private container: HTMLElement;
  private ballMesh!: THREE.Mesh;
  private ballShadow!: THREE.Mesh;
  private playerRigs = new Map<string, PlayerRig>();
  private netMeshes: THREE.Mesh[] = [];
  private weatherPoints: THREE.Points | null = null;
  private weatherType: Weather = 'clear';
  private adBoardTex: THREE.CanvasTexture | null = null;
  private cornerFlags: THREE.Mesh[] = [];
  private camPos = new THREE.Vector3(0, 32, 48);
  private camLook = new THREE.Vector3(0, 0, 0);
  private disposed = false;
  private clockTime = 0;

  constructor(
    container: HTMLElement,
    stadium: StadiumData,
    timeOfDay: TimeOfDay,
    weather: Weather,
    quality: GraphicsQuality,
  ) {
    this.container = container;
    const width = Math.max(320, container.clientWidth || 1280);
    const height = Math.max(240, container.clientHeight || 720);

    this.renderer = new THREE.WebGLRenderer({
      antialias: quality !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, quality === 'high' ? 2 : 1.25));
    this.renderer.shadowMap.enabled = quality !== 'low';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = timeOfDay === 'day' ? 1.05 : timeOfDay === 'dusk' ? 1.1 : 1.18;

    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 420);

    this.setupAtmosphere(timeOfDay, weather);
    this.buildStadium(stadium, timeOfDay, quality);
    this.buildBall();
    this.buildWeather(weather);
  }

  private setupAtmosphere(timeOfDay: TimeOfDay, weather: Weather): void {
    let sky = '#101824';
    let fogColor = '#101824';
    let hemiTop = 0xdbeafe;
    let hemiBot = 0x1a3a26;
    let hemiInt = 0.72;
    let sunColor = 0xfff5e4;
    let sunInt = 1.65;
    let sunPos = new THREE.Vector3(35, 62, 38);

    if (timeOfDay === 'day') {
      sky = weather === 'clear' ? '#5897cf' : '#6c7c8d';
      fogColor = sky;
      hemiTop = 0xe8f4ff;
      hemiBot = 0x265432;
      hemiInt = 0.9;
      sunInt = weather === 'clear' ? 2.1 : 1.2;
      sunPos = new THREE.Vector3(40, 80, 32);
    } else if (timeOfDay === 'dusk') {
      sky = '#2b3248';
      fogColor = '#3a3242';
      hemiTop = 0xffc88f;
      hemiBot = 0x1a3324;
      hemiInt = 0.78;
      sunColor = 0xffaa66;
      sunInt = 1.55;
      sunPos = new THREE.Vector3(-60, 26, 20);
    } else {
      sky = '#0b121c';
      fogColor = '#0c1522';
      hemiTop = 0xaec8e8;
      hemiBot = 0x142b1c;
      hemiInt = 0.65;
      sunColor = 0xf4f8ff;
      sunInt = 1.75;
    }

    this.scene.background = new THREE.Color(sky);
    this.scene.fog = new THREE.Fog(fogColor, 115, 290);

    const hemi = new THREE.HemisphereLight(hemiTop, hemiBot, hemiInt);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(sunColor, sunInt);
    key.position.copy(sunPos);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 10;
    key.shadow.camera.far = 190;
    key.shadow.camera.left = -65;
    key.shadow.camera.right = 65;
    key.shadow.camera.top = 50;
    key.shadow.camera.bottom = -50;
    key.shadow.bias = -0.0008;
    this.scene.add(key);

    // Opposite stadium floodlight fill so shadows stay crisp & broadcast-bright
    const fill = new THREE.DirectionalLight(0xcfe4ff, timeOfDay === 'night' ? 0.9 : 0.45);
    fill.position.set(-40, 48, -36);
    this.scene.add(fill);
  }

  private buildStadium(stadium: StadiumData, timeOfDay: TimeOfDay, quality: GraphicsQuality): void {
    // Pitch mesh (117 x 78m includes apron)
    const pitchTex = createPitchTexture(stadium);
    const pitchGeo = new THREE.PlaneGeometry(117, 78);
    const pitchMat = new THREE.MeshStandardMaterial({
      map: pitchTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    const pitch = new THREE.Mesh(pitchGeo, pitchMat);
    pitch.rotation.x = -Math.PI / 2;
    pitch.receiveShadow = true;
    this.scene.add(pitch);

    // Outer stadium deck ground
    const deck = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 190),
      new THREE.MeshStandardMaterial({ color: 0x161c22, roughness: 0.95 }),
    );
    deck.rotation.x = -Math.PI / 2;
    deck.position.y = -0.05;
    this.scene.add(deck);

    // LED perimeter ad boards
    this.adBoardTex = createAdBoardTexture(stadium);
    const boardMat = new THREE.MeshStandardMaterial({
      map: this.adBoardTex,
      emissiveMap: this.adBoardTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: timeOfDay === 'night' ? 0.55 : 0.25,
      roughness: 0.4,
    });
    const boardH = 1.05;
    const makeBoard = (w: number, x: number, z: number, rotY: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, boardH, 0.25), boardMat);
      m.position.set(x, boardH / 2, z);
      m.rotation.y = rotY;
      this.scene.add(m);
    };
    makeBoard(112, 0, -PITCH.HALF_WIDTH - 4.2, 0);
    makeBoard(112, 0, PITCH.HALF_WIDTH + 4.2, Math.PI);
    makeBoard(74, -PITCH.HALF_LENGTH - 5.2, 0, Math.PI / 2);
    makeBoard(74, PITCH.HALF_LENGTH + 5.2, 0, -Math.PI / 2);

    // Stadium stands (4 sloped tiers + upper ribbon)
    const crowdTex = createCrowdTexture(stadium);
    const standMat = new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.88 });
    const makeStand = (len: number, depth: number, h: number, x: number, z: number, rotY: number) => {
      const geo = new THREE.BoxGeometry(len, h, depth);
      const mesh = new THREE.Mesh(geo, standMat);
      mesh.position.set(x, h / 2 - 0.5, z);
      mesh.rotation.y = rotY;
      // Tilt slightly like tiered seating bowl
      mesh.rotateX(-0.32);
      this.scene.add(mesh);
    };
    // Keep camera side slightly lower so Tele Broadcast view is unobstructed
    makeStand(134, 18, 16, 0, -PITCH.HALF_WIDTH - 16, 0);
    makeStand(134, 14, 9, 0, PITCH.HALF_WIDTH + 17, Math.PI);
    makeStand(92, 18, 15, -PITCH.HALF_LENGTH - 17, 0, Math.PI / 2);
    makeStand(92, 18, 15, PITCH.HALF_LENGTH + 17, 0, -Math.PI / 2);

    // Roof canopy / dome rim
    if (stadium.roofStyle !== 'open') {
      const roofMat = new THREE.MeshStandardMaterial({ color: 0x26313d, roughness: 0.5, metalness: 0.45 });
      const backRoof = new THREE.Mesh(new THREE.BoxGeometry(142, 1.2, 20), roofMat);
      backRoof.position.set(0, 17.5, -PITCH.HALF_WIDTH - 15);
      this.scene.add(backRoof);
      const sideL = new THREE.Mesh(new THREE.BoxGeometry(20, 1.2, 102), roofMat);
      sideL.position.set(-PITCH.HALF_LENGTH - 16, 17, 0);
      this.scene.add(sideL);
      const sideR = new THREE.Mesh(new THREE.BoxGeometry(20, 1.2, 102), roofMat);
      sideR.position.set(PITCH.HALF_LENGTH + 16, 17, 0);
      this.scene.add(sideR);
    }

    // Floodlight towers
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0x3b4856, metalness: 0.6, roughness: 0.4 });
    const lampMat = new THREE.MeshBasicMaterial({ color: timeOfDay === 'day' ? 0xe5effa : 0xfff8df });
    const towers: Array<[number, number]> = [
      [-64, -44],
      [64, -44],
      [-64, 44],
      [64, 44],
    ];
    for (const [tx, tz] of towers) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.75, 29, quality === 'low' ? 6 : 8), pylonMat);
      pole.position.set(tx, 14.5, tz);
      this.scene.add(pole);
      const head = new THREE.Mesh(new THREE.BoxGeometry(6.5, 2.2, 1.4), lampMat);
      head.position.set(tx, 29.2, tz);
      head.lookAt(0, 0, 0);
      this.scene.add(head);
    }

    // Both Goals with 3D frame + net
    this.buildGoal(-1);
    this.buildGoal(1);

    // 4 Corner Flags
    const flagPoleMat = new THREE.MeshStandardMaterial({ color: 0xfde047 });
    const flagClothMat = new THREE.MeshStandardMaterial({ color: stadium.accentColor, side: THREE.DoubleSide });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.5, 6), flagPoleMat);
        pole.position.set(sx * PITCH.HALF_LENGTH, 0.75, sz * PITCH.HALF_WIDTH);
        this.scene.add(pole);
        const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.34), flagClothMat);
        cloth.position.set(sx * PITCH.HALF_LENGTH + 0.27, 1.32, sz * PITCH.HALF_WIDTH);
        this.scene.add(cloth);
        this.cornerFlags.push(cloth);
      }
    }
  }

  private buildGoal(sign: -1 | 1): void {
    const gx = sign * PITCH.HALF_LENGTH;
    const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.25 });
    const netTex = createNetTexture();
    const netMat = new THREE.MeshBasicMaterial({
      map: netTex,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const addPost = (z: number) => {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(PITCH.POST_RADIUS, PITCH.POST_RADIUS, PITCH.GOAL_HEIGHT, 10), postMat);
      p.position.set(gx, PITCH.GOAL_HEIGHT / 2, z);
      p.castShadow = true;
      this.scene.add(p);
    };
    addPost(-PITCH.GOAL_HALF_WIDTH);
    addPost(PITCH.GOAL_HALF_WIDTH);

    // Crossbar
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(PITCH.POST_RADIUS, PITCH.POST_RADIUS, PITCH.GOAL_WIDTH + 0.16, 10), postMat);
    bar.rotation.x = Math.PI / 2;
    bar.position.set(gx, PITCH.GOAL_HEIGHT, 0);
    bar.castShadow = true;
    this.scene.add(bar);

    // Back stanchions
    const backX = gx + sign * PITCH.GOAL_DEPTH;
    const backBar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, PITCH.GOAL_WIDTH, 8), postMat);
    backBar.rotation.x = Math.PI / 2;
    backBar.position.set(backX, PITCH.GOAL_HEIGHT, 0);
    this.scene.add(backBar);

    for (const sz of [-PITCH.GOAL_HALF_WIDTH, PITCH.GOAL_HALF_WIDTH]) {
      const bp = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, PITCH.GOAL_HEIGHT, 8), postMat);
      bp.position.set(backX, PITCH.GOAL_HEIGHT / 2, sz);
      this.scene.add(bp);
      const topSide = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, PITCH.GOAL_DEPTH, 8), postMat);
      topSide.rotation.z = Math.PI / 2;
      topSide.position.set(gx + sign * (PITCH.GOAL_DEPTH / 2), PITCH.GOAL_HEIGHT, sz);
      this.scene.add(topSide);
    }

    // Back net + roof net + side nets
    const backNet = new THREE.Mesh(new THREE.PlaneGeometry(PITCH.GOAL_WIDTH, PITCH.GOAL_HEIGHT, 8, 5), netMat);
    backNet.position.set(backX, PITCH.GOAL_HEIGHT / 2, 0);
    backNet.rotation.y = sign === 1 ? -Math.PI / 2 : Math.PI / 2;
    this.scene.add(backNet);
    this.netMeshes.push(backNet);

    const roofNet = new THREE.Mesh(new THREE.PlaneGeometry(PITCH.GOAL_DEPTH, PITCH.GOAL_WIDTH), netMat);
    roofNet.rotation.x = Math.PI / 2;
    roofNet.position.set(gx + sign * (PITCH.GOAL_DEPTH / 2), PITCH.GOAL_HEIGHT, 0);
    this.scene.add(roofNet);

    for (const sz of [-PITCH.GOAL_HALF_WIDTH, PITCH.GOAL_HALF_WIDTH]) {
      const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(PITCH.GOAL_DEPTH, PITCH.GOAL_HEIGHT), netMat);
      sideNet.position.set(gx + sign * (PITCH.GOAL_DEPTH / 2), PITCH.GOAL_HEIGHT / 2, sz);
      this.scene.add(sideNet);
    }
  }

  private buildBall(): void {
    const tex = createBallTexture();
    const geo = new THREE.SphereGeometry(PITCH.BALL_RADIUS * 1.45, 20, 20); // slightly boosted visual radius for broadcast clarity
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0.05 });
    this.ballMesh = new THREE.Mesh(geo, mat);
    this.ballMesh.castShadow = true;
    this.ballMesh.position.set(0, PITCH.BALL_RADIUS, 0);
    this.scene.add(this.ballMesh);

    // Crisp ground shadow under ball
    const shGeo = new THREE.CircleGeometry(0.45, 16);
    const shMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false });
    this.ballShadow = new THREE.Mesh(shGeo, shMat);
    this.ballShadow.rotation.x = -Math.PI / 2;
    this.ballShadow.position.y = 0.03;
    this.scene.add(this.ballShadow);
  }

  private buildWeather(weather: Weather): void {
    this.weatherType = weather;
    if (weather === 'clear') return;
    const count = weather === 'rain' ? 950 : 650;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 120;
      positions[i * 3 + 1] = Math.random() * 35;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 85;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: weather === 'rain' ? 0xbddcff : 0xf4f8fc,
      size: weather === 'rain' ? 0.25 : 0.42,
      transparent: true,
      opacity: weather === 'rain' ? 0.48 : 0.72,
    });
    this.weatherPoints = new THREE.Points(geo, mat);
    this.scene.add(this.weatherPoints);
  }

  private createPlayerRig(p: PlayerState, kit: KitColors): PlayerRig {
    const isGK = p.assignedPosition === 'GK';
    const primaryHex = isGK ? kit.gkPrimary : kit.primary;
    const secondaryHex = isGK ? kit.gkSecondary : kit.secondary;
    const shortsHex = isGK ? kit.gkSecondary : kit.shorts;
    const skinTones = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xf5cfa0];
    const skin = skinTones[(p.data.shirtNumber * 7) % skinTones.length];

    const root = new THREE.Group();

    const shirtMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(primaryHex), roughness: 0.62 });
    const trimMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(secondaryHex), roughness: 0.55 });
    const shortMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(shortsHex), roughness: 0.7 });
    const skinMat = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.65 });
    const sockMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(isGK ? kit.gkPrimary : kit.socks), roughness: 0.7 });
    const bootMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.45 });

    // Torso
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.62, 0.58), shirtMat);
    torso.position.y = 1.16;
    torso.castShadow = true;
    root.add(torso);

    // Shoulder/chest trim stripe
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.59), trimMat);
    stripe.position.y = 0.12;
    torso.add(stripe);

    // Shorts
    const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.28, 0.54), shortMat);
    shorts.position.y = -0.36;
    torso.add(shorts);

    // Head
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.21, 10, 10), skinMat);
    head.position.y = 0.52;
    head.castShadow = true;
    torso.add(head);

    // Legs
    const legGeo = new THREE.BoxGeometry(0.18, 0.68, 0.18);
    const makeLeg = (z: number) => {
      const leg = new THREE.Mesh(legGeo, sockMat);
      leg.position.set(0, 0.36, z);
      leg.castShadow = true;
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.18), bootMat);
      boot.position.set(0.06, -0.32, 0);
      leg.add(boot);
      root.add(leg);
      return leg;
    };
    const leftLeg = makeLeg(-0.14);
    const rightLeg = makeLeg(0.14);

    // Arms
    const armGeo = new THREE.BoxGeometry(0.15, 0.52, 0.15);
    const makeArm = (z: number) => {
      const arm = new THREE.Mesh(armGeo, skinMat);
      arm.position.set(0, 1.15, z);
      const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.2, 0.18), shirtMat);
      sleeve.position.y = 0.16;
      arm.add(sleeve);
      root.add(arm);
      return arm;
    };
    const leftArm = makeArm(-0.37);
    const rightArm = makeArm(0.37);

    // Grounded contact shadow disc
    const sh = new THREE.Mesh(
      new THREE.CircleGeometry(0.55, 14),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }),
    );
    sh.rotation.x = -Math.PI / 2;
    sh.position.y = 0.025;
    root.add(sh);

    // Controlled player ring (emerald/gold indicator)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.72, 0.94, 24),
      new THREE.MeshBasicMaterial({ color: 0x16e07f, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.04;
    ring.visible = false;
    root.add(ring);

    // Shot charge arc
    const chargeArc = new THREE.Mesh(
      new THREE.RingGeometry(0.98, 1.24, 20, 1, 0, Math.PI),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.92, depthWrite: false }),
    );
    chargeArc.rotation.x = -Math.PI / 2;
    chargeArc.position.y = 0.05;
    chargeArc.visible = false;
    root.add(chargeArc);

    this.scene.add(root);
    return { root, torso, leftLeg, rightLeg, leftArm, rightArm, ring, chargeArc };
  }

  public syncAndRender(state: MatchState, cameraMode: CameraMode, dt: number): void {
    if (this.disposed) return;
    this.clockTime += dt;

    // Scroll LED ad boards subtly
    if (this.adBoardTex) {
      this.adBoardTex.offset.x = (this.adBoardTex.offset.x + dt * 0.045) % 1;
    }

    // Flutter corner flags
    for (const f of this.cornerFlags) {
      f.rotation.y = Math.sin(this.clockTime * 3.5 + f.position.x) * 0.25;
    }

    // Update weather particles
    if (this.weatherPoints) {
      const attr = this.weatherPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const fallSpeed = this.weatherType === 'rain' ? 24 : 2.8;
      const drift = this.weatherType === 'rain' ? 2.5 : Math.sin(this.clockTime) * 1.4;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += drift * dt;
        arr[i + 1] -= fallSpeed * dt;
        if (arr[i + 1] < 0) {
          arr[i + 1] = 35;
          arr[i] = (Math.random() - 0.5) * 120;
        }
      }
      attr.needsUpdate = true;
    }

    // Determine whether displaying live state or replay frame
    const replayFrame = state.phase === 'replay' ? state.replayBuffer[state.replayPlaybackIndex] : null;
    const bPos = replayFrame ? replayFrame.ball : state.ball.pos;
    this.ballMesh.position.set(bPos.x, Math.max(PITCH.BALL_RADIUS * 1.4, bPos.y), bPos.z);
    this.ballMesh.rotation.z -= state.ball.vel.x * dt * 0.9;
    this.ballMesh.rotation.x += state.ball.vel.z * dt * 0.9;
    this.ballShadow.position.set(bPos.x, 0.03, bPos.z);
    const shScale = Math.max(0.45, 1.0 - bPos.y * 0.08);
    this.ballShadow.scale.set(shScale, shScale, 1);

    // Ripple goal nets on goal impact
    for (const net of this.netMeshes) {
      net.position.x += Math.sin(this.clockTime * 35) * state.ball.netRipple * 0.015;
    }

    // Sync all players (spawn new subs, hide subbed/red-carded)
    const activeIds = new Set<string>();
    for (const p of state.players) {
      activeIds.add(p.id);
      let rig = this.playerRigs.get(p.id);
      if (!rig) {
        const kit = p.team === 'home' ? state.homeKit : state.awayKit;
        rig = this.createPlayerRig(p, kit);
        this.playerRigs.set(p.id, rig);
      }

      const rfPlayer = replayFrame?.players.find((rp) => rp.id === p.id);
      // In a replay, go by the frame: a player who wasn't on the pitch then (came on later, or was already off) is hidden.
      const visible = replayFrame
        ? Boolean(rfPlayer) && !rfPlayer!.redCarded && !rfPlayer!.subbedOut
        : !p.subbedOut && !p.redCarded;
      rig.root.visible = visible;
      if (!visible) continue;

      const px = rfPlayer ? rfPlayer.x : p.pos.x;
      const pz = rfPlayer ? rfPlayer.z : p.pos.z;
      const facing = rfPlayer ? rfPlayer.facing : p.facing;
      const action = rfPlayer ? rfPlayer.action : p.action;
      const anim = rfPlayer ? rfPlayer.animPhase : p.animPhase;

      rig.root.position.set(px, 0, pz);
      rig.root.rotation.y = -facing; // Three.js +Y rotation vs atan2(z, x)

      const speed = Math.hypot(p.vel.x, p.vel.z);
      const stride = speed > 0.3 ? Math.sin(anim) * Math.min(0.85, speed * 0.1) : 0;

      // Reset poses
      rig.torso.rotation.set(0, 0, 0);
      rig.torso.position.y = 1.16;
      rig.leftLeg.rotation.set(0, 0, stride);
      rig.rightLeg.rotation.set(0, 0, -stride);
      rig.leftArm.rotation.set(0, 0, -stride * 0.8);
      rig.rightArm.rotation.set(0, 0, stride * 0.8);

      if (action === 'sprint') {
        rig.torso.rotation.z = -0.22;
      } else if (action === 'kick') {
        rig.rightLeg.rotation.z = 0.95;
        rig.torso.rotation.z = 0.15;
      } else if (action === 'slide') {
        rig.torso.rotation.z = 1.15;
        rig.torso.position.y = 0.45;
      } else if (action === 'gk-dive-left' || action === 'gk-dive-right') {
        rig.torso.rotation.x = action === 'gk-dive-left' ? -1.1 : 1.1;
        rig.torso.position.y = 0.68;
        rig.leftArm.rotation.x = -1.6;
        rig.rightArm.rotation.x = 1.6;
      } else if (action === 'celebrate') {
        rig.torso.position.y = 1.16 + Math.abs(Math.sin(anim * 1.4)) * 0.25;
        rig.leftArm.rotation.x = -2.4;
        rig.rightArm.rotation.x = 2.4;
      } else if (action === 'fall') {
        rig.torso.rotation.z = 1.25;
        rig.torso.position.y = 0.38;
      }

      // Controlled indicator + shot charge ring
      rig.ring.visible = !replayFrame && p.isControlled;
      if (rig.ring.visible) {
        (rig.ring.material as THREE.MeshBasicMaterial).color.setHex(p.hasBall ? 0xfacc15 : 0x16e07f);
      }
      rig.chargeArc.visible = !replayFrame && p.isControlled && p.hasBall && state.chargePower > 0.05;
      if (rig.chargeArc.visible) {
        const s = 0.8 + state.chargePower * 0.55;
        rig.chargeArc.scale.set(s, s, 1);
      }
    }

    // Update camera smoothly
    this.updateCamera(state, cameraMode, bPos, dt, Boolean(replayFrame));

    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(
    state: MatchState,
    mode: CameraMode,
    bPos: { x: number; y: number; z: number },
    dt: number,
    isReplay: boolean,
  ): void {
    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3(bPos.x * 0.9, 0.5, bPos.z * 0.72);

    if (state.phase === 'penalty-shootout') {
      targetPos.set(PITCH.HALF_LENGTH - 22.5, 4.4, 0.0);
      targetLook.set(PITCH.HALF_LENGTH, 1.3, 0);
    } else if (isReplay) {
      const ang = this.clockTime * 0.45;
      targetPos.set(bPos.x + Math.cos(ang) * 18, 9.5, bPos.z + Math.sin(ang) * 18);
      targetLook.set(bPos.x, 1.1, bPos.z);
    } else if (mode === 'tele') {
      const boxZoom = Math.abs(bPos.x) > 32 ? 0.88 : 1.0;
      targetPos.set(bPos.x * 0.78, 25.5 * boxZoom, 38.5 * boxZoom + bPos.z * 0.35);
      targetLook.set(bPos.x * 0.92, 0.6, bPos.z * 0.55);
    } else if (mode === 'dynamic') {
      targetPos.set(bPos.x * 0.86, 15.5, 25.5 + bPos.z * 0.48);
      targetLook.set(bPos.x, 0.8, bPos.z * 0.75);
    } else if (mode === 'pro') {
      // Sit behind the ball relative to the user's attacking direction (home when spectating).
      const dir = state.settings.controlSide === 'away' ? -state.homeAttackDir : state.homeAttackDir;
      targetPos.set(bPos.x - dir * 16.5, 8.2, bPos.z * 0.85);
      targetLook.set(bPos.x + dir * 14, 1.0, bPos.z * 0.65);
    } else {
      // tactical overhead
      targetPos.set(bPos.x * 0.42, 62, 22);
      targetLook.set(bPos.x * 0.5, 0, 0);
    }

    const lerpRate = Math.min(1, dt * (isReplay ? 3.5 : 4.6));
    this.camPos.lerp(targetPos, lerpRate);
    this.camLook.lerp(targetLook, lerpRate);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  public resize(): void {
    if (this.disposed) return;
    const width = Math.max(320, this.container.clientWidth || 1280);
    const height = Math.max(240, this.container.clientHeight || 720);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    // material.dispose() does not release its textures in three.js, so collect them first.
    const textures = new Set<THREE.Texture>();
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (mat) {
        const mats = Array.isArray(mat) ? mat : [mat];
        for (const m of mats) {
          for (const v of Object.values(m)) {
            if (v instanceof THREE.Texture) textures.add(v);
          }
          m.dispose();
        }
      }
    });
    textures.forEach((t) => t.dispose());
    this.adBoardTex = null;
    this.playerRigs.clear();
    this.renderer.dispose();
    try {
      this.renderer.forceContextLoss();
    } catch {
      /* context may already be gone */
    }
    this.renderer.domElement.remove();
  }
}
