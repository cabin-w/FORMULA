# FORMULA — 3D · Oval Racing

**读懂气流，掌握弯角。**  
FORMULA 现在是一款基于 **Three.js** 的极简低多边形 3D 赛车游戏，包含两个互相独立的可玩模式：原汁原味的 **FORMULA 公路大奖赛**，以及全新的 **OVAL RACING 椭圆集团竞速**。前者由原来的 2D Canvas 版本迁移而来：**2D 比赛模拟 + 3D 场景呈现**；后者在 Aurora Speedway 的 24° 倾斜椭圆上跑 12 车三线集团。

> Oval Racing 按**桌面键盘**重新设计操作（W/S 踏板、A/D 选线、Shift Slingshot），不要求精细方向盘控制。原项目已有的触屏输入、移动端响应式样式和相应检查仍保留在仓库中（也通过现有检查），但本轮没有新增手机端专属的 Oval 3D 画质/性能档位，也不将它列为本轮验收重点。

![T1 弯中的 3D 比赛](docs/screenshots/race-desktop.png)

没有后端，没有构建步骤，没有运行时外部资源。**FORMULA 模式原有的 2D 比赛逻辑**（`track.js`、`physics.js`、`ai.js`、`race.js`）没有为 Oval 修改；Three.js 只负责把同一份状态画成三维世界。**Oval Racing** 有自己的 `js/oval/*` 赛道、规则、物理和 AI 模块，并复用共享的赛车数据、HUD 骨架、输入系统、声音、存档与 Three.js 车辆视图。

## 画面

| 发车倒计时 — 3D 门架与发车灯 | DRS 激活 — 尾翼襟翼与 HUD 同步 |
| --- | --- |
| ![发车倒计时](docs/screenshots/countdown-desktop.png) | ![DRS 激活](docs/screenshots/drs-desktop.png) |

| 21:9 超宽屏 2560×1080 | 赛后结算（3D 场景虚化背景） |
| --- | --- |
| ![超宽屏 3D 比赛](docs/screenshots/race-wide.png) | ![结算页](docs/screenshots/results-desktop.png) |

### Oval Racing — Aurora Speedway

| 新的模式入口（原 FORMULA 菜单） | 独立的椭圆赛事菜单 |
| --- | --- |
| ![FORMULA 菜单中的 Oval Racing 入口](docs/screenshots/oval-entry.png) | ![Oval Racing 椭圆赛事设置](docs/screenshots/oval-menu.png) |

| 24° 倾斜弯道中的 12 车集团 | 12 车椭圆结算与独立记录 |
| --- | --- |
| ![倾斜弯道中的 Oval Racing](docs/screenshots/oval-race.png) | ![Oval Racing 结算](docs/screenshots/oval-results.png) |

## 立即开跑

```bash
npm install        # 只有开发和测试需要；安装 three + playwright-core
npm start          # http://127.0.0.1:4173
```

也可以用任意静态服务器托管仓库根目录，例如 `python -m http.server 4173`。游戏使用原生 ES Modules，请通过 HTTP(S) 访问。Three.js r188 的构建文件已放在 `vendor/three/`，所以运行时不需要 `node_modules` 或任何 CDN。

### 打包与部署到 GitHub Pages

```bash
npm run build      # 生成 dist/：45 个文件，约 3 MB，包含脚本/样式/字体/Three.js/.nojekyll
```

`scripts/build.mjs` 只复制运行时文件并递归校验 JS import 与 CSS url，构建失败时会直接报出缺失引用。`dist/` 是生产产物、不提交到 Git；`.github/workflows/pages.yml` 会在每次推送到 `main` 时重新构建、通过 `actions/configure-pages` / `actions/upload-pages-artifact` 上传并由 `actions/deploy-pages` 发布到 **https://cabin-w.github.io/FORMULA/**。首次运行工作流会自动启用仓库 Pages（Settings → Pages → Source 为 **GitHub Actions**）。本地生成的 `dist/` 同样可以直接由任意静态服务器托管，所有路径都是相对路径，所以 `/FORMULA/` 子路径也能加载。

## 操作方式（保持不变）

| 动作 | 键盘 | 触屏（原有布局保留） |
| --- | --- | --- |
| 油门 | `W` / `↑` | 右下「油门 GAS」 |
| 刹车 | `S` / `↓` | 右下「刹车 BRAKE」 |
| 转向 | `A` `D` / `←` `→` | 左下「‹ ›」 |
| 打开 DRS | `Space` | 中间「DRS」按钮 |
| 暂停 / 继续 | `P` / `Esc` | 右上角暂停按钮 |
| 复位到赛道 | `R`（暂停时也可按） | 暂停菜单 →「复位到赛道」 |

计时从发车灯熄灭开始。`P`/`Esc` 暂停会冻结模拟、计时与三维镜头，可继续、复位、重新开始、调整设置或退出比赛；切到后台会自动暂停。转向输入仍经过低通滤波（转向 τ=0.12 s，回正 τ=0.075 s），没有因为改成 3D 而改变控制习惯。

## Oval Racing（椭圆集团竞速）

**OVAL RACING** 入口（`#ovalEntryBtn`）与 Oval 菜单里的 **FORMULA** 返回按钮（`#formulaEntryBtn`）放在两个菜单**右上角同一个槽位**，使用同一套 `.outline-button.mode-switch` 尺寸与样式（1440×900 下两者位置/宽高完全一致），切换方向时按钮不会换位置。点击进入专属的椭圆菜单：星空/暮色椭圆图案、自己的标题、控制键位、5 / 8 / 12 圈赛制、三档 AI 集团强度和独立个人最佳。原 FORMULA 赛事设置、规则、AI 与操作没有被替换；刷新页面仍从 FORMULA 菜单开始，Oval 的历史记录和选项保留在存档中。FORMULA 菜单也做了与 Oval 相同的精简：移除 hero 长段描述、四个玩法块、难度/辅助/轮胎说明和底部重复键位，只保留标题、配置和开始按钮。

### 操作（键盘）

| 动作 | 按键 | 说明 |
| --- | --- | --- |
| 油门 / 刹车 | `W` / `S` | 与 FORMULA 一样；触屏 GAS / BRAKE 仍可用。 |
| 选择内外线 | `A` / `D`（或 ← / →） | **不再直接控制方向盘**：按住会把目标车道向内侧 / 外侧移动（4.0 m/s，可停在任意两线之间，目标限制在 ±5.65 m），松开即保持；车辆以 4.15 m/s 自动追到目标。 |
| Slingshot | `Shift` | 尾流能量充足时消耗能量、加速 2.6 s。**玩家自己用 A/D 选择抽头线路**；Shift 不会替你选线、回正或把车拉回。AI 车手会在请求时自动选择空闲的相邻车道。Space / 触屏 DRS 按钮在该模式中等价于抽头。 |
| 暂停 / 继续 | `P` / `Esc` | 与 FORMULA 共用暂停界面，提示文字换成 Oval 的尾流/抽头提示。 |
| 复位 | `R` | 放回当前车道，清空 Slingshot、尾流与碰撞影响。 |

