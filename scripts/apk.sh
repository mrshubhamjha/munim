#!/bin/sh
# Builds the Android app (debug APK) that opens Munim at MUNIM_SERVER_URL (default: the live site).
# Output: ~/Desktop/Munim.apk. Needs Android Studio (for its Java) and the Android SDK.
set -e
cd "$(dirname "$0")/.."
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export MUNIM_SERVER_URL="${MUNIM_SERVER_URL:-https://munim-production-a40457a9.up.railway.app}"
npm run -s build
npx cap sync android
(cd android && ./gradlew assembleDebug -q)
cp android/app/build/outputs/apk/debug/app-debug.apk ~/Desktop/Munim.apk
echo "APK: ~/Desktop/Munim.apk (opens $MUNIM_SERVER_URL)"
