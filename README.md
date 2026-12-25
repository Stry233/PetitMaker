<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/media/banner-dark.svg">
  <img src="./docs/media/banner-light.svg" width="480" alt="PetitMaker 谷地工坊">
</picture>

**English | [简体中文](./docs/README.zh-CN.md)**

_A browser-based map planner for **[Petit Planet](https://planet.hoyoverse.com/en-us/home)**, with validation against the game's building rules._

[![Play at petitmaker.cc](https://img.shields.io/badge/%E2%96%B6%20Play-petitmaker.cc-FFB347?style=flat-square&labelColor=43413F)](https://petitmaker.cc/)
&nbsp;![Release](https://img.shields.io/github/v/release/Stry233/PetitMaker?style=flat-square&color=8CC9A1&labelColor=43413F)
&nbsp;[![License: FSL-1.1-ALv2](https://img.shields.io/badge/license-FSL--1.1--ALv2-97E1FF?style=flat-square&labelColor=43413F)](./LICENSE)

[![Support on Patreon](https://img.shields.io/badge/Patreon-Support-FFB347?style=flat-square&labelColor=43413F)](https://www.patreon.com/c/PetitMaker)
&nbsp;[![Support on Afdian](https://img.shields.io/badge/Afdian-Support-C6B5E5?style=flat-square&labelColor=43413F)](https://afdian.com/a/PetitMaker)

<img src="./docs/media/hero-annotated.png" alt="The PetitMaker editor holding a finished planet, with seven labels: Build modes on the block row at the top left, Assistant on the character below them, Save and share at the top right, Layers panel, Undo and redo, and the 3D view, fit and zoom cluster on the right rail, and Object shelf on the bottom bar full of cabins, with the Object brush button beside its search" width="840">

<sub>The header shows 鱼松的爱心桃花岛, created by project contributor 鱼松. An importable share image is available below.</sub>

</div>

**PetitMaker** is a map editor for *Petit Planet* that runs in your browser. Plan your planet here, then build it in the game. Edits are checked against the implemented rules for terrain, water, placement, edge cuts, bridges, ramps and roads. Game updates and actual building conditions may differ; check your plan in the game before building.

PetitMaker is an independent, **unofficial** fan project. It is **not affiliated** with, endorsed by, or sponsored by miHoYo / HoYoverse (COGNOSPHERE PTE. LTD.). *Petit Planet* and related names, characters, and material are the property of their respective owners. See [Affiliation & licensing](#affiliation--licensing) below.

- **International site:** <https://petitmaker.cc/>
- **Chinese site:** <https://petitmaker.com.cn/>
- **Repository:** <https://github.com/Stry233/PetitMaker>

## Two views, one map

<div align="center">
<img src="./docs/media/two-views.gif" alt="Animation cross-fading between the 2D and 3D editing views of one map region: a house in a heart-shaped garden pond, selected in 2D, and the same house still framed as selected after the switch to 3D" width="440">

<sub>One map, both views: the house in the heart garden, selected with a click, and still selected after the switch.</sub>
</div>

The 2D and 3D editors use the same grid and support the same brushes, shapes, eraser, item placement, edge cutting, region selection, and undo history. Switching views does not change the map or current selection. The 3D view also displays animated water, shadows, and models for placed items; terrain corners edited in 2D appear with the same shape in 3D.

In 3D, a button in the view controls on the right steps through four cameras. **Free camera** is the editing camera. **Photo camera** looks from eye height on the map, **Play camera** follows behind and above a character, and **Build camera** looks down from high above. In Photo camera and Play camera you walk across the map with the keyboard or an on-screen stick and teleport to a spot you point at. These two cameras are for looking around and do not edit the map, while Build camera edits as Free camera does.

## Draw terrain with building-rule checks

Terrain tools work like those in a pixel editor: free brush, line, curve, rectangle, circle, and brush-size control. After each stroke, the editor checks the result. Invalid changes, such as uncontained water or high terrain without enough support, are reverted with an explanation. Item placement is checked before the item is added, and invalid locations show the applicable reason.

<div align="center">
<img src="./docs/media/rule-check.gif" alt="Animated editor view: a tree is moved to the edge of a terrace, its preview turns red, and a message states that placement requires flat ground with no elevation change or nearby water; the same attempt repeats in the 3D view, where the step under the tree is visible" width="300">

<sub>A tree cannot be placed at the edge of a step. Both views reject the placement, while the 3D view makes the elevation change easier to see.</sub>
</div>

Other tools provide more detailed control. The edge-cut tool changes individual terrain corners, while auto-trim applies bevelled or rounded corners as terrain is drawn. The eraser lowers terrain one layer per pass. Items snap to the grid and can be selected, rotated when supported, or moved. Bridges align automatically when both ends are flat and at the same height. The app includes browser-local autosave and an interface in nine languages (Simplified Chinese, English, Japanese, Korean, Russian, Thai, Indonesian, French, and Vietnamese), requires no account, and does not store maps on a project-operated server.

The layer readout opens a panel with three display sizes, including a grid of all layers. Each layer shows its cell count and has separate visibility and lock controls, allowing upper layers to be hidden or completed terrain to be protected from further editing.

<div align="center">
<img src="./docs/media/layer-panel.gif" alt="Animated editor view: selecting the layer readout at the top right opens a column of layer rows, each with a cell count, visibility control, and lock; selecting an arrow changes it to a grid of all layers with Layer 1 highlighted, then two further selections return it to the readout" width="440">

<sub>The layer panel switches between a compact readout, a single-column list, and a grid containing every layer.</sub>
</div>

<div align="center">
<img src="./docs/media/edge-cut.png" alt="Three panels of the same three-level mountain: on the left every corner is square, in the middle each outer corner is sliced off at 45 degrees, on the right each outer corner is a quarter-circle; the inner corner of the L stays square in all three" width="900">

<sub>The same terrain with auto-trim set to <b>Off</b>, <b>Bevel</b>, and <b>Round</b>. Auto-trim changes outer corners and leaves inner corners square.</sub>
</div>

<div align="center">
<img src="./docs/media/item-showcase.png" alt="Placeable cabins, facilities, bridges, ramps, trees, flowers, and plants arranged on shelves" width="900">

<sub>The object shelf contains cabins, facilities, bridges, ramps, trees, flowers, and other plants. In-game path surfaces are drawn with a brush.</sub>
</div>

The shelf's **Crops** tab holds 17 crops. Placing a crop lays farmland under it, and the road brush can also lay farmland on grass. Each cell of farmland is one farm plot, and the **Luca Arbor level** in Settings limits the number of plots to what a Luca Arbor of that level allows in the game. Choosing ∞ beside the level removes the limit.

## Draw your own planet

Besides the built-in planets, you can draw planets of your own. Open **Change a planet** from the menu, select **New map** and choose **New planet** to shape a planet on an empty sea: **Ground** turns sea or sand into grass, **Sand** lays beach, the water brush adds ponds, and the shore forms around the grass automatically. Place the Neighbor Center on flat grass, or leave it out. **Done** names the planet and saves it to **My planets**, where you can edit its shape later, rename or duplicate it, and start a map on it.

**Export** downloads a saved planet as a planet file, and **Import planet** adds one to My planets. A JSON save or a share image made on one of your planets carries the planet with it, so importing the map on another device or sharing it with a friend also brings the planet.

## Import a map from its share image

<div align="center">
<img src="./docs/media/share-map.png" alt="A PetitMaker share image: a title and one line of description, the planet on a lettered and numbered grid, a column of per-layer thumbnails beside it, a row of four 3D views under it, the PetitGlyph share-code band below that, and a footer carrying the export date and pixel size" width="480">
</div>

This share image contains the complete map data. **[Download the original image](./docs/media/share-map.png)** (save the file rather than taking a screenshot), then drop it into the Import window at **[petitmaker.cc](https://petitmaker.cc/)**. The editor will restore 鱼松's planet from the header, including its terrain, water, and objects.

The band at the bottom is a **PetitGlyph** code, which stores the map and its planning annotations in the image. Error correction tolerates some resizing and JPEG or WebP compression. Preserve the original file for reliable sharing; platform processing may make a code unreadable. Import verifies the data before restoring the map. Processing takes place in the browser, and the image is not uploaded.

For a separate backup, export a JSON save. Planning annotations are included by default and can be omitted with their own switch; Title and description separately controls whether the map's title and description are included. Plain images cannot restore an editable map. Browser storage is separate for the mainland China and international sites, so use exported files to move a map between them.

A picture can also show part of a map. In **Save and share**, the **For a friend** tab lets Share Image and Plain Image take a range of load regions, the lettered and numbered blocks the map is divided into. Type the first and last labels or frame the range on the map with **Choose on map**, and the exported picture shows only that range. A Share Image of a range imports as a new map containing only that range.

**Excel Terrain**, in the same tab, draws the whole map or a range of load regions as a grid with each cell's layer number, with water and waterfall directions marked. It downloads as an Excel workbook or a picture to follow while building in the game. After changing heights in a spreadsheet app, you can open the workbook in **Import map** as a new map with its terrain and water. The workbook carries no objects, and trimmed mountain corners come back square.

## Turn the plan into an illustration

Before exporting a 2D image, the map can be redrawn as an illustration. Built-in procedural and on-device model styles run locally and require no API key. Online styles use your API key to send a rendered map and style instructions directly to the selected image provider. Images created by a model, whether local or online, include an AI disclosure; procedural styles do not. You can compare several versions with the original before exporting, and the image can still include optional PetitGlyph map data.

<div align="center">
<img src="./docs/media/stylize-samples.webp" alt="Six renderings of one planned map in watercolor, coastal, sakura, autumn, atlas, and night illustration styles" width="900">

<sub>The same map rendered in several styles. Built-in styles run on the device, and model-generated versions are identified as AI-drawn in the exported image.</sub>
</div>

## Generate a map

<div align="center">
<img src="./docs/media/planet-growth.gif" alt="Animated stages of generation, each captioned in the lower left and wiping left to right into the next: the empty map, terraced hills, lakes and rivers with waterfalls, streets across the planet, bridges and ramps and homes, then trees and flowers" width="300">

<sub>The generator creates terrain, water, roads, bridges and ramps, buildings, and vegetation in six stages.</sub>
</div>

The generator provides four modes: **Planet**, **Maze**, **Letter**, and **Picture**. Planet and Maze use a recipe number and follow the same building rules as manual editing; the same app version, mode, settings, base map, and recipe produce the same result. Letter and Picture offer built-in designs. Letter converts text into terrain, water, or a pattern made from a selected item. Picture converts an image into terrain, water, objects, or paths.

<div align="center">
<img src="./docs/media/algorithms.png" alt="Two whole-map views side by side, labelled Planet and Maze: on the left a settled planet of terraced hills, roads and hundreds of placements; on the right the same map filled edge to edge with a maze of one-cell mountain walls around the Neighbor Center" width="620">

<sub>The same recipe number produces different results in different modes: <b>Planet</b> creates a complete layout, while <b>Maze</b> creates connected corridors.</sub>
</div>

**Planet** calculates a complete layout before applying it to the map. It creates terraces, major roads that divide the planet into districts, themed areas along those roads, water features, buildings, and connections to each entrance. The **Scenery richness** setting controls terrain variation, water, and vegetation density.

<div align="center">
<img src="./docs/media/richness-strip.png" alt="The same recipe generated three ways: a flat garden town at scenery richness 0, terraces and ponds appearing at 50, and a fully terraced planet with deep greens and stepped water at 100" width="620">

<sub>The same recipe at <b>Scenery richness</b> 0, 50, and 100. Higher values add more elevation changes, water, and vegetation.</sub>
</div>

**Maze** uses recursive backtracking to create a connected maze on buildable ground. Its walls are ordinary terrain, so they can be edited, trimmed, and decorated after generation. A generation region can restrict the maze to part of the map. Turning on **Set ends** shows two draggable markers, a door for the entrance and a flag for the exit, and the route between them. Moving a marker changes only that opening and the route, not the walls, and the route follows where a person can walk on the map as it stands.

<div align="center">
<img src="./docs/media/corridor-strip.png" alt="Three panels of the same patch of map, labelled Corridor 1, Corridor 2 and Corridor 3: the maze walls thin out and the passages widen from left to right, with the Neighbor Center in each panel for scale" width="620">

<sub>The same recipe with <b>Corridor</b> set to 1, 2, and 3. Wider corridors produce fewer walls.</sub>
</div>

## Use the agent to edit a map

The agent uses your own account with a model provider: an API key you paste, or a sign-in with the one provider each site offers. Where supported, the browser key vault encrypts the key on the device; otherwise, the app stores an obfuscated copy in the current browser. The key authenticates provider requests; automatic identification may also validate it with candidate providers whose key formats match. The agent's tools can read and modify the current map, but cannot access browser storage, other page content, or the general network. Provider requests use the selected integration.

<div align="center">
<img src="./docs/media/providers.png" alt="A band of provider tiles, each carrying the platform's brand mark and name, followed by a Custom tile for OpenAI-compatible endpoints" width="900">

<sub>Choose a supported provider, or use the Custom option for an OpenAI-compatible service, including a model running on your own machine or a gateway on your local network.</sub>
</div>

The agent can follow natural-language instructions to create or modify areas such as villages, hill parks, bridges, waterfalls, dry gardens, and terraces.

You can first select a region to restrict the agent's edits to that part of the map.

The agent presents a plan for approval before execution when the selected oversight level requires it. While a task is running, you can add a note, which the agent reads at the start of its next turn, or stop the task and continue it later from where it stopped. A task can be rewound to an earlier point or to its start. Rewinding uses the available undo history, so it also undoes edits made after that point.

<div align="center">
<img src="./docs/media/agent-run.png" alt="The agent panel at three points in a task: a proposed plan in four stages awaiting approval, the third of four stages under way with an object being placed, and the finished task with a picture of the map, counts of edits, steps and time worked, and View record and Rewind to the start buttons" width="900">

<sub>An agent task in three stages: awaiting plan approval, executing the plan, and displaying a receipt that summarizes the changes.</sub>
</div>

Three oversight levels are available. **Strict** asks before every map change, **Checkpoint** asks before plans and large changes, and **Autopilot** proceeds without step-by-step confirmation. Changes made under any level can be undone.

Agent edits use the same rule checks as manual edits. If an operation is invalid, the editor reports the reason so the agent can revise its approach:

> **Agent:** Placing water along the ridge at F6…
>
> **Editor:** Reverted. Water: waterfall needs mountain caps on both ends.
>
> **Agent:** "The waterfall is missing mountain caps on both sides. I will add them before placing the water again."

### Connect your own agent

An agent program you already use, such as a desktop assistant or a coding agent that supports MCP servers, can edit the map open in your browser in place of the built-in agent. You enter no API key in PetitMaker: the model and the account stay in your own agent.

Your agent starts a small local program, published on npm as `petitmaker-mcp`, as an MCP server. It needs Node.js 20 or newer and no copy of the source code:

```bash
npx -y petitmaker-mcp@latest
```

In the assistant panel, choose **Use an external agent** and copy the prompt offered there into your agent's chat. The prompt asks the agent to add the program if it does not have it yet, connect, and give you a link and a pairing code. Open the link in the same browser or type the code in the panel, then choose **Connect**. The code is new each time the program starts and is not saved, so every connection begins with your own press.

While connected, your agent works with the built-in agent's map tools, and its edits pass the same rule checks. Its work appears in the panel as a job: the oversight level decides which edits wait for your approval, and the whole job can be taken back. The local program listens only on your own computer and answers only pages of PetitMaker's own sites, so the map travels between the browser tab, the program, and your agent without passing through a project-operated server. Chrome asks whether the site may access your local network, and the connection needs that permission. Safari does not let a page on a website connect to a program on the same computer, so use another browser for this.

Run from this repository's source code, after `npm install`, the same program can also edit map files in a folder without a browser:

```bash
node scripts/mcp/server.mts --dir /path/to/maps
```

In this mode it reads and writes only inside the folders named with `--dir`, opens no network connection, and saves beside the file a map was opened from unless started with `--in-place`. Started with `--link` as well, it also opens the live mode's local connection: it pairs with an open PetitMaker tab as the live mode does and, once the player approves, sends the map it is editing to that tab as a new map.

## Under the hood

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/media/underhood-dark.svg">
  <img src="./docs/media/underhood-light.svg" alt="Layered source-tree diagram. Editors appear at the top, followed by UI, agent, editor, IO, view, pipelines, tools, legal, i18n, rules, state, configuration with assets, platform, and core. A highlighted path leads from the editors through rules to core commands, and a side label states that imports point downward." width="900">
</picture>
</div>

Four design constraints keep map data and editing results consistent:

- **Every editor uses the same command path.** Manual tools, the generator, the agent, and a connected agent of your own all produce commands handled by the same executor (`core/commands/command-executor`). Rules may reject a command before it runs and validate the completed stroke afterward, reverting invalid changes.
- **A share image imports completely or fails.** The PetitGlyph band carries the map through Reed-Solomon error correction, and its SHA-256 covers the canonical map and planning notes. Import decodes, rebuilds, and compares the data. It either returns the complete exported map or reports that the image is too damaged to read. Validation runs locally.
- **Generation is reproducible from its complete inputs.** Within the same app version, the recipe, generation kind, and settings drive one seeded generator (mulberry32), with ties broken by index. A share image does not rely on replaying that algorithm: its payload contains the complete canonical map, while an optional recipe note records how the map was generated.
- **Automated tests verify these constraints.** `npm run test:run` covers the rules, codec, and generator. One test imports the share image on this page and fails if it can no longer restore its map.

The full tour: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) (the engine) and [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md) (build hardening, CSP, the key vault, the agent sandbox).

## Quick start

Requires [Node.js](https://nodejs.org) 24 or newer.

```bash
npm install
npm run dev          # Vite dev server
```

<details>
<summary>Other commands (test, lint, build)</summary>

```bash
npm run test:run     # Vitest unit tests
npm run lint         # TypeScript type-check and ESLint (app, scripts and tests)
npm run build        # Production build
```

</details>

## Contributing

Contributions are welcome. Code contributions are accepted **inbound = outbound** under FSL-1.1-ALv2 with a **Developer Certificate of Origin** sign-off (`git commit -s`); art and other non-code assets need a separate written permission record first. See [CONTRIBUTING.md](./CONTRIBUTING.md) for the full process.

## Affiliation & licensing

PetitMaker is an independent, unofficial fan project, **not affiliated** with, endorsed by, or sponsored by miHoYo / HoYoverse (COGNOSPHERE PTE. LTD.). *Petit Planet* and related names, characters, and material are the property of their respective owners.

Code, artwork, branding and third-party material in this repository have separate licenses. **Check the applicable permissions before using or redistributing each category:**

1. **Code**: licensed **FSL-1.1-ALv2**, the Functional Source License: any use except a competing commercial product or service, and each version becomes available under Apache-2.0 two years after it is made available. Versions up to and including v2.0.916 stay licensed Apache-2.0 (see [LICENSE](./LICENSE) and [NOTICE](./NOTICE)).
2. **Brand, logo, and original art**: the PetitMaker name (and its Chinese name 谷地工坊), logo, and original artwork are **All Rights Reserved** unless a specific file states otherwise.
3. **Third-party assets and fonts**: keep **their own licenses**. See [THIRD_PARTY_NOTICES.md](./docs/THIRD_PARTY_NOTICES.md) for bundled software and shipped fonts.
4. **User maps**: maps and other content you create in the editor belong to **you**, subject to any third-party material they incorporate. Sharing the screenshots and export images the editor produces of your maps is expressly permitted, even though they embed our art; the details are in [ASSET_LICENSES.md](./docs/ASSET_LICENSES.md).

The full ownership breakdown, provenance disclosure, and IP-request process are in [ASSET_LICENSES.md](./docs/ASSET_LICENSES.md).

## Credits

In alphabetical order, not a ranking.

<table align="center">
<tr>
<td align="center"><a href="https://space.bilibili.com/16699168"><img src="./src/assets/team/16699168.jpg" width="72" alt="火山野牛王's avatar"><br><sub><b>火山野牛王</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/25599535"><img src="./src/assets/team/25599535.jpg" width="72" alt="镜喵MirrorCat's avatar"><br><sub><b>镜喵MirrorCat</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/3546659724200757"><img src="./src/assets/team/3546659724200757.jpg" width="72" alt="Selka's avatar"><br><sub><b>Selka</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/3632319829116985"><img src="./src/assets/team/3632319829116985.jpg" width="72" alt="鱼松吃点吗's avatar"><br><sub><b>鱼松吃点吗</b></sub></a></td>
</tr>
</table>

## Acknowledgements

Thanks to these community members for their support. In alphabetical order, not a ranking.

<table align="center">
<tr>
<td align="center"><img src="./src/assets/team/fufulin.jpg" width="72" alt="芙芙琳's avatar"><br><sub><b>芙芙琳</b></sub></td>
<td align="center"><a href="https://github.com/hi1049/PetitMapOverlay"><img src="./src/assets/team/hi1049.jpg" width="72" alt="hi1049's avatar"><br><sub><b>hi1049</b></sub></a></td>
<td align="center"><a href="https://furinafans.com"><img src="./src/assets/team/huxiaotao.jpg" width="72" alt="HuXiaotao's avatar"><br><sub><b>HuXiaotao</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/215541807"><img src="./src/assets/team/215541807.jpg" width="72" alt="晶焰EXFire's avatar"><br><sub><b>晶焰EXFire</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/22741111"><img src="./src/assets/team/22741111.jpg" width="72" alt="龙龙YTBL's avatar"><br><sub><b>龙龙YTBL</b></sub></a></td>
<td align="center"><a href="https://github.com/Th1nhNg0"><img src="./src/assets/team/ngophuthinh.jpg" width="72" alt="Ngô Phú Thịnh's avatar"><br><sub><b>Ngô Phú Thịnh</b></sub></a></td>
</tr>
<tr>
<td align="center"><a href="https://github.com/setobox"><img src="./src/assets/team/setobox.jpg" width="72" alt="Setobox's avatar"><br><sub><b>Setobox</b></sub></a></td>
<td align="center"><a href="https://www.xiaohongshu.com/user/profile/62dc2383000000001f0067f2"><img src="./src/assets/team/shiruixi.jpg" width="72" alt="是瑞茜！'s avatar"><br><sub><b>是瑞茜！</b></sub></a></td>
<td align="center"><a href="https://github.com/Tianbuyu-wwx"><img src="./src/assets/team/tianbuyu.jpg" width="72" alt="天不语's avatar"><br><sub><b>天不语</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/671142687"><img src="./src/assets/team/671142687.jpg" width="72" alt="星灭散落's avatar"><br><sub><b>星灭散落</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/397542864"><img src="./src/assets/team/397542864.jpg" width="72" alt="奕言君's avatar"><br><sub><b>奕言君</b></sub></a></td>
<td align="center"><a href="https://github.com/ystkc"><img src="./src/assets/team/ystkc.jpg" width="72" alt="ystkc's avatar"><br><sub><b>ystkc</b></sub></a></td>
</tr>
</table>

## Support the project

You can support PetitMaker’s ongoing development on [Patreon](https://www.patreon.com/c/PetitMaker) or [Afdian](https://afdian.com/a/PetitMaker). Thank you for your support.

## Legal & policy documents

| Document | Purpose |
|---|---|
| [LICENSE](./LICENSE) | FSL-1.1-ALv2 code license |
| [ASSET_LICENSES.md](./docs/ASSET_LICENSES.md) ([中文](./docs/ASSET_LICENSES.zh-CN.md)) | Four-way ownership scope: code / brand & art / third-party / user maps |
| [THIRD_PARTY_NOTICES.md](./docs/THIRD_PARTY_NOTICES.md) | Bundled software dependencies and shipped fonts |
| [SECURITY.md](./SECURITY.md) ([中文](./docs/SECURITY.zh-CN.md)) | Vulnerability reporting policy |
| [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md) | Developer threat model (build, headers/CSP, key vault, agent sandbox) |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | DCO sign-off, code/asset contribution terms, credit policy |
| [CHANGELOG.md](./docs/CHANGELOG.md) ([中文](./docs/CHANGELOG.zh-CN.md)) | Release history (Keep a Changelog) |

## Contact

For general questions, IP requests, or contribution/credit arrangements, email **petit.maker@outlook.com**. Security issues follow a separate process. See [SECURITY.md](./SECURITY.md).

<div align="center">
<br>
<img src="./docs/media/logo.png" width="28" alt="">

<sub>© 2026 PetitMaker contributors · FSL-1.1-ALv2 · an unofficial fan project, not affiliated with miHoYo / HoYoverse</sub>
</div>
