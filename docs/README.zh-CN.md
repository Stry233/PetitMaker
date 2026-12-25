<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./media/banner-zh-dark.svg">
  <img src="./media/banner-zh-light.svg" width="480" alt="谷地工坊 PetitMaker">
</picture>

**[English](../README.md) | 简体中文**

_为《[星布谷地](https://planet.mihoyo.com/home)》设计的地图规划工具，操作直观，并按游戏规则校验建造内容。_

[![立即体验 petitmaker.com.cn](https://img.shields.io/badge/%E2%96%B6%20%E7%AB%8B%E5%8D%B3%E4%BD%93%E9%AA%8C-petitmaker.com.cn-FFB347?style=flat-square&labelColor=43413F)](https://petitmaker.com.cn/)
&nbsp;![版本](https://img.shields.io/github/v/release/Stry233/PetitMaker?style=flat-square&label=%E7%89%88%E6%9C%AC&color=8CC9A1&labelColor=43413F)
&nbsp;[![许可证 FSL-1.1-ALv2](https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-FSL--1.1--ALv2-97E1FF?style=flat-square&labelColor=43413F)](../LICENSE)

[![通过 Patreon 支持项目](https://img.shields.io/badge/Patreon-%E6%94%AF%E6%8C%81%E9%A1%B9%E7%9B%AE-FFB347?style=flat-square&labelColor=43413F)](https://www.patreon.com/c/PetitMaker)
&nbsp;[![通过爱发电支持项目](https://img.shields.io/badge/%E7%88%B1%E5%8F%91%E7%94%B5-%E6%94%AF%E6%8C%81%E9%A1%B9%E7%9B%AE-C6B5E5?style=flat-square&labelColor=43413F)](https://afdian.com/a/PetitMaker)

<img src="./media/hero-annotated.zh.png" alt="谷地工坊编辑器中一个建成的星球，图上有七处标注：左上的方块行标为「建造模式」，其下的角色标为「智能体」，右上角标为「保存与分享」，右侧栏标为「图层面板」「撤销与重做」与「3D 视图、适应视图和缩放」，底部一排小屋卡片标为「物品栏」，搜索框旁是「物品笔刷」按钮" width="840">

<sub>页首展示的是团队成员鱼松制作的「鱼松的爱心桃花岛」。下文提供可直接导入的分享图。</sub>

</div>

**谷地工坊**是一款在浏览器中运行的《星布谷地》地图编辑器。你可以先在这里规划地图，再按规划到游戏中搭建。编辑器会依据游戏中的地形、水体、放置、边角切割、桥梁、坡道与道路规则校验每项操作，并撤销不符合规则的修改。游戏版本和实际建造条件可能有所差异，搭建前请在游戏中核对。

谷地工坊是一个独立的**非官方**粉丝项目，**与**米哈游及其海外品牌 HoYoverse（COGNOSPHERE PTE. LTD.）**无隶属关系**，未获其认可或赞助。《星布谷地》及相关名称、角色与素材归其各自权利人所有。详见下方[隶属关系与授权](#隶属关系与授权)。

- **中国大陆站点：**<https://petitmaker.com.cn/>
- **国际站点：**<https://petitmaker.cc/>
- **代码仓库：**<https://github.com/Stry233/PetitMaker>

## 两个视图，同一张地图

<div align="center">
<img src="./media/two-views.zh.gif" alt="同一片地图区域在 2D 视图与 3D 视图之间淡入淡出切换的动图：心形水池花园里的小屋在 2D 里被点选，切到 3D 之后选中框仍套着同一栋小屋" width="440">

<sub>在 2D 视图中选中心形花园里的小屋，切换到 3D 视图后仍保持选中。</sub>
</div>

2D 与 3D 视图共享同一张网格地图，均可使用笔刷、形状、橡皮擦、物品放置、边角切割、区域选择和撤销等功能。编辑过程中切换视图不会改变地图、选中项或操作历史。3D 视图还会显示水面动画、阴影和各类物品的模型；在 2D 视图中修整的山体边角会同步反映在 3D 模型上。

在 3D 视图中，右侧视图控件里有一个按钮，可以在四种视角之间依次切换。「自由视角」是编辑时使用的视角。「拍照视角」从人眼高度观看地图，「游玩视角」从角色的后上方跟随角色，「建造视角」从高处俯瞰地图。在「拍照视角」和「游玩视角」下，你可以用键盘或屏幕上的摇杆在地图上行走，也可以传送到你所指的位置。这两种视角只用于观看，不会修改地图；「建造视角」下的编辑方式与「自由视角」相同。

## 按游戏规则绘制地形

地形工具的操作方式与常见绘图软件相似，包括自由笔刷、直线、曲线、矩形、圆形和笔刷大小调节。每次绘制完成后，编辑器会检查结果；未被山体围合的水面、缺少下方支撑的高层地形等无效修改会被撤销，并显示对应原因。物品会在放置前接受检查，无法放置的位置也会显示原因。

<div align="center">
<img src="./media/rule-check.zh.gif" alt="编辑器动图：把一棵树移到台地边缘，预览变成红色，弹出提示「放置：需要平坦地面，附近不能有高度变化或水体」；随后在 3D 视图里重复同一次放置，那里能看到树脚下的台阶" width="300">

<sub>树木不能放在台阶边缘。2D 与 3D 视图都会拒绝该操作，3D 视图可更直观地显示高度变化。</sub>
</div>

其他工具可用于细节调整。边角切割工具可逐个修改山体边角；自动修边则会在绘制时应用切角或圆角。橡皮擦每次降低一层地形。物品会吸附到网格，可选中后移动；支持旋转的物品还可以调整朝向。桥梁要求两端地面平整且高度相同，满足条件时会自动对齐。应用会自动保存当前进度，界面提供九种语言（简体中文、英语、日语、韩语、俄语、泰语、印尼语、法语和越南语）；使用时不需要账号，地图也不会存储到项目服务器。

点击图层读数可展开图层面板。面板有三种显示大小，最大尺寸会同时列出全部图层。每层均显示格数，并提供显示和锁定开关；例如，编辑地面时可以暂时隐藏上层内容，也可以锁定已经完成的台地以防误改。

<div align="center">
<img src="./media/layer-panel.zh.gif" alt="编辑器动图：点击右上角的图层读数后，面板展开为单列图层列表，每行显示格数、显示开关和锁定开关；再次点击放大箭头后，面板切换为图层网格并高亮「1 层」；连续点击缩小箭头后，面板逐级缩小至图层读数" width="440">

<sub>图层面板可在图层读数、单列列表与完整图层网格三种大小之间切换。</sub>
</div>

<div align="center">
<img src="./media/edge-cut.zh.png" alt="同一座三级山体的三张并排小图：左边所有角都是方的，中间外侧的角被切成 45 度斜面，右边外侧的角是四分之一圆弧；L 形内侧的角在三张图里都保持方形" width="900">

<sub>同一座山应用三种自动修边设置：<b>关闭</b>、<b>切角</b>与<b>圆角</b>。设置只修改外侧边角，内侧边角保持方形。</sub>
</div>

<div align="center">
<img src="./media/item-showcase.png" alt="各式小屋、设施、桥梁、坡道、树木与花草陈列在物品架上" width="900">

<sub>物品架包含小屋、设施、桥梁、坡道、树木与花草；游戏中的地面材质则通过笔刷绘制。</sub>
</div>

物品架的「农作物」分类收录了 17 种农作物。放置农作物时，它的下方会自动铺上耕地；路面笔刷也可以在草地上铺设耕地。耕地按格计数，设置中的「露卡树等级」会把耕地的格数限制在游戏中该等级露卡树允许的数量以内。选择等级旁的 ∞ 可以取消这一限制。

## 绘制自己的星球

除了内置星球，你还可以绘制自己的星球。从菜单打开「换一颗星球」，选择「新建地图」，再选择「新建星球」，即可在空白海面上塑造星球：「地面」把海面或沙滩画成草地，「沙滩」铺设沙滩，「水体」模式的画笔可以添加池塘，海岸会沿草地自动生成。友邻中心可以放在平整的草地上，也可以不放。点「完成」为星球命名，星球会保存到「我的星球」，之后可以重新编辑形状、重命名、复制，或在上面开始一张新地图。

「导出」会把已保存的星球下载为星球文件，「导入星球」会把星球文件加入「我的星球」。在自己的星球上制作的 JSON 存档和分享图片会一并带上这颗星球，因此在其他设备上导入地图或分享给朋友时，星球也会随之而来。

## 分享图片可以直接导入

<div align="center">
<img src="./media/share-map.zh.png" alt="谷地工坊的分享图：顶部是标题和一行说明，星球显示在带行列坐标的网格上，右侧是逐层缩略图，下方依次为四张 3D 视图和 PetitGlyph 地图码，页脚标注导出日期与图片尺寸" width="480">
</div>

这张分享图包含完整的地图数据。**[下载原图](./media/share-map.zh.png)**（请保存图片文件，不要使用截图），然后将文件拖入 **[petitmaker.com.cn](https://petitmaker.com.cn/)** 的导入窗口，即可打开页首展示的「鱼松的爱心桃花岛」。其中的台地、水面和物品都会按原地图恢复。

图片底部的彩色马赛克图案称为 **PetitGlyph 地图码**，其中保存了地图和规划标注。纠错机制可以容忍一定程度的缩小和 JPEG、WebP 压缩。为保证分享可靠，请保留原始文件；发布平台的图片处理仍可能使地图码无法读取。导入时会先校验数据，再打开地图。此过程在浏览器本地完成，不会上传图片。

需要独立备份时，可以导出 JSON 存档。「规划标注」默认开启，也可单独关闭；「备注」单独控制是否写入地图的标题和描述。普通图片无法恢复为可编辑地图。中国大陆站点与国际站点的浏览器存档相互独立，切换站点时可以通过文件导出、导入来转移地图。

图片也可以只展示地图的一部分。地图按字母和数字编号划分为若干区域。在「保存与分享」的「给朋友」中，「分享图片」和「普通图片」都可以指定区域范围：你可以输入起始和结束区域的标签，也可以点击「在地图上选择」，在地图上框出范围。导出的图片只显示该范围内的内容。朋友导入这样的「分享图片」后，会打开一张只包含该范围的新地图。

「给朋友」中的「Excel 地形图」会把整张地图或指定范围的区域绘制成网格，每格标出所在层数，并标明水体和瀑布的流向。它可以下载为 Excel 表格或图片，供你在游戏中对照建造。在表格软件中修改高度之后，你可以在「导入地图」中把表格作为新地图打开，其中的地形和水体会按表格还原。表格不包含物品，修剪过的山角在导入后会变成直角。

## 把规划图变成插画

导出 2D 图片前，可以将地图重绘为插画。内置的程序画风与本地模型画风都在设备上运行，不需要 API 密钥；在线画风则使用你提供的密钥，将地图渲染图和风格说明直接发送给所选图像服务商。凡是由模型生成的方案，无论模型在本地还是在线运行，导出图片都会带有 AI 绘制标记；纯程序绘制的方案不带该标记。你可以生成多个方案并与原图比较，选定后再导出。分享图仍可按需包含 PetitGlyph 地图数据。

<div align="center">
<img src="./media/stylize-samples.webp" alt="同一张规划图以水彩、海岸淡彩、樱花、秋景、旧地图与夜景等不同画风呈现" width="900">

<sub>同一张规划图应用不同画风后的效果。内置画风在设备上运行；模型生成的方案会在导出图片中标明由 AI 绘制。</sub>
</div>

## 使用生成器创建地图

<div align="center">
<img src="./media/planet-growth.zh.gif" alt="生成过程的动画分镜，每一步在左下角标出步骤名，并以从左到右的擦除切换到下一步：空白地图、层叠台地、湖泊河流与瀑布、贯穿整个星球的街道、桥梁坡道与房屋，最后是树木与花草" width="300">

<sub>生成器按照六个阶段依次创建台地、水系、道路、桥梁与坡道、建筑和植被。</sub>
</div>

生成器提供**星球**、**迷宫**、**文字**与**图片**四种方式。星球和迷宫根据配方号生成，并遵循与手动编辑相同的建造规则；应用版本、生成方式、设置和基础地图相同时，同一配方会得到相同结果。文字和图片生成提供内置图案：文字可转换为山体、水面或指定物品组成的图案，图片可转换为地形、水面、物品或道路。

<div align="center">
<img src="./media/algorithms.zh.png" alt="两张整图并排，分别标注「星球」和「迷宫」：左边是一个建好的星球，有层叠台地、道路和数百件物品；右边是同一张地图铺满了一格宽的山体迷宫，中央是友邻中心" width="620">

<sub>同一个配方号用于不同生成方式时会得到不同结果：<b>星球</b>生成完整布局，<b>迷宫</b>生成相互连通的通道。</sub>
</div>

**星球**会先计算整体布局，再生成台地、划分区域的主要道路、沿路分布的主题场所、水系，以及连接各建筑入口的道路。「风景丰富度」滑块用于调节地形起伏、水面数量与植被密度。

<div align="center">
<img src="./media/richness-strip.zh.png" alt="同一个配方的三种生成结果：丰富度 0 是一座平坦的花园小镇，50 时出现台地与池塘，100 时是一个层峦叠水的星球" width="620">

<sub>同一个配方在<b>丰富度</b> 0、50 与 100 时的结果。数值越高，地形起伏、水面和植被越多。</sub>
</div>

**迷宫**使用递归回溯算法在可建造地面上生成连通迷宫。墙体采用普通山体，因此生成后仍可继续绘制、切角和装饰。你也可以圈定生成范围，将迷宫限制在地图的一部分；开启「指定出入口」后，地图上会出现两个可以拖动的标记和它们之间的路线，门形图标表示入口，旗帜表示出口。移动标记只会改变对应的开口和路线，不会改动墙体；路线按照人在当前地图上能走的地方绘制。

<div align="center">
<img src="./media/corridor-strip.zh.png" alt="同一片地图的三张截图，分别标注「通道宽 1」「通道宽 2」「通道宽 3」：从左到右墙体越来越少、通道越来越宽，每张图中间都有友邻中心作为比例参照" width="620">

<sub>同一个配方在<b>通道宽</b> 1、2 与 3 时的结果。通道越宽，墙体越少。</sub>
</div>

## 使用智能体协助建图

智能体使用你自己在模型服务商处的账号：你可以粘贴 API 密钥，也可以用各站点提供的那一家服务商登录。浏览器支持密钥保管库时，密钥会加密保存在设备上；不支持时，则会经过简单混淆后保存在当前浏览器中。密钥用于向对应服务发送请求；自动识别时，也可能向密钥格式匹配的候选服务商核验。智能体的建图工具可以读取当前地图，但不能访问浏览器存储、页面其他内容或通用网络；所有服务商请求均通过所选适配器发送。

<div align="center">
<img src="./media/providers.zh.png" alt="一排服务商卡片，每张带有平台标识和名称，末尾是用于 OpenAI 兼容接口的「自定义」选项" width="900">

<sub>可以选择应用支持的服务商，也可以通过「自定义」连接兼容 OpenAI 接口的服务，包括在本机运行的模型和局域网内的网关。</sub>
</div>

智能体可以根据自然语言指令建造村落、山地公园、桥梁、瀑布、枯山水庭园或梯田等场景。

你可以先圈定地图范围，让智能体只在该范围内修改地图。

任务适合分阶段执行时，智能体会先列出计划；当前监督方式要求确认时，需获得确认后才会执行。任务进行期间，你可以添加备注，智能体会在下一轮开始时读到；也可以停止任务，之后从停下的地方继续。任务可以撤回到较早的某一步，或撤回到任务开始前。撤回使用当前可用的撤销历史，因此那一步之后的其他修改也会一并撤销。

<div align="center">
<img src="./media/agent-run.zh.png" alt="智能体面板并排展示一次任务的三个阶段：等待批准的四阶段计划、进行到第三阶段并正在放置物品的过程，以及带有地图图片、改动数、步数、用时和「查看记录」「撤回到任务开始前」按钮的任务结果" width="900">

<sub>智能体任务的三个阶段：等待批准的计划、按步骤执行的任务，以及汇总改动内容的完成回执。</sub>
</div>

监督方式分为三档：**严格**会在每次修改前征求确认，**关键节点**只在计划和大范围修改前询问，**自动**则直接执行。三种方式下的修改都可以撤销。

智能体的修改与手动编辑使用同一套规则检查。操作不符合规则时，编辑器会说明原因，智能体可以据此调整方案：

> **智能体：** 正在 F6 山脊铺设水体……
>
> **编辑器：** 已撤销。水体：瀑布两端需要山体封堵。
>
> **智能体：** 「瀑布两侧缺少山体封堵。我会先补齐山体，再重新铺设水体。」

### 连接你自己的智能体

如果你已经在使用支持 MCP 服务器的智能体程序，例如桌面助手或编程智能体，可以让它代替内置智能体修改浏览器中打开的地图。你不需要在谷地工坊中填写 API 密钥，模型和账号都留在你自己的智能体里。

你的智能体会把一个本地小程序作为 MCP 服务器启动。这个程序以 `petitmaker-mcp` 为名发布在 npm 上，运行它需要 Node.js 20 或更新版本，不需要下载源代码：

```bash
npx -y petitmaker-mcp@latest
```

在智能体面板中选择「连接外部智能体」，把面板提供的提示词复制到你的智能体的对话里。提示词会让智能体在尚未添加这个程序时先添加它，然后建立连接，并给你一个链接和一个配对码。在同一个浏览器中打开链接，或者在面板中输入配对码，再点击「连接」。配对码在程序每次启动时重新生成，也不会被保存，因此每次连接都由你亲自发起。

连接期间，你的智能体使用内置智能体的建图工具，它的修改要通过同一套规则检查。它的工作会在面板中显示为一个任务：哪些修改需要等你批准由「监督方式」决定，整个任务也可以一次撤回。本地程序只在你自己的电脑上监听，并且只应答谷地工坊自有站点的页面，所以地图数据只在浏览器标签页、本地程序和你的智能体之间传递，不经过项目的服务器。Chrome 会询问是否允许本站访问本地网络，连接需要这项许可。Safari 不允许网站页面连接同一台电脑上的程序，请换用其他浏览器。

从本仓库的源代码运行时（需要先执行 `npm install`），同一个程序还可以直接修改文件夹里的地图文件，不需要浏览器：

```bash
node scripts/mcp/server.mts --dir /path/to/maps
```

在这种方式下，程序只读写 `--dir` 指定的文件夹，不建立任何网络连接。保存的文件会放在打开的原文件旁边；启动时加上 `--in-place` 后，保存可以覆盖原文件。启动时再加上 `--link`，程序还会建立实时方式所用的本地连接：它像实时方式一样与打开的 PetitMaker 标签页配对，经玩家批准后，可以把正在编辑的地图作为新地图发送到该标签页。

## 实现原理

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./media/underhood-zh-dark.svg">
  <img src="./media/underhood-zh-light.svg" alt="源码分层框图：一层一条通栏色带，每条里排满该层的模块。最上面是「谁在编辑」（画笔、生成器、智能体），往下依次是 ui，agent，editor，io，view，pipelines，tools，legal，i18n，rules，state，config 与 assets，platform，最底下是 core。一条高亮通道从三个编辑者向下穿过 rules 落到 core/commands；右侧竖排标注：依赖只向下" width="900">
</picture>
</div>

以下四项设计约束说明了编辑器如何保证地图数据与操作结果的一致性。

- **所有编辑使用同一条命令通道。** 画笔、生成器、内置智能体和你连接的外部智能体都会生成命令，每条命令均由同一个执行器（`core/commands/command-executor`）处理。规则可以在命令执行前拒绝无效操作，也会在一次笔画结束后检查最终状态，并在结果不符合规则时撤回无效改动。
- **分享图只能完整导入。** PetitGlyph 地图码存储地图数据，并使用 Reed-Solomon 纠错；其 SHA-256 覆盖规范地图和规划标注。导入过程会解码、重建并逐格比较数据；只有完整通过校验才会返回地图，否则会提示图片已损坏。校验在本地完成，无需上传图片。
- **完整的生成参数可以复现结果。** 在应用版本相同的前提下，配方号、生成方式和设置共同驱动带种子的随机数发生器（mulberry32），并列选择按索引决定。分享图不依赖重新运行生成算法，而是保存完整的规范地图；可选的配方记录仅用于说明地图的生成方式。
- **自动化测试持续验证这些约束。** `npm run test:run` 覆盖规则集、编解码和生成器，其中一项测试会导入本页的分享图；如果图片无法还原地图，测试便会失败。

想深入了解：[ARCHITECTURE.md](./ARCHITECTURE.md)（引擎）与 [THREAT_MODEL.md](./THREAT_MODEL.md)（构建加固、CSP、密钥保管库与智能体沙箱，均为英文）。

## 快速开始

需要 [Node.js](https://nodejs.org) 24 或更新版本。

```bash
npm install
npm run dev          # Vite 开发服务器
```

<details>
<summary>其他命令（测试、检查、构建）</summary>

```bash
npm run test:run     # 运行单元测试（Vitest）
npm run lint         # TypeScript 类型检查与 ESLint（应用、脚本与测试）
npm run build        # 生产构建
```

</details>

## 参与贡献

欢迎贡献。代码贡献与项目的对外分发均采用 **FSL-1.1-ALv2** 许可（inbound = outbound），并需要 **Developer Certificate of Origin** 签署（`git commit -s`）；美术等非代码素材的贡献则需要先建立单独的书面许可记录。完整流程见 [CONTRIBUTING.md](../CONTRIBUTING.md)（英文）。

## 隶属关系与授权

谷地工坊是一个独立的非官方粉丝项目，**与**米哈游及其海外品牌 HoYoverse（COGNOSPHERE PTE. LTD.）**无隶属关系**，未获其认可或赞助。《星布谷地》及相关名称、角色与素材归其各自权利人所有。

本仓库中的代码、美术、品牌和第三方素材分别适用各自的许可。**使用或再分发时，请按以下类别确认授权范围：**

1. **代码**：采用 **FSL-1.1-ALv2**（Functional Source License）授权：除了做与本项目竞争的商业产品或服务以外，任何用途都允许；每个版本在发布满两年后改按 Apache-2.0 授权。v2.0.916 及以前发布的版本按 Apache-2.0 授权（见 [LICENSE](../LICENSE) 与 [NOTICE](../NOTICE)）。
2. **品牌、Logo 与原创美术**：谷地工坊（PetitMaker）的名称、Logo 及原创美术作品，除非特定文件另有声明，均为 **保留所有权利（All Rights Reserved）**。
3. **第三方素材与字体**：保留**其自身的授权条款**。详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)（英文）中列出的依赖库与内置字体。
4. **用户地图**：您在编辑器中创作的地图及其他内容归**您**所有，但其中包含的任何第三方素材仍受各自条款约束。编辑器为您的地图生成的截图与导出图片，虽然嵌入了我们的美术素材，但明确允许您直接分享；详见[素材许可](./ASSET_LICENSES.zh-CN.md)。

完整的权属说明、来源披露与知识产权投诉流程见[素材许可](./ASSET_LICENSES.zh-CN.md)。

## 制作团队

按拼音字母顺序排列，不分先后。

<table align="center">
<tr>
<td align="center"><a href="https://space.bilibili.com/16699168"><img src="../src/assets/team/16699168.jpg" width="72" alt="火山野牛王 的头像"><br><sub><b>火山野牛王</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/25599535"><img src="../src/assets/team/25599535.jpg" width="72" alt="镜喵MirrorCat 的头像"><br><sub><b>镜喵MirrorCat</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/3546659724200757"><img src="../src/assets/team/3546659724200757.jpg" width="72" alt="Selka 的头像"><br><sub><b>Selka</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/3632319829116985"><img src="../src/assets/team/3632319829116985.jpg" width="72" alt="鱼松吃点吗 的头像"><br><sub><b>鱼松吃点吗</b></sub></a></td>
</tr>
</table>

## 鸣谢

感谢以下社区成员的支持。按拼音字母顺序排列，不分先后。

<table align="center">
<tr>
<td align="center"><img src="../src/assets/team/fufulin.jpg" width="72" alt="芙芙琳 的头像"><br><sub><b>芙芙琳</b></sub></td>
<td align="center"><a href="https://github.com/hi1049/PetitMapOverlay"><img src="../src/assets/team/hi1049.jpg" width="72" alt="hi1049 的头像"><br><sub><b>hi1049</b></sub></a></td>
<td align="center"><a href="https://furinafans.com"><img src="../src/assets/team/huxiaotao.jpg" width="72" alt="HuXiaotao 的头像"><br><sub><b>HuXiaotao</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/215541807"><img src="../src/assets/team/215541807.jpg" width="72" alt="晶焰EXFire 的头像"><br><sub><b>晶焰EXFire</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/22741111"><img src="../src/assets/team/22741111.jpg" width="72" alt="龙龙YTBL 的头像"><br><sub><b>龙龙YTBL</b></sub></a></td>
<td align="center"><a href="https://github.com/Th1nhNg0"><img src="../src/assets/team/ngophuthinh.jpg" width="72" alt="Ngô Phú Thịnh 的头像"><br><sub><b>Ngô Phú Thịnh</b></sub></a></td>
</tr>
<tr>
<td align="center"><a href="https://github.com/setobox"><img src="../src/assets/team/setobox.jpg" width="72" alt="Setobox 的头像"><br><sub><b>Setobox</b></sub></a></td>
<td align="center"><a href="https://www.xiaohongshu.com/user/profile/62dc2383000000001f0067f2"><img src="../src/assets/team/shiruixi.jpg" width="72" alt="是瑞茜！ 的头像"><br><sub><b>是瑞茜！</b></sub></a></td>
<td align="center"><a href="https://github.com/Tianbuyu-wwx"><img src="../src/assets/team/tianbuyu.jpg" width="72" alt="天不语 的头像"><br><sub><b>天不语</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/671142687"><img src="../src/assets/team/671142687.jpg" width="72" alt="星灭散落 的头像"><br><sub><b>星灭散落</b></sub></a></td>
<td align="center"><a href="https://space.bilibili.com/397542864"><img src="../src/assets/team/397542864.jpg" width="72" alt="奕言君 的头像"><br><sub><b>奕言君</b></sub></a></td>
<td align="center"><a href="https://github.com/ystkc"><img src="../src/assets/team/ystkc.jpg" width="72" alt="ystkc 的头像"><br><sub><b>ystkc</b></sub></a></td>
</tr>
</table>

## 支持项目

您可以通过 [Patreon](https://www.patreon.com/c/PetitMaker) 或[爱发电](https://afdian.com/a/PetitMaker)支持谷地工坊的持续开发。感谢您的支持。

## 法律与政策文件

| 文件 | 用途 |
|---|---|
| [LICENSE](../LICENSE) | FSL-1.1-ALv2 代码授权（英文） |
| [ASSET_LICENSES.md](./ASSET_LICENSES.md)（[中文版](./ASSET_LICENSES.zh-CN.md)） | 四类权属划分：代码 / 品牌与美术 / 第三方 / 用户地图 |
| [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) | 内置依赖库与字体清单（英文） |
| [SECURITY.md](../SECURITY.md)（[中文版](./SECURITY.zh-CN.md)） | 安全漏洞报告政策 |
| [THREAT_MODEL.md](./THREAT_MODEL.md) | 开发者威胁模型（构建、标头/CSP、密钥保管库、智能体沙箱，英文） |
| [CONTRIBUTING.md](../CONTRIBUTING.md) | DCO 签署、代码/素材贡献条款、署名政策（英文） |
| [CHANGELOG.md](./CHANGELOG.md)（[中文版](./CHANGELOG.zh-CN.md)） | 版本历史（遵循 Keep a Changelog） |

## 联系我们

如有使用问题、知识产权投诉，或希望咨询贡献与署名事宜，请发送邮件至 **petit.maker@outlook.com**。安全问题请通过专门的漏洞报告流程反馈。详见 [SECURITY.md](../SECURITY.md)。

<div align="center">
<br>
<img src="./media/logo.png" width="28" alt="">

<sub>© 2026 PetitMaker contributors · FSL-1.1-ALv2 · 非官方粉丝项目，与米哈游 / HoYoverse 无关</sub>
</div>
