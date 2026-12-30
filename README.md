# FORMULA — 3D · Oval Racing

FORMULA 现在是一款基于 **Three.js** 的极简低多边形 3D 赛车游戏，包含两个互相独立的可玩模式：原汁原味的 **FORMULA 公路大奖赛**，以及 **OVAL RACING 椭圆集团竞速**。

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
---

**FORMULA 2.0** · Season 07–08 · Aurora Circuit / Aurora Speedway  
*Read the air. Own the apex. Hold the wake, pull the trigger.*