转向完全由**车道辅助**完成：车头自动跟随椭圆切线，并随坡度在 3D 中侧倾；玩家只需控制踏板、选线和抽头时机。Oval 没有 DRS、轮胎配方、精细方向盘或驾驶辅助开关，菜单也不会显示 FORMULA 才有的设置。

### 赛道与集团

- **Aurora Speedway**：2.35 km 的倾斜超椭圆竞技场，路宽 16.4 m，三条赛车线分别在 −4.4 / 0 / +4.4 m。直道平坦，进入弯道后倾角平滑升至 **24°**，外缘比内缘高约 7.3 m（整条路面顶点按曲率连续起伏）。
- **12 辆赛车 / 8 支车队**：在原有 8 位车手（包括玩家）之外加入 4 位新秀/队友；APEX GP、ARCLIGHT、POLAR、EMBER 各有两台车，其余四队各一台。所有 12 辆车共用同一套低多边形 `RaceCarView` 视觉资产，并各自拥有独立 AI。
- **三线发车**：玩家从第 6 位（中间车道）起步；12 辆车按三列四排的起跑格排在平坦的发车直道上。赛程选项为 5 / 8 / 12 圈的 DASH / FEATURE / MAIN EVENT。

### 尾流、抽头与侧向气流

以下数值都在 `js/oval/config.js` 与 `js/oval/race.js` 中；AI 和玩家走同一套空气动力学、加速与碰撞判定，**没有给 AI 单独的特权速度模型**（唯一的 AI 辅助是下文的集团追赶）。

| 机制 | 实现 |
| --- | --- |
| **尾流 DRAFT** | 跟随前车 2.2–96 m，横向偏移 ≤5 m 时有部分尾流（换到相邻线也能吃到一部分）。尾流强度由纵向距离、横向对齐与速度决定；最多减少约 32% 的阻力，并持续积累 `draftCharge`（0–1，约 `0.145 + 0.34 × draftStrength` /秒）。离开尾流或侧风太大时每秒损失约 0.072；撞车不直接清空，抽头才消耗。HUD 的 DRAFT 卡显示实时百分比。 |
| **尾流蓄满** | `draftCharge ≥ 0.38`、前方 42 m 内有车、冷却结束且尚未抽头时，HUD 提示 `SLINGSHOT READY · A/D + SHIFT`，并弹出一次 “尾流已蓄满”。 |
| **Slingshot 抽头** | 按 Shift 后消耗 0.30 能量、进入 2.6 s 的抽头：驱动力 ×1.18、额外减阻约 5%，接下来 6.2 s 不可再次抽头。**人类玩家的 `laneTarget` 始终由 A/D 控制**：Shift 只花能量和给 boost，不会自动选线或拉回任何方向；AI 车手才会在请求时自动选择空闲的相邻线（优先内线）。没有能量或冷却中按 Shift 会给出对应解释。 |
| **侧向气流 SIDE DRAFT** | 与另一辆车并排（横向 1.55–4.85 m、纵向差 <7.2 m）时双方都会受到侧风；并排越近越强。侧风增加最多约 13% 的阻力并降低约 5.5% 的弯道横向极限，同时把尾流充电速率压低最多 55%。HUD 的 SIDE DRAFT 芯片会点亮。 |
| **弯道banking** | 横向抓地上限从平地 28 m/s² 平滑升到满倾角 52 m/s²；弯中如果超速，会以“推头擦速”（最多 42 m/s²）代替路面外滑。直线最高约 340–430 km/h（取决于尾流/抽头），弯心约 250–270 km/h。 |

### AI 集团与车队协作

- 每个 AI 每 0.23–0.41 s 重新评估一次目标车道（每条线、跟车尾流、避开并排、内侧线偏好、后车压迫/防守、队友让线等评分）。它们会**主动找前车尾流**、在被挡时寻找相邻线、在合适时机自动请求 Slingshot；12 辆车的尾流与抽头事件在完整 8 圈 rookie 模拟中大量出现。
- **车队协作**：队友在前方时优先同线跟尾流，并在非最后两圈延后对队友抽头；队友在后方时会让出目标线，不主动阻断队友的尾流；对对手则按 `defence` 属性做压线与防守。四位新秀队友的角色由 `js/oval/config.js` 的 `team / teammate` 数据决定。
- 为避免一次选线失误就把集团拉成计时赛，AI 车手（仅 AI，包括测试用 autopilot 玩家，不影响真实玩家）落后领先者 12–57 m 时会获得 0 → 28% 的线性“集团追赶”动力；人类玩家没有这个补偿，必须自己用尾流与抽头。AI 的弯心速度因子和制动能力也整体上调（新秀不再明显慢于人类），并更早向空线发起进攻：贴近前车不足 12 m 时优先寻找相邻车道。
- 集团内所有车与车之间都会做碰撞分离（不只是玩家），并带 0.85 s/对的提示节流。碰撞的横向推力现在很小（每 tick ≤0.05 m），纵向速度损失按时间结算并给前车一个前向 bump，不会把前车“弹开”；贴着前车继续推进的后车不会因接触被瞬间甩回。侧风、尾流、碰撞、队列超车和 Slingshot 都通过同一 `OvalRace` 固定 120 Hz 步进。玩家超车播报有 0.75 s 的稳定确认，避免 P6/P7 以厘米差反复闪烁时刷屏。

### HUD 与结算

- 两模式共用 `.hud`、计时、圈数、实时排名、速度/挡位、状态芯片与小地图的同一套结构与样式。Oval 下隐藏 FORMULA 的轮胎卡、ASSIST 与 TRACK LIMITS 芯片，改用 **DRAFT 尾流卡**（尾流百分比、`READY / ACTIVE / COOLDOWN / CHARGING / HOLDING` 状态）。计时条下面一行显示当前提示：`DRAFTING · 63%`、`SLINGSHOT READY · A/D + SHIFT`、`SIDE DRAFT · 71%` 等。
- **真实后视镜（Oval）**：HUD **左下角、速度表上方**新增 `#rearMirror`，每帧用一台独立的背后透视相机把后方车辆渲染到同一 WebGL 画面的内嵌视口；自己的车在镜中隐藏，镀铬边框、`REAR VIEW / 后视 · PACK BEHIND` 标签与刻度由 DOM 叠加。镜中能看到后车的车身、车道与追车动作；暂停时同样冻结。FORMULA 模式不显示该 UI，`#rearMirror` 隐藏。
- `tcFlag` 改为 `OVAL SPEC`，小地图标题改为 `SPEEDWAY / 2.35 KM`：小地图画椭圆轮廓、高亮倾斜弯段、12 车位置、玩家车头方向与起终点。实时排名列出全部 12 辆车，去掉 F1 轮胎图标。
- 结算页使用 Aurora Speedway 文案、`/12` 名次、12 行分类、Slingshot 使用次数、`OVAL · 24° BANKING` 格式行；按钮为「返回椭圆围场 OVAL MENU」和「再战一场」，前者回到 Oval 菜单而不是 F1 菜单。暂停中「复位 / 重新开始 / 退出」都留在 Oval；FORMULA-only 的「驾驶设置」按钮在 Oval 暂停时隐藏。
- **独立记录**：`save.ovalSelection` 保存难度/圈数；`save.records.oval` 保存 Oval 的最快圈、最佳名次、完赛数、胜场、各难度圈数的最佳赛时和上一结果。FORMULA 的 `records.races / bestLap / bestRaces` 不会被 Oval 写入或覆盖（反之亦然）。「清除本地记录」会同时清空两边；刷新后 Oval 菜单通过 `syncOvalMenu` 显示自己的个人最佳。

