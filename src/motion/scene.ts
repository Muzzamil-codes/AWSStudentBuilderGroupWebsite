import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Points,
  PerspectiveCamera,
  Scene,
  ShaderMaterial,
  WebGLRenderer,
} from 'three';
import { forms, total } from './forms';
import type { World } from './light';

const vertexShader = `
attribute vec3 globe, tunnel, blocks, network, spiral;
uniform float stage, time, energy, mobile, aspect, ratio, inside, distanceFlown;
varying vec4 light;
mat2 turn(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
void main(){
  float id=float(gl_VertexID);
  float seed=fract(id*.618034);
  float drift=sin(time*1.3+id);
  float field=1.-smoothstep(.05,.86,stage);
  float passage=1.-smoothstep(.0,.88,abs(stage-2.));
  float spin=1.-smoothstep(.0,.85,abs(stage-5.));
  vec3 p=position;
  p=mix(p,globe,smoothstep(.13,.85,stage));
  vec3 corridor=tunnel;
  corridor.xy*=mix(.89,.68,mobile);corridor.z=mod(corridor.z+time*.24+distanceFlown,4.)-2.;
  p=mix(p,corridor,smoothstep(1.14,1.87,stage));
  vec3 cube=blocks;
  cube.xz=turn(.47+sin(time*.3)*.2)*cube.xz;
  cube.yz=turn(.51)*cube.yz;
  cube.z+=sin(id*.08)*max(0.,1.-abs(stage-2.58)*2.4);
  p=mix(p,cube,smoothstep(2.15,2.84,stage));
  p=mix(p,network,smoothstep(3.16,3.85,stage));
  p=mix(p,spiral,smoothstep(4.13,4.92,stage));
  p.xz=turn((time*.13+distanceFlown*.8)*(1.-passage)*(1.-spin)*(1.-field)*(1.-smoothstep(.1,.75,abs(stage-1.))+ .38*(1.-smoothstep(.1,.75,abs(stage-4.)))))*p.xz;
  p.xy=turn(time*.19*spin+passage*.19+distanceFlown*.025)*p.xy;
  p.y+=.008*sin(time+seed*6.28)+field*.08*sin(time*.38+p.x*4.);
  float star=step(.93,seed);
  if(star>.5){
    p=vec3(fract(id*.0147)*2.-1.,fract(id*.1513)*2.-1.,fract(id*.0931+distanceFlown*.18+time*.015)*2.-1.);
    p.xy*=vec2(aspect,1.)*3.3;
  }
  vec4 view=modelViewMatrix*vec4(p,1.);
  vec4 clip=projectionMatrix*view;
  float side=-cos(stage*3.14159);
  vec2 anchor=vec2(.44*mix(side,1.,inside),.0);
  anchor=mix(anchor,vec2(.52,-.05),field);
  anchor=mix(anchor,vec2(0.,-.49),mobile);
  anchor.y+=inside*mix(.27,.51,mobile);
  if(star<.5){
    clip.xy*=mix(min(1.,aspect*.69),min(.63,aspect*1.28),mobile);
    clip.xy+=anchor*clip.w;
  }
  gl_Position=clip;
  float spark=step(.927,seed)*(1.-star);
  gl_PointSize=ratio*(mix(1.85,3.4,fract(id*.374))+spark*10.)*clamp(4./-view.z,.5,2.);
  vec3 tint=mix(vec3(.24,.53,.97),vec3(.38,.78,1.),step(.63,fract(id*.382+stage*.001)));
  if(spark>.5||field>.1)tint=vec3(.23,.61,1.);
  float alpha=mix(.25,.9,smoothstep(-1.,1.,p.z))*(.84+.16*drift);
  alpha*=mix(1.,.18,field);
  if(star>.5){alpha=.32+.26*drift;tint=vec3(.68,.79,1.);}
  // Dim the portrait text region per vertex, avoiding a full-canvas CSS mask.
  alpha*=mix(1.,smoothstep(-.45,.23,-clip.y/clip.w),mobile);
  light=vec4(tint*(1.+energy+spark*.5),alpha);
}`;
const fragmentShader = `
varying vec4 light;
void main(){
  float r=length(gl_PointCoord-.5)*2.;
  float falloff=max(0.,1.-r);
  gl_FragColor=vec4(light.rgb,light.a*falloff*mix(falloff,1.,.56));
}`;

