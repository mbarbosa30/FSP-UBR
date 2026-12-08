#!/bin/bash
# Installs the FSP field recorder on a UBR rover (Jetson, Ubuntu 24.04, ROS 2 Jazzy). Run as root from the unpacked folder.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; U="${FSP_USER:-${SUDO_USER:-$(logname 2>/dev/null || echo root)}}"
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
apt-get install -y -qq ffmpeg alsa-utils rsync curl python3-numpy python3-yaml python3-pil python3-cryptography python3-pip >/dev/null 2>&1 || echo "[install] apt could not install some packages (ffmpeg alsa-utils rsync python3-numpy python3-yaml python3-pil python3-cryptography): install them by hand"
python3 -c "import onnxruntime" 2>/dev/null || pip3 install -q --break-system-packages onnxruntime mcap 2>/dev/null || echo "[install] onnxruntime not installed: the shadow detector needs it (pip3 install onnxruntime)"
. /etc/os-release; RD="${ROS_DISTRO:-jazzy}"; apt-get install -y -qq "ros-$RD-rosbag2-storage-mcap" >/dev/null 2>&1 || true
mkdir -p /opt/fsp-rover /etc/fsp-rover; cp -f "$HERE"/fsp_auto.py /opt/fsp-rover/ 2>/dev/null; cp -f "$HERE"/fsp-record "$HERE"/fsp-tag "$HERE"/fsp-upload "$HERE"/fsp-check "$HERE"/fsp-shadow "$HERE"/*.py "$HERE"/VERSION "$HERE"/README.md /opt/fsp-rover/
rm -rf /opt/fsp-rover/edge && cp -r "$HERE/edge" /opt/fsp-rover/edge
chmod 755 /opt/fsp-rover/fsp-*; cp -f "$HERE/fsp" /opt/fsp-rover/fsp; chmod 755 /opt/fsp-rover/fsp
for c in fsp fsp-record fsp-tag fsp-upload fsp-check fsp-shadow; do ln -sf "/opt/fsp-rover/$c" "/usr/local/bin/$c"; done
[ -f /etc/fsp-rover.env ] || { cp "$HERE/fsp-rover.env" /etc/fsp-rover.env; sed -i "s/^FSP_ROBOT=.*/FSP_ROBOT=$(hostname)/" /etc/fsp-rover.env; }
[ -n "${FSP_DGX:-}" ] && sed -i "s#^FSP_UPLOAD_DEST=.*#FSP_UPLOAD_DEST=$FSP_DGX:/data/shared/field/incoming#" /etc/fsp-rover.env   # FSP_DGX=user@host
[ -f /etc/fsp-rover/upload_key ] || ssh-keygen -q -t ed25519 -N '' -C "fsp-rover@$(hostname)" -f /etc/fsp-rover/upload_key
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
cat > /etc/systemd/system/fsp-auto.service <<UNIT
[Unit]
Description=FSP field recorder, automatic: records while the robot patrols (read-only)
After=network-online.target
[Service]
User=$U
SupplementaryGroups=audio
ExecStart=/bin/bash -c 'set -a; . /etc/fsp-rover.env; set +a; exec python3 /opt/fsp-rover/fsp_auto.py'
Restart=always
RestartSec=30
Nice=10
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload; systemctl enable --now fsp-upload.timer fsp-auto.service >/dev/null 2>&1 || true
chown -R "$U" /etc/fsp-rover
. /etc/fsp-rover.env
if [ -n "${FSP_UPLOAD_DEST:-}" ]; then   # authorise this rover on the DGX once: asks for the DGX password a single time
  H="${FSP_UPLOAD_DEST%%:*}"
  if sudo -u "$U" ssh -i /etc/fsp-rover/upload_key -o BatchMode=yes -o ConnectTimeout=8 -o StrictHostKeyChecking=accept-new "$H" true 2>/dev/null; then echo "[install] the DGX already accepts this rover"
  else echo "[install] authorising this rover on the DGX ($H): type the DGX password once"
    sudo -u "$U" ssh-copy-id -i /etc/fsp-rover/upload_key.pub -o StrictHostKeyChecking=accept-new "$H" </dev/tty || { echo; echo "[install] could not authorise it here. On the DGX, paste:"; echo "  echo '$(cat /etc/fsp-rover/upload_key.pub)' >> ~/.ssh/authorized_keys"; }
  fi
fi
echo; echo "Done. This rover now records by itself whenever it patrols, and sends its data to the DGX while it charges on Wi-Fi."
echo "Optional labels during a patrol: fsp tag intruder_start | intruder_end | false_alarm | missed | stuck"
