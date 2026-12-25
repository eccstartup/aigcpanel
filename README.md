<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="AIGCPanel：开源 AI 数字人桌面应用，给一段形象视频和文案，本地模型合成口播视频">
</p>

<p align="center">
  <a href="https://aigcpanel.com"><img src="https://img.shields.io/badge/download-aigcpanel.com-265BD7" alt="下载 AIGCPanel"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-blue" alt="支持 Windows、macOS 和 Linux">
  <img src="https://img.shields.io/badge/stack-Electron%20%2B%20Vue%203-blue" alt="技术栈 Electron + Vue 3">
  <img src="https://img.shields.io/badge/license-Apache--2.0-265BD7" alt="Apache-2.0 协议">
  <a href="https://github.com/modstart-lib/aigcpanel"><img src="https://img.shields.io/github/stars/modstart-lib/aigcpanel.svg" alt="GitHub stars"></a>
  <a href="https://gitee.com/modstart-lib/aigcpanel"><img src="https://gitee.com/modstart-lib/aigcpanel/badge/star.svg" alt="Gitee stars"></a>
</p>

AIGCPanel 是一个装在自己电脑上的 AI 数字人工作台。模型由你下载到本机，口型合成、语音合成、语音识别、音视频处理都在本地跑；显卡不够用的时候，同一个界面里也可以接入你自己的远程 API。

装好打开是这个样子：

![AIGCPanel 仪表盘：功能入口卡片，以及语音合成、数字人合成、工具的使用统计](./demo/image/home.png)

出一条视频只要三步：

1. 打开「AI 模型」，下载一个模型启动包
2. 进「创作 → 数字人」：只有文案走「一键成片」，已经有音频走「数字人合成」
3. 生成完在任务列表里下载

## 一次安装，多个入口共用

模型在「AI 模型」里装一次就够了，创作和工具页面取的是同一份列表。

## 界面

### 创作·数字人

上传形象视频，或者给一张正脸照片，让它自己生成 5 秒形象视频。已经有音频就走「数字人合成」，只有文案就走「一键成片」；一次做几十条用「批量生成」，一个形象套多个文案，或一个文案换多个形象。口型模型 MuseTalk、LatentSync、Wav2Lip、Heygem 可以换着比效果，形象在「数字人形象」里管，还能给形象绑定默认音色。

![数字人合成页：选形象、配音频，下面是合成任务列表](./demo/image/studio-video-gen.png)

### 创作·声音

七个 TTS 模型，语速和音调能调。参考音频给 6～20 秒，就能复刻一个音色，试听满意再保存。语音识别也在这个分组，音频转文字后能导出 txt 和 srt。任务列表支持批量下载。

![语音合成页：选 TTS 模型和音色，输入文本后合成音频](./demo/image/studio-sound-tts.png)

### 工具

20 个处理工具，分声音处理、视频处理两组。视频组最多，16 个：背景添加和绿幕替换、智能剪辑、片段放大、标注、字幕、整体和片段变速、尺寸转换、压缩、片段保留、片头片尾图片、添加音频、视频合并、格式转换，以及自定义 FFmpeg 命令。声音组有长文本转音频、字幕转音频、声音替换和音频规范化。图像与视频生成、通用模型、ComfyUI 工作流和语音识别都在「创作」里。

![工具页：左侧是 20 个处理工具的分组列表，当前打开 FFmpeg 处理](./demo/image/tool.png)

### AI 模型

本地模型导入后能启动、停止、看日志、改参数；远程 API 和云厂商 API 也在这个列表里。权重支持按需下载，不用一次拖几个 G；启动后先汇总待下载的数量与体积，这批权重第一次下载前确认一次，下载前还会按模型实际所在磁盘检查剩余空间。命令行 `aigcpanel` 调的也是这份列表。

![AI 模型页：本地模型卡片，标着模型能力和版本](./demo/image/server.png)

## 支持模型

