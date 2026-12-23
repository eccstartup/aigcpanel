---
name: aigcpanel-release
description: >-
  发布 AIGCPanel（本仓库 fork）新版本并把安装包发到 GitHub Release：提升版本号、提交并推送主分支/tag、
  构建 Windows x64 与 macOS arm64/x64 安装包、生成 SHA-256、校验产物并发布 Release。
  当用户说“发版”“发 release”“push+发release（windows/mac）”“出 Windows/macOS 安装包”时使用。
---

# AIGCPanel Release（Windows / macOS）

本仓库自动发布的目标是 **fork `eccstartup/aigcpanel`**。`origin` 指向的
`modstart-lib/aigcpanel` 通常只有只读权限，不要向它 push 或创建 Release。
`.github/workflows/release.yml` 是上游私有构建流程（会 clone `aigcpanel-pro`），不要拿它当 fork 的发布入口。

默认只发布以下 7 个安装包（再加上每个包对应的 `.sha256`）：

| 平台 | 产物 |
| --- | --- |
| macOS Apple Silicon | `AigcPanel-<version>-mac-arm64.dmg`、`.zip` |
| macOS Intel | `AigcPanel-<version>-mac-x64.dmg`、`.zip` |
| Windows x64 | `AigcPanel-<version>-win-setup-x64.exe`、`-win-portable-x64.exe`、`-win-x64.zip` |

不要上传 Linux 产物、`.blockmap`、`builder-debug.yml` 或 `win-unpacked/` 等中间目录。

## 开始前

```bash
git remote -v
git status --short --branch
gh auth status
gh api repos/eccstartup/aigcpanel --jq .permissions
git push --dry-run fork main
```

- 没有 `fork` remote 时：`git remote add fork https://github.com/eccstartup/aigcpanel.git`。
- `git push --dry-run` 或 `.permissions.push` 显示没有权限时停止，不要把写权限问题绕过去。
- 构建机要求：macOS（Apple Silicon 实测）、Node.js >= 24、已装依赖和 Xcode Command Line Tools；`gh` 需要登录有 fork 写权限的账号。
- **发布过程中用户可能还在改源码**。每次 commit、构建完成、上传前都要看 `git status`/`git diff`；如果新改动出现在 tag 之后，先 review/commit，再移动 tag 并重新构建**所有**目标平台，不能只重打一半。
- ffmpeg/ffprobe 是未跟踪的运行库（`electron/resources/extra/osx-arm64`, `osx-x86`, `win-x86`），不要提交；也不要用 `git add -A`。

## 1. 版本号、changelog、commit、tag

用户指定版本号时用指定值；否则根据 `changelog.md` 的 `[Unreleased]` 选下一个语义化版本（通常 minor）。

```bash
VERSION=2.11.0          # 示例，替换成本次版本
TAG="v${VERSION}"

npm version "$VERSION" --no-git-tag-version --ignore-scripts
```

编辑 `changelog.md`：把顶部 `## [Unreleased]` 改成 `## v<version> <一句话主题>`；如果顶部没有
`[Unreleased]`，先在文件最上方补一个。不要把新版本的改动写进已经发布的旧版本段落。

确认工作区只有本次要提交的源码改动，然后提交并推送：

```bash
git diff --check
git diff --stat
git add package.json package-lock.json changelog.md <其他本次要提交的源码文件>
git status --short
git commit -m "chore: release ${TAG}"
git tag "${TAG}"
git push fork main
git push fork "refs/tags/${TAG}"
```

此前已经向 fork 推过同名 tag、但 **Release 还没发布**时，才允许修正：

```bash
git tag -f "${TAG}" HEAD
git push --force fork "refs/tags/${TAG}"
```

移动 tag 后必须从新 commit 重新构建并替换所有平台的产物。Release 一旦已发布，应发布下一个版本，而不是重写已发布的 tag。

## 2. 准备 ffmpeg/ffprobe 运行库

运行库来自 `modstart-lib/share-binary`，由脚本放进各平台目录（这些目录不提交）：

