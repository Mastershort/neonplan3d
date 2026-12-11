import{a as P,r as R}from"./neonplan3d-3d-7JVMVG6B.js";import"./neonplan3d-3d-WROSUKE6.js";import{C as b,D as g,H as w,I as V,J as Z,S as x,c as h,f as X,v as C}from"./neonplan3d-3d-6TDNWZNU.js";import"./neonplan3d-3d-HF6ARHD2.js";var T=`
  varying vec2 vXZ;
  void main() {
    vXZ = position.xz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`,E=`
  uniform float uTime;
  uniform vec3 uColor;
  uniform float uLevel;
  uniform float uFlow;
  uniform float uHeat;
  uniform float uSurface;
  varying vec2 vXZ;
  float wave(vec2 p, float t) {
    return sin(p.x * 3.1 + t * 1.3) * sin(p.y * 2.7 - t * 1.1) + 0.5 * sin((p.x + p.y) * 4.3 + t * 1.7);
  }
  void main() {
    float t = uTime * (0.3 + 1.5 * uFlow);
    float c = wave(vXZ, t) + wave(vXZ * 1.7 + 3.0, t * 1.3);
    // bright lines where the waves cross: the caustics of light under moving water
    float caustic = pow(clamp(1.0 - abs(c) * 0.55, 0.0, 1.0), 5.0);
    // the surface of a pool with a basin is a faint shimmer, the light's pattern lies on the floor below
    float base = mix(0.32, 0.16, uSurface);
    float lines = mix(0.35 + 0.6 * uFlow, 0.18 + 0.3 * uFlow, uSurface);
    vec3 col = uColor * uLevel * (base + lines * caustic);
    col += vec3(1.0, 0.42, 0.12) * uHeat * 0.07 * (0.6 + 0.4 * sin(t * 1.7 + vXZ.x * 2.0 + vXZ.y));
    gl_FragColor = vec4(col, 1.0);
  }
`,B=T,L=`
  uniform vec2 uAxis;
  varying vec2 vXZ;
  void main() {
    // slats across the direction the cover rolls
    float s = fract(dot(vXZ, uAxis) / 0.22);
    float edge = smoothstep(0.0, 0.08, s) * (1.0 - smoothstep(0.9, 1.0, s));
    vec3 base = vec3(0.13, 0.19, 0.3);
    gl_FragColor = vec4(base * (0.65 + 0.35 * edge), 0.96);
  }
`;function G(n,s){let r=[];for(let[p,c,a]of R(n))for(let i of[p,a,c])r.push(n[i][0],s,n[i][1]);let e=new g;return e.setAttribute("position",new b(r,3)),e}function H(n,s){let r=new C;for(let e of n){if(e.points.length<3)continue;let p=e.floorY!==void 0&&e.floorY!==null&&e.floorY<e.y-.2,c=(a,i)=>{let o=new w(G(e.points,a),new x({uniforms:{uTime:s,uColor:{value:e.color},uLevel:{value:e.level},uFlow:{value:e.flow?1:0},uHeat:{value:e.heat?1:0},uSurface:{value:i}},vertexShader:T,fragmentShader:E,transparent:!0,blending:X,depthWrite:!1,side:h}));o.renderOrder=5,o.frustumCulled=!1,r.add(o)};if(p?(c(e.floorY+.01,0),c(e.y+.004,1)):c(e.y+.004,0),e.cover>.02){let a=e.points.map(u=>u[0]),i=e.points.map(u=>u[1]),[o,f,t,m]=[Math.min(...a),Math.max(...a),Math.min(...i),Math.max(...i)],y=f-o>=m-t,v=Math.min(1,e.cover),_=y?[[o-.1,t-.1],[o+(f-o)*v,t-.1],[o+(f-o)*v,m+.1],[o-.1,m+.1]]:[[o-.1,t-.1],[f+.1,t-.1],[f+.1,t+(m-t)*v],[o-.1,t+(m-t)*v]],l=P(e.points,_);if(l.length>=3){let u=new w(G(l,e.y+.03),new x({uniforms:{uAxis:{value:y?[1,0]:[0,1]}},vertexShader:B,fragmentShader:L,transparent:!0,side:h,forceSinglePass:!0}));u.renderOrder=6,r.add(u);let M=[];for(let d=0;d<l.length;d++){let A=l[d],F=l[(d+1)%l.length];M.push(A[0],e.y+.032,A[1],F[0],e.y+.032,F[1])}let S=new g;S.setAttribute("position",new b(M,3)),r.add(new Z(S,new V({color:5995775,transparent:!0,opacity:.6})))}}}return r}function W(n){for(let s of n.children)s.geometry?.dispose(),s.material?.dispose?.();n.clear()}export{H as buildPools,W as disposePools};
