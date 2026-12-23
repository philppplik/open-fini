// Names of the material graph for people: nodes, sockets, choices, starter materials and problems, translated by the
// app (engine/world/material/ has no language). `label(name)` falls back to the name itself.
import { t, N_ } from "../../i18n/index.js";

export const NODE_NAMES = {
  "output.pbr": N_("Material output"), "output.unlit": N_("Unlit output"), "output.toon": N_("Toon output"), "output.matcap": N_("Matcap output"),
  "texture.image": N_("Image"), "texture.normal": N_("Normal map"), "normal.bump": N_("Bump"), "normal.mix": N_("Mix normals"), "texture.gradient": N_("Gradient"), "texture.meshGradient": N_("Mesh gradient"), "texture.checker": N_("Checker"), "texture.bricks": N_("Bricks"), "texture.wave": N_("Waves"), "texture.wood": N_("Wood"), "texture.marble": N_("Marble"),
  "noise.fbm": N_("Noise"), "noise.voronoi": N_("Voronoi cells"), "noise.white": N_("White noise"),
  "color.mix": N_("Mix colors"), "color.ramp": N_("Color ramp"), "color.adjust": N_("Adjust color"), "color.invert": N_("Invert"), "color.levels": N_("Levels"), "color.blackbody": N_("Color temperature"), "color.separate": N_("Separate color"), "color.combine": N_("Combine color"),
  "math.calc": N_("Math"), "math.remap": N_("Remap range"), "vector.mapping": N_("Mapping"), "vector.calc": N_("Vector math"), "vector.measure": N_("Measure vectors"), "vector.separate": N_("Separate XYZ"), "vector.combine": N_("Combine XYZ"),
  "input.value": N_("Value"), "input.color": N_("Color"), "input.vector": N_("Vector"), "input.coords": N_("Coordinates"), "input.view": N_("View"), "input.object": N_("Object info"), "input.vertexColor": N_("Vertex color"), "input.facing": N_("Facing"), "input.time": N_("Time"),
  "util.switch": N_("Switch"), "util.reroute": N_("Reroute"), "util.frame": N_("Frame"),
};
export const GROUP_NAMES = { texture: N_("Textures"), noise: N_("Noise"), color: N_("Color"), math: N_("Math"), vector: N_("Vector"), input: N_("Input"), util: N_("Layout"), output: N_("Output") };
const SOCKETS = {
  baseColor: N_("Base color"), alpha: N_("Opacity"), metallic: N_("Metallic"), roughness: N_("Roughness"), normal: N_("Normal"), emissive: N_("Emission"), emissiveStrength: N_("Emission strength"), occlusion: N_("Occlusion"), height: N_("Height"), transmission: N_("Transmission"), ior: N_("Refraction (IOR)"), thickness: N_("Thickness"), attenuationColor: N_("Tint inside"), attenuationDistance: N_("Tint distance"), dispersion: N_("Dispersion"), specular: N_("Specular"), specularColor: N_("Specular color"),
  clearcoat: N_("Coat"), clearcoatRoughness: N_("Coat roughness"), clearcoatNormal: N_("Coat normal"), sheenColor: N_("Sheen"), sheenRoughness: N_("Sheen roughness"), iridescence: N_("Iridescence"), iridescenceIor: N_("Film refraction"), iridescenceThickness: N_("Film thickness"), iridescenceThicknessMin: N_("Film from"), iridescenceThicknessMax: N_("Film to"), anisotropy: N_("Anisotropy"), anisotropyRotation: N_("Anisotropy rotation"),
  image: N_("Image"), projection: N_("Projection"), offset: N_("Offset"), rotation: N_("Rotation"), scale: N_("Scale"), vector: N_("Vector"), strength: N_("Strength"), distance: N_("Distance"), factor: N_("Factor"), shape: N_("Shape"), ramp: N_("Gradient"), mesh: N_("Mesh gradient"), color1: N_("Color 1"), color2: N_("Color 2"), columns: N_("Columns"), rows: N_("Rows"), mortar: N_("Joint width"), smooth: N_("Soft edge"), variation: N_("Variation"), mortarColor: N_("Joint color"), distortion: N_("Distortion"), detail: N_("Detail"), axis: N_("Axis"), profile: N_("Profile"), rings: N_("Rings"), grain: N_("Grain"), light: N_("Light color"), dark: N_("Dark color"), veins: N_("Veins"), turbulence: N_("Turbulence"), base: N_("Base color"), vein: N_("Vein color"),
  octaves: N_("Octaves"), gain: N_("Gain"), lacunarity: N_("Lacunarity"), warp: N_("Warp"), seed: N_("Seed"), basis: N_("Kind"), style: N_("Style"), jitter: N_("Randomness"), metric: N_("Metric"), edge: N_("Edge"), value: N_("Value"), color: N_("Color"),
  blend: N_("Blending"), hue: N_("Hue"), saturation: N_("Saturation"), contrast: N_("Contrast"), gamma: N_("Gamma"), low: N_("From"), high: N_("To"), outLow: N_("Output from"), outHigh: N_("Output to"), kelvin: N_("Temperature"), mode: N_("Mode"), op: N_("Operation"), from: N_("From"), to: N_("To"), clamp: N_("Clamp"), location: N_("Location"), on: N_("On"), title: N_("Title"), size: N_("Size"), power: N_("Power"), facing: N_("Facing"), fresnel: N_("Fresnel"),
  uv: N_("UV map"), object: N_("Object"), world: N_("World"), normalWorld: N_("World normal"), direction: N_("Direction"), screen: N_("Screen"), random: N_("Random per object"), dot: N_("Dot product"), length: N_("Length"), steps: N_("Steps"), matcap: N_("Lighting image"),
  amount: N_("Movement"), speed: N_("Speed"), drift: N_("Drift"), turns: N_("Turns"), fade: N_("Progress of the loop"), seconds: N_("Seconds"), before: N_("One loop earlier"),
};
const PLAIN = { a: "A", b: "B", c: "C", x: "X", y: "Y", z: "Z", r: "R", g: "G" };
const CHOICES = {
  uv: N_("UV map"), triplanar: N_("From three sides"), box: N_("Box"), linear: N_("Linear"), radial: N_("Radial"), conic: N_("Conic"), spherical: N_("Spherical"), bands: N_("Bands"), rings: N_("Rings"), diagonal: N_("Diagonal"), sine: N_("Sine"), saw: N_("Saw"), triangle: N_("Triangle"), perlin: N_("Perlin"), simplex: N_("Simplex"), value: N_("Value noise"), soft: N_("Soft"), ridged: N_("Ridged"), billow: N_("Billowy"), euclidean: N_("Round"), manhattan: N_("Diamond"), chebyshev: N_("Square"),
  mix: N_("Mix"), multiply: N_("Multiply"), screen: N_("Screen"), overlay: N_("Overlay"), "soft-light": N_("Soft light"), add: N_("Add"), subtract: N_("Subtract"), difference: N_("Difference"), darken: N_("Darken"), lighten: N_("Lighten"), divide: N_("Divide"), dodge: N_("Color dodge"), burn: N_("Color burn"), "multiply-add": N_("Multiply and add"), power: N_("Power"), sqrt: N_("Square root"), log: N_("Logarithm"), exp: N_("Exponent"), abs: N_("Absolute"), min: N_("Minimum"), max: N_("Maximum"), less: N_("Less than"), greater: N_("Greater than"), floor: N_("Round down"), ceil: N_("Round up"), fract: N_("Fraction"), mod: N_("Remainder"), sin: N_("Sine"), cos: N_("Cosine"), smoothstep: N_("Smooth step"), cross: N_("Cross product"), reflect: N_("Reflect"), normalize: N_("Normalize"),
  rgb: "RGB", hsv: "HSV", object: N_("Object position"), world: N_("World position"), x: "X", y: "Y", z: "Z",
};
export const PRESET_NAMES = {
  plastic: N_("Plastic"), rubber: N_("Rubber"), ceramic: N_("Ceramic"), wax: N_("Wax"), chrome: N_("Chrome"), gold: N_("Gold"), copper: N_("Copper"), brushed: N_("Brushed metal"), carpaint: N_("Car paint"), rust: N_("Rusty metal"), glass: N_("Glass"), frosted: N_("Frosted glass"), wood: N_("Wood"), marble: N_("Marble"), stone: N_("Stone"), concrete: N_("Concrete"), bricks: N_("Bricks"), tiles: N_("Tiles"), checker: N_("Checker"), terrazzo: N_("Terrazzo"), fabric: N_("Fabric"), leather: N_("Leather"), glow: N_("Glow"), lava: N_("Lava"), hologram: N_("Hologram"), toon: N_("Toon"),
  oak: N_("Oak"), walnut: N_("Walnut"), parquet: N_("Parquet"), bark: N_("Bark"), cork: N_("Cork"), granite: N_("Granite"), blackmarble: N_("Black marble"), onyx: N_("Green onyx"), slate: N_("Slate"), sandstone: N_("Sandstone"), cobblestone: N_("Cobblestone"), gravel: N_("Gravel"), sand: N_("Sand"), soil: N_("Soil"), grass: N_("Grass"), moss: N_("Moss"), snow: N_("Snow"), ice: N_("Ice"), water: N_("Water"), steel: N_("Stainless steel"), galvanized: N_("Galvanized steel"), patina: N_("Copper with patina"), hammered: N_("Hammered gold"), bronze: N_("Old bronze"), wornpaint: N_("Worn paint"), plaster: N_("Plaster"), whitebrick: N_("White bricks"), asphalt: N_("Asphalt"), wetconcrete: N_("Wet concrete"), mosaic: N_("Mosaic"), crackle: N_("Crackle glaze"), denim: N_("Denim"), velvet: N_("Velvet"), knit: N_("Knitted wool"), carpet: N_("Carpet"), snakeskin: N_("Snakeskin"), galaxy: N_("Galaxy"), pearl: N_("Pearl"),
  waves: N_("Moving water"), lavaflow: N_("Flowing lava"), clouds: N_("Clouds"), fire: N_("Fire"), flag: N_("Waving cloth"), ripples: N_("Ripples"), aurora: N_("Northern lights"), plasma: N_("Plasma"),
};
const PROBLEMS = {
  "no-output": N_("The material has no output node."),
  "unknown-node": N_("This version does not know this node type; its links are ignored."),
  "custom-shader": N_("Custom shaders do not run yet; the links of this node are ignored."),
  "unknown-output": N_("The node has no such output; the link is ignored."),
  "unknown-input": N_("The node has no such input; the link is ignored."),
  "type-mismatch": N_("These sockets do not fit together; the link is ignored."),
  cycle: N_("The graph has a cycle; the link is ignored."),
  "no-image": N_("No image is chosen."),
  "missing-image": N_("The image is missing or cannot be read."),
  "too-many-textures": N_("The material reads more images than work at once. Bake it, or combine images."),
};

export const nodeName = (node) => node.name || (node.type === "util.frame" && node.in?.title) || t(NODE_NAMES[node.type] || node.type);
export const socketName = (name) => (SOCKETS[name] ? t(SOCKETS[name]) : PLAIN[name] || name);
export const choiceName = (name) => t(CHOICES[name] || name);
export const presetName = (id) => t(PRESET_NAMES[id] || id);
export const problemText = (p) => (PROBLEMS[p.code] ? t(PROBLEMS[p.code]) : p.message);
