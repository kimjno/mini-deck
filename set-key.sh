#!/bin/bash
# Saves the data.go.kr key for fine dust. It is typed here, never shown, and kept outside this folder.
set -euo pipefail
file="$HOME/.config/mini-deck/data-go-kr.key"
read -rsp "data.go.kr 일반 인증키를 붙여넣고 Enter를 눌러주세요: " key; echo
[ -n "$key" ] || { echo "인증키가 비어 있어요." >&2; exit 1; }
umask 077
mkdir -p "$(dirname "$file")"
printf '%s\n' "$key" > "$file"
launchctl kickstart -k "gui/$(id -u)/com.minideck.dashboard"
echo "저장했어요. 1분 안에 화면에 미세먼지가 나와요. 새 인증키는 활성화까지 시간이 걸릴 수 있어요."
