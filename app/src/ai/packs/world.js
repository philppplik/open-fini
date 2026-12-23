// Lazy skill pack: World Studio skills (`world-*`, docs/concepts/world-studio.md §10, task T15). Loaded by packs/index.js
// only when one is used. SKILL.md strings parsed with parseSkill(); keep each small, no backticks inside the markdown.
// Lines that start with a tool name and JSON are worked examples: tests/ai/world-skills.test.js runs them in order on a
// new scene and looks at the result, so they always work as written.

const fm = (name, description, tools, when) => `---
name: world-${name}
description: ${description}
version: 1.0.0
tags: [world]
allowed-tools: ${tools}
when-to-use: ${when}
---`;

const READ = "world_describe, world_screenshot, world_lint, world_materials";

export const WORLD_SKILLS = [
  `${fm("scene-building", "Build a 3D scene in World Studio step by step from one sentence: place, main thing, surroundings, light, camera and a check.", `${READ}, world_new, world_create, world_edit, world_arrange, world_material, world_light, world_camera, world_animate`, "build a scene, island, landscape, room, city, village, environment, diorama, 3d world, make me a 3d")}
# Build a scene

The person watches the scene grow. Work in 5 to 8 calls that each add something they can see, and say in one short line what comes next.

1. Scene: keep the open one if it fits, otherwise world_new. Decide real sizes in meters first (a door is 2 m, a tree 3 to 8 m, a lighthouse 10 to 20 m).
2. Place: the ground everything stands on. Outdoors a terrain, with a much larger plane as sea or field; indoors a floor and two or three walls.
3. Main thing: one group with 4 to 10 parts, a little larger than life, not exactly in the middle.
4. Surroundings: make one or two kinds (tree, rock, lamp), then spread them with world_arrange scatter. Avoid the main thing, stay off beaches and steep slopes.
5. Light with one look, then the camera. Both fit themselves to what is there, so call them after building.
6. Look (world_screenshot) and correct the two things that disturb most. A little movement last: water moves by itself, clouds float, a lamp turns.
7. world_lint, fix the warnings, and tell the person what they can change.

## Example: a small island with a lighthouse
world_create {"objects":[{"type":"terrain","name":"Island","shape":"island","size":[40,40],"height":6,"seed":4},{"type":"plane","name":"Sea","size":[400,400],"position":[0,0,0],"material":"waves"}]}
world_create {"group":"Lighthouse","on":"Island","position":[3,0,-2],"objects":[{"type":"cylinder","name":"Base","radius":1.5,"height":0.6,"on":"ground","material":"stone"},{"type":"cone","name":"Tower","radius1":1.1,"radius2":0.75,"height":6,"on":"Base","material":{"name":"White paint","color":"#f4f1ea","roughness":0.6}},{"type":"cone","name":"Band","radius1":1.03,"radius2":0.95,"height":1.4,"position":[0,3,0],"material":{"name":"Red paint","color":"#c8372d","roughness":0.6}},{"type":"cylinder","name":"Gallery","radius":1.15,"height":0.15,"on":"Tower","material":"#2b2f36"},{"type":"cylinder","name":"Lamp","radius":0.6,"height":0.9,"on":"Gallery","material":{"name":"Lamp light","color":"#fff3c4","glow":"#ffd36b","glowStrength":4}},{"type":"cone","name":"Roof","radius1":0.85,"height":0.7,"on":"Lamp","material":"Red paint"}]}
world_create {"objects":[{"type":"tree","name":"Tree","height":2.4},{"type":"tree","name":"Pine","style":"pine","height":3,"position":[3,0,0]},{"type":"rock","name":"Rock","size":[1.4,0.9,1.1],"position":[6,0,0]}]}
world_arrange {"objects":["Tree","Pine"],"layout":"scatter","on":"Island","count":28,"height":[1.2,9],"avoid":"Lighthouse","gap":0.3,"name":"Forest"}
world_arrange {"objects":"Rock","layout":"scatter","on":"Island","count":12,"height":[-0.2,0.6],"scale":[0.4,1.4],"name":"Rocks"}
world_create {"group":"Clouds","objects":[{"type":"cloud","name":"Cloud","size":6,"position":[-9,12,-10]},{"type":"cloud","name":"Cloud","size":4,"seed":2,"position":[8,14,-14]}]}
world_light {"look":"golden-hour"}
world_camera {"view":"hero","fit":["Island","Lighthouse"],"lookThrough":true}
world_animate {"objects":"Clouds","motion":"float","amount":0.4,"duration":8}
world_lint {}`,

  `${fm("product-shot", "Set up a product picture or turntable in World Studio: clean background, soft light, a flattering lens and the right materials.", `${READ}, world_new, world_create, world_edit, world_mesh, world_material, world_light, world_camera, world_animate`, "product photo, packshot, product render, turntable, shop picture, advertise, bottle, device, show my product")}
# Product shot

1. The product: use what is in the scene (world_describe), or build it in its real size, a bottle is 0.15 m tall. lathe makes everything round (bottle, cup, lamp), rounded-box makes devices and boxes; real things never have razor-sharp edges.
2. Stage: a disc or low cylinder a bit larger than the product, or only a large plane in the color of the background. Nothing else, unless it explains the product.
3. Materials: at most three. Glass needs something light behind it; metal needs something to reflect, so use look product or studio.
4. Light: look product (bright and soft) or dramatic (dark, one hard light). background sets the color.
5. Camera: a long lens (85 mm or more) looks valuable, wide lenses distort. View hero, or front for labels. Room around it 1.3.
6. Look, then correct: too flat, lower ambient; highlights burnt out, exposure down by 0.5.
7. Turntable if asked: the product turns, not the camera, so the light stays right.

## Example: a perfume bottle that turns
world_create {"group":"Perfume","on":"ground","objects":[{"type":"rounded-box","name":"Glass","size":[0.07,0.09,0.035],"radius":0.008,"position":[0,0.045,0],"material":{"name":"Amber glass","color":"#f3c98b","glass":0.95,"roughness":0.03,"thickness":0.03}},{"type":"cylinder","name":"Neck","radius":0.011,"height":0.012,"on":"Glass","material":"gold"},{"type":"cylinder","name":"Cap","radius":0.017,"height":0.032,"on":"Neck","material":{"name":"Black lacquer","color":"#111214","roughness":0.15,"coat":1}}]}
world_create {"objects":[{"type":"cylinder","name":"Stage","radius":0.12,"height":0.02,"position":[0,-0.01,0],"material":{"name":"Stage","color":"#eadfd3","roughness":0.7}}]}
world_mesh {"object":"Cap","steps":[{"op":"bevel","amount":0.002,"segments":3}]}
world_light {"look":"product","background":"#e9e2da","tone":"neutral"}
world_camera {"view":"hero","fit":"Perfume","lens":85,"margin":1.35,"pitch":8}
world_animate {"objects":"Perfume","motion":"turntable","duration":6}
world_lint {}`,

  `${fm("low-poly", "Model stylized low-poly objects and small worlds in World Studio with flat shading and few colors.", `${READ}, world_new, world_create, world_edit, world_mesh, world_arrange, world_material, world_light, world_camera`, "low poly, stylized, flat shaded, simple 3d, cute, toy, voxel, game style, isometric")}
# Low-poly

The style lives from shape and color, not from detail.

- Few faces: sides 5 to 8 for cylinder and cone, subdivisions 1 for icosphere, detail 0 to 0.2 for rock and tree, segments 16 to 24 for terrain.
- shading flat on everything, so that every face shows.
- Plain colors, roughness 0.8 or more, no textures. Five or six colors in the whole scene; name them once as materials and use the names.
- Exaggerate: heads, roofs and wheels too large, walls slightly slanted (world_mesh taper).
- Irregular beats perfect: roughen a little, turn copies, vary their size.
- Look day or clay, view isometric or high.

## Example: a hut on a hill
world_create {"objects":[{"type":"terrain","name":"Hill","shape":"mountain","size":[12,12],"height":1.6,"segments":18,"shading":"flat","materials":{"grass":"#8bbf5a","sand":"#8bbf5a","rock":"#7aa84e"}}]}
world_create {"group":"Hut","on":"Hill","objects":[{"type":"box","name":"Walls","size":[1.6,1.1,1.3],"on":"ground","material":{"name":"Wall","color":"#f0d9b5","roughness":0.9}},{"type":"prism","name":"Roof","radius":1.15,"height":1.7,"rotation":[0,0,90],"position":[0,1.6,0],"material":{"name":"Roof","color":"#c4553b","roughness":0.9}},{"type":"box","name":"Door","size":[0.4,0.75,0.08],"position":[0.3,0.375,0.66],"material":"#6b4a32"}]}
world_mesh {"object":"Walls","steps":[{"op":"taper","factor":0.92},{"op":"shade","smooth":false}]}
world_create {"objects":[{"type":"tree","name":"Fir","style":"pine","height":1.6,"detail":0,"shading":"flat","position":[3,0,0]},{"type":"rock","name":"Stone","size":[0.5,0.35,0.4],"detail":0,"position":[4,0,0]}]}
world_arrange {"objects":["Fir","Stone"],"layout":"scatter","on":"Hill","count":18,"radius":5.4,"avoid":"Hut","gap":0.2,"scale":[0.6,1.3],"name":"Nature"}
world_light {"look":"day"}
world_camera {"view":"isometric"}
world_lint {}`,

  `${fm("materials", "Choose, change and combine 3D materials in World Studio: metal, glass, wood, glowing and moving surfaces, several on one object.", `${READ}, world_create, world_material, world_edit, world_mesh, world_light, world_camera`, "material, texture, surface, color of the object, make it look like, metal, glass, wood, realistic, shiny, matte, transparent")}
# Materials

1. Search first: world_materials with one or two words. Starters are complete surfaces with their own controls (settings: scale, colors, wear); a plain color with the right roughness is often enough.
2. Values that look real: metallic is 0 or 1. Roughness: polished 0.05 to 0.2, satin 0.35, painted 0.5 to 0.7, stone and cloth 0.8 to 1. Pure black and white do not exist: stay between #0f0f10 and #f2f2f0.
3. Glass: glass 1, roughness 0 to 0.05, ior 1.5, thickness about the wall in meters; tint it with a light color. It needs a bright background or things behind it.
4. Glow lights only the surface itself. For light around it add a point light at the same place.
5. Several materials on one object: world_mesh with a material step for faces by rule (top, sides, above a height).
6. Moving surfaces (group moving: waves, lavaflow, clouds, fire, flag) follow the timeline; the setting movement goes from 0 to 1.
7. Wrong size of the pattern: change the setting scale, not the object.
8. Judge on the picture of the window, not on the software preview, which shows average colors only.

## Example: one object, several surfaces
world_create {"objects":[{"type":"rounded-box","name":"Radio","size":[0.3,0.18,0.1],"on":"ground","material":"walnut"},{"type":"cylinder","name":"Knob","radius":0.018,"height":0.02,"rotation":[90,0,0],"position":[0.1,0.09,0.058],"material":"steel"},{"type":"sphere","name":"Bulb","radius":0.01,"position":[0.1,0.14,0.05],"material":{"name":"Signal","color":"#ff5a3c","glow":"#ff3c1e","glowStrength":6}}]}
world_mesh {"object":"Radio","steps":[{"op":"inset","faces":"front","amount":0.012},{"op":"material","faces":"last","material":"fabric"}]}
world_materials {"search":"leather"}
world_material {"to":"Knob","preset":"gold"}
world_material {"material":"Signal","color":"#39d98a","glow":"#1fd27a"}
world_light {"look":"studio"}
world_camera {"view":"hero"}`,

  `${fm("lighting", "Light a World Studio scene for a mood or time of day, add lamps, and fix pictures that are flat, dark or burnt out.", `${READ}, world_light, world_create, world_edit, world_arrange, world_camera, world_animate`, "light, lighting, mood, sunset, night, dark, too bright, too dark, shadow, atmosphere, lamp, neon, dramatic")}
# Lighting

1. Say the mood in one word and take the look for it: day, overcast, golden-hour, sunset, night, moonlight outdoors; studio, product, dramatic, neon, clay indoors. It fits itself to the subject; call it again when the scene has grown.
2. The sun comes from the side, 60 to 120 degrees away from the direction of the camera. Light from behind the camera makes everything flat. sun is [height, compass].
3. Lamps are objects: world_create type light (kind point), or spot with a target. Warm lamps #ffb46b against a blue night work every time. Power in lumens: a candle 12, a bulb 800, a street lamp 5000; distances count twice, so large scenes need much more.
4. One light leads, the others only help. More than four lights with shadows are slow.
5. Look, then change one thing:
- too dark or bright all over: exposure by 0.5 to 1
- flat, gray: ambient down to 0.4, sun more from the side
- black shadows: ambient up
- colors look washed out: tone neutral

## Example: a campfire at night
world_create {"objects":[{"type":"terrain","name":"Ground","shape":"hills","size":[30,30],"height":0.8,"seed":2},{"type":"tree","name":"Fir","style":"pine","height":5,"position":[4,0,-3],"on":"Ground"}]}
world_create {"group":"Campfire","on":"Ground","position":[0,0,2],"objects":[{"type":"cylinder","name":"Log","radius":0.07,"height":0.9,"rotation":[90,20,0],"position":[0,0.08,0],"material":"bark"},{"type":"cylinder","name":"Log 2","radius":0.07,"height":0.9,"rotation":[90,100,0],"position":[0,0.16,0],"material":"bark"},{"type":"cone","name":"Flame","radius1":0.18,"height":0.6,"position":[0,0.45,0],"material":{"name":"Flame","color":"#ff9a3c","glow":"#ff7a1a","glowStrength":8}},{"type":"light","name":"Firelight","color":"#ff9a4a","power":2500,"position":[0,0.9,0]}]}
world_arrange {"objects":"Fir","layout":"scatter","on":"Ground","count":14,"avoid":"Campfire","gap":1,"name":"Firs"}
world_light {"look":"moonlight"}
world_light {"ambient":0.5,"exposure":0.5}
world_animate {"objects":"Firelight","motion":"pulse","amount":0.25,"times":5}
world_camera {"view":"hero","fit":"Campfire","margin":2.4}
world_lint {}`,

  `${fm("camera-animation", "Move things and cameras in World Studio: loops, reveals, camera moves, cuts and exact keys.", `${READ}, world_create, world_animate, world_camera, world_light, world_edit`, "animate, animation, movement, loop, camera move, orbit, fly through, keyframes, bounce, reveal, film it")}
# Movement and camera

1. Length first: duration, fps 30 (24 for film). The timeline repeats: turntable, spin, float, sway, bounce and pulse close without a jump, with a whole number of times.
2. Ready-made motions before own keys. Several objects get a small offset by themselves.
3. Combine by groups: an object spins inside a group that floats. Two motions on the same value replace each other.
4. Camera: slow. A dolly of 0.2 to 0.4 or an orbit in 10 s or more. The camera moves or the object, rarely both.
5. Several shots: a camera for each (world_camera with create), then motion cut with start for each. 2 to 5 s a shot.
6. Own keys: times in seconds, values absolute in the object's group. Ease: soft by default, linear for even movement, back for a playful end, hold for jumps.
7. Look at three moments with world_screenshot and time, at least start, middle and end.

## Example: two shots of a rocket
world_create {"objects":[{"type":"group","name":"Rocket","on":"ground","children":[{"type":"lathe","name":"Body","profile":[[0,0],[0.35,0],[0.5,1],[0.4,2.2],[0,3]],"material":{"name":"White","color":"#eef0f2","roughness":0.35}},{"type":"cone","name":"Flame","radius1":0,"radius2":0.3,"height":1,"position":[0,-0.5,0],"material":{"name":"Fire","color":"#ffb03b","glow":"#ff7a1a","glowStrength":8}}]},{"type":"disc","name":"Pad","radius":3,"position":[0,-1,0],"material":"concrete"}]}
world_light {"look":"dramatic"}
world_animate {"objects":"Rocket","motion":"keys","duration":6,"keys":[{"t":0,"position":[0,0,0]},{"t":2,"position":[0,0,0],"ease":"easeIn"},{"t":6,"position":[0,30,0]}]}
world_animate {"objects":"Flame","motion":"pulse","times":12,"amount":0.15}
world_camera {"view":"low","fit":"Rocket","margin":1.6,"name":"Close"}
world_camera {"create":true,"name":"Wide","position":[14,3,18],"target":[0,8,0],"lens":28}
world_animate {"motion":"cut","objects":"Close","start":0}
world_animate {"motion":"cut","objects":"Wide","start":3}
world_animate {"motion":"marker","name":"Liftoff","start":2}
world_screenshot {"time":4,"width":256}`,

  `${fm("game-assets", "Prepare 3D models from World Studio for games and websites: size, origin, triangle budget, materials, GLB export.", `${READ}, world_create, world_edit, world_mesh, world_material, world_arrange, world_export`, "game asset, game ready, glb, gltf, unity, unreal, godot, three.js, web 3d, export model, optimize, low triangle count")}
# Game-ready assets

1. Real size in meters, standing on the ground at the center, front towards +Z. Engines take that over as it is.
2. Budgets: small prop 100 to 1000 triangles, character or vehicle 5000 to 15000, whole web scene below 200000. Round parts need 12 to 16 sides, not 32.
3. One group per asset with a clear name; parts that move alone stay objects of their own, everything else gets joined (world_mesh join).
4. Few materials: one to three per asset. Every pair of object and material is one draw call.
5. Repeat with copies (world_arrange count), never with new meshes.
6. No negative or uneven scale left: set size when you create, mirror with world_arrange.
7. world_lint with profile realtime (or web). Fix every warning.
8. world_export glb: the person chooses the place. Patterns made of nodes become images; glass, varnish and glow survive as glTF extensions; lights and cameras come along. Moving materials stand still in the file, movement of objects becomes a glTF animation; markers name the clips.

## Example: a crate, a barrel and a row of fence posts
world_create {"objects":[{"type":"box","name":"Crate","size":[1,1,1],"on":"ground","material":"oak"},{"type":"lathe","name":"Barrel","profile":[[0,0],[0.3,0],[0.38,0.45],[0.3,0.9],[0,0.9]],"segments":14,"position":[2,0,0],"material":"walnut"},{"type":"box","name":"Post","size":[0.12,1.1,0.12],"position":[-4,0,2],"on":"ground","material":"walnut"}]}
world_mesh {"object":"Crate","steps":[{"op":"inset","faces":"sides","amount":0.1,"individual":true},{"op":"extrude","faces":"last","amount":-0.05,"individual":true},{"op":"bevel","amount":0.01,"segments":1}]}
world_arrange {"objects":"Post","layout":"row","axis":"x","count":8,"gap":0.9}
world_create {"objects":[{"type":"box","name":"Ring","size":[0.7,0.06,0.7],"position":[2,0.2,0],"material":"steel"}]}
world_edit {"action":"delete","objects":"Ring"}
world_lint {"profile":"realtime","notes":true}`,

  `${fm("to-scene", "Turn a World Studio animation into a finished video in Scene Studio: shots, loop, rendering, titles and sound.", `${READ}, world_new, world_create, world_camera, world_animate, world_light, world_to_scene, scene_describe, scene_title, scene_transition, scene_audio, scene_render_frame`, "video from 3d, render animation, movie, clip, intro, add music, title over 3d, mp4, scene studio, film")}
# From World to a finished video

World makes the pictures, Scene makes the film: titles, sound, cuts between clips and the video file.

1. Picture format first: world_new takes size, [1920,1080] for a video, [1080,1920] for a phone, [1080,1080] for a post.
2. Finish the movement in World: length, cameras, cuts. Leave calm room in the picture where a title will stand (margin 1.4, subject to one side).
3. Check start, middle and end with world_screenshot and time, then world_lint. What is wrong now is wrong in every frame.
4. world_to_scene puts the scene on the timeline of a film as a linked clip, of any length; nothing is rendered yet, the export draws every frame in final quality. transparent true shows the clips below around the objects. still true holds one moment, for a title card.
5. The clip is linked: after a change in World call world_to_scene again. The film gets the new version, the clip keeps its place, length and look.
6. In Scene: scene_describe, then scene_title, scene_audio, scene_transition; look with scene_render_frame. A loop may be placed several times in a row.
7. Exporting the video is up to the person in Scene Studio.

## Example: a logo intro of four seconds
world_create {"objects":[{"type":"extrude","name":"Logo","svg":"M0 0 H60 V20 H20 V40 H50 V60 H20 V100 H0 Z","depth":0.25,"bevel":0.02,"position":[0,0.7,0],"material":"gold"},{"type":"plane","name":"Floor","size":[40,40],"position":[0,0,0],"material":{"name":"Dark floor","color":"#15161a","roughness":0.25}}]}
world_light {"look":"dramatic","around":"Logo"}
world_camera {"view":"front","fit":"Logo","margin":1.8,"pitch":4}
world_animate {"objects":"Logo","motion":"reveal","duration":4,"start":0,"end":1.2}
world_animate {"motion":"dolly","amount":0.15}
world_screenshot {"time":4,"width":256}
world_lint {}
world_to_scene {}`,
];