export function mount(
  canvas: HTMLCanvasElement,
  gl: WebGL2RenderingContext,
  fallback: (lost?: boolean) => void,
) {
  const renderer = new WebGLRenderer({ canvas, context: gl, alpha: true });
  const art = canvas.parentElement as World;
  const scene = new Scene();
  const camera = new PerspectiveCamera(44, 1, 0.1, 16);
  const geometry = new BufferGeometry();
  const attrs = ['position', 'globe', 'tunnel', 'blocks', 'network', 'spiral'];
  forms().forEach((data, i) => geometry.setAttribute(attrs[i], new BufferAttribute(data, 3)));
  const uniforms = {
    stage: { value: art.flight!.stage },
    time: { value: 0 },
    energy: { value: 0 },
    mobile: { value: 0 },
    aspect: { value: 1 },
    ratio: { value: 1 },
    inside: { value: Number(art.flight!.inside) },
    distanceFlown: { value: 0 },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  let quality = 0,
    frame = 0,
    last = 0,
    elapsed = 0,
    frames = 0,
    visible = true;
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    const dpr =
      Math.min(devicePixelRatio, w <= 760 ? 1.1 : 1.5, Math.sqrt(890000 / (w * h))) * (quality ? 0.68 : 1);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = uniforms.aspect.value = w / h;
    camera.updateProjectionMatrix();
    uniforms.ratio.value = Math.max(0.8, dpr) * (w <= 760 ? 1.18 : 1.1);
    uniforms.mobile.value = w <= 760 ? 1 : 0;
    const count = w <= 760 ? 7200 : total;
    geometry.setDrawRange(0, quality === 2 ? count / 2 : count);
    canvas.dataset.quality = String(quality);
  }
  function tick(now: number) {
    const dt = last ? now - last : 0;
    last = now;
    elapsed += dt;
    frames++;
    if (elapsed >= 1800 && frames >= 8) {
      if (elapsed / frames > 31) {
        if (quality === 2) return fallback();
        quality++;
        resize();
      }
      elapsed = frames = 0;
    }
    const input = art.flight!;
    const blend = 1 - Math.exp(-Math.min(80, dt) / 70);
    uniforms.time.value += Math.min(dt, 60) * 0.001;
    uniforms.stage.value += (input.stage - uniforms.stage.value) * blend;
    uniforms.inside.value += (Number(input.inside) - uniforms.inside.value) * blend;
    uniforms.distanceFlown.value += (input.depth - uniforms.distanceFlown.value) * blend;
    uniforms.energy.value = input.energy;
    const z =
      4.1 -
      0.34 * input.energy -
      0.9 * Math.sin(uniforms.stage.value * Math.PI) ** 2 +
      1.2 * Math.exp(-uniforms.time.value * 4);
    camera.position.set(input.x * 1.5, -input.y * 1.1, z);
    camera.lookAt(input.x * 0.28, -input.y * 0.24, 0);
    renderer.render(scene, camera);
    if (!canvas.hasAttribute('data-live')) canvas.dataset.live = '';
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame);
    last = 0;
    if (visible && !document.hidden) frame = requestAnimationFrame(tick);
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(canvas);
  const size = new ResizeObserver(resize);
  size.observe(canvas);
  document.addEventListener('visibilitychange', sync);
  resize();
  sync();
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
    size.disconnect();
    document.removeEventListener('visibilitychange', sync);
    delete canvas.dataset.live;
    delete canvas.dataset.quality;
    geometry.dispose();
    material.dispose();
    renderer.dispose();
  };
}
