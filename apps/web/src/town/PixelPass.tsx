import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";

/**
 * The isometric pixel-art look (DECISIONS/0002): draw the scene at a low
 * resolution, then upscale with nearest-neighbour while adding dark outlines
 * at depth edges, light edge highlights at normal creases, a soft glow for
 * neon, and twinkling stars in the sky.
 */
const fragment = /* glsl */ `
uniform sampler2D tC; uniform sampler2D tD; uniform sampler2D tN;
uniform vec2 res; uniform float time; uniform float halted;
varying vec2 vUv;
float dp(vec2 o){ return texture2D(tD, vUv + o / res).r; }
vec3 nm(vec2 o){ return texture2D(tN, vUv + o / res).rgb * 2. - 1.; }
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec4 c = texture2D(tC, vUv); float d0 = dp(vec2(0.)); vec3 n0 = nm(vec2(0.));
  float de = 0., ne = 0.;
  vec2 o[4]; o[0] = vec2(1.,0.); o[1] = vec2(-1.,0.); o[2] = vec2(0.,1.); o[3] = vec2(0.,-1.);
  for (int i = 0; i < 4; i++) {
    float di = dp(o[i]); de += clamp(di - d0, 0., 1.);
    vec3 nd = n0 - nm(o[i]); float bias = smoothstep(-.01, .01, dot(nd, vec3(1.)));
    ne += step(-.0006, di - d0) * length(nd) * bias;
  }
  float sky = step(.99999, d0);
  float dl = step(.0025, de) * (1. - sky);
  float nl = step(.35, ne) * (1. - dl) * (1. - sky);
  vec3 col = c.rgb;
  col = mix(col, col * .3, dl);
  col = mix(col, min(col * 1.4 + .03, 1.), nl);
  vec3 bl = vec3(0.);
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
    vec3 s = texture2D(tC, vUv + vec2(float(x), float(y)) * 1.5 / res).rgb; bl += max(s - .55, 0.);
  }
  col += bl / 25. * 1.25;
  vec2 px = floor(vUv * res); float h = hash(px); float tw = .6 + .4 * sin(time * 2. + h * 40.);
  col += sky * step(.993, h) * tw * vec3(.9, .9, 1.);
  // Emergency stop: the whole town desaturates and takes a red cast.
  float g = dot(col, vec3(.299, .587, .114));
  col = mix(col, vec3(g * 1.1, g * .55, g * .55), halted * .65);
  gl_FragColor = linearToOutputTexel(vec4(col, 1.));
}`;

export function PixelPass({ pixelSize, halted, calm }: { pixelSize: number; halted: boolean; calm: boolean }) {
  const { gl, size, scene, camera } = useThree();

  const { rtC, rtN, post, quadScene, quadCam, normals } = useMemo(() => {
    const mk = () => new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    const rtC = mk(), rtN = mk();
    rtC.depthTexture = new THREE.DepthTexture(1, 1);
    rtC.depthTexture.type = THREE.UnsignedIntType;
    rtC.texture.colorSpace = THREE.SRGBColorSpace;
    const post = new THREE.ShaderMaterial({
      uniforms: {
        tC: { value: rtC.texture }, tD: { value: rtC.depthTexture }, tN: { value: rtN.texture },
        res: { value: new THREE.Vector2() }, time: { value: 0 }, halted: { value: 0 },
      },
      vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }",
      fragmentShader: fragment,
    });
    const quadScene = new THREE.Scene();
    quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post));
    return { rtC, rtN, post, quadScene, quadCam: new THREE.Camera(), normals: new THREE.MeshNormalMaterial() };
  }, []);

  useEffect(() => {
    const w = Math.max(1, Math.round(size.width / pixelSize)), h = Math.max(1, Math.round(size.height / pixelSize));
    rtC.setSize(w, h);
    rtN.setSize(w, h);
    post.uniforms.res!.value.set(w, h);
  }, [size, pixelSize, rtC, rtN, post]);

  useEffect(() => () => { rtC.dispose(); rtN.dispose(); post.dispose(); normals.dispose(); }, [rtC, rtN, post, normals]);

  // Priority 1 takes over rendering from R3F.
  useFrame((state) => {
    post.uniforms.time!.value = calm ? 0 : state.clock.elapsedTime;
    const target = halted ? 1 : 0;
    post.uniforms.halted!.value += (target - post.uniforms.halted!.value) * 0.1;
    gl.setRenderTarget(rtC);
    gl.render(scene, camera);
    const bg = scene.background;
    scene.background = null;
    scene.overrideMaterial = normals;
    const clear = gl.getClearColor(new THREE.Color()).clone();
    gl.setClearColor("#8080ff");
    camera.layers.disable(1); // glow sprites stay out of the outline pass
    gl.setRenderTarget(rtN);
    gl.render(scene, camera);
    camera.layers.enable(1);
    scene.overrideMaterial = null;
    scene.background = bg;
    gl.setClearColor(clear);
    gl.setRenderTarget(null);
    gl.render(quadScene, quadCam);
  }, 1);

  return null;
}