```bash
INIT_LOG=_temp/share-binary-init.log \
  bash scripts/init.sh --arch osx-arm64 --arch osx-x86 --arch win-x86
rm -rf "$PWD/share-binary"
ls -l electron/resources/extra/osx-arm64 electron/resources/extra/osx-x86 electron/resources/extra/win-x86
```

`scripts/init.sh` 会在仓库根目录克隆一个临时 `share-binary/`（未忽略）；确认路径后删除。若工具沙箱禁止写上级目录，把日志放在 `_temp`，而不是仓库根目录。

## 3. 构建 macOS arm64 / x64

仓库自带的 `scripts/build.mjs` 和 `npm run build*` 会先跑 Prettier，并且不传本流程需要的
`afterPack`/缓存参数；**发布时不要直接用它们**。改用下面的拆解命令（工作目录为仓库根目录）：

```bash
export PATH="$PWD/node_modules/.bin:$PATH"
export ELECTRON_BUILDER_CACHE="$PWD/_temp/release-cache/electron-builder"
export ELECTRON_CACHE_DIR="$PWD/_temp/release-cache/electron"
export CSC_IDENTITY_AUTO_DISCOVERY=false
MIRROR=https://npmmirror.com/mirrors/electron/
mkdir -p "$ELECTRON_BUILDER_CACHE" "$ELECTRON_CACHE_DIR"

for arch in arm64 x64; do
  VITE_RELEASE=1 npx vite build
  TARGET_ARCH="$arch" node scripts/gen-electron-builder-config.mjs
  npx electron-builder \
    --config _temp/electron-builder-native-config.json --mac \
    -c.afterPack="$PWD/skills/aigcpanel-release/scripts/after-pack.cjs" \
    -c.electronDownload.cache="$ELECTRON_CACHE_DIR" \
    -c.electronDownload.mirror="$MIRROR"
done
```

说明：

- `CSC_IDENTITY_AUTO_DISCOVERY=false` 避免误用钥匙串里无关的自签名证书（例如本机其他项目的
  “Zhiliao Local Signing”）；本流程生成的是 **ad-hoc 签名的未公证构建**。
- `scripts/gen-electron-builder-config.mjs` 在没有 Developer ID 证书时会把 `mac.identity` 删掉。
- `after-pack.cjs` 会在复制运行库**之后**重新做 ad-hoc 签名并执行
  `codesign --verify --deep --strict`，这是必须的。原 `scripts/build-optimize.cjs` 先签名后复制
  `extraResources`，会得到“a sealed resource is missing or invalid”。
- 如果沙箱报错 `hdiutil: create failed - 操作不被允许`，这是造 DMG 时的沙箱限制，不是构建代码错误：
  获得完整文件系统权限后重跑该 `electron-builder` 命令即可。
- 若报 `EPERM: ... mkdir ~/Library/Caches/electron`，确认已经设置
  `ELECTRON_BUILDER_CACHE` 并传了 `-c.electronDownload.cache`。

## 4. 构建 Windows x64

Windows x64 也从 macOS 交叉构建。**不要调用基础配置直接 `electron-builder --win --x64`**：
基础配置的 `win.target[].arch` 同时列了 x64 和 arm64，仍会去打包 arm64；而且 macOS 上
`@electron/rebuild` 的 node-gyp 交叉编译会直接失败（`node-gyp does not support cross-compiling`）。
本仓库依赖自带 N-API/prebuild，Windows 构建设置 `npmRebuild=false`。

先生成一份只构建 Windows x64 的临时配置（不提交）：

```bash
node - <<'NODE'
const fs = require("fs");
const path = require("path");
const JSON5 = require("json5");
const cfg = JSON5.parse(fs.readFileSync("electron-builder.json5", "utf8"));
cfg.npmRebuild = false;
cfg.afterPack = path.resolve("skills/aigcpanel-release/scripts/after-pack.cjs");
cfg.win.target = [
  { target: "nsis", arch: ["x64"] },
  { target: "portable", arch: ["x64"] },
  { target: "zip", arch: ["x64"] },
];
cfg.electronDownload = {
  cache: path.resolve("_temp/release-cache/electron"),
  mirror: "https://npmmirror.com/mirrors/electron/",
};
fs.writeFileSync("_temp/electron-builder-win-x64.json", JSON.stringify(cfg, null, 2));
NODE

VITE_RELEASE=1 npx vite build
npx electron-builder --win --x64 --config _temp/electron-builder-win-x64.json
```