### Oval 视角、居中构图与声音

- **Oval 专用居中追尾机位**：`ChaseCamera.ovalFraming` 只对 Oval 开启，玩家车在 1440×900 的投影为 `x = W/2`，纵向在画面约 53–59% 的居中区域（不再落在右下）；镜头仍保留转向阻尼和坡度跟随。FORMULA 的原追尾构图（约 64% 屏高）与全部 F1 相机数值保持原样。
- **居中构图**：Oval 菜单的椭圆内环 / 外环共用屏幕水平中心（`left:50%` + `translateX(-50%)`），赛道背景不再向右偏。比赛中的镜头在水平方向锁定玩家车所在的中心轴，小地图的椭圆边框也在卡片内水平居中。
- **音效**：删除了连续的风声噪声层（原 `SoundManager` 的 wind noise source 与 `windGain`），只保留引擎合成器与事件提示音；两模式都不再播放风声。`js/audio.js` 为此有修改，其余 F1 事件音效键未改。

### CYBER AURORA — 双模式共享的赛博神圣夜城

![Aurora Speedway 的 20 个巨构与夜景](docs/screenshots/oval-scenery.png)

![FORMULA 夜景里的巨环、星盘与光之蛇](docs/screenshots/formula-neon-city.png)

![Oval 比赛视角中的巨环、蚀日与光蛇](docs/screenshots/oval-megastructures.png)

两个模式（FORMULA + Oval）的 3D 比赛现在共用一套**无逻辑、天马行空的赛博朋克大都会**：`js/three/cyber-city.js` 生成暗紫星空 / 星点 / 带环巨月、紫蓝雾、青蓝与洋红双色主光、霓虹网格地面、全息招牌、空中车流，以及 20 个低多边形巨构。FORMULA 的赛道、物理、AI 与规则完全没改，只把原乡间地形、湖、树和远山从可见场景中隐藏（仍在场景图里供测试读取）；Oval 也撤掉了之前的摩天轮 / 水塔 / 气球 / 围场等乡间布置。两边不再有重复的普通高楼海：普通塔由 228 栋降到 F1 的 54 栋 / Oval 的 46 栋，并轮换阶梯塔、双塔连桥、塔楼宝塔三种轮廓。

**20 个巨构（两种模式都会全部生成）**

1. **Cathedral of Aether 圣光大教堂** — 八角巨塔、飞扶壁、会缓慢转动的巨型玫瑰窗与金色尖顶。
2. **Titan Ribcage 泰坦之骨** — 十根漂浮的象牙色肋骨、发光脊髓与带发光眼窝的巨兽头骨。
3. **Orbital Tether 轨道天梯** — 约 1 km 高的通天针塔、发光核心束、8 道环与六条斜拉索。
4. **Ascension Chain 升天环链** — 八道递增的悬浮光环套在光柱外，四个侧塔环绕。
5. **Oculus 天穹之眼** — 悬浮在空中的 52 m 半径巨眼，有青色虹膜、竖瞳、悬浮晶片与轨道环。
6. **World Tree 光之世界树** — 364 m 的巨型机械生命树：发光树冠、14 根伸出的枝条与螺旋树干灯环。
7. **Aurora Gates 极光双门** — 两座 270 m 单扇巨门、空中连桥、门顶全息匾与三对脚下灯柱。
8. **Eclipse 蚀日** — 黑色太阳圆盘、三道日冕环、28 条放射光芒与下方三重悬浮环。
9. **Hive Arcology 蜂巢方舟** — 五个高低不同的八边柱舱、连接桥、环带与中央悬浮核心。
10. **Hand of Aether 苍穹之手** — 悬空的岩石巨手托举太阳、指节发光，周围 12 根光芒。
11. **Blade of the Gods 神之刃** — 272 m 竖立神剑、宽刃尖锋、三道光环与符文中线。
12. **Eternal Clock 永恒星钟** — 会转动的星盘：三层齿轮、24 枚轮齿、12 颗时标与两根指针。
13. **Tesseract Oracle 四维神谕** — 双层嵌套的线框四维立方体，两个立方体沿不同轴缓慢旋转。
14. **Sky Island 浮空圣岛** — 三座悬空岩岛、倒悬岩锥、环带、圣树与青色光瀑。
15. **Orbital Lens 恒星透镜** — 三道同心巨环、20 根辐条与中央光核组成的 215 m 悬浮玫瑰窗。
16. **Babel Crown 巴别王冠** — 逐层外扩的倒置阶梯冠冕、八根支撑光索与中央金色日轮。
17. **Spiral Stair 螺旋天梯** — 78 级围绕发光中轴盘旋而上的巨型楼梯，顶端有光球与环。
18. **Colossus 巨像守望者** — 4.15 倍放大的带翼守护者，约 304 m 高的巨像悬浮于城缘，配巨型光环。
19. **Sky Serpent 苍穹光蛇** — 38 段青 / 粉交替的光之蛇身盘旋而上，带长角、发光头眼并整体缓慢旋转。
20. **Crystal Chandelier 星晶吊灯** — 三层吊环、32 个悬垂晶柱与中心金核组成的浮空星晶吊灯，缓慢转动。

两座内场中央还各有一个 **AURORA SANCTUM 巨构圣所**：9 层巨型阶梯金字塔、38 m 高的青色圣门、双守卫巨像、35 层霓虹檐线、尖顶水晶，以及三圈悬空光环和轨道棱镜。它位于赛道几何之外的内场中央，绕场驾驶时从各个弯角都能看到。

**放得到处都是，而且不挡比赛**

