const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const REPO_ROOT = path.resolve(__dirname, "../../..");

// electron-builder 的 Arch 枚举值：ia32=0, x64=1, armv7l=2, arm64=3
function extraArch(arch) {
    switch (Number(arch)) {
        case 0:
        case 1:
            return "x86";
        case 3:
            return "arm64";
        default:
            throw new Error(`Unsupported release target arch: ${arch}`);
    }
}

function checkOpenCodeRuntimeDeps(asarPath) {
    if (!fs.existsSync(asarPath)) {
        throw new Error(`app.asar not found: ${asarPath}`);
    }
    const files = require("@electron/asar")
        .listPackage(asarPath)
        .map((file) => String(file).replace(/\\/g, "/").replace(/^\//, ""));
    const required = [
        "node_modules/@opencode/sdk/package.json",
        "node_modules/@opencode/plugin/package.json",
    ];
    const missing = required.filter((dep) => !files.includes(dep));
    if (missing.length > 0) {
        throw new Error(
            `Missing runtime dependencies in app.asar: ${missing.join(", ")}. ` +
                "Run npm install and rebuild.",
        );
    }
}

function hasDeveloperIdCertificate() {
    try {
        const output = execFileSync(
            "security",
            ["find-identity", "-v", "-p", "codesigning"],
            { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        );
        return /Developer ID Application/.test(output);
    } catch {
        return false;
    }
}

module.exports = async function afterPack(context) {
    const platform = context.electronPlatformName;
    const arch = extraArch(context.arch);
    let sourceName;
    let sourceDir;
    let destDir;
    let asarPath;
    let productAppDir = null;

    if (platform === "darwin" || platform === "mas") {
        sourceName = `osx-${arch}`;
        sourceDir = path.join(REPO_ROOT, "electron/resources/extra", sourceName);
        productAppDir = path.join(
            context.appOutDir,
            `${context.packager.appInfo.productFilename}.app`,
        );
        destDir = path.join(productAppDir, "Contents", "Resources", "extra", sourceName);
        asarPath = path.join(productAppDir, "Contents", "Resources", "app.asar");
    } else if (platform === "win32") {
        // The win-x86 directory contains the Windows x64 runtime binaries too.
        sourceName = "win-x86";
        sourceDir = path.join(REPO_ROOT, "electron/resources/extra", sourceName);
        destDir = path.join(context.appOutDir, "resources", "extra", sourceName);
        asarPath = path.join(context.appOutDir, "resources", "app.asar");
    } else if (platform === "linux") {
        sourceName = `linux-${arch}`;
        sourceDir = path.join(REPO_ROOT, "electron/resources/extra", sourceName);
        destDir = path.join(context.appOutDir, "resources", "extra", sourceName);
        asarPath = path.join(context.appOutDir, "resources", "app.asar");
    } else {
        throw new Error(`Unsupported electronPlatformName: ${platform}`);
    }

    console.log(
        `[release-after-pack] copying ${sourceName} runtime: ${sourceDir} -> ${destDir}`,
    );
    if (!fs.existsSync(sourceDir)) {
        throw new Error(
            `Missing runtime binaries for ${sourceName}: ${sourceDir}. ` +
                "Run scripts/init.sh for this target before building.",
        );
    }
    fs.cpSync(sourceDir, destDir, { recursive: true, force: true });

    checkOpenCodeRuntimeDeps(asarPath);
    console.log("[release-after-pack] OpenCode runtime deps OK");

    // The stock build-optimize hook copies extraResources after its local
    // ad-hoc signing pass. Re-sign after the copy so the final bundle's
    // resource seal is valid before electron-builder creates DMG/ZIP files.
    if (platform === "darwin" || platform === "mas") {
        const hasDeveloperId = hasDeveloperIdCertificate();
        if (hasDeveloperId && process.env.CSC_IDENTITY_AUTO_DISCOVERY !== "false") {
            console.log(
                "[release-after-pack] Developer ID certificate found; electron-builder will sign after this hook",
            );
        } else {
            const appId = context.packager.appInfo.appId || "AIGCPanel";
            const entitlements = path.join(REPO_ROOT, "entitlements.mac.plist");
            console.log("[release-after-pack] ad-hoc signing after runtime copy");
            execFileSync(
                "codesign",
                [
                    "--force",
                    "--deep",
                    "--sign",
                    "-",
                    "--identifier",
                    appId,
                    "--options",
                    "runtime",
                    "--entitlements",
                    entitlements,
                    productAppDir,
                ],
                { stdio: "inherit" },
            );
            execFileSync(
                "codesign",
                ["--verify", "--deep", "--strict", "--verbose=2", productAppDir],
                { stdio: "inherit" },
            );
            console.log("[release-after-pack] codesign verification OK");
        }
    }
};
