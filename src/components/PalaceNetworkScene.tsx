import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

interface PalaceNetworkSceneProps {
  /** 0 = dark intro ramp-up, 1 = full luminous active scene */
  intensity?: number;
  onWebglState?: (mode: 'webgl' | 'fallback', isSoftwareGl: boolean) => void;
}

// Pre-allocated math helpers outside the render loop (zero GC churn per frame)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _scale = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

const BRAND_NAVY = 0x06132f;
const BRAND_ROYAL = 0x0757d9;
const BRAND_ELECTRIC = 0x078bff;
const BRAND_CYAN = 0x00d4ff;

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function NetworkSvgFallback() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden select-none palace-auth-gradient"
    >
      {/* Ambient Royal Blue & Cyan glows */}
      <div className="palace-orb-royal absolute -top-28 -left-24 h-[28rem] w-[28rem] rounded-full bg-[#0757D9]/35 blur-3xl" />
      <div className="palace-orb-cyan absolute -bottom-32 -right-24 h-[30rem] w-[30rem] rounded-full bg-[#00D4FF]/25 blur-3xl" />
      <div className="palace-orb-royal absolute top-1/3 left-1/2 -translate-x-1/2 h-80 w-80 rounded-full bg-[#078BFF]/15 blur-3xl" />

      {/* Perspective floor grid */}
      <div className="palace-fallback-grid absolute inset-x-0 bottom-0 h-[48vh]" />

      {/* Fiber lines, Wi-Fi arcs, broadcast rings */}
      <svg
        className="absolute inset-0 h-full w-full opacity-55"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        <defs>
          <linearGradient id="palace-fiber-a" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0757D9" stopOpacity="0.1" />
            <stop offset="45%" stopColor="#078BFF" stopOpacity="0.7" />
            <stop offset="100%" stopColor="#00D4FF" stopOpacity="0.2" />
          </linearGradient>
          <linearGradient id="palace-fiber-b" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#00D4FF" stopOpacity="0.15" />
            <stop offset="50%" stopColor="#078BFF" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#0757D9" stopOpacity="0.12" />
          </linearGradient>
        </defs>

        {/* Cable TV fiber arcs */}
        <path
          d="M -60 220 Q 360 70 720 260 T 1500 170"
          stroke="url(#palace-fiber-a)"
          strokeWidth="1.5"
          className="palace-net-line"
        />
        <path
          d="M -40 690 Q 430 500 840 700 T 1520 520"
          stroke="url(#palace-fiber-b)"
          strokeWidth="1.5"
          className="palace-net-line"
        />
        <path
          d="M 140 -30 Q 290 380 560 560 T 1260 940"
          stroke="url(#palace-fiber-a)"
          strokeWidth="1"
          className="palace-net-line"
        />
        <path
          d="M 1290 -30 Q 1060 350 860 520 T 260 940"
          stroke="url(#palace-fiber-b)"
          strokeWidth="1"
          className="palace-net-line"
        />

        {/* Wi-Fi broadcast rings */}
        <g transform="translate(240 280)" stroke="#00D4FF" strokeOpacity="0.28" strokeWidth="1.5">
          <path d="M -32 0 A 32 32 0 0 1 32 0" />
          <path d="M -58 0 A 58 58 0 0 1 58 0" />
          <path d="M -86 0 A 86 86 0 0 1 86 0" />
        </g>
        <g transform="translate(1200 610)" stroke="#078BFF" strokeOpacity="0.25" strokeWidth="1.5">
          <path d="M -32 0 A 32 32 0 0 1 32 0" />
          <path d="M -58 0 A 58 58 0 0 1 58 0" />
          <path d="M -86 0 A 86 86 0 0 1 86 0" />
        </g>

        {/* Network nodes */}
        <circle cx="240" cy="180" r="4" fill="#00D4FF" className="palace-net-node" />
        <circle cx="720" cy="260" r="4.5" fill="#078BFF" className="palace-net-node" />
        <circle cx="1150" cy="200" r="3.5" fill="#00D4FF" className="palace-net-node" />
        <circle cx="430" cy="595" r="4" fill="#078BFF" className="palace-net-node" />
        <circle cx="860" cy="520" r="4.5" fill="#00D4FF" className="palace-net-node" />
        <circle cx="1200" cy="610" r="4" fill="#FFFFFF" className="palace-net-node" />
        <circle cx="560" cy="560" r="3.5" fill="#00D4FF" className="palace-net-node" />
      </svg>
    </div>
  );
}

