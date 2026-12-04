<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from "vue";
import { t } from "../../../../lang";
import VideoPlayer from "../../../../components/common/VideoPlayer.vue";

type CaptureMode = "video" | "image";
type Phase = "live" | "result";

const MAX_SECONDS = 120;

const visible = ref(false);
const mode = ref<CaptureMode>("video");
const phase = ref<Phase>("live");
const videoEl = ref<HTMLVideoElement | null>(null);
const stream = ref<MediaStream | null>(null);
const recorder = ref<MediaRecorder | null>(null);
const recording = ref(false);
const seconds = ref(0);
const busy = ref(false);
const errorMsg = ref("");
const resultPath = ref("");
const resultUrl = ref("");
const resultMode = ref<CaptureMode>("video");

let chunks: Blob[] = [];
let timer: ReturnType<typeof setInterval> | null = null;
// 每次打开/关闭递增，用于丢弃已被取消的 getUserMedia 回调
let cameraSeq = 0;

const emit = defineEmits({
    select: (path: string) => true,
});

const clearTimer = () => {
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
};

const stopStream = () => {
    cameraSeq += 1;
    clearTimer();
    const rec = recorder.value;
    recorder.value = null;
    recording.value = false;
    if (rec) {
        // 关闭弹窗/重开摄像头时不要触发保存
        rec.onstop = null;
        if (rec.state !== "inactive") {
            try {
                rec.stop();
            } catch (e) {
                // ignore
            }
        }
    }
    stream.value?.getTracks().forEach((track) => track.stop());
    stream.value = null;
    if (videoEl.value) {
        videoEl.value.srcObject = null;
    }
};

const dropResult = async () => {
    const path = resultPath.value;
    resultPath.value = "";
    resultUrl.value = "";
    if (path) {
        try {
            await window.$mapi.file.deletes(path);
        } catch (e) {
            // ignore
        }
    }
};

const startCamera = async () => {
    errorMsg.value = "";
    phase.value = "live";
    stopStream();
    const seq = ++cameraSeq;
    try {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error(t("camera.unsupported"));
        }
        const media = await navigator.mediaDevices.getUserMedia({
            video: {
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30 },
            },
            audio:
                mode.value === "video"
                    ? {
                          echoCancellation: true,
                          noiseSuppression: true,
                      }
                    : false,
        });
        // 授权期间用户可能已经关闭弹窗，此时不要再占用摄像头
        if (seq !== cameraSeq || !visible.value) {
            media.getTracks().forEach((track) => track.stop());
            return;
        }
        stream.value = media;
        await nextTick();
        if (seq !== cameraSeq || !visible.value) {
            return;
        }
        if (videoEl.value) {
            videoEl.value.srcObject = media;
            await videoEl.value.play().catch(() => undefined);
        }
    } catch (e: any) {
        if (seq !== cameraSeq) {
            return;
        }
        const detail = String(e?.message || e || "");
        errorMsg.value = /NotAllowed|Permission|denied/i.test(detail)
            ? t("camera.permissionDenied")
            : t("camera.openFailed") + (detail ? ": " + detail : "");
    }
};

const saveBlob = async (blob: Blob, ext: string) => {
    busy.value = true;
    try {
        const path = await window.$mapi.file.temp(ext, "camera");
        const buffer = new Uint8Array(await blob.arrayBuffer());
        await window.$mapi.file.writeBuffer(path, buffer);
        resultPath.value = path;
        resultUrl.value = "file://" + path;
        resultMode.value = mode.value;
        phase.value = "result";
        // 已拿到结果，关闭摄像头，只在预览页展示
        stopStream();
    } catch (e: any) {
        errorMsg.value = t("camera.saveFailed") + ": " + String(e);
    } finally {
        busy.value = false;
    }
};

const pickMime = (): string => {
    if (typeof MediaRecorder === "undefined") {
        return "";
    }
    const candidates = [
        "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
        "video/mp4",
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
    ];
    for (const mime of candidates) {
        try {
            if (MediaRecorder.isTypeSupported(mime)) {
                return mime;
            }
        } catch (e) {
            // ignore
        }
    }
    return "";
};

const startRecord = () => {
    if (!stream.value || recording.value) {
        return;
    }
    const mimeType = pickMime();
    if (!mimeType) {
        errorMsg.value = t("camera.unsupported");
        return;
    }
    errorMsg.value = "";
    chunks = [];
    const rec = new MediaRecorder(stream.value, {
        mimeType,
        videoBitsPerSecond: 4_000_000,
        audioBitsPerSecond: 128_000,
    });
    recorder.value = rec;
    rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
            chunks.push(e.data);
        }
    };
    rec.onstop = async () => {
        clearTimer();
        recording.value = false;
        const type = mimeType.split(";")[0] || "video/webm";
        const blob = new Blob(chunks, { type });
        chunks = [];
        if (!blob.size) {
            errorMsg.value = t("camera.recordEmpty");
            phase.value = "live";
            return;
        }
        const ext = type.includes("mp4") ? "mp4" : "webm";
        await saveBlob(blob, ext);
    };
    rec.start(1000);
    recording.value = true;
    seconds.value = 0;
    timer = setInterval(() => {
        seconds.value += 1;
        if (seconds.value >= MAX_SECONDS) {
            stopRecord();
        }
    }, 1000);
};