- 20 个巨构按赛道外圈约每 18° 一个排布，半径从 60 m 到 230 m、高度从约 100 m 到 1 km；落位前要求整座结构预留圆半径加 42 m 的赛道净空，互相之间也做占地检查。普通塔改用**四角 + 中点**的八点足迹完整取样，只有整栋楼离中心线都超过 42 m 才允许生成，因此不会再出现“楼进了赛道”。广告牌也按矩形足迹反复外推，只有带 16 m 余量才落位；F1 中央圣所的台阶和灯柱会逐项检查，不够净空就跳过。实测最小普通塔净空：F1 `44.1 m`、Oval `42.9 m`。
- 视觉上把巨构放在贴近赛道的可见留白中：圣所和光环在内场中心；双门、蚀日、时钟、光蛇等直接高出近侧看台上方；F1 的起始直道和大部分弯角都能看到至少两三个不同巨构，Oval 的发卡弯、顶直道与屏幕截图同样直接可见。全息招牌改为避开赛道的安全位置，不再出现挡在直道上的巨大广告板。
- 场面密度：30 / 34 辆霓虹飞车沿椭圆高度层绕场飞行（F1 / Oval），15 块全息招牌和 F1 的 54 栋 / Oval 的 46 栋普通塔保留远近层次。两种模式共用同一套城市生成器，都约 60 fps；场景构建约 40–90 ms，20 座巨构只在初始化和比赛时生成一次。Oval 单帧主视角约 **393 draw calls / 16.2 万三角形**，F1 约 **323 / 12.2 万**；`ThreeRenderer` 仍把 `simDt` 传给 `world.updateScenery(dt)`，暂停 / 结算时所有旋转、飞行和光环冻结。
- **没有引入外部模型 / 贴图文件**：调研过 CC0 的 [Kenney Nature Kit](https://kenney.nl/assets/nature-kit)、[Kenney City Kit – Commercial](https://kenney.nl/assets/city-kit-commercial) 和 [free-low-poly-models](https://github.com/mintdotgg/free-low-poly-models)（Kenney / Quaternius 的 272 个 CC0 模型），但为了保持零外部请求、统一低多边形风格与可无限改写的程序化场景，最终全部用代码生成。所有机关同样为原创参数化几何，纯属无逻辑的赛博神圣景观。

## 公路模式路肩手感

FORMULA 的路肩不再被当作半个出界惩罚区。`PHYS.SURFACE.kerb` 调整为：抓地 **0.985**（原 0.92、赛道为 1.0）、阻力 **0.14 m/s²**（原 0.7）、镜头震动强度 **0.30**（原 1.0，约降到 30%）。两秒 70 m/s 的全油门直线对比中，路肩相对路面只损失约 0.2 m/s，而缓冲区约损失 1.8 m/s、草地约损失 10 m/s；缓冲区、砂石和草地的原有惩罚没有改。路肩仍保留很轻的阻力与震动，给车手一点压路肩反馈，但不会带来明显减速或强烈抖动。`js/config.js` 是这一轮唯一为路肩改动的 FORMULA 物理数据；`js/physics.js` 仍原样读取路面参数。无头测试里加入了对应数值与实测断言。

## 3D 表现（FORMULA 公路模式）

### 第三人称追尾摄像机

- 摄像机位于玩家赛车**后方、上方**：基础距离约 8.25 m、高度约 3.9 m，随速度平滑拉远到约 9.15 m / 4.25 m，FOV 从 57° 缓增到 64°（最高速直道上有轻微加速感，不抖动）。
- 玩家赛车在水平方向居中，屏幕高度约 **64%**（画面中央偏下）；镜头看向车前方 4.25–5.8 m 的路面，因此能清楚看到前方道路和对手。车头指向屏幕深处而不是朝上——这是真正的第三人称追尾视角。
- 镜头偏航使用角弹簧–阻尼器（ω = 4.8、ζ = 0.9）追随车头：入弯时略滞后，出弯后自然收敛；最大滞后约 0.32 rad。位置直接跟随模拟车位置，避免被甩出赛道。
- 镜头缩放、距离和前瞻平滑变化；`R` 复位会触发摄像机的瞬移重置；暂停时不更新摄像机。`设置 → 镜头震动` 控制路肩/锁死/碰撞的轻微震动，幅度很小。
- 可选的「辅助走线」会在三维路面上显示一条半透明的贴地赛车线，重刹区段为橙色。

### 三维赛道：沿用原 Track 数据

原来的 2D 坐标直接映射为 3D 地面坐标：`(x, y, heading) → (x, 0, y)`，因此物理距离、横向偏移、赛道进度、碰撞与排名在 2D 和 3D 中完全一致。道路不是贴图，而是由原中心线采样点（2 m 间隔）生成的连续网格：

- **路面**：整圈连续带状网格，顶点着色有细微的沥青色差；两侧有向下延伸 0.3 m 的侧壁，具有真实厚度。
- **路肩**：只出现在原 `kerbFlag` 标记的弯道区段，红 / 米白相间，宽度取自原 `kerbWidth`。
- **缓冲区与砂石区**：沿用原 `runoffL/R` 和 `gravelL/R` 数据生成贴地条带；颜色区分灰色缓冲区与沙色砂石区。
- **道路标线**：连续双侧边线、直线段中心虚线、发车格位线、黑白格子起终点线、DRS 检测线、DRS 区黄绿色边界与侧带。
- **护栏**：沿原 `wallLeftPts / wallRightPts` 生成连续混凝土下墙 + 深色钢轨上墙 + 顶盖，并实例化 588 根护栏立柱。
- **维修区**：右侧维修通道、维修区标线、16 个车队车库、车房卷帘门、车队色檐口、屋顶、后勤卡车和赛事控制塔。
- **场景标识**：10 个带弯角名与方向的标牌、原数据位置的 150/100/50 米刹车牌、DRS 检测牌、23 块广告牌、横跨赛道的起终点门架与 5 颗 3D 发车灯。

FORMULA 的赛道本身是一条平面环线（没有坡度与立体交叉）；高度起伏出现在道路之外的地形上。所有几何都从原 `Track` 数据派生，没有另造一套碰撞或路径。Oval 的倾斜赛道、看台、围场和坡面由独立的 `three/oval-world.js` 生成，详见下文。

### 低多边形赛车

每辆车都由基础几何体在现场组合，没有外部模型文件：

- 楔形单体壳、鼻锥、侧箱、引擎盖、进气口、驾驶舱、头盔、前翼、尾翼、扩散器与 8 根悬挂连杆。
- 4 个独立车轮（前小后大、不同宽度）+ 轮毂；轮胎按真实行驶距离旋转，前轮随 `car.steer` 转向。
- 车身 `roll` / `pitch` 来自模拟中的转向与纵向加速度（入弯侧倾、加速抬头、重刹点头），幅度很小。
- 尾翼 DRS 襟翼在 `car.drsOpen` 时平滑抬起；后雨灯随 `car.brake` 变亮；前后灯由自发光小方块表示。
- FORMULA 的 8 辆车使用 `DRIVERS` 中不同车队主色、辅色与编号；AI 和玩家都是同一套 `RaceCarView`，只是颜色不同。Oval 的 12 辆车复用同一个 `RaceCarView`，并额外读取 `renderY / bankRoll` 跟随倾斜路面。
- 车顶有 CanvasTexture 的 Sprite 标签（`YOU` / 三字代码），近处对手才显示。
- **每个位置、每度朝向、每个车轮转速、每个 DRS/刹车状态都来自模拟车对象**：`RaceCarView.update(car, dt)` 不计算任何比赛规则，只读取 `car.x / car.y / car.angle / car.steer / car.vF / car.drsOpen / car.brake / car.longAccel`。

### 环境与空间层次

> CYBER AURORA 改版说明：以下是原 FORMULA 世界生成器的资产参数。自夜市改版后，原地形网格、外圈地面、湖、树和远山在 F1 比赛中设为 `visible = false`，由共享的 `cyber-city.js` 夜景取代；赛道、路肩、缓冲区、护栏、看台与维修区仍保持原数据与可见性。

- **地形**：86×76 的平面网格（顶点色 + `flatShading`）在原赛道走廊内保持平坦，从护栏外向丘陵逐渐抬升；近景、中景、远景各有一层地形。
- **植被**：430 棵低多边形树（271 棵双层锥形松树 + 159 棵二十面体阔叶树）、180 丛灌木、64 块岩石，全部使用 `InstancedMesh`，并避开赛道、看台、维修区与湖面。
- **山体**：32 座两层环状低多边形远山，受线性雾影响，为地平线提供蓝绿色层次。
- **湖面**：沿用旧场景中 Aurora 内场的湖形（20 点多边形），有沙色岸线和略高一点的水面网格；湖边点缀 26 块岩石。
- **看台**：4 组看台（主直道 + 3 处弯角），阶梯座位、每段车队色檐口、顶棚、支撑柱和 435 个彩色观众小方块。
- **维修区**：16 个车库、8 辆后勤卡车、控制塔与维修通道。
- **路边设施**：22 根灯杆与发光灯头、23 块 InstancedMesh 广告牌、弯角/刹车/DRS 标牌、发车灯门架。
- 一次典型的场景包含 **21 个 InstancedMesh、3022 个实例对象、约 10–11 万三角形**，全场约 180–240 次 draw call。所有静态几何、材质、纹理只在初始化时创建一次。

### 天空与光照

- 程序化渐变天空穹顶，跟随相机；与暖灰色雾色在地平线处衔接。
- 半球光（柔和环境光）+ 主方向光（暖色）+ 冷色补光；`ACESFilmicToneMapping` 与 sRGB 输出。
- 主方向光带 1024² 阴影贴图，正交阴影范围（约 ±36 m）与光源一起跟随玩家，所以近距离车辆和建筑的投影清晰，而不用覆盖整条 2.35 km 赛道。
- 只有赛车与看台/维修区建筑投射阴影；树木、山体不参与阴影计算，以保持轻量。整体风格为低饱和草地 / 砂石 / 深色沥青 + 高对比车队色。

## 原有功能保留情况

| 原有机制 | 迁移后状态 | 3D 中的表现 / 实现 |
| --- | --- | --- |
| 120 Hz 固定步长车辆物理 | 保留，`physics.js` 未改动 | 每帧读取模拟车的位姿；车轮旋转、倾斜由物理量驱动 |
| 驾驶辅助（转向、弯道提示、出弯辅助、ABS）与三档预设 | 保留 | 物理计算不变；弯角刹车提示仍通过 HTML HUD 显示；最新记录与默认全开设置保留 |
| 尾流 / 脏空气 | 保留 | 原 HUD 的 SLIPSTREAM / DIRTY AIR 芯片；同一空气动力学公式作用于速度 |
| DRS 资格、检测点、第 2 圈限制、激活与关闭 | 保留 | HUD + 3D 尾翼襟翼抬起 + 3D 门架/标牌；状态来自 `player.drsOpen` |
| AI 跟车、抽头、超车、防守与难度倍率 | 保留，`ai.js` 未改动 | 每辆 AI 都是独立的 3D 赛车，位置/朝向实时来自其 `car` 状态 |
| 超车与相对位置 | 保留 | 车辆都在同一 3D 赛道坐标系中；排行榜只是 UI，实际超车由 `raceDist` 与物理位置决定 |
| 晚刹、锁死、牵引力、轮胎磨损/温度 | 保留，`physics.js` 未改动 | 刹车灯、车身形变、车轮转速与少量轮胎烟/尘土粒子提供反馈 |
| 3/5/7 圈、三档 AI 强度、三档辅助、三套轮胎 | 保留 | 选择和持久化机制不变；FORMULA 菜单文案已精简，双模式切换按钮统一到右上角同一槽位 |
| 圈数、排名、计时、历史成绩、`localStorage` | 保留，`race.js` 未改动；`storage.js` 只扩展 Oval 选项与记录命名空间 | HTML HUD 与结算页照常读取 Race 数据 |
| 键盘 / 触屏 / Gamepad 输入 | 保留，`input.js` 仅新增 Shift 的 Slingshot 回调 | F1 的 Space DRS、A/D 精细转向与触屏多点追踪不变；Oval 把 A/D 作为选线，Shift 为抽头（Space/触屏 DRS 在 Oval 分支等价）。 |
| HTML/CSS 菜单、设置、暂停、结算、触控按钮 | 保留 | 全屏 3D Canvas 位于它们下方，UI 层级不变 |
| 小地图 | 保留 | 继续用原 2D 小地图绘制函数（`legacy.drawMinimap`） |
| 菜单背景插画、旧 2D 渲染器 | 保留 | `js/renderer.js` 未删除，只用于菜单背景和小地图；比赛状态改用 Three.js |

**FORMULA 模式唯一被替换的是比赛状态的渲染器。** 它的物理、赛道数据、AI、规则与驾驶辅助都不经过 Three.js。Oval 的专属规则独立实现，只共享基础视觉、HUD 骨架、输入/存档与车辆数据模型。

## 驾驶辅助与难度（延续自上一版）

新存档默认是 **AI 强度「新秀」 + 驾驶辅助「全开」**。两项设置独立。

| 驾驶辅助 | 作用 |
| --- | --- |
| 转向辅助 | 松开方向后沿中心线自动回正，转向时混入少量走线修正；输入经过一阶低通滤波。 |
| 弯道减速提示 | 入弯速度超出舒适范围时，计时器下方显示闪烁的 `BRAKE · T01 · 120 M`。 |
| 出弯加速辅助 | 车头开始回正时平滑释放最多 10% 的额外驱动力，并抑制出弯打滑。 |
| 刹车防抱死 · ABS | 带方向重刹时不再锁死前轮，保留转向能力。 |

- **全开 FULL**（默认）：四项全开。
- **部分 PARTIAL**：转向辅助、弯道提示、ABS 开；出弯加速辅助关。
- **关闭 OFF**：四项全部关闭。
- 设置页可单独开关任意一项；菜单预设按开关结果自动推导（全部打开 = FULL，全部关闭 = OFF，其余 = PARTIAL），两边双向同步并持久化。
- **AI 强度**：新秀 / 职业 / 传奇，只改变 AI 的速度、抓地倍率、攻击性、防守与失误，不改玩家辅助。
- 原物理调校保留：较低的最大转向角与低通转向、更充裕的抓地/制动、较温和的抱死/打滑横向抓地损失、出弯容错辅助。

## 架构与技术细节

```text
index.html               HTML UI；#gameCanvas 菜单插画 + #threeCanvas（FORMULA 3D）+ #ovalCanvas（Oval 3D）
                         + FORMULA/Oval 两套菜单 + 共享 HUD / 独立 DRAFT 卡
css/style.css            原 FORMULA 样式 + Oval 菜单、Oval HUD、12 行结算和 #ovalCanvas 布局
js/
  config.js              FORMULA 车辆/赛道/难度/物理/辅助常量；路肩 grip/drag/rumble 调软
  track.js               FORMULA 的 2D 中心线、走线、路缘、缓冲区、护栏（未改）
  physics.js             FORMULA 的车辆动力学、轮胎、辅助、AI 路径模型（未改）
  ai.js                  FORMULA 的 AI 对手决策（未改）
  race.js                FORMULA 的比赛流程、DRS、圈数、计时、排名（未改）
  input.js               F1 原输入 + Shift→onSlingshot 回调；其余键位不变
  ui.js                  共享 UI 骨架；按 race.mode 分支 Oval 菜单/HUD/事件/12 车结算
  audio.js               原声音引擎 + 事件音效；已删掉连续风声噪声层
  storage.js             F1 存档保持不变；新增 ovalSelection、records.oval 的校验与记录
  main.js                双模式启动、菜单切换、startRace/startOvalRace、独立记录与共用事件循环
  renderer.js            原 2D 渲染器（未改）；菜单插画 + FORMULA 小地图
  renderer3d.js          ThreeRenderer 支持 worldBuilder 选项；Renderer 包装器按模式分派两个
                         独立 WebGL 世界，并在菜单/暂停/完赛间安全切换画布；两模式都加载夜景城市
  oval/config.js         【新】Aurora 常量、12 位车手、8 支车队与 Oval 默认选项
  oval/track.js          【新】2.35 km 超椭圆中心线、24° 平滑倾角、高度与速度极限
  oval/ai.js             【新】OvalAIDriver：选线/尾流/抽头/车队评分与踏板控制
  oval/race.js           【新】OvalRace：120 Hz 车辆模型、尾流储存、Slingshot、侧风、碰撞、记录
  three/utils.js         顶点色网格构造器、CanvasTexture、调色板、RNG 等（共享）
  three/camera.js        追尾相机；新增读取 renderY 的 baseY 跟随（F1 为 0，行为不变）
  three/world.js         FORMULA 的静态 3D 场景生成器（原乡间地形/树/湖/山在赛车时隐藏）
  three/oval-world.js    【新】Oval 专属倾斜路面、护栏/捕获网、看台、车库、灯杆、广告牌、发车门架
  three/cyber-city.js    【新】双模式共享的 CYBER AURORA 夜景：网格地面、全息招牌、飞车、
                         普通楼群与 20 个巨构 + 中央 Megatemple
  three/cars.js          共享 RaceCarView；新增可选的 car.renderY / car.bankRoll 读取
vendor/three/            Three.js r188 ES modules 与 MIT LICENSE（本地自托管）
tests/
  simulate.mjs           32 项无头测试：原 25 项 FORMULA + 7 项 Oval 几何/尾流/抽头/自动转向/完赛
  smoke.mjs              129 项真实浏览器检查：原 92 项 + 37 项 Oval 流程/切换/世界/记录
scripts/serve.mjs        零依赖本地静态服务器；应用代码改为 no-store 缓存策略
docs/screenshots/        3D、Oval 菜单/倾斜弯道/结算截图
```

### 两种模式的边界与复用

- **FORMULA 专属逻辑未改**：现有 `Track`、`Race`、`AIDriver`、`stepVehicle / stepAiVehicle`、`resolveCarCollisions`、DRS、轮胎、辅助与 8 车规则都保留；原测试的 25 + 92 项断言不作放宽。
- **Oval 专属逻辑**：`OvalTrack`、`OvalRace`、`OvalAIDriver` 与 `OvalWorldBuilder` 是独立类，不导入 FORMULA 的 `Track / Race / ai.js`。`OvalRace` 有自己的固定步长、车道辅助、尾流能量、抽头、侧风、碰撞和排行。
- **共享层**：`createCar` 的车手颜色/车队/编号数据、`gearInfo` 挡位、`RaceCarView` 几何动画、`ChaseCamera`、`TriBuilder`、字体、HUD 结构与 CSS、`InputManager` 的键盘/触屏/GAMEPAD 事件、`SoundManager`、`storage.js` 校验框架。共享层的新增能力全部是可选的，不传新参数时走原 F1 分支。
- **模式切换**：`main.activeMode` 只会在菜单中由入口按钮改变；两个菜单的 `#ovalEntryBtn` / `#formulaEntryBtn` 都是右上角 `.topbar-right` 的最后一个 `.mode-switch`，同一位置互相切换。`startRace` 与 `startOvalRace` 分别创建 8 车 `Race` / 12 车 `OvalRace` 并各自 `renderer.setMode(...)`、`ui.setMode(...)`。退出 Oval 比赛回到 Oval 菜单；点击 FORMULA 按钮返回 F1 菜单；刷新后默认仍从 F1 菜单进入。
- **画布**：`#threeCanvas` 与懒创建的 `#ovalCanvas` 各绑定一个 `ThreeRenderer`（各自独立的 scene/camera/WebGLRenderer/车辆视图），不会互相清除或覆盖 geometry。FORMULA 菜单用原 `#gameCanvas` 2D 插画；Oval 菜单用纯 CSS 的暮色椭圆图案，不启动比赛 WebGL。

### 修改和新增的文件清单（本轮 Oval Racing）

**新增**

- `js/oval/config.js` — Aurora Speedway 名称、24° 倾角、12 位车手/8 支车队、5/8/12 圈三档。
- `js/oval/track.js` — 2.35 km 椭圆中心线、曲率/平滑倾角/内缘外缘高度/速度极限/表面信息。
- `js/oval/ai.js` — AI 车道评分、寻找尾流、车队协作、Slingshot 请求与节流控制。
- `js/oval/race.js` — Oval 规则引擎与所有 Oval 专属状态和事件。
- `js/three/oval-world.js` — Aurora Speedway 3D 赛道结构：倾斜路面、护栏/围网、直道与弯道看台、维修区、灯杆、广告牌、记分塔与发车门架；场景装饰改用共享 `cyber-city.js`。
- `js/three/cyber-city.js` — 新增双模式共用的 CYBER AURORA 夜景生成器：网格地面、普通楼群（F1 54 栋 / Oval 46 栋）、15 块全息招牌、空中飞车、双模式中央圣所与 20 个互不重复的巨构；含足迹净空校验、霓虹实例化与动态更新。
- `docs/screenshots/oval-entry.png`、`oval-menu.png`、`oval-race.png`、`oval-results.png` — Oval 截图。

**修改**

- `index.html` — 增加 `#ovalCanvas`、Oval 菜单入口与独立菜单、Oval HUD 的 DRAFT 卡、
  可动态更新的排名/小地图字段，以及 Shift 的操作说明。
- `css/style.css` — Oval 菜单版式、Oval 入口卡、HUD 的 Oval 模式、12 车结算紧凑版式。
- `js/input.js` — 仅增加 ShiftLeft/ShiftRight 的 `onSlingshot` 回调与 DRIVE_KEYS 条目；
  F1 的 A/D、Space、触屏与 Gamepad 逻辑不变。
- `js/main.js` — 创建 `OvalTrack`、菜单切换、`startOvalRace`、`onSlingshotPressed`、
  Oval 事件声音分派、独立记录写入、`renderer.setMode / ui.setMode` 与测试调试入口。
- `js/ui.js` — 精简 Oval 菜单、配置同步、Oval HUD 与 12 行计时塔、Oval 事件文案、暂停提示、
  12 车结算、独立记录展示；F1 原有文案/布局/行为保持。
- `js/storage.js` — 新增 `ovalSelection` 与 `records.oval` 的独立校验与 `recordOvalRace`；
  原有 `recordRace` 与 F1 记录键未改。
- `js/renderer3d.js` — `ThreeRenderer` 支持 `{ mode, worldBuilder }`；`Renderer` 包装器分派
  FORMULA/Oval 两个 ThreeRenderer，增加 Oval 小地图绘制、画布切换与每帧真实后视镜 pass；
  两个 3D 场景都改用同一个月夜天空 / 霓虹光照 / 深紫雾，F1 的原自然景物设为不可见并加载 `CyberCityBuilder`，Oval 也加载同一城市生成器。
- `js/three/cars.js`、`js/three/camera.js` — 可选的 `renderY / bankRoll` 支持；Oval 专用
  居中构图（`ovalFraming`）。F1 的 `renderY/bankRoll` 为 0 或 undefined，相机姿态与原来相同。
- `js/audio.js` — 删除连续风声噪声源、`windGain`/`windFilter` 及其更新逻辑；引擎合成器和事件音效保持不变。
- `js/config.js` — FORMULA 路肩参数从 grip 0.92 / drag 0.7 / rumble 1.0 调软为 0.985 / 0.14 / 0.30；其余物理常量及赛道/辅助数据不变。
- `scripts/serve.mjs` — 开发静态服务器对 `.html / .js / .mjs / .css / .json` 发出 `Cache-Control: no-store`（原来是 `.js/.css` 的 `max-age=300`）。同时 `index.html` 与浏览器内模块引用带 `?rev=20261230b` 版本参数，强制浏览器丢掉旧缓存；之后普通刷新即可看到最新代码。
- `tests/simulate.mjs`、`tests/smoke.mjs` — 分别新增 7 / 37 项 Oval 检查。
- `README.md` — 更新为双模式说明、验证与已知边界。
- `docs/screenshots/menu-desktop.png` — 原 F1 菜单截图，现显示新的 OVAL RACING 入口。

**未修改（保持原样的 FORMULA 逻辑与资源）**：`js/track.js`、`js/physics.js`、
`js/ai.js`、`js/race.js`、`js/renderer.js`、`js/three/world.js`、`assets/`。
**未为 Oval 调整的 F1 行为**：DRS、轮胎、驾驶辅助、8 车 AI 攻防、3D 公路场景、原菜单配置与触屏流程。

### 数据流

```text
键盘 / 触屏 / Gamepad ──► InputManager（原 F1 输入 + Shift→onSlingshot）
                              │
              ┌───────────────┴────────────────┐
              ▼                                ▼
       Race.step (FORMULA)              OvalRace.step (OVAL)
       fixed 120 Hz                      fixed 120 Hz
       F1 Track / physics / AIDriver      OvalTrack / oval-ai / oval 车辆模型
       DRS / tyres / assists              draftCharge / slingshot / side draft
              │                                │
              └───────────────┬────────────────┘
                              ▼
            shared UI (time / position / events / results)
            + shared RaceCarView / ChaseCamera / SoundManager
                              │
                  Renderer wrapper (renderer3d.js)
                   ├─ FORMULA → #threeCanvas → ThreeRenderer(world.js)
                   └─ OVAL    → #ovalCanvas  → ThreeRenderer(oval-world.js)
```

- 两个模式都有自己的比赛对象、状态机（`menu → countdown → racing → paused → finished`）、结算与记录；输入、暂停、重置到赛道、重新开始与退出菜单共用同一组应用逻辑。
- `OvalRace` 的默认固定步长与其他模式相同（`PHYS.DT`，1/120 s），主循环最多补 10 步；因此切回 FORMULA 后原有计时、120 Hz 物理与 8 车赛程不变。
- `Renderer` 在 F1 菜单仍调用原 2D `Renderer`；Oval 菜单使用纯 CSS 背景；进入 Oval 比赛时才显示 `#ovalCanvas` 并用 `ThreeRenderer(worldBuilder = buildOvalWorld)`。`UI` 根据 `race.mode === 'oval'` 选择 Oval HUD/结算分支，F1 分支保持原状。
- 可选的车体坡度支持只读 `car.renderY / car.bankRoll`：FORMULA 车辆没有这两个字段（或为 undefined），`RaceCarView` 与 `ChaseCamera` 走原 `ROAD_Y / y=0` 路径，所以原 F1 姿态与镜头数值不变。
- Oval 3D 世界由 `OvalWorldBuilder` 在 `ThreeRenderer` 内一次构建：倾斜的路面/护栏/捕获网/坡面，前后直道与两处弯道看台，维修通道和 16 个车库、控制塔、记分塔、20 根灯杆与发车门架；装饰层改由共享 `CyberCityBuilder` 生成（普通塔 46 栋、20 座巨构、飞车 34 辆）。F1 原自然景物隐藏后同样挂载这套城市。Oval 主视角一次采样约 **393 draw calls / 16.2 万三角形**，F1 约 **323 / 12.2 万**；后视镜还会在同一帧追加一次约 290×112 像素的背面相机 pass。
- 所有资源本地化；无 CDN、外部字体或图片请求。暂停时两个模式的 `dt = 0`，车辆与镜头冻结。DPR 上限 1.75，原 F1 renderer 的阴影/雾效参数保持。

## 本地验证

```bash
npm test           # 32 项无头：原 25 项 F1 + 7 项 Oval
npm run test:e2e   # 129 项真实浏览器：原 92 项 + 37 项 Oval
```

端到端测试默认寻找已安装的 Edge / Chrome，也可用 `BROWSER_PATH` 指定：

```bash
BROWSER_PATH="/path/to/chrome" npm run test:e2e
```

本机最近一次运行（Windows，Edge headless，1440×900）：

- 无头模拟：**32 / 32** 通过（FORMULA 原 25 项 + Oval 几何、12 车/8 队、8 圈集团完赛、
  尾流蓄能 → Shift 消耗能量并加速、人类按 A/D 选线（不被拉回）、尾流/抽头增速/侧风减速、自动转向与 A/D 变道、
  三档 AI 5 圈完赛，共 7 项）。
- 真实浏览器：**129 / 129** 通过；F1 Three.js 循环与带后视镜的 Oval 12 车循环在 1440×900
  无头 Edge 下均约 **60 fps**（帧率随机器负载有浮动）；零控制台错误、零外部请求、零失败资源。
- 原 92 项 F1 检查全部保留并通过：菜单、设置、辅助、键盘、暂停、复位、重开、退出、8 车 3D 姿态、
  追尾镜头惯性、DRS 襟翼、完整完赛/结算/记录/清除、移动端触屏与横屏菜单。
- 两个模式的 3D 场景检查都断言：20 个巨构全部生成、普通塔 ≤70 栋、最小普通塔赛道净空 ≥40 m（实测 F1 44.1 m / Oval 42.9 m）、共享霓虹网格/塔身/圣所/招牌与飞车存在；F1 的原乡村地形、树木、湖和山体 `visible=false` 且仍保留底层对象。
- F1 菜单检查同时确认了 hero 长段、玩法块、难度/辅助/轮胎提示和底部键位已移除，且无横向溢出；双菜单切换按钮在桌面同为 182×36、位置误差 <1 px。
- Oval 新增 37 项浏览器检查覆盖：F1 菜单入口、精简 Oval 菜单（删除重复的长段说明、规则条和底部重复键位）并验证往返切换按钮同槽位、内/外环水平居中、默认/修改/持久化的
  Rookie→Pro 与 8→5 圈、倒计时标题、12 车 OvalRace 与专属 WebGL 画布、DRAFT 卡与隐藏的 F1 控件、
  W 自动跟线、A/D 选线与反转、尾流蓄满 READY、真实 Shift 键触发抽头且不改变人类选线、抽头中 D 拉出不被回正、后排后视镜相机 pass、Oval 相机居中、暂停/退出、
  离开 Oval 回 Oval 菜单、Oval 约 60 fps、斜坡上的车体高度/倾斜与相机抬升、12 行结算、
  独立 `records.oval` 与 `pro-5` 最佳赛时、F1 记录仍为 0，以及切回 FORMULA 后重新启动 8 车 F1。
- 测试还断言了模式隔离：Oval 完赛后 `save.records.races === 0 && save.records.bestLap === null`，
  Oval 记录仅在 `records.oval`；再切回 FORMULA 时 `renderer.mode === 'formula'`、`#threeCanvas`
  可见、`#ovalCanvas` 隐藏，启动的 Race 构造器为 `Race` 且仍为 8 车。
- 最近一次夜城场景统计（1440×900 无头 Edge）：F1 主视角约 323 draw calls / 12.2 万三角形；Oval 约 393 / 16.2 万。两边都保持约 60 fps；普通塔与霓虹盒体用 InstancedMesh，20 座巨构则保留独立几何与材质；构建两个共享城市的程序化阶段合计约 0.1 s。

### 测试/调试入口

- `?autopilot=1`：AI 代驾玩家车（仅测试入口），F1 流程继续使用。
- `?mode=oval` 或 `?oval=1`：直接进入 Oval 菜单；组合 `&autostart=1&autopilot=1` 可自动跑
  一场 Oval（默认的 8 圈 Rookie）。`window.__formula` 增加 `activeMode / ovalTrack /
  startOvalRace / enterOvalMenu / enterFormulaMenu` 等只读或测试方法。
- `window.__formula.renderer.three.getDebugState()` 读 F1 3D 数据；
  `window.__formula.renderer.oval.getDebugState()` 读 Oval 3D 数据（`worldKind: 'oval'`、
  `surfaceY`、`bankRoll`、`rootTiltX`、`cameraPosition`、`count`、`info`）。

## 已知问题与边界

- **桌面键盘优先**：Oval 按桌面键盘重新设计（W/S/A/D/Shift），并保留鼠标/键盘焦点与原有触屏
  输入；没有为 Oval 做独立的手机端像素调整、低端画质档或手机端验收承诺。原 FORMULA 的触屏
  与移动端回归仍通过。
- **Oval 是街机化集团竞速，不是 NASCAR 模拟器**：自动转向只需选线，不模拟前轮直接操控；没有
  进站、燃油、黄旗、阶段积分或损伤系统；没有轮胎磨损（DRAFT 卡替代了 FORMULA 的轮胎卡）。
  Oval 车手复用共享低多边形方程式车体模型，NASCAR 启发的是高速椭圆、集团尾流与抽头玩法。
- **Oval 物理边界**：Oval 使用专用的车道辅助 + 纵向/弯道擦速模型，不调用 F1 的 `stepVehicle`
  或 `Track` 碰撞；它复用了 `createCar` 数据与 `gearInfo`，不是原 F1 轮胎/物理的延伸。F1 的
  120 Hz 物理完全没有被这条路径影响。
- **AI 集团追赶**：为了让 12 车保持密集编队，AI 在落后领头车 12–57 m 时最多获得 28% 的
  引擎加速（线性 ramp）。人类玩家不会获得这个补偿。这是有意保留的街机化取舍；不同难度下
  集团松紧和最终名次会有差异，默认 Rookie 的回归门槛为平均头尾差 <150 m。
- **Oval 碰撞**：所有车之间都进行碰撞分离；侧风/尾流可叠加，但集团内接触较多且提示做了节流。
  这不是事故/损坏模型，碰撞的横向推力和按时间结算的速度损失都刻意调小：不会把前车弹开，也不会把贴上来进攻的后车甩回去；不会触发黄旗或退赛。
- **相机与阴影（原 F1）**：只有一种第三人称追尾机位，没有座舱/T-Cam/回放；阴影贴图 1024²，
  树木、山体不投影。Oval 复用同一追尾镜头与阴影设置，并额外读取坡度高度。
- **赛道高程**：FORMULA 的赛道仍为平面环线（无立体交叉）；Oval 才具有真实的 24° 倾斜路面、
  车体侧倾与随高度抬升的追尾相机。
- **菜单插画与小地图**：FORMULA 菜单仍用原 2D 背景和小地图绘制；Oval 菜单是 CSS 椭圆图案，
  Oval 小地图由新包装器直接绘制椭圆、坡段与 12 车。两者都不属于可交互的赛道地图控件。
- **WebGL2 / 资源**：Oval 额外创建第二个 `ThreeRenderer` 与一次性静态世界（约 6 万三角形），会
  增加内存占用和首次进入 Oval 菜单的构建时间；浏览器仍需 WebGL2，失败时显示原 fatal 提示，
  不会自动回退 2D 比赛。Three.js 构建约 2.2 MB 未压缩。
- **F1 原有设计沿用**：F1 AI 仍走受约束的路径模型，并通过 `onlyWithPlayer` 跳过 AI-AI
  碰撞，以避免包夹卡死；这是上一版既有的取舍，本次未改。Oval 的 AI 碰撞模型是独立的。
- **未在原生物理硬件上做帧率矩阵**：只给出本机无头 Edge 的测量；低端设备可能达不到 60 fps。
  1440×900 下 F1 和 Oval 都测得约 60 fps，但 Oval 双 WebGL context 的内存成本尚未在低端
  集显上实测。

## 素材与许可

- **FORMULA / OVAL RACING**、Aurora Circuit、Aurora Speedway、8 支车队、8 位 FORMULA 车手与 12 位 Oval 车手均为原创虚构；不包含真实 F1 / NASCAR 车队标志、车手肖像、真实赛道地图或官方素材。Oval 只是受 NASCAR 启发的高速椭圆集团竞速玩法，车体复用共享的低多边形方程式模型。
- 字体 **Barlow Condensed / Barlow / JetBrains Mono** 自托管，SIL Open Font License 1.1；许可证在 `assets/fonts/`。
- **Three.js r188**，MIT License，版权与全文见 `vendor/three/LICENSE.txt`（原始包内 `LICENSE`）。
- 所有 3D 几何、地形、看台、车辆、标牌纹理、天空与阴影均由代码在浏览器内生成。

---

**FORMULA 2.0** · Season 07–08 · Aurora Circuit / Aurora Speedway  
*Read the air. Own the apex. Hold the wake, pull the trigger.*
