#!/bin/sh
# Builds the shared core for phones. Add "emulator" to build that version as well.
set -e
cd "$(dirname "$0")/.."
NDK=$(cygpath -m "$LOCALAPPDATA/Android/Sdk/ndk/27.3.13750724/toolchains/llvm/prebuilt/windows-x86_64/bin")
export AR_aarch64_linux_android="$NDK/llvm-ar.exe" AR_x86_64_linux_android="$NDK/llvm-ar.exe"
export CC_aarch64_linux_android="$NDK/aarch64-linux-android26-clang.cmd" CC_x86_64_linux_android="$NDK/x86_64-linux-android26-clang.cmd"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$CC_aarch64_linux_android" CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$CC_x86_64_linux_android"
# Google Play requires 16 KB pages.
export RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384"
# Keep the names here. Gradle strips them from the app and puts them in the bundle for crash reports.
export CARGO_PROFILE_RELEASE_STRIP=none
build() {
  cargo build -j 3 --release -p memotack-core --target "$1"
  mkdir -p "android/app/src/main/jniLibs/$2"
  cp "target/$1/release/libmemotack_core.so" "android/app/src/main/jniLibs/$2/"
}
build aarch64-linux-android arm64-v8a
[ "$1" = emulator ] && build x86_64-linux-android x86_64 || rm -rf android/app/src/main/jniLibs/x86_64
"$NDK/llvm-readelf.exe" -lW android/app/src/main/jniLibs/arm64-v8a/libmemotack_core.so | grep LOAD
"$NDK/llvm-nm.exe" -D android/app/src/main/jniLibs/arm64-v8a/libmemotack_core.so | grep Java_
