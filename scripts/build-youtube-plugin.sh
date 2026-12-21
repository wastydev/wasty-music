#!/usr/bin/env bash
# youtube-source 1.18.2 resmi sürümü Android VR için OAuth akışını içermez.
# Bu script upstream main'deki OAuth/Android VR düzeltmesini (PR #258,
# commit 7e11ffa8e378047f92cf6f61306be769d3bddb80) 1.18.2 sürümüyle derleyip
# lavalink/plugins/youtube-plugin-1.18.2.jar olarak kopyalar.
#
# Gereksinimler: git, JDK 21 (javac dahil), internet erişimi
# (Gradle wrapper + Maven bağımlılıkları). Çalıştırma: bash scripts/build-youtube-plugin.sh
set -euo pipefail

REPO_URL="https://github.com/lavalink-devs/youtube-source.git"
COMMIT="7e11ffa8e378047f92cf6f61306be769d3bddb80"
PLUGIN_VERSION="1.18.2"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLUGIN_DIR="$ROOT_DIR/lavalink/plugins"
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Gerekli araç yok: $1" >&2
    exit 1
  }
}

need git
need java
need javac

git clone -q "$REPO_URL" "$BUILD_DIR/youtube-source"
cd "$BUILD_DIR/youtube-source"
git checkout -q "$COMMIT"
# Sürüm blogu git etiketinden gelir; temiz ağaçta HEAD'e 1.18.2 etiketi koyunca
# derlenen jar adı youtube-plugin-1.18.2.jar olur.
git tag -f "$PLUGIN_VERSION" HEAD >/dev/null
git config user.email "build@localhost"
git config user.name "build"

./gradlew :plugin:build -x test --no-daemon -q

JAR="$BUILD_DIR/youtube-source/plugin/build/libs/youtube-plugin-${PLUGIN_VERSION}.jar"
if [ ! -f "$JAR" ]; then
  echo "Derleme çıktısı bulunamadı: $JAR" >&2
  exit 1
fi

mkdir -p "$PLUGIN_DIR"
cp -f "$JAR" "$PLUGIN_DIR/youtube-plugin-${PLUGIN_VERSION}.jar"
echo "Kuruldu: lavalink/plugins/youtube-plugin-${PLUGIN_VERSION}.jar"
