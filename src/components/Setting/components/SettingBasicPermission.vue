<script setup lang="ts">
import { Message } from "@arco-design/web-vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { t } from "../../../lang";

type MediaPermissionType = "camera" | "microphone";
type MediaPermissionStatus =
    "not-determined" | "granted" | "denied" | "restricted" | "unknown";

const supported = ref(
    window.$mapi.app.isPlatform("osx") || window.$mapi.app.isPlatform("win"),
);
const statusMap = ref<Record<MediaPermissionType, MediaPermissionStatus>>({
    camera: "unknown",
    microphone: "unknown",
});

const rows = computed(() => [
    {
        type: "camera" as const,
        label: t("setting.cameraPermission"),
        desc: t("setting.cameraPermissionDesc"),
    },
    {
        type: "microphone" as const,
        label: t("setting.microphonePermission"),
        desc: t("setting.microphonePermissionDesc"),
    },
]);

let loadSeq = 0;

const refresh = async () => {
    if (!supported.value) {
        return;
    }
    const seq = ++loadSeq;
    try {
        const [camera, microphone] = await Promise.all([
            window.$mapi.app.getMediaPermissionStatus("camera"),
            window.$mapi.app.getMediaPermissionStatus("microphone"),
        ]);
        if (seq !== loadSeq) {
            return;
        }
        statusMap.value = { camera, microphone };
    } catch (e) {
        // Keep the last known status when the system cannot report it.
    }
};

const statusText = (type: MediaPermissionType) => {
    return statusMap.value[type] === "granted"
        ? t("setting.permissionGranted")
        : t("setting.permissionNotGranted");
};

const onPermissionChange = async (type: MediaPermissionType) => {
    let opened = false;
    try {
        opened = await window.$mapi.app.openMediaPermissionSettings(type);
    } catch (e) {
        Message.error(t("setting.permissionOpenFailed"));
        return;
    }
    if (!opened) {
        Message.warning(t("setting.permissionUnsupported"));
        return;
    }
    // The switch reflects the real system permission. It updates when the user
    // comes back from System Settings and the window regains focus.
    await refresh();
};

const onWindowFocus = () => {
    refresh().then();
};

const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
        refresh().then();
    }
};

onMounted(async () => {
    await refresh();
    window.addEventListener("focus", onWindowFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
});

onBeforeUnmount(() => {
    window.removeEventListener("focus", onWindowFocus);
    document.removeEventListener("visibilitychange", onVisibilityChange);
});
</script>

<template>
    <a-form-item
        v-for="row in rows"
        :key="row.type"
        field="name"
        :label="row.label"
    >
        <div class="flex flex-col gap-1 items-start">
            <div class="flex items-center gap-2">
                <a-switch
                    :model-value="statusMap[row.type] === 'granted'"
                    :disabled="!supported"
                    @change="onPermissionChange(row.type)"
                />
                <span
                    class="text-xs"
                    :class="
                        statusMap[row.type] === 'granted'
                            ? 'text-green-600'
                            : 'text-gray-500'
                    "
                >
                    {{ statusText(row.type) }}
                </span>
            </div>
            <div class="text-xs text-gray-500 leading-5">
                {{ row.desc }}
            </div>
            <div
                v-if="statusMap[row.type] === 'restricted'"
                class="text-xs text-orange-500 leading-5"
            >
                {{ t("setting.permissionRestricted") }}
            </div>
            <div v-if="!supported" class="text-xs text-orange-500 leading-5">
                {{ t("setting.permissionUnsupported") }}
            </div>
        </div>
    </a-form-item>
</template>
