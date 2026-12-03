<script setup lang="ts">
import { computed } from "vue";
import { useRouter } from "vue-router";

const route = useRouter();

const activeTab = computed(() => {
    const path = route.currentRoute.value.path;
    if (path === "/" || path === "/home") return "home";
    if (path === "/server") return "server";
    if (path === "/setting") return "setting";
    if (path === "/video") return "video";
    if (path === "/tool") return "tool";
});
</script>

<template>
    <div
        class="flex flex-col h-full border-r border-gray-200 dark:border-gray-600"
    >
        <div class="flex-grow pt-4">
            <a
                class="page-nav-item block text-center py-3"
                :class="activeTab === 'home' ? 'active' : ''"
                @click="$router.push('/')"
                href="javascript:;"
            >
                <div class="flex justify-center">
                    <icon-home class="text-xl" />
                </div>
                <div class="text-sm truncate">{{ $t("nav.home") }}</div>
            </a>
            <a
                class="page-nav-item block text-center py-3"
                :class="activeTab === 'video' ? 'active' : ''"
                @click="$router.push('/video')"
                href="javascript:;"
            >
                <div class="flex justify-center">
                    <i-mdi-palette-outline class="text-xl" />
                </div>
                <div class="text-sm truncate">{{ $t("nav.video") }}</div>
            </a>
            <a
                class="page-nav-item block text-center py-3"
                :class="activeTab === 'tool' ? 'active' : ''"
                @click="$router.push('/tool')"
                href="javascript:;"
            >
                <div class="flex justify-center">
                    <icon-tool class="text-xl" />
                </div>
                <div class="text-sm truncate">{{ $t("nav.tool") }}</div>
            </a>
            <a
                class="page-nav-item block text-center py-3"
                :class="activeTab === 'server' ? 'active' : ''"
                @click="$router.push('/server')"
                href="javascript:;"
            >
                <div class="flex justify-center">
                    <i-mdi-server-outline class="text-xl" />
                </div>
                <div class="text-sm truncate">{{ $t("nav.server") }}</div>
            </a>
            <a
                class="page-nav-item block text-center py-3"
                :class="activeTab === 'setting' ? 'active' : ''"
                @click="$router.push('/setting')"
                href="javascript:;"
            >
                <div class="flex justify-center">
                    <icon-settings class="text-xl" />
                </div>
                <div class="text-sm truncate">{{ $t("common.setting") }}</div>
            </a>
        </div>
        <div></div>
    </div>
</template>

<style scoped></style>
