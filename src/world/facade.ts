import { MeshStandardMaterial, type Vector3 } from 'three';
import { extend } from '../fx/shaders';
import { LAYER, METRES, type Surfaces, SURFACES } from './surfaces';

/** What a wall looks like; the first number of a building's `data`. The second is a random seed. */
export const STYLE = {
  /** Plastered house with shutters. Third number: 1 with shops on the ground floor. */
  house: 0,
  /** Glass curtain wall. Third number: how dark the glass is. */
  glass: 1,
  /** Flats with doors to balconies all along. */
  flats: 2,
  /** Offices in cut stone, deep windows between piers. */
  stone: 3,
  /** Shops and lobbies under a tower. */
  shops: 4,
} as const;
/** Metres from floor to floor. Walls should be a whole number of these high, so no window is cut off. */
export const FLOOR = { house: 3.1, glass: 3.6, flats: 3.2, stone: 3.6, shops: 5.5 } as const;
/** Windows across a wall `wide` metres long; the shader spreads them evenly. */
export const HOUSE_BAY = 3.2;

/**
 * One shader dresses every building, on nothing but boxes. Windows are set back into the wall: the eye's ray
 * is followed through the opening to the pane, so jambs and sills show and the sun casts their shadow on the
 * glass. Behind the pane the ray goes on into a furnished box until it meets a wall, floor or ceiling.
 */
