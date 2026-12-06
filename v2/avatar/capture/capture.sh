#!/usr/bin/env bash
# Capture de mouvement d'un signe depuis une vidéo : ./capture.sh <video.mp4|https://…> <nom>
# Produit <nom>-anim.json (animation de l'avatar). Voir LISEZMOI.md.
set -euo pipefail
cd "$(dirname "$0")"
[ -d venv ] || { python3 -m venv venv && ./venv/bin/pip install -q -r requirements.txt; }
M=https://storage.googleapis.com/mediapipe-models
[ -f pose_landmarker_heavy.task ] || curl -sfo pose_landmarker_heavy.task $M/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task
[ -f hand_landmarker.task ] || curl -sfo hand_landmarker.task $M/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task
src=$1; name=$2; mkdir -p data
if [[ $src == http* ]]; then curl -sfo "data/$name.mp4" "$src"; src="data/$name.mp4"; fi
./venv/bin/python capture.py "$src" "data/$name.json" 2>&1 | grep "images ;" || true
./venv/bin/python retarget.py "data/$name.json" "data/$name-anim.json"