为什么需要单独的 `after-pack.cjs`：

- 仓库原 `scripts/build-optimize.cjs` 用 `process.platform` 判断目标平台；在 macOS 上打包 Windows 时
  它会复制 `electron/resources/extra/osx-x86`，并漏掉 Windows 的 `ffmpeg.exe`/`ffprobe.exe`。
  `after-pack.cjs` 改用 `context.electronPlatformName` 和 `context.arch`，复制正确平台的运行库。
- 同时它保留 OpenCode 运行时依赖检查（`node_modules/@opencode/sdk`、`@opencode/plugin` 必须在
  `app.asar` 内）。
- 构建日志里出现 `[release-after-pack] copying win-x86 runtime` 和
  `[release-after-pack] OpenCode runtime deps OK`；出现 `Missing runtime binaries` 或
  `Missing runtime dependencies` 时不能发布。
- `win.target` 里带 `zip` 才会生成 `AigcPanel-<version>-win-x64.zip`；基础配置只有 nsis 和 portable。

## 5. 生成校验文件并验证产物

先把旧版本产物清出 `dist-release/`（或把整个旧目录移到被 `.gitignore` 忽略的
`dist-release-<旧版本>-backup`），确保目录里没有会误传的旧文件。构建失败的残留也一样处理。
构建完成、校验前再生成所有 `.sha256`：

```bash
(
  cd dist-release
  artifacts=(
    "AigcPanel-${VERSION}-mac-arm64.dmg"
    "AigcPanel-${VERSION}-mac-arm64.zip"
    "AigcPanel-${VERSION}-mac-x64.dmg"
    "AigcPanel-${VERSION}-mac-x64.zip"
    "AigcPanel-${VERSION}-win-setup-x64.exe"
    "AigcPanel-${VERSION}-win-portable-x64.exe"
    "AigcPanel-${VERSION}-win-x64.zip"
  )
  for f in "${artifacts[@]}"; do
    shasum -a 256 "$f" > "$f.sha256"
  done
  shasum -a 256 -c ./*.sha256
)
```

继续做内容/签名检查：

```bash
hdiutil verify "dist-release/AigcPanel-${VERSION}-mac-arm64.dmg"
hdiutil verify "dist-release/AigcPanel-${VERSION}-mac-x64.dmg"

for arch in arm64 x64; do
  dir="_temp/verify-mac-${arch}"
  rm -rf "$dir"; mkdir -p "$dir"
  ditto -x -k "dist-release/AigcPanel-${VERSION}-mac-${arch}.zip" "$dir"
  codesign --verify --deep --strict --verbose=2 "$dir/AigcPanel.app"
  file "$dir/AigcPanel.app/Contents/MacOS/AigcPanel"
  /usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$dir/AigcPanel.app/Contents/Info.plist"
done
```

`file` 应分别显示 `arm64` 与 `x86_64`，版本号应等于 `${VERSION}`；`codesign` 应成功。

Windows zip 至少确认包含根程序、app.asar 和 Windows 运行库：

```bash
python3 - "$VERSION" <<'PY'
import sys, zipfile
version = sys.argv[1]
with zipfile.ZipFile(f"dist-release/AigcPanel-{version}-win-x64.zip") as z:
    names = set(z.namelist())
for required in (
    "AigcPanel.exe",
    "resources/app.asar",
    "resources/extra/win-x86/ffmpeg.exe",
    "resources/extra/win-x86/ffprobe.exe",
):
    assert required in names, required
print("Windows zip contents OK")
PY
```

## 6. 写 Release notes，建 draft，上传，最后发布

在 `_temp/release-notes-${TAG}.md` 写 notes（不提交），参照上一个 release 的正文。至少包含：

