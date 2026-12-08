#!/bin/bash
# Installs the FSP field recorder on a UBR rover (Jetson, Ubuntu 24.04, ROS 2 Jazzy). Run as root from the unpacked folder.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; U="${FSP_USER:-${SUDO_USER:-$(logname 2>/dev/null || echo root)}}"
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
apt-get install -y -qq ffmpeg alsa-utils rsync curl >/dev/null 2>&1 || echo "[install] apt could not install ffmpeg/alsa-utils/rsync: install them by hand"
. /etc/os-release; RD="${ROS_DISTRO:-jazzy}"; apt-get install -y -qq "ros-$RD-rosbag2-storage-mcap" >/dev/null 2>&1 || true
mkdir -p /opt/fsp-rover /etc/fsp-rover; cp -f "$HERE"/fsp-record "$HERE"/fsp-tag "$HERE"/fsp-upload "$HERE"/fsp-check "$HERE"/*.py "$HERE"/VERSION "$HERE"/README.md /opt/fsp-rover/
chmod 755 /opt/fsp-rover/fsp-*; for c in fsp-record fsp-tag fsp-upload fsp-check; do ln -sf "/opt/fsp-rover/$c" "/usr/local/bin/$c"; done
[ -f /etc/fsp-rover.env ] || { cp "$HERE/fsp-rover.env" /etc/fsp-rover.env; sed -i "s/^FSP_ROBOT=.*/FSP_ROBOT=$(hostname)/" /etc/fsp-rover.env; echo "[install] wrote /etc/fsp-rover.env (edit FSP_UPLOAD_DEST)"; }
chmod 644 /etc/fsp-rover.env; chown -R "$U" /etc/fsp-rover
. /etc/fsp-rover.env; mkdir -p "${FSP_DATA:-/data/fsp-field}"; chown "$U" "${FSP_DATA:-/data/fsp-field}"; chmod 750 "${FSP_DATA:-/data/fsp-field}"
cat > /etc/systemd/system/fsp-record.service <<UNIT
[Unit]
Description=FSP field recorder (read-only: subscribes, copies the camera stream and microphones)
After=network-online.target
[Service]
Type=oneshot
RemainAfterExit=yes
User=$U
SupplementaryGroups=audio
ExecStart=/usr/local/bin/fsp-record start
ExecStop=/usr/local/bin/fsp-record stop
TimeoutStopSec=90
[Install]
WantedBy=multi-user.target
UNIT
cat > /etc/systemd/system/fsp-upload.service <<UNIT
[Unit]
Description=FSP field sessions to the DGX (verified), and retention
[Service]
Type=oneshot
User=$U
Nice=10
IOSchedulingClass=idle
ExecStart=/usr/local/bin/fsp-upload
UNIT
cat > /etc/systemd/system/fsp-upload.timer <<UNIT
[Unit]
Description=FSP upload check every 5 minutes (sends only when charging and on Wi-Fi)
[Timer]
OnBootSec=5min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload; systemctl enable --now fsp-upload.timer >/dev/null 2>&1 || true
echo "[install] done: $(cat /opt/fsp-rover/VERSION). Next: sudo nano /etc/fsp-rover.env, then fsp-check (as $U)."
echo "[install] record by hand (fsp-record start / stop) or with: sudo systemctl start fsp-record. It does not start at boot unless you run: sudo systemctl enable fsp-record"
