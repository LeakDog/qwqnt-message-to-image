# 消息转图片 (qwqnt-message-to-image)

右键单条消息，生成「头像 + 昵称 + 气泡」样式的图片并保存到本地；也支持进入 QQ 多选模式后一次转换多条消息。

移植自 LiteLoaderQQNT [轻量工具箱 (lite_tools)](https://github.com/xiyuesaves/LiteLoaderQQNT-lite_tools) 的「消息转图片」功能，适配 QwQNT 框架。

## 功能

- 在聊天窗口右键一条消息，菜单中出现「转图片」
- 支持纯文本、@（原生蓝染色、@全体成员）、图片、回复引用；多张图片按消息元素顺序纵向排列
- 点击后按 QQ 气泡样式绘制成 PNG；包含 GIF / 动态 WebP 图片时自动导出 GIF
- 自动适配深色 / 浅色主题
- 渲染倍率可调（默认 2 倍）
- **多条消息**：进入 QQ 原生多选模式勾选多条，点击底部工具栏的「转图片」一次导出所有已选消息（跳过系统消息，保留时间分隔符）

## 依赖

本插件需要先安装 [qwqnt-hako](https://github.com/qwqnt-community/qwqnt-hako)（提供设置界面）。请在安装本插件前先安装并启用 hako。

## 安装

可从 [GitHub Releases](https://github.com/LeakDog/qwqnt-message-to-image/releases/latest) 下载已构建的安装 ZIP，或按下面的步骤从源码构建。

### 构建

```bash
npm install
npm run build
```

构建产物输出到 `dist/`（`dist/main/index.js`、`dist/preload/index.js`、`dist/renderer/index.js`），`package.json` 的 `inject` 已指向这些产物。

### 安装步骤

1. 先安装并启用 [qwqnt-hako](https://github.com/qwqnt-community/qwqnt-hako)
2. 解压安装 ZIP，或从源码构建得到 `dist/` 产物
3. 将 `package.json` 和完整的 `dist/` 放入 QwQNT 插件目录下的 `qwqnt-message-to-image` 文件夹
4. 重启 QQ

### 开发

```bash
npm run dev   # 监听 renderer 变更并自动重新构建
npm test      # 消息字段、路径处理和并发 IPC 回归检查
```

## 源码结构

```
src/
  main/index.js           # 主进程：保存图片 / 配置读取
  preload/index.js        # preload：桥接保存能力到渲染进程
  renderer/
    index.js              # 装配入口：右键菜单 / 多选 / 设置注册
    ir.js                 # IR 框架：注册表 + 布局引擎 + parseMessage
    renderers/            # 各消息类型渲染器（text/at/reply/time/image）
    sticker.js            # canvas 绘制（多条纵排）
    avatar.js             # 头像加载（fetch→blob）
    image-loader.js       # 图片加载（与头像共用通道）
    animation.js          # 动画识别、逐帧解码、时间轴合成及 GIF 编码
    extract.js            # DOM 提取（昵称/头像/主题检测）
    multi-select.js       # 多选模式 + 工具栏按钮
    settings-ui.js        # 设置界面
    config.js             # 配置读写（hako PluginSettings）
    constants.js          # 常量与颜色
```

新增消息类型（face/file/转发等）只需在 `src/renderer/renderers/` 新增一个渲染器并注册，布局引擎零改动。

## 使用

在聊天窗口右键一条消息，点击菜单中的「转图片」即可生成图片。

- 未设置保存目录时，每次会弹出保存对话框选择位置
- 设置了固定保存目录时，直接保存到该目录

**多条消息**：在消息上右键 →「多选」进入多选模式，勾选多条消息后，点击底部工具栏新增的「转图片」按钮即可一次导出。

## 设置

在 QQ 设置窗口中找到「消息转图片」插件页：

- **渲染倍率**：图片分辨率放大倍数。1 = 原始尺寸，2 = 高清，最高 8 倍。
- **保存目录**：留空则每次转图片弹出保存对话框；填写绝对路径则直接保存到该目录（如 `G:\images`）。

设置修改后自动保存，无需重启，下次右键转图片即生效。

## 动图导出

- 使用方式不变，单条和多选共用动画导出流程；普通消息仍保存为 PNG。
- 按文件头识别 GIF / WebP，兼容 QQ 将动图缓存为 `.jpg` 的情况。需要 QQ 的 Chromium 支持 `ImageDecoder`。
- 多张动图从第 0 帧同时开始，以最长动图的一轮作为导出周期，较短动图循环；生成的 GIF 无限循环。源文件的有限循环次数不保留。
- 帧间隔按 GIF 的 10ms 精度取整，最短 20ms；多图合成中短于 20ms 的瞬间状态会被合并，以避免播放器把 10ms 帧延长到 100ms。
- 保留头像、昵称、引用、文字及透明背景。GIF 每帧最多 256 色，透明度只有全透明／不透明，颜色和边缘可能与 PNG 有差异。
- 当前上限：单个源文件 32 MB、原图 1600 万像素、300 帧、15 秒；解码帧合计 64 MB，输出各帧像素总和约 1.2 亿，GIF 文件 32 MB。超限时停止并记录原因，可降低倍率或减少消息／动图数量。
- 已标记为动图但原始数据不可用时会停止导出，请先等待 QQ 下载原图。APNG、动态头像及独立表情元素暂不支持。
- GIF 编码依赖 `gifenc@1.0.3`（MIT），构建时打入 renderer，安装插件不需另装依赖。

## 已知限制

- 图片以块级纵向排版，多图宫格及 QQ 原生图文混排布局尚未复刻
- 被回复消息为图片/文件时，引用块显示占位文案（如 `[图片]`）
- 头像加载失败时留空；图片加载失败时显示占位文字，避免整张图无法导出
- 多选导出依赖 QQ 当前版本的原生消息选择状态和成员缓存；若这些内部接口变化，可能需要适配
- 多选模式依赖 QQ 原生选择器的 DOM 结构，不同版本可能需要调整选择器
- 表情、文件、语音等未支持的独立元素会被跳过

## 0.0.8 更新

- 设置页使用 Shadow DOM 隔离 QQ 和第三方主题的全局样式，修复倍率输入框显示不明显的问题
- 调整输入框和说明布局，修复插件设置页标题仍显示「通用」的问题
- 保存成功后才提示「已保存」，写入失败时显示错误提示

## 0.0.9 更新

- 支持将包含 GIF / 动态 WebP 的消息导出为 GIF，静态图片仍导出为 PNG
- 设置页强化主题样式隔离，增加插件版本和构建日期
- 图片保存结果增加成功、取消和错误反馈

## 0.0.10 更新

- GIF 使用有序透明度抖动保留半透明边缘的抗锯齿效果

## 0.0.11 更新

- 修复间隔选择消息时，Vue 选中状态和复选框状态短暂不一致导致部分已选消息被漏导的问题
- 修复 QQ 虚拟列表卸载已选消息后导出遗漏，并从成员缓存恢复离屏消息头像

## 0.0.12 更新

- 发布动图导出、虚拟列表多选和离屏头像修复
- 改进图片保存结果反馈、设置界面和头像/消息图片加载

## 0.0.7 更新

- 按实际 QQNT 数据适配 `picElement`、`textElement.atType` 和引用消息摘要
- 适配原生 `.forward-ops` 多选工具栏及 `pickerData.selected`，按列表顺序导出并保留时间分隔
- 本地读图改用 `ipcRenderer.invoke`，修复并发图片回包串图；头像与消息图片共用加载通道
- 修复 `file:///` 路径、图片显示尺寸、引用与图片块的纵向位置和头像复用
- 为图片加载加入超时及画布可导出检查，为超大导出提供尺寸限制

升级时替换 `dist/` 和 `package.json` 后重启 QQ，使新的主进程和 preload 同时生效。

## 许可

GPL-3.0（沿用原插件许可）