- 基于哪个上游版本/commit、本仓库源码 commit（`<short hash>`）；
- 本版重点与安装包列表；
- 每个安装包同名 `.sha256` 的校验命令；
- macOS 为 ad-hoc 签名、未公证，Windows 未签名，以及首次打开时的处理方式。

确认所有资产都存在且 **只有** 7 个安装包 + 7 个 `.sha256`：

```bash
ls -lh dist-release/AigcPanel-${VERSION}-*
```

先建 draft（GitHub 在发布前给 draft 的 URL 可能带 `untagged-...`，这是正常的）：

```bash
gh release create "${TAG}" -R eccstartup/aigcpanel \
  --draft --verify-tag \
  --title "AIGCPanel ${VERSION} · <本版主题>" \
  --notes-file "_temp/release-notes-${TAG}.md"
```

显式列出 14 个文件上传，避免通配符误传中间文件：

```bash
suffixes=(
  mac-arm64.dmg mac-arm64.zip mac-x64.dmg mac-x64.zip
  win-setup-x64.exe win-portable-x64.exe win-x64.zip
)
assets=()
for suffix in "${suffixes[@]}"; do
  assets+=("dist-release/AigcPanel-${VERSION}-${suffix}")
  assets+=("dist-release/AigcPanel-${VERSION}-${suffix}.sha256")
done
printf '%s\n' "${assets[@]}"
gh release upload "${TAG}" -R eccstartup/aigcpanel --clobber "${assets[@]}"
```

上传后对比远端资产数量、大小和 digest 与本地 `.sha256`（`state` 必须都是 `uploaded`）：

```bash
gh api repos/eccstartup/aigcpanel/releases --paginate \
  --jq ".[] | select(.tag_name == \"${TAG}\") | {draft, tag_name, assets: [.assets[] | {name, size, state, digest}]}"
```

全部一致后再发布为 latest（非 prerelease）：

```bash
gh release edit "${TAG}" -R eccstartup/aigcpanel \
  --draft=false --latest \
  --title "AIGCPanel ${VERSION} · <本版主题>"
```

## 7. 最终验证

```bash
gh api repos/eccstartup/aigcpanel/releases/latest \
  --jq '{name, tag_name, draft, prerelease, html_url, published_at, assets: (.assets | length)}'
git ls-remote fork refs/heads/main "refs/tags/${TAG}"
```

确认 latest 指向 `${TAG}`、资产数 14、`draft=false`、`prerelease=false`，并确认 fork 的
`refs/heads/main` 和 tag 都指向同一个最终 commit。给用户的回复要说明这是发布在 fork（上游只有只读权限），
附上 Release 链接，并列出产物与签名状态。

## 常见问题速查

| 现象 | 处理 |
| --- | --- |
| `Permission ... denied` 推送 origin | 不要推 origin；推 `fork`，确认 fork 写权限 |
| `EPERM ... mkdir ~/Library/Caches/electron` | 用第 3 节的 `ELECTRON_BUILDER_CACHE` 和 `-c.electronDownload.cache` |
| `hdiutil: create failed - 操作不被允许` | 工具沙箱限制；申请完整文件系统权限后重跑 electron-builder |
| `node-gyp does not support cross-compiling` | 用 Windows x64 临时配置并设置 `npmRebuild=false` |
| 构建 Windows 时出现 `osx-x86`/`AigcPanel.app` 路径 | 用了原 `build-optimize.cjs`；改用本技能的 `after-pack.cjs` |
| `a sealed resource is missing or invalid` | 运行库复制后没有重新签名；用本技能的 helper 做 post-copy ad-hoc 签名 |
| Electron builder 同时开始 package arm64 | `--x64` 不能覆盖基础配置里的 arm64 target；用只含 x64 的临时配置 |
| 不同平台的包来自不同源码 | 有并发修改；commit 后移动 tag，并从新 commit 重新构建全部目标平台 |
| `error TS...` 运行 vue-tsc | 仓库本身已有不少类型错误；只需确认改动文件没有新增错误，Vite 构建不能代替类型检查 |
