import React, { useEffect, useRef } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import * as THREE from 'three';

const SCENE_TINTS: Record<string, { x: number; y: number; tint: string }> = {
  AUTH: { x: 0.0, y: 0.0, tint: '#E7DCC8' },
  MAINTENANCE: { x: -0.35, y: 0.1, tint: '#EAE0CD' },
  GATEPASS: { x: 0.15, y: 0.2, tint: '#E9DDD0' },
  RENT: { x: 0.35, y: -0.1, tint: '#ECE2CE' },
  COPILOT: { x: 0.0, y: 0.25, tint: '#E8DBD2' },
  PEOPLE: { x: -0.2, y: -0.15, tint: '#EBE0CC' },
  OPS: { x: 0.25, y: 0.15, tint: '#EAE0D2' },
};

/**
 * Moderated Animated 3D Pale Silk-Wave Background (WebGL Shader via Three.js)
 * Smooth undulating procedural wave surface in pale alabaster, pearl, and soft mist
 * with subtle pointer parallax, capped DPR (<= 2), and reduced-motion support.
 */
export function Pale3DBackdrop({ activeScene }: { activeScene: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const targetRef = useRef(SCENE_TINTS[activeScene] ?? SCENE_TINTS.AUTH!);

  useEffect(() => {
    targetRef.current = SCENE_TINTS[activeScene] ?? SCENE_TINTS.AUTH!;
  }, [activeScene]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !hostRef.current) return;

    const container = hostRef.current;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#F3EBDD');

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    camera.position.set(0, 3.2, 8.2);
    camera.lookAt(0, 0, -1);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const geometry = new THREE.PlaneGeometry(26, 18, 84, 56);

    const uniforms = {
      uTime: { value: 0 },
      uPointer: { value: new THREE.Vector2(0, 0) },
      uBaseColor: { value: new THREE.Color('#F3EBDD') },
      uCrestColor: { value: new THREE.Color('#FAF5EC') },
      uTintColor: { value: new THREE.Color('#E7DCC8') },
    };

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: `
        varying vec2 vUv;
        varying float vElevation;
        uniform float uTime;
        uniform vec2 uPointer;

        void main() {
          vUv = uv;
          vec3 pos = position;

          float wave1 = sin(pos.x * 0.42 + uTime * 0.45) * cos(pos.y * 0.36 + uTime * 0.32) * 0.55;
          float wave2 = sin(pos.x * 0.85 - uTime * 0.28 + pos.y * 0.5) * 0.22;
          float pointerShift = sin((pos.x - uPointer.x * 4.0) * 0.3) * 0.18;

          float elevation = wave1 + wave2 + pointerShift;
          pos.z += elevation;
          vElevation = elevation;

          gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        varying float vElevation;
        uniform vec3 uBaseColor;
        uniform vec3 uCrestColor;
        uniform vec3 uTintColor;

        void main() {
          float crestMix = smoothstep(-0.65, 0.75, vElevation);
          float tintMix = smoothstep(0.15, 0.95, vUv.y * 0.7 + crestMix * 0.35);

          vec3 col = mix(uBaseColor, uTintColor, tintMix * 0.75);
          col = mix(col, uCrestColor, crestMix * 0.65);

          // Soft radial vignette toward warm alabaster edge
          float dist = distance(vUv, vec2(0.5, 0.45));
          col = mix(col, uBaseColor, smoothstep(0.38, 0.82, dist) * 0.55);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.DoubleSide,
    });

    const waveMesh = new THREE.Mesh(geometry, material);
    waveMesh.rotation.x = -Math.PI * 0.34;
    waveMesh.position.set(0, -0.4, -1.5);
    scene.add(waveMesh);

    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: MouseEvent) => {
      pointerX = (e.clientX / window.innerWidth - 0.5) * 1.4;
      pointerY = (e.clientY / window.innerHeight - 0.5) * 1.0;
    };
    if (!reducedMotion) {
      window.addEventListener('mousemove', onPointerMove, { passive: true });
    }

    const onResize = () => {
      const w = Math.max(1, container.clientWidth || window.innerWidth);
      const h = Math.max(1, container.clientHeight || window.innerHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    let rafId = 0;
    const clock = new THREE.Clock();
    const targetTint = new THREE.Color();

    const animate = () => {
      const t = clock.getElapsedTime();
      const target = targetRef.current;

      targetTint.set(target.tint);
      uniforms.uTintColor.value.lerp(targetTint, 0.03);

      if (!reducedMotion) {
        uniforms.uTime.value = t;
        uniforms.uPointer.value.x += (pointerX + target.x - uniforms.uPointer.value.x) * 0.03;
        uniforms.uPointer.value.y += (pointerY + target.y - uniforms.uPointer.value.y) * 0.03;
      }

      renderer.render(scene, camera);
      if (!reducedMotion) {
        rafId = requestAnimationFrame(animate);
      }
    };

    animate();

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onPointerMove);
      window.removeEventListener('resize', onResize);
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (Platform.OS !== 'web') {
    return null;
  }

  return (
    <View style={styles.backdrop} pointerEvents="none">
      {React.createElement('div', {
        ref: hostRef,
        style: { width: '100%', height: '100%' },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 0,
  },
});