export function PalaceNetworkScene({ onWebglState }: PalaceNetworkSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onWebglStateRef = useRef(onWebglState);
  onWebglStateRef.current = onWebglState;

  const [useFallback, setUseFallback] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setUseFallback(true);
      onWebglStateRef.current?.('fallback', false);
      return;
    }

    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setUseFallback(true);
      onWebglStateRef.current?.('fallback', isSoftwareGl);
      return;
    }

    onWebglStateRef.current?.('webgl', isSoftwareGl);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setClearColor(BRAND_NAVY, 1);

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BRAND_NAVY);
    scene.fog = new THREE.FogExp2(BRAND_NAVY, 0.032);

    // Procedural Studio Environment Reflection Map
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      120,
    );
    camera.position.set(0, 1.4, 17);

    // Warm/Cool Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0x70d6ff, 0x06132f, 1.1);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.4);
    keyLight.position.set(8, 12, 14);
    scene.add(keyLight);

    const cyanRim = new THREE.PointLight(BRAND_CYAN, 26, 48, 1.4);
    cyanRim.position.set(-9, 5, 4);
    scene.add(cyanRim);

    const royalFill = new THREE.PointLight(BRAND_ROYAL, 28, 48, 1.4);
    royalFill.position.set(9, -3, 2);
    scene.add(royalFill);

    // Root parallax group
    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    // Disposable tracking lists
    const disposablesGeo: THREE.BufferGeometry[] = [];
    const disposablesMat: THREE.Material[] = [];

    // 1. Receding 3D Perspective Grid (Cable & Broadband infrastructure plane)
    const gridHelper = new THREE.GridHelper(64, 36, BRAND_ELECTRIC, 0x0d2d6b);
    gridHelper.position.set(0, -6.5, -6);
    const gridMats = Array.isArray(gridHelper.material)
      ? gridHelper.material
      : [gridHelper.material];
    for (const m of gridMats) {
      m.transparent = true;
      m.opacity = 0.28;
      disposablesMat.push(m);
    }
    disposablesGeo.push(gridHelper.geometry);
    worldGroup.add(gridHelper);

    // 2. Digital Broadcast Gyroscope Rings (Cable TV transmission motif)
    const broadcastGroup = new THREE.Group();
    broadcastGroup.position.set(0, 0.2, -9.5);
    const ringGeoA = new THREE.TorusGeometry(6.8, 0.032, 12, 120);
    const ringMatA = new THREE.MeshStandardMaterial({
      color: BRAND_ELECTRIC,
      emissive: BRAND_ROYAL,
      emissiveIntensity: 0.9,
      roughness: 0.25,
      metalness: 0.85,
      transparent: true,
      opacity: 0.45,
    });
    const ringA = new THREE.Mesh(ringGeoA, ringMatA);
    ringA.rotation.x = 1.05;
    ringA.rotation.y = 0.28;
    broadcastGroup.add(ringA);

    const ringGeoB = new THREE.TorusGeometry(9.2, 0.025, 10, 128);
    const ringMatB = new THREE.MeshStandardMaterial({
      color: BRAND_CYAN,
      emissive: BRAND_CYAN,
      emissiveIntensity: 0.75,
      roughness: 0.3,
      metalness: 0.8,
      transparent: true,
      opacity: 0.28,
    });
    const ringB = new THREE.Mesh(ringGeoB, ringMatB);
    ringB.rotation.x = -0.82;
    ringB.rotation.z = 0.4;
    broadcastGroup.add(ringB);

    disposablesGeo.push(ringGeoA, ringGeoB);
    disposablesMat.push(ringMatA, ringMatB);
    worldGroup.add(broadcastGroup);

    // 3. Interconnected 3D Network Nodes (InstancedMesh)
    const nodeCount = 42;
    interface NetNode {
      base: THREE.Vector3;
      pos: THREE.Vector3;
      phase: number;
      speed: number;
      radius: number;
    }
    const nodes: NetNode[] = [];
    for (let i = 0; i < nodeCount; i++) {
      // Deterministic-feeling spread framing the center cleanly
      const angle = (i / nodeCount) * Math.PI * 2 + (i % 3) * 0.7;
      const ringRadius = 4.8 + (i % 5) * 2.55 + (Math.sin(i * 1.9) * 0.9);
      const x = Math.cos(angle) * ringRadius * 1.35;
      const y = Math.sin(angle * 1.15) * (ringRadius * 0.52) + Math.sin(i * 2.3) * 1.1;
      const z = -12 + ((i * 7) % 16) * 1.05;
      const base = new THREE.Vector3(x, y, z);
      nodes.push({
        base,
        pos: base.clone(),
        phase: i * 0.63,
        speed: 0.35 + (i % 4) * 0.12,
        radius: 0.11 + (i % 3) * 0.045,
      });
    }

    const nodeGeo = new THREE.SphereGeometry(1, 14, 14);
    const nodeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: BRAND_CYAN,
      emissiveIntensity: 1.4,
      roughness: 0.2,
      metalness: 0.3,
    });
    const nodeMesh = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
    nodeMesh.frustumCulled = false;
    const nodeColor = new THREE.Color();
    for (let i = 0; i < nodeCount; i++) {
      nodeColor.setHex(i % 3 === 0 ? BRAND_CYAN : i % 3 === 1 ? BRAND_ELECTRIC : 0xd8f3ff);
      nodeMesh.setColorAt(i, nodeColor);
    }
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
    disposablesGeo.push(nodeGeo);
    disposablesMat.push(nodeMat);
    worldGroup.add(nodeMesh);

    // 4. Connection Edges between nearby nodes
    interface NetEdge {
      a: number;
      b: number;
      speed: number;
      offset: number;
    }
    const edges: NetEdge[] = [];
    const maxEdgeDist = 7.4;
    for (let i = 0; i < nodeCount; i++) {
      let connections = 0;
      for (let j = i + 1; j < nodeCount; j++) {
        if (connections >= 3) break;
        const d = nodes[i].base.distanceTo(nodes[j].base);
        if (d < maxEdgeDist) {
          edges.push({
            a: i,
            b: j,
            speed: 0.22 + ((i + j) % 5) * 0.09,
            offset: ((i * 3 + j) % 10) / 10,
          });
          connections++;
        }
      }
    }

    const edgePositions = new Float32Array(edges.length * 2 * 3);
    const edgeColors = new Float32Array(edges.length * 2 * 3);
    const cRoyal = new THREE.Color(BRAND_ROYAL);
    const cCyan = new THREE.Color(BRAND_CYAN);
    for (let i = 0; i < edges.length; i++) {
      const col = i % 2 === 0 ? cRoyal : cCyan;
      edgeColors[i * 6 + 0] = col.r;
      edgeColors[i * 6 + 1] = col.g;
      edgeColors[i * 6 + 2] = col.b;
      edgeColors[i * 6 + 3] = BRAND_ELECTRIC === 0x078bff ? 0.03 : col.r;
      edgeColors[i * 6 + 4] = 0.54;
      edgeColors[i * 6 + 5] = 1.0;
    }
    const edgeGeo = new THREE.BufferGeometry();
    edgeGeo.setAttribute('position', new THREE.BufferAttribute(edgePositions, 3));
    edgeGeo.setAttribute('color', new THREE.BufferAttribute(edgeColors, 3));
    const edgeMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const edgeLines = new THREE.LineSegments(edgeGeo, edgeMat);
    edgeLines.frustumCulled = false;
    disposablesGeo.push(edgeGeo);
    disposablesMat.push(edgeMat);
    worldGroup.add(edgeLines);

    // 5. Traveling Broadband Data Packets (InstancedMesh)
    const packetCount = Math.min(edges.length, 46);
    const packetGeo = new THREE.OctahedronGeometry(0.09, 0);
    const packetMat = new THREE.MeshBasicMaterial({
      color: BRAND_CYAN,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const packetMesh = new THREE.InstancedMesh(packetGeo, packetMat, packetCount);
    packetMesh.frustumCulled = false;
    disposablesGeo.push(packetGeo);
    disposablesMat.push(packetMat);
    worldGroup.add(packetMesh);

    // 6. Fiber-Optic Cable TV Conduits + Moving Light Pulses
    const fiberCurves: THREE.CatmullRomCurve3[] = [
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-22, 4.5, -11),
        new THREE.Vector3(-9, 6.2, -5.5),
        new THREE.Vector3(0, 3.0, -7.5),
        new THREE.Vector3(10, 5.2, -4.5),
        new THREE.Vector3(23, 2.8, -12),
      ]),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-23, -4.2, -8),
        new THREE.Vector3(-10, -1.6, -4),
        new THREE.Vector3(1, -4.5, -6),
        new THREE.Vector3(11, -1.2, -3.5),
        new THREE.Vector3(22, -4.8, -10),
      ]),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-18, 7.2, -13),
        new THREE.Vector3(-6, 1.5, -10),
        new THREE.Vector3(5, -2.5, -9),
        new THREE.Vector3(19, 6.0, -14),
      ]),
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(-20, -6.0, -14),
        new THREE.Vector3(-5, 3.2, -11),
        new THREE.Vector3(6, 4.2, -10),
        new THREE.Vector3(21, -5.2, -13),
      ]),
    ];

    const fiberMat = new THREE.MeshStandardMaterial({
      color: BRAND_ROYAL,
      emissive: BRAND_ELECTRIC,
      emissiveIntensity: 0.75,
      roughness: 0.25,
      metalness: 0.7,
      transparent: true,
      opacity: 0.42,
    });
    disposablesMat.push(fiberMat);

    for (const curve of fiberCurves) {
      const tubeGeo = new THREE.TubeGeometry(curve, 64, 0.042, 8, false);
      const tube = new THREE.Mesh(tubeGeo, fiberMat);
      disposablesGeo.push(tubeGeo);
      worldGroup.add(tube);
    }

    // Light pulses traveling along fiber-optic TV cables
    const pulsesPerFiber = 3;
    const totalPulses = fiberCurves.length * pulsesPerFiber;
    const pulseGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.95, 8);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: BRAND_CYAN,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pulseMesh = new THREE.InstancedMesh(pulseGeo, pulseMat, totalPulses);
    pulseMesh.frustumCulled = false;
    disposablesGeo.push(pulseGeo);
    disposablesMat.push(pulseMat);
    worldGroup.add(pulseMesh);

    // 7. Animated Concentric Wi-Fi Signal Wave Hubs
    interface WifiWave {
      mesh: THREE.Mesh;
      mat: THREE.MeshBasicMaterial;
      phase: number;
    }
    const wifiWaves: WifiWave[] = [];
    const wifiHubConfigs = [
      { pos: new THREE.Vector3(-10.5, 2.2, -6.5), rotZ: -0.25 },
      { pos: new THREE.Vector3(10.8, -1.5, -5.8), rotZ: 0.22 },
    ];
    const arcGeo = new THREE.TorusGeometry(1, 0.03, 10, 48, Math.PI * 0.65);
    disposablesGeo.push(arcGeo);

    for (const hub of wifiHubConfigs) {
      const hubGroup = new THREE.Group();
      hubGroup.position.copy(hub.pos);
      hubGroup.rotation.z = hub.rotZ;

      const emitterGeo = new THREE.SphereGeometry(0.18, 12, 12);
      const emitterMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      hubGroup.add(new THREE.Mesh(emitterGeo, emitterMat));
      disposablesGeo.push(emitterGeo);
      disposablesMat.push(emitterMat);

      for (let w = 0; w < 3; w++) {
        const wMat = new THREE.MeshBasicMaterial({
          color: w % 2 === 0 ? BRAND_CYAN : BRAND_ELECTRIC,
          transparent: true,
          opacity: 0.6,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        const arc = new THREE.Mesh(arcGeo, wMat);
        arc.rotation.z = Math.PI * 0.175;
        hubGroup.add(arc);
        disposablesMat.push(wMat);
        wifiWaves.push({ mesh: arc, mat: wMat, phase: w / 3 });
      }
      worldGroup.add(hubGroup);
    }

    // 8. Ambient Floating Particles (High-speed signal dust)
    const particleCount = 190;
    const pPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      pPositions[i * 3 + 0] = (Math.random() - 0.5) * 44;
      pPositions[i * 3 + 1] = (Math.random() - 0.5) * 24;
      pPositions[i * 3 + 2] = -22 + Math.random() * 28;
    }
    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const particleMat = new THREE.PointsMaterial({
      color: BRAND_CYAN,
      size: 0.11,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    disposablesGeo.push(particleGeo);
    disposablesMat.push(particleMat);
    worldGroup.add(particles);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Pointer tracking (mutable refs, zero React re-renders)
    const pointer = { x: 0, y: 0 };
    const handlePointerMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      pointer.y = -(e.clientY / Math.max(1, window.innerHeight)) * 2 + 1;
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });

    const handleResize = () => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    let disposed = false;
    let frameId = 0;
    let contextLost = false;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      contextLost = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      setUseFallback(true);
      onWebglStateRef.current?.('fallback', isSoftwareGl);
    };
    const handleContextRestored = () => {
      contextLost = false;
      setUseFallback(false);
      onWebglStateRef.current?.('webgl', isSoftwareGl);
      lastTime = performance.now();
      tick();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const startTime = performance.now();
    let lastTime = startTime;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed || contextLost) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    const posAttr = edgeGeo.getAttribute('position') as THREE.BufferAttribute;

    function tick() {
      if (disposed || contextLost) return;

      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const elapsed = (now - startTime) / 1000;

      // Damped mouse-responsive parallax
      const targetRotY = pointer.x * 0.14;
      const targetRotX = -pointer.y * 0.08;
      worldGroup.rotation.y = THREE.MathUtils.damp(worldGroup.rotation.y, targetRotY, 2.5, dt);
      worldGroup.rotation.x = THREE.MathUtils.damp(worldGroup.rotation.x, targetRotX, 2.5, dt);

      camera.position.x = THREE.MathUtils.damp(camera.position.x, pointer.x * 1.15, 2.2, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, 1.4 + pointer.y * 0.7, 2.2, dt);
      camera.lookAt(0, 0, -4);

      // Gentle broadcast ring rotation
      ringA.rotation.z = elapsed * 0.12;
      ringB.rotation.y = -elapsed * 0.09;
      particles.rotation.y = elapsed * 0.025;

      // Update floating network nodes
      for (let i = 0; i < nodeCount; i++) {
        const n = nodes[i];
        n.pos.x = n.base.x + Math.sin(elapsed * n.speed + n.phase) * 0.45;
        n.pos.y = n.base.y + Math.cos(elapsed * n.speed * 0.8 + n.phase) * 0.35;
        n.pos.z = n.base.z + Math.sin(elapsed * 0.25 + n.phase) * 0.3;
        const pulseScale = n.radius * (1 + Math.sin(elapsed * 1.8 + n.phase) * 0.18);
        _scale.set(pulseScale, pulseScale, pulseScale);
        _quat.identity();
        _mat4.compose(n.pos, _quat, _scale);
        nodeMesh.setMatrixAt(i, _mat4);
      }
      nodeMesh.instanceMatrix.needsUpdate = true;

      // Update edge line endpoints
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        const a = nodes[e.a].pos;
        const b = nodes[e.b].pos;
        const idx = i * 6;
        arr[idx + 0] = a.x;
        arr[idx + 1] = a.y;
        arr[idx + 2] = a.z;
        arr[idx + 3] = b.x;
        arr[idx + 4] = b.y;
        arr[idx + 5] = b.z;
      }
      posAttr.needsUpdate = true;

      // Update broadband data packets traveling across edges
      for (let i = 0; i < packetCount; i++) {
        const e = edges[i];
        const t = (elapsed * e.speed + e.offset) % 1;
        _vecA.lerpVectors(nodes[e.a].pos, nodes[e.b].pos, t);
        _scale.setScalar(1.0 + Math.sin(t * Math.PI) * 0.65);
        _quat.setFromEuler(
          new THREE.Euler(elapsed * 2 + i, elapsed * 1.6, 0),
        );
        _mat4.compose(_vecA, _quat, _scale);
        packetMesh.setMatrixAt(i, _mat4);
      }
      packetMesh.instanceMatrix.needsUpdate = true;

      // Update fiber-optic Cable TV light pulses
      let pIdx = 0;
      for (let f = 0; f < fiberCurves.length; f++) {
        const curve = fiberCurves[f];
        for (let k = 0; k < pulsesPerFiber; k++) {
          const speed = 0.14 + f * 0.025;
          const t = (elapsed * speed + k / pulsesPerFiber + f * 0.17) % 1;
          curve.getPointAt(t, _vecA);
          curve.getTangentAt(t, _vecB).normalize();
          _quat.setFromUnitVectors(_up, _vecB);
          _vecC.set(1, 0.85 + Math.sin(t * Math.PI) * 0.6, 1);
          _mat4.compose(_vecA, _quat, _vecC);
          pulseMesh.setMatrixAt(pIdx++, _mat4);
        }
      }
      pulseMesh.instanceMatrix.needsUpdate = true;

      // Update expanding concentric Wi-Fi waves
      for (let i = 0; i < wifiWaves.length; i++) {
        const w = wifiWaves[i];
        const cycle = (elapsed * 0.42 + w.phase) % 1;
        const sc = 0.55 + cycle * 2.55;
        w.mesh.scale.setScalar(sc);
        w.mat.opacity = Math.sin(cycle * Math.PI) * 0.68;
      }

      // Smooth forward grid scroll feel
      gridHelper.position.z = -6 + ((elapsed * 1.1) % 1.777);

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      for (const g of disposablesGeo) g.dispose();
      for (const m of disposablesMat) m.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (useFallback) {
    return <NetworkSvgFallback />;
  }

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 overflow-hidden bg-[#06132F] pointer-events-none"
    />
  );
}
