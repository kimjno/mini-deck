#!/bin/bash
# Runs the dashboard at login and restarts it if it stops. Run again after moving the folder or changing a path.
set -euo pipefail
dir="$(cd "$(dirname "$0")" && pwd)"
label=com.minideck.dashboard
plist="$HOME/Library/LaunchAgents/$label.plist"
port="${PORT:-4810}"
node="${NODE_BIN:-$(command -v node)}"
usage="${OPENUSAGE_BIN:-$(command -v openusage || echo /Applications/OpenUsage.app/Contents/Helpers/openusage)}"
[ -x "$usage" ] || { echo "openusage 명령어를 찾지 못했어요. OpenUsage 앱을 응용 프로그램 폴더에 설치해 주세요." >&2; exit 1; }

mkdir -p "$HOME/Library/LaunchAgents"
cat > "$plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array><string>$node</string><string>$dir/server.mjs</string></array>
<key>EnvironmentVariables</key><dict><key>PORT</key><string>$port</string><key>OPENUSAGE_BIN</key><string>$usage</string></dict>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>$HOME/Library/Logs/mini-deck.log</string>
<key>StandardErrorPath</key><string>$HOME/Library/Logs/mini-deck.log</string>
</dict></plist>
EOF
plutil -lint "$plist"
launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$plist"
echo "실행했어요: http://$(ipconfig getifaddr en0 || ipconfig getifaddr en1):$port"