const stopRecord = () => {
    clearTimer();
    const rec = recorder.value;
    if (rec && rec.state !== "inactive") {
        rec.stop();
    }
    recording.value = false;
};

const takePhoto = async () => {
    const video = videoEl.value;
    if (!video || !video.videoWidth) {
        errorMsg.value = t("camera.notReady");
        return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
        errorMsg.value = t("camera.saveFailed");
        return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((value) => resolve(value), "image/jpeg", 0.92),
    );
    if (!blob) {
        errorMsg.value = t("camera.saveFailed");
        return;
    }
    await saveBlob(blob, "jpg");
};

const retake = async () => {
    await dropResult();
    await startCamera();
};

const confirm = async () => {
    const path = resultPath.value;
    if (!path) {
        return;
    }
    resultPath.value = "";
    stopStream();
    emit("select", path);
    visible.value = false;
};

const open = async (value: CaptureMode) => {
    mode.value = value;
    visible.value = true;
    await dropResult();
    await nextTick();
    await startCamera();
};

const close = async () => {
    stopStream();
    visible.value = false;
};

const onVisibleChange = async (value: boolean) => {
    if (value) {
        return;
    }
    stopStream();
    await dropResult();
    errorMsg.value = "";
    phase.value = "live";
};

onBeforeUnmount(() => {
    stopStream();
    dropResult();
});

defineExpose({ open, close });
</script>

<template>
    <a-modal
        v-model:visible="visible"
        width="min(720px, 95vw)"
        title-align="start"
        :mask-closable="!recording"
        :closable="!recording"
        :footer="false"
        @update:visible="onVisibleChange"
    >
        <template #title>
            {{ $t("camera.title") }}
        </template>
        <div>
            <div
                class="relative w-full bg-black rounded-lg overflow-hidden"
                style="aspect-ratio: 16 / 9"
            >
                <video
                    v-show="phase === 'live'"
                    ref="videoEl"
                    autoplay
                    muted
                    playsinline
                    class="w-full h-full object-contain"
                ></video>
                <VideoPlayer
                    v-if="phase === 'result' && resultMode === 'video'"
                    :url="resultUrl"
                    width="100%"
                    height="100%"
                />
                <img
                    v-else-if="phase === 'result'"
                    :src="resultUrl"
                    class="w-full h-full object-contain"
                />
                <div
                    v-if="recording"
                    class="absolute top-3 left-3 flex items-center gap-2 bg-black bg-opacity-60 text-white text-xs rounded-full px-3 py-1"
                >
                    <span
                        class="w-2 h-2 rounded-full bg-red-500 animate-pulse"
                    ></span>
                    {{ $t("camera.recording") }}
                    {{ seconds }}s / {{ MAX_SECONDS }}s
                </div>
                <div
                    v-if="busy"
                    class="absolute inset-0 flex items-center justify-center bg-black bg-opacity-50 text-white text-sm gap-2"
                >
                    <icon-loading class="text-xl animate-spin" />
                    {{ $t("camera.saving") }}
                </div>
            </div>
            <div v-if="errorMsg" class="mt-3 text-red-500 text-sm">
                {{ errorMsg }}
            </div>
            <div class="mt-3 text-xs text-gray-500 leading-6">
                {{
                    mode === "video"
                        ? $t("camera.hintVideo")
                        : $t("camera.hintImage")
                }}
            </div>
            <div class="mt-4 flex items-center gap-2">
                <template v-if="phase === 'live'">
                    <a-button v-if="mode === 'video'" @click="close">
                        {{ $t("common.cancel") }}
                    </a-button>
                    <a-button
                        v-if="mode === 'video' && !recording"
                        type="primary"
                        :disabled="!stream || busy"
                        @click="startRecord"
                    >
                        <template #icon>
                            <icon-record />
                        </template>
                        {{ $t("camera.startRecord") }}
                    </a-button>
                    <a-button
                        v-if="mode === 'video' && recording"
                        status="danger"
                        @click="stopRecord"
                    >
                        <template #icon>
                            <icon-record-stop />
                        </template>
                        {{ $t("camera.stopRecord") }}
                    </a-button>
                    <template v-if="mode === 'image'">
                        <a-button @click="close">
                            {{ $t("common.cancel") }}
                        </a-button>
                        <a-button
                            type="primary"
                            :disabled="!stream || busy"
                            @click="takePhoto"
                        >
                            <template #icon>
                                <icon-camera />
                            </template>
                            {{ $t("camera.takePhoto") }}
                        </a-button>
                    </template>
                </template>
                <template v-else>
                    <a-button :disabled="busy" @click="retake">
                        {{ $t("camera.retake") }}
                    </a-button>
                    <a-button type="primary" :disabled="busy" @click="confirm">
                        {{ $t("camera.use") }}
                    </a-button>
                </template>
            </div>
        </div>
    </a-modal>
</template>
