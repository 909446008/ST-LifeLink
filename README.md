# ST-LifeLink

面向 SillyTavern / Luker 的三端联动生活系统扩展。把剧情延伸到手机、平板与电脑上的日常应用，并与正文双向同步；可独立运行，也可与 [ST-BubbleSkin](https://github.com/909446008/ST-BubbleSkin) 联动。

![手机主屏](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/phone-home.png)
*手机主屏*

![电脑桌面与小组件](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/desktop-home.png)
*电脑桌面与小组件*

## 快速安装

在 SillyTavern / Luker 打开 **扩展（Extensions）→ 安装扩展（Install Extension）**，填入仓库地址并刷新页面：

```text
https://github.com/909446008/ST-LifeLink
```

刷新后从酒馆侧边的悬浮按钮或扩展抽屉里的 **LifeLink** 入口打开。装过 ST-BubbleSkin 时自动桥接，复用角色、情绪头像、气泡样式、模型池、生图引擎与语音；未装时全部功能独立运行。

## 核心功能

### 三端外壳

同一套数据在 iOS 手机、iPadOS 平板分栏与 macOS 电脑多窗口下呈现不同界面。平板与电脑端顶栏的 **手机 / 平板 / 电脑** 可随时切换（手机上按真机形态自动适配），也可锁定真实设备形态。

<details>
<summary>展开三端外壳、窗口与皮肤</summary>

![电脑端多窗口](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/lifelink-desktop-shell.png)
*电脑端：多窗口同屏*

![平板主屏](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/tablet-home.png)
*平板主屏*

- **手机（iOS）**：灵动岛、两级栈式导航、底部返回条与系统安全区；输入框弹起软键盘不会触发整层重绘。
- **平板（iPadOS）**：横屏桌面与分栏，5 + 6 宫格图标布局。
- **电脑（macOS）**：默认空桌面，从 Dock 打开应用，支持多窗口同屏、交通灯、拖拽与缩放，顶栏标题跟随当前焦点窗口；另有「组件」开关与平铺窗口按钮。窗口三档自适应：`regular ≥ 580px`、`compact 440–579px`、`mini < 440px`；桌面小组件可拖拽缩放，与窗口原地联动。
- **顶栏**：手机 / 平板 / 电脑切换、外观三态（自动 / 浅 / 深）与关闭。开启「锁定当前设备形态」后隐藏切换条，按真机形态固定。
- **外壳与皮肤**：外壳可拖、可缩并记住位置与尺寸；面板皮肤默认跟随酒馆，也可切内置皮肤；日夜可随系统自动或手动切换。

</details>

### 应用矩阵

微信、QQ、贴吧、抖音、通讯录、日历、备忘录、淘宝、闲鱼、钱包背包组成完整生活场景。所有聊天、钱包、背包、订单、日历与角标按 `chatId` 严格隔离，切换聊天不会串数据。

<details>
<summary>展开各应用与主动生态</summary>

![微信会话列表](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/phone-wechat.png)
*微信会话列表*

![微信会话](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/lifelink-phone-wechat.png)
*微信会话*

![日历](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/phone-calendar.png)
*日历*

![淘宝商品列表](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/lifelink-phone-taobao.png)
*淘宝商品列表*

- **微信**：分条连发、对方正在输入、撤回与查看原话、拉黑 / 已读不回、零钱转账；朋友圈发帖、点赞与评论，配图可生图；聊天可切原生气泡或联动 BubbleSkin 角色气泡；表情包记下来源角色名；输入框支持粘贴截图（`Ctrl+V`）、相册 / 拍照发图，以及文本 / 代码文件直读（上限 35,000 字）；语音条、转写与朗读；全应用转发到微信；好友代付卡片支持主动取消、现实时间有效期倒计时与超时自动取消，失败可重试。
- **QQ**：群聊与 QQ 空间。
- **贴吧**：刷热帖、发帖。
- **抖音**：9:16 内容流，直播间弹幕播报。
- **通讯录**：好友申请通知与处理；按会话隔离的自维护人物记忆本；与 BubbleSkin 角色、头像、姓氏色盘 1:1 同步；人物外貌与性格可反向回传 BubbleSkin。
- **日历与备忘录**：真月历；多选日期由 AI 排程；当日签与单日重 Roll；与备忘录双向联动。
- **淘宝与闲鱼**：多收货地址，可导入好友地址送礼；剧情物流与取件码；签收原子入包，送好友则涨好感并回传微信晒礼；买家 / 商家聊天砍价；退换货由 AI 判决、代码原子执行；背包物品可挂闲鱼回血。
- **钱包背包**：AI 推演初始资金；多币种流水；背包参考估价。
- **委托与主动生态**：桌面委托任务（随机委托与资产推演）；主动生态支持定时活跃与分应用定时，运行护栏提供「页面切后台时暂停定时」「无操作自动休眠（分钟）」「单应用未读上限熔断（条）」；轻弹幕播报可悬停暂停与关闭；全局角标看过即消。

</details>

### 与正文的双向同步

小手机里的聊天、消费与日程压缩后随下一楼注入，正楼回复后一次轻量扫描再把新经历同步回来。两个方向都只带未同步的增量，正文台词也会同步到对应会话。

<details>
<summary>展开正楼同步与 MVU</summary>

- 发正楼前自动把手机近况以隐藏提示词注入；正楼回复后自动同步回流。未同步的生活经历分「核心 / 背景」两级注入下一楼。
- 自动提取正楼正文里的原声台词，同步到微信、QQ 等对应会话。
- MVU 变量路径自动探测，可手改覆盖；默认软回写，可选开启余额直写。
- 增量人物档案自动回传 BubbleSkin；正楼同步、注入与回传可分别在设置里开关。

</details>

### 模型、生图与语音

三档模型路由：全局统一、主副分流或按功能逐项指定。默认复用 ST-BubbleSkin 的模型池与生图引擎，也可独立配置 OpenAI 兼容接口。

<details>
<summary>展开路由、生图与语音配置</summary>

- **三档路由**：全局统一；主副分流（文笔主模型 + 轻量快模型）；按功能单配（微信 / QQ 聊天回复、朋友圈与 QQ 空间、贴吧热帖与抖音直播、随机委托与资产推演、日历 AI 排程、淘宝闲鱼交易与售后、AI 主动生态事件、正楼增量回流扫描、正楼记忆摘要压缩、背包物品参考估价）。
- **模型来源**：复用 BubbleSkin 模型池、独立 OpenAI 兼容方案（可点 **获取模型** 拉清单）或酒馆当前聊天模型；独立方案可点 **测试连接** 查看耗时。默认输出上限 35,000 tokens，遇到 HTTP 400 超限自动降级重试。
- **生图**：在 **设置 → 生图** 选择「复用 BubbleSkin 生图」或「独立生图接口」，可指定某个 BubbleSkin 引擎；独立接口填地址、模型与步数。每波自动生图上限默认 1 张，其余在卡片上手动点图生成。语音与配图缓存在浏览器 IndexedDB。
- **语音**：语音播报（TTS）可走 BubbleSkin 桥接或本插件独立通道，并标注当前生效通道；语音转写（STT）配模型与 API Key；本地语音库可一键清空。

</details>

### 设置与联动

设置页分 **通用 / 模型 / 生态 / 生图 / 提示词 / 语音与同步** 六个页签，全部在页面内完成。装了 ST-BubbleSkin 时自动接入 `window.STBubbleSkinBridge` 与 `STLifeLinkBridge`，共享角色、样式、模型、生图与语音。

<details>
<summary>展开设置页与桥接范围</summary>

![设置 · 通用](https://raw.githubusercontent.com/909446008/ST-LifeLink/docs/docs/screenshots/desktop-settings.png)
*设置 · 通用*

- **通用**：启用开关、悬浮入口、跟随酒馆皮肤或内置皮肤、外观三态（自动 / 浅 / 深）、设备形态锁定、正楼自动同步与注入开关。
- **模型**：三档路由与独立模型方案管理（新增方案、**获取模型**、**测试连接**）。
- **生态**：主动生态总控、定时活跃与分应用定时、运行护栏与轻弹幕播报。
- **生图**：复用 BubbleSkin 生图或独立生图接口；每波自动生图上限。
- **提示词**：所有功能的提示词按任务编辑，可增删条目、启停与 **恢复默认**。
- **语音与同步**：语音播报与试听 / 停止、语音转写与本地语音库、缓存清空。
- **桥接范围**：角色、情绪头像与姓氏色盘 1:1 同步，通讯录新增或修改人物可回传 BubbleSkin；气泡样式与配色沿用 BubbleSkin 的样式令牌，微信、QQ 可切原生气泡；AI 模型池与生图引擎复用 BubbleSkin 配置；语音播报优先走 BubbleSkin 的 TTS，未装时用 LifeLink 自己的语音通道。

</details>
