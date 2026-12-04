#!/bin/bash
# Собирает папку docs/ для GitHub Pages из server/public (без серверных частей).
# Запуск из корня проекта:  bash pages/build.sh
set -e
cd "$(dirname "$0")/.."
rm -rf docs
mkdir -p docs/3d
cp pages/index.html docs/index.html
cp server/public/{stand.html,model.html,pitch.html,poster.html,style.css,team.js,live-config.js} docs/
cp -R server/public/img docs/img
cp server/public/3d/view-*.stl docs/3d/
touch docs/.nojekyll
echo "✅ docs/ собрана: $(ls docs | tr '\n' ' ')"
