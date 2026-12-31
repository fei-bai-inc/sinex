#!/bin/sh
# Recreate the bundled open-font subsets with fonttools + brotli.
# The full CJK font is only needed by maintainers when rebuilding the preset.
set -eu
cd "$(dirname "$0")/.."
manrope=node_modules/@expo-google-fonts/manrope
for face in 400Regular 700Bold; do
  pyftsubset "$manrope/$face/Manrope_$face.ttf" --unicodes='*' --layout-features='*' --flavor=woff2 --output-file="packages/cli/templates/fonts/$face.woff2"
done
cp "$manrope/LICENSE_FONT" packages/cli/templates/fonts/Manrope-OFL.txt
: "${NOTO_SC_DIR:?Point NOTO_SC_DIR to the unpacked @expo-google-fonts/noto-sans-sc@0.4.4 package}"
"${PYTHON:-python3}" scripts/chinese-preset.py "$NOTO_SC_DIR" packages/cli/templates/fonts
