import { useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import { airportGeometry } from '../globe/world/models';

// Reuse one context and copy a still frame only when the airport model changes.
let renderer: THREE.WebGLRenderer | undefined;

export function AirportPreview({ step }: { step: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!, aspect = canvas.width / canvas.height;
    renderer ??= new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(canvas.width, canvas.height, false);
    const scene = new THREE.Scene(), sun = new THREE.DirectionalLight(0xffefd6, 2.1);
    sun.position.set(-2, 4, 1);
    const geometry = airportGeometry(step), material = new THREE.MeshLambertMaterial({ vertexColors: true });
    scene.add(new THREE.Mesh(geometry, material), sun, new THREE.HemisphereLight(0xe4f3ff, 0x8794ae, 1.65));

    // Fit the projected silhouette, including the control tower.
    const camera = new THREE.OrthographicCamera(-aspect, aspect, 1, -1, 0.1, 10);
    camera.position.set(0.85, 2.4, 3);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    const bounds = new THREE.Box3(), point = new THREE.Vector3(), positions = geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) bounds.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(camera.matrixWorldInverse));
    const size = bounds.getSize(point);
    camera.zoom = 1.75 / Math.max(size.x / aspect, size.y);
    const center = bounds.getCenter(point);
    camera.translateX(center.x);
    camera.translateY(center.y);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(renderer.domElement, 0, 0);
    geometry.dispose();
    material.dispose();
  }, [step]);
  return <canvas ref={ref} className="airport-preview" width={860} height={440} aria-hidden="true" />;
}