- **口型同步**：[MuseTalk](https://github.com/TMElyralab/MuseTalk) / [LatentSync](https://github.com/bytedance/LatentSync) / [Wav2Lip](https://github.com/Rudrabha/Wav2Lip) / [Heygem](https://github.com/duixcom/Duix.Heygem)
- **语音合成**：[CosyVoice-300M](https://github.com/FunAudioLLM/CosyVoice) / [CosyVoice-300M-Instruct](https://github.com/FunAudioLLM/CosyVoice) / [CosyVoice2-0.5b](https://github.com/FunAudioLLM/CosyVoice) / [FishSpeech](https://github.com/fishaudio/fish-speech) / [IndexTTS](https://github.com/index-tts/index-tts) / [SparkTTS](https://github.com/SparkAudio/Spark-TTS) / [GPT-SoVITS](https://github.com/RVC-Boss/GPT-SoVITS)
- **语音识别**：[FunASR](https://github.com/modelscope/FunASR)

上面这些是客户端内置支持的。模型市场里还有别的包，也可以自己导入。

## 云厂商 API

不想下载本地模型，或者显卡不够用时，可以在「AI 模型 → 接入云厂商」里填自己的 API Key，把厂商的生成能力接进同一份模型列表。选厂商、填 Key、点「测试连接」，保存后这张记录会出现在对应创作页的模型下拉里，和本地模型一样排队、取消、进素材库。

目前支持 18 家：

| 厂商          | 区域 | 语音合成 | 音色克隆 | 数字人 | 文生视频 | 图生视频 | 文生图 | 图生图 |
| ------------- | ---- | :------: | :------: | :----: | :------: | :------: | :----: | :----: |
| 可灵 Kling    | 国内 |          |          |   ✅   |    ✅    |    ✅    |        |        |
| MiniMax 海螺  | 国内 |    ✅    |    ✅    |        |    ✅    |    ✅    |        |        |
| 火山方舟 Ark  | 国内 |          |          |        |    ✅    |    ✅    |   ✅   |   ✅   |
| 豆包语音      | 国内 |    ✅    |          |        |          |          |        |        |
| 阿里云百炼    | 国内 |    ✅    |    ✅    |   ✅   |    ✅    |          |   ✅   |        |
| 智谱 GLM      | 国内 |          |          |        |    ✅    |    ✅    |   ✅   |        |
| 百度千帆      | 国内 |          |          |   ✅   |          |          |   ✅   |        |
| 硅基流动      | 国内 |    ✅    |          |        |    ✅    |    ✅    |   ✅   |   ✅   |
| Vidu 生数科技 | 国内 |          |          |   ✅   |          |          |        |        |
| ElevenLabs    | 海外 |    ✅    |    ✅    |        |          |          |        |        |
| HeyGen        | 海外 |          |          |   ✅   |          |          |        |        |
| D-ID          | 海外 |          |          |   ✅   |          |          |        |        |
| Hedra         | 海外 |          |          |   ✅   |          |          |        |        |
| OpenAI        | 海外 |          |          |        |          |          |   ✅   |   ✅   |
| Google Gemini | 海外 |          |          |        |    ✅    |          |   ✅   |   ✅   |
| Stability AI  | 海外 |          |          |        |          |          |   ✅   |   ✅   |
| Black Forest Labs | 海外 |      |          |        |          |          |   ✅   |   ✅   |
| fal.ai        | 海外 |          |          |   ✅   |    ✅    |    ✅    |   ✅   |   ✅   |

几点说明：

- **Key 只存本机**：保存后写入用户数据目录的 `api-secrets.json`，用系统安全存储（macOS Keychain、Windows DPAPI 等）加密；模型列表、HTTP 接口和日志都只出现模型、区域、音色这类非敏感配置，不返回 Key。系统不支持安全存储时会退化为明文并明确提示。
- **上传不依赖公网地址**：图片、音频、视频输入走厂商支持的 Base64 或厂商自有上传接口。阿里云万相数字人先用百炼的临时文件上传换取 `oss://` 地址；百度千帆 K-Avatar、Vidu S2-Avatar 直接使用 Base64，fal.ai 的数字人模型使用 Data URI。需要先有公网可访问文件地址的接口（火山 OmniHuman、腾讯混元人像驱动、百度曦灵照片数字人）仍未接入。
- **数字人视频新增**：阿里云百炼 `wan2.2-s2v`（仅华北2/北京，音频超过 20 秒会自动分段生成再拼接）、百度千帆 `K-Avatar`（音频 2–60 秒）、Vidu `S2-Avatar`（图片 + 音频）、fal.ai `OmniHuman v1.5`（720p 最长 60 秒，1080p 最长 30 秒，模型可在高级设置中更换）。
- **各家 Key 不通用**：火山方舟与豆包语音、可灵北京与新加坡都是独立的 Key，按对话框里的说明填写；接入后可以点「测试连接」先验证，再实际生成。
- **结果与取消**：生成结果会下载到本地临时目录再由素材库接管；取消只中止本机请求，厂商侧任务可能继续计费。
- 开发模式额外提供一个 Mock 厂商（全能力、无需 Key），用于验收界面和任务链路，正式包不显示。
- **RouterPlus 模型目录**：统一读取 `~/.config/routerplus/config.json` 里的连接（API Key、provider、endpoint、URL 参数）。连接里可加 `params.aigcpanelAdapter`：`aliyunBailian`（可配 `region`、`defaultVoice`、`ttsModel`、`videoModel`、`avatarModel`、`imageModel`、`asrModel`）、`qianfan`、`vidu`（可配 `avatarModel`）、`fal`（可配 `avatarModel`）。这 4 种适配连接会出现在「接入云厂商 → RouterPlus 模型目录」的「RouterPlus 连接」下拉里，选中后即可使用对应的数字人视频能力（适配器原有的语音、图像等能力也一并可用）；OpenAI 兼容端点则直接选 `endpoint`。在「模型设置 → RouterPlus」可接入 Anthropic Messages、OpenAI、Gemini 等 6 种对话协议的文本大模型（含 Agent）。新增或修改连接只需改这个文件，不需要在应用里重复填写 Key；目录快照位于 `src/vendor/routerplus`，更新方式见其中 `VENDORED.md`。

  数字人适配连接示例（把 `api_key` 换成自己的 Key，`id` 可自取）：

  ```json
  [
    { "id": "aliyun-bailian", "provider": "alibaba", "api_key": "sk-xxx", "params": { "aigcpanelAdapter": "aliyunBailian", "region": "cn-beijing" } },
    { "id": "qianfan-avatar", "provider": "baidu", "api_key": "bce-v3/xxx", "params": { "aigcpanelAdapter": "qianfan" } },
    { "id": "vidu-avatar", "provider": "vidu", "api_key": "vda_xxx", "params": { "aigcpanelAdapter": "vidu", "avatarModel": "vidu-s2" } },
    { "id": "fal-avatar", "provider": "fal", "api_key": "fal_xxx", "params": { "aigcpanelAdapter": "fal", "avatarModel": "fal-ai/bytedance/omnihuman/v1.5" } }
  ]
  ```

  上面的数组放在 `~/.config/routerplus/config.json` 的 `connections` 字段里；如果连接已存在，只保留一份并合入对应 `params` 即可。

## 安装

从 [aigcpanel.com](https://aigcpanel.com) 下载安装包。装完在「AI 模型」里下一个启动包就能开工。

- **Windows**：`.exe` 双击安装
- **macOS**：`.dmg`，Intel 和 Apple Silicon 都有。首次打开如果提示来源未知，去「系统设置 → 隐私与安全性」点「仍要打开」
- **Linux**：提供 AppImage 和 deb 两种格式

```shell
chmod +x AIGCPanel.AppImage && ./AIGCPanel.AppImage
sudo dpkg -i AIGCPanel.deb
```

本地模型第一次启动要等你电脑把模型加载完，之后点启动就行。远程 API 不吃本机显卡。界面内置简体中文和英语，支持暗色模式。

## 本地开发

Node.js 24 及以上。技术栈是 Electron + Vue 3 + TypeScript + Arco Design，本地数据存 SQLite。

```shell
npm install
npm run dev            # 开发模式
npm run build:preview  # 编译检查
npm run build          # 打包
```

## 命令行工具

`aigcpanel` 可以在终端里直接调模型，适合写进脚本。可在「设置 → CLI工具」一键装到 PATH，也可以手动把 `dist-cli/` 下对应平台的可执行文件加进 PATH。

```shell
aigcpanel --help

# 完整使用说明（与当前 CLI 版本一致，--json 可取结构化内容）
aigcpanel skill

# 有哪些模型服务
aigcpanel serverList

# 调用模型函数（文生图、语音合成、ComfyUI 工作流都可以）
aigcpanel serverCall --server server-demo|1.1.0 --function textToImage \
  --prompt "风景" --param '{"width":512,"height":512}'
aigcpanel serverCall --server server-ComfyUI|1.0.0 --function comfyui \
  --comfyuiName demo1 --param '{"width":512,"height":512}'

# 看日志、改参数、安装或删除模型
aigcpanel serverLog --server server-demo|1.1.0
aigcpanel serverSetting --server server-demo|1.1.0 --idleTimeout 120
aigcpanel serverInstall --dir /path/to/model-dir

# 调工具页里的工具，参数统一走 --param
aigcpanel tools --name VideoCompress --param '{"file":"/path/to/video.mp4"}'
```

## 问题反馈

- 先在 [Issues](../../issues) 里搜一下有没有同样的问题
- 新 Issue 带上系统、软件版本和复现步骤
- 也可以进下面的交流群直接问

## 更新日志

见 [changelog.md](./changelog.md)。

## 交流群

> 添加时备注 AIGCPanel

<table width="100%">
    <thead>
        <tr>
            <th width="50%">微信交流群</th>
            <th>QQ 交流群</th>
        </tr>
    </thead>
    <tbody>
        <tr>
            <td>
                <img style="width:100%;" src="https://open.tecmz.com/code_dynamic/wx" alt="微信交流群二维码" />
            </td>
            <td>
                <img style="width:100%;" src="https://open.tecmz.com/code_dynamic/qq" alt="QQ 交流群二维码" />
            </td>
        </tr>
    </tbody>
</table>

## 声明

本产品仅用于合法内容创作。严禁将本产品用于任何违法违规业务，使用时须遵守中华人民共和国相关法律法规。

## License

[Apache-2.0](./LICENSE)。分发和修改时请保留版权与许可声明；软件「关于」页显示的是同一份协议。