export function facadeMaterial(surfaces: Surfaces, toSun: Vector3) {
  const m = new MeshStandardMaterial({ roughness: 0.6, metalness: 0 });
  return extend(m, 'facade', (shader) => {
    shader.uniforms.uSurfaces = surfaces; shader.uniforms.uToSun = { value: toSun };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aData; varying vec3 vData, vLocal, vFace, vPlace, vRight, vOut, vSize;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        vLocal = position * vSize; vFace = normal; vData = aData; vPlace = (instanceMatrix * vec4(position, 1.0)).xyz;
        vRight = normalize(mat3(instanceMatrix) * (abs(normal.x) > 0.5 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0)));
        vOut = normalize(mat3(instanceMatrix) * (normal / (vSize * vSize)));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        #define SURFACE_SHADOW
        varying vec3 vData, vLocal, vFace, vPlace, vRight, vOut, vSize; uniform vec3 uToSun;
        ${SURFACES}
        float surfaceShadow = 1.0, gGlass = 0.0, gRough = 0.8, gMetal = 0.0; vec2 gTilt = vec2(0.0); vec3 gRoom = vec3(0.0);
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float inside(vec2 p, vec2 half_, vec2 soft) { vec2 e = clamp((half_ - abs(p)) / soft + 0.5, 0.0, 1.0); return e.x * e.y; }`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
        {
          float style = floor(vData.x + 0.5), seed = vData.y, extra = vData.z, roof = step(0.5, abs(vFace.y));
          bool house = style < 0.5, glassy = style > 0.5 && style < 1.5, flats = style > 1.5 && style < 2.5, cut = style > 2.5 && style < 3.5, shops = style > 3.5;
          float u = abs(vFace.x) > 0.5 ? vLocal.z : vLocal.x, wide = abs(vFace.x) > 0.5 ? vSize.z : vSize.x, y = vLocal.y;
          vec2 cell = house ? vec2(${HOUSE_BAY}, ${FLOOR.house}) : glassy ? vec2(1.5, ${FLOOR.glass}) : flats ? vec2(3.9, ${FLOOR.flats}) : cut ? vec2(2.7, ${FLOOR.stone}) : vec2(4.6, ${FLOOR.shops});
          float bays = max(1.0, floor(wide / cell.x + 0.5)); cell.x = wide / bays;
          vec2 grid = vec2((u / wide + 0.5) * bays, y / cell.y), id = floor(grid), q = (grid - id - 0.5) * cell;
          vec2 at = vec2(u, y), px = max(fwidth(at), 1e-4);
          // The lowest storey of a house may be a shop. Below that is the part of the wall that stands in the ground.
          bool shop = shops || (house && extra > 0.5 && id.y == 1.0);

          vec2 open = house ? vec2(0.52, 0.86) : glassy ? vec2(cell.x * 0.5 - 0.035, 1.30) : flats ? vec2(cell.x * 0.5 - 0.22, 1.26) : vec2(0.86, 1.22);
          vec2 mid = house ? vec2(0.0, -0.10) : glassy ? vec2(0.0, 0.28) : flats ? vec2(0.0, -0.18) : vec2(0.0, 0.05);
          float deep = house ? 0.26 : glassy ? 0.07 : flats ? 0.34 : 0.48, frame = glassy ? 0.0 : 0.065;
          if (shop) { open = house ? vec2(cell.x * 0.5 - 0.22, 1.12) : vec2(cell.x * 0.5 - 0.34, 1.75); mid = house ? vec2(0.0, -0.30) : vec2(0.0, -0.72); deep = 0.30; }
          vec2 rnd = vec2(h21(id + seed * 91.7), h21(id.yx + seed * 47.3 + 11.0));

          // ---------------------------------------------------------------- the ray, in metres: right, up, into the wall
          vec3 eye = vPlace - cameraPosition, ray = vec3(dot(eye, vRight), eye.y, -dot(eye, vOut));
          ray /= max(ray.z, 0.06 * length(eye));
          vec3 sun = vec3(dot(uToSun, vRight), uToSun.y, dot(uToSun, vOut));
          vec2 p = q - mid, back = p + ray.xy * deep;
          float hole = inside(p, open, px) * (1.0 - roof), pane = hole * inside(back, open, px);
          // Too far away to tell a window from the wall: show their average.
          float blur = smoothstep(0.35, 1.1, max(px.x / open.x, px.y / open.y)), share = open.x * open.y * 4.0 / (cell.x * cell.y) * (1.0 - roof);
          hole = mix(hole, share, blur); pane = mix(pane, share, blur);

          // ---------------------------------------------------------------- wall
          vec3 paint = diffuseColor.rgb; vec4 skin; float roughWall = 0.86;
          if (roof > 0.5) { skin = surfaceAt(vLocal.xz, ${LAYER.gravel}.0, ${METRES.gravel}.0); paint = house ? paint : vec3(0.30, 0.285, 0.265); }
          else if (cut || shops) skin = surfaceAt(at, ${LAYER.ashlar}.0, ${METRES.ashlar});
          else skin = surfaceAt(at + seed * 7.0, ${LAYER.plaster}.0, ${METRES.plaster}.0);
          vec3 wall = paint * (0.52 + 0.92 * skin.z) * mix(0.72, 1.06, skin.w);
          float relief = glassy ? 0.0 : house ? 0.35 : cut || shops ? 0.55 : 0.15;
          if (glassy) { wall = mix(vec3(0.33, 0.335, 0.34), paint * 0.8, 0.5) * (0.9 + 0.2 * skin.z); roughWall = 0.42; }
          if (flats) wall *= mix(1.0, 0.9, step(cell.x * 0.5 - 0.14, abs(q.x)));
          if (cut) {
            // Piers run up between the windows; the panels under each window lie back a little.
            float pier = smoothstep(open.x + 0.14, open.x + 0.17 + px.x, abs(q.x)); wall *= mix(0.80, 1.0, pier);
            gTilt.x += sign(q.x) * (1.0 - smoothstep(0.0, 0.05 + px.x, abs(abs(q.x) - open.x - 0.15))) * 0.5 * (1.0 - blur);
          }
          if (house && !shop) {
            // Shutters hang open beside each window, a stone surround and sill around it.
            float beside = abs(p.x) - open.x, leaf = inside(vec2(beside - 0.33, p.y), vec2(0.25, open.y), px), slat = abs(fract(p.y / 0.085) - 0.5) * 2.0;
            float surround = inside(p, open + vec2(0.08, 0.10), px), sill = inside(p + vec2(0.0, open.y + 0.10), vec2(open.x + 0.20, 0.06), px);
            vec3 wood = h21(vec2(seed, 3.0)) > 0.66 ? vec3(0.075, 0.155, 0.125) : h21(vec2(seed, 3.0)) > 0.33 ? vec3(0.20, 0.27, 0.31) : vec3(0.235, 0.125, 0.07);
            float shade = 1.0 - 0.45 * inside(vec2(beside - 0.33, p.y + 0.07) + vec2(sign(sun.x * p.x) * 0.05, 0.0), vec2(0.27, open.y), px + 0.05);
            wall = mix(wall * mix(1.0, shade, (1.0 - leaf) * (1.0 - blur)), wood * mix(0.55 + 0.6 * slat, 0.85, smoothstep(0.03, 0.09, px.y)), leaf * (1.0 - blur) + blur * 0.16);
            wall = mix(wall, vec3(0.62, 0.57, 0.49) * (0.7 + 0.5 * skin.z), max(surround * (1.0 - leaf), sill) * (1.0 - blur));
            // Rain washes dust off the sill and down the wall.
            float under = smoothstep(open.x + 0.25, open.x, abs(p.x)) * smoothstep(-1.55, -open.y - 0.05, p.y) * step(p.y, -open.y - 0.15);
            wall *= 1.0 - 0.32 * under * skin.z * (1.0 - blur);
          }
          if (house) {
            // Stone foot and corner blocks.
            float edge = wide * 0.5 - abs(u), row = step(0.5, fract(y / 0.9)), quoin = step(edge, 0.42 + 0.22 * row) * step(3.1, y);
            wall = mix(wall, vec3(0.60, 0.55, 0.47) * (0.65 + 0.6 * skin.z) * (1.0 - 0.35 * step(fract(y / 0.45), 0.06)), quoin * (1.0 - smoothstep(0.1, 0.4, px.y)));
          }
          // Splashes and dust near the street, shade right under the eaves.
          float street = y - (house ? ${FLOOR.house} : ${FLOOR.shops});
          if (house || shops) wall *= mix(vec3(0.62, 0.58, 0.53), vec3(1.0), smoothstep(-0.1, 1.5 + skin.z, street));
          wall *= mix(1.0, 0.70, smoothstep(1.1, 0.1, vSize.y - y) * (1.0 - roof));

          // ---------------------------------------------------------------- jamb, frame, glass
          vec3 jamb = wall * mix(0.62, 0.9, step(back.y, -open.y));
          // Sunlight reaches the pane only past the edge of the opening.
          vec2 lightAt = back + sun.xy / max(sun.z, 0.05) * deep;
          float lit = mix(inside(lightAt, open, px + 0.03), 0.6, blur);
          surfaceShadow = mix(1.0, lit, hole);

          float bars = glassy ? 0.0 : 1.0 - inside(back, open - frame, px);
          if (flats) bars = max(bars, 1.0 - smoothstep(frame * 0.6, frame * 0.6 + px.x, abs(abs(back.x) - open.x * 0.34)));
          else if (!glassy) bars = max(bars, 1.0 - smoothstep(frame * 0.6, frame * 0.6 + px.x, abs(back.x)));
          if (cut || (house && !shop)) bars = max(bars, 1.0 - smoothstep(frame * 0.45, frame * 0.45 + px.y, abs(back.y - open.y * 0.36)));
          bars = mix(bars, 0.2, blur);
          vec3 frameColor = house && !shop ? vec3(0.56, 0.53, 0.47) : flats ? vec3(0.42) : vec3(0.055, 0.055, 0.06);

          // Room behind the glass: a box as wide as the bay, seen in true perspective.
          vec2 r0 = back + mid; vec3 dir = vec3(ray.xy, 1.0), room = vec3(cell * 0.5, 4.6), t3 = (sign(dir) * room - vec3(r0, 0.0)) / (dir + sign(dir) * 1e-4);
          float t = max(0.0, min(t3.x, min(t3.y, t3.z))); vec3 hit = vec3(r0, 0.0) + dir * t;
          vec3 tone = mix(vec3(0.62, 0.54, 0.43), mix(vec3(0.55, 0.56, 0.55), vec3(0.66, 0.42, 0.30), rnd.y), rnd.x);
          vec3 seen = t == t3.y ? (dir.y > 0.0 ? vec3(0.72) : vec3(0.24, 0.165, 0.11)) : t == t3.z ? tone : tone * 0.8;
          // Pictures, shelves and doors break up the back wall.
          if (t == t3.z) { vec2 k = floor(hit.xy * vec2(1.5, 2.0) + rnd * 9.0); seen *= h21(k + rnd) > 0.62 ? mix(vec3(0.25, 0.2, 0.17), vec3(0.8, 0.62, 0.45), h21(k + 5.0)) : vec3(1.0); }
          float evening = step(shop ? 0.12 : glassy ? 0.80 : 0.86, rnd.x), day = 0.16 * exp(-0.42 * hit.z);
          vec3 lamp = vec3(1.0, 0.70, 0.42) * (shop ? 0.85 : 0.42) * (0.55 + 0.6 * rnd.y) * (0.6 + 0.4 * smoothstep(-room.y, room.y, hit.y));
          vec3 inner = seen * (vec3(0.80, 0.88, 1.0) * day + lamp * evening);
          if (shop) {
            // Goods on shelves close behind the window.
            vec2 g = (back + ray.xy * 0.7) * vec2(2.6, 2.2), shelf = fract(g); float item = h21(floor(g) + rnd * 31.0);
            float ware = step(0.14, shelf.x) * step(shelf.y, 0.32 + 0.5 * item) * step(0.10, shelf.y) * step(g.y, 0.9);
            inner = mix(inner, mix(vec3(0.90, 0.52, 0.28), vec3(0.40, 0.58, 0.60), h21(floor(g) + 7.7)) * (0.22 + 0.55 * evening), ware);
          }
          float average = smoothstep(0.10, 0.45, px.x); inner = mix(inner, vec3(0.05, 0.05, 0.055) + lamp * evening * 0.4, average);
          // Curtains: sheer cloth in folds at the sides, or a blind half way down.
          float cloth = 0.0;
          if (!glassy && !shop && rnd.y > 0.30) { float drawn = open.x * (0.30 + 0.7 * fract(rnd.y * 7.0)); cloth = smoothstep(drawn - px.x, drawn + px.x, abs(back.x)); }
          if (glassy && rnd.y > 0.62) cloth = smoothstep(-px.y, px.y, back.y - open.y * (1.0 - 1.5 * fract(rnd.y * 9.0)));
          cloth *= 0.85;
          vec3 fabric = vec3(0.50, 0.47, 0.41) * (glassy ? 0.75 + 0.25 * step(0.3, fract(back.y * 9.0)) : 0.78 + 0.22 * sin(back.x * 46.0 + rnd.x * 9.0) * (1.0 - average));

          vec3 tint = glassy ? mix(vec3(0.42, 0.50, 0.55), vec3(0.24, 0.30, 0.35), extra) : vec3(0.46, 0.50, 0.52);
          float facing = clamp(1.0 / length(vec3(ray.xy, 1.0)), 0.0, 1.0), through = (glassy ? mix(0.45, 0.22, extra) : 0.72) * (1.0 - pow(1.0 - facing, 5.0));
          vec3 paneColor = mix(tint, fabric, cloth * through);
          gMetal = pane * (1.0 - bars) * (glassy ? 0.72 : 0.36) * (1.0 - cloth * through);
          gRoom = inner * pane * (1.0 - bars) * through * (1.0 - cloth);
          gGlass = pane * (1.0 - bars);
          // No two panes hang quite straight, so each mirrors its own piece of sky.
          vec2 wobble = (vec2(h21(id + 3.1), h21(id + 8.3)) - 0.5) * (glassy ? 0.035 : 0.05) + sin(at * vec2(2.1, 1.7) + seed * 9.0).yx * 0.006;

          vec3 all = mix(wall, jamb, hole * (1.0 - blur));
          all = mix(all, frameColor, pane * bars);
          all = mix(all, paneColor * (house ? 0.8 : 1.0), gGlass);
          if (glassy) {
            // Between the floors the glass has a dark panel behind it; mullions stand a hand's breadth proud.
            float bar = 1.0 - smoothstep(0.03, 0.03 + px.x, cell.x * 0.5 - abs(q.x)); bar = mix(bar, 0.06, smoothstep(0.1, 0.5, px.x));
            float panel = (1.0 - hole) * (1.0 - bar) * (1.0 - roof);
            all = mix(all, tint * 0.45, panel); gMetal = max(gMetal, panel * 0.6); gGlass = max(gGlass, panel * 0.9);
          }
          gRough = mix(mix(roughWall, 0.45, pane * bars), mix(0.05, 0.13, blur), gGlass);
          gTilt = mix(gTilt + skin.xy * relief, wobble, gGlass) * (roof > 0.5 ? 0.0 : 1.0);
          diffuseColor.rgb = all;
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (viewMatrix * vec4(vRight * gTilt.x + vec3(0.0, gTilt.y, 0.0), 0.0)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gRoom;');
  });
}

/** Clay tiles or slates on a sloping roof; the instance colour says which. */
export function roofMaterial(surfaces: Surfaces) {
  return extend(new MeshStandardMaterial({ roughness: 0.88 }), 'roof', (shader) => {
    shader.uniforms.uSurfaces = surfaces;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vTile; varying vec3 vEaves, vUphill;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 roofSize = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)), slope = normalize(normal / roofSize), spot = position * roofSize;
        vTile = vec2(abs(slope.x) > abs(slope.z) ? spot.z : spot.x, spot.y / max(length(slope.xz), 0.2));
        vec3 eaves = abs(slope.x) > abs(slope.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0), uphill = cross(eaves, slope); uphill *= sign(uphill.y + 1e-5);
        vEaves = normalMatrix * normalize(mat3(instanceMatrix) * (eaves / roofSize)); vUphill = normalMatrix * normalize(mat3(instanceMatrix) * (uphill / roofSize));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vTile; varying vec3 vEaves, vUphill; ${SURFACES}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 tiles = surfaceAt(vTile, ${LAYER.tiles}.0, ${METRES.tiles}), old = surfaceAt(vTile + 3.0, ${LAYER.plaster}.0, 11.0);
        diffuseColor.rgb *= (0.45 + 1.15 * tiles.z) * mix(0.5, 1.08, tiles.w) * (0.72 + 0.55 * old.z);`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + (vEaves * tiles.x + vUphill * tiles.y) * 0.9);');
  });
}
