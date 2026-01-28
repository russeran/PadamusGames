import * as THREE from "three";

export const initPokerScene = (canvas: HTMLCanvasElement) => {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0f14);

  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 9.5, 12.5);
  camera.lookAt(0, 0, 0);

  const ambient = new THREE.AmbientLight(0xffffff, 0.5);
  scene.add(ambient);

  const spotlight = new THREE.SpotLight(0xfff2d6, 1.8, 60, Math.PI / 6, 0.3);
  spotlight.position.set(6, 14, 8);
  spotlight.castShadow = true;
  spotlight.shadow.mapSize.set(1024, 1024);
  scene.add(spotlight);

  const tableGroup = new THREE.Group();
  tableGroup.scale.set(1.35, 1, 0.95);
  scene.add(tableGroup);

  const baseGeometry = new THREE.CylinderGeometry(4.6, 4.9, 1.6, 48);
  const baseMaterial = new THREE.MeshStandardMaterial({
    color: 0x1a1a1a,
    roughness: 0.65,
    metalness: 0.2,
  });
  const base = new THREE.Mesh(baseGeometry, baseMaterial);
  base.position.set(0, -1.3, 0);
  base.castShadow = true;
  base.receiveShadow = true;
  tableGroup.add(base);

  const tableGeometry = new THREE.CylinderGeometry(5.2, 5.6, 0.55, 64);
  const tableMaterial = new THREE.MeshStandardMaterial({
    color: 0x1c3f2a,
    roughness: 0.7,
    metalness: 0.05,
  });
  const table = new THREE.Mesh(tableGeometry, tableMaterial);
  table.position.set(0, -0.35, 0);
  table.castShadow = true;
  table.receiveShadow = true;
  tableGroup.add(table);

  const feltGeometry = new THREE.CylinderGeometry(4.8, 4.9, 0.08, 64);
  const feltMaterial = new THREE.MeshStandardMaterial({
    color: 0x1f5b35,
    roughness: 0.9,
    metalness: 0.0,
  });
  const felt = new THREE.Mesh(feltGeometry, feltMaterial);
  felt.position.set(0, -0.02, 0);
  felt.receiveShadow = true;
  tableGroup.add(felt);

  const rimGeometry = new THREE.TorusGeometry(5.35, 0.22, 24, 96);
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: 0x131313,
    roughness: 0.35,
    metalness: 0.4,
  });
  const rim = new THREE.Mesh(rimGeometry, rimMaterial);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.05;
  rim.castShadow = true;
  rim.receiveShadow = true;
  tableGroup.add(rim);

  const legGeometry = new THREE.CylinderGeometry(0.18, 0.24, 1.8, 18);
  const legMaterial = new THREE.MeshStandardMaterial({
    color: 0x101010,
    roughness: 0.5,
    metalness: 0.35,
  });
  const legPositions = [
    [2.6, -2.5, 2.6],
    [-2.6, -2.5, 2.6],
    [2.6, -2.5, -2.6],
    [-2.6, -2.5, -2.6],
  ];
  legPositions.forEach(([x, y, z]) => {
    const leg = new THREE.Mesh(legGeometry, legMaterial);
    leg.position.set(x, y, z);
    leg.castShadow = true;
    leg.receiveShadow = true;
    tableGroup.add(leg);
  });

  const floorGeometry = new THREE.CircleGeometry(12, 64);
  const floorMaterial = new THREE.MeshStandardMaterial({
    color: 0x0f1318,
    roughness: 0.95,
    metalness: 0.0,
  });
  const floor = new THREE.Mesh(floorGeometry, floorMaterial);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -3.4;
  floor.receiveShadow = true;
  scene.add(floor);

  let animationFrame = 0;

  const resize = () => {
    const { clientWidth, clientHeight } = canvas;
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
  };

  const animate = () => {
    animationFrame = requestAnimationFrame(animate);
    renderer.render(scene, camera);
  };

  resize();
  animate();

  window.addEventListener("resize", resize);

  return () => {
    cancelAnimationFrame(animationFrame);
    window.removeEventListener("resize", resize);
    renderer.dispose();
  };
};
