export const protectGuest = `#!/bin/bash
set -euo pipefail
cat > /etc/apt/apt.conf.d/99-nod-kernel.tmp <<'APT'
Unattended-Upgrade::Package-Blacklist { "^linux-"; "^grub"; "^shim"; };
Unattended-Upgrade::Automatic-Reboot "false";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "false";
APT
mv /etc/apt/apt.conf.d/99-nod-kernel.tmp /etc/apt/apt.conf.d/99-nod-kernel
if grep -q '^\\s*linux\\s.*\\( ro \\|=ttyAMA0\\)' /boot/grub/grub.cfg; then
  sed '/^\\s*linux\\s/{s/ ro / rw /;s/=ttyAMA0/=hvc0/}' /boot/grub/grub.cfg > /boot/grub/grub.cfg.nod
  sync /boot/grub/grub.cfg.nod
  mv /boot/grub/grub.cfg.nod /boot/grub/grub.cfg
fi
test "$(cat /sys/module/apparmor/parameters/enabled)" = Y
cat > /etc/apparmor.d/nod-docker.tmp <<'PROFILE'
abi <abi/3.0>,
#include <tunables/global>
profile docker-default flags=(attach_disconnected,mediate_deleted) {
  #include <abstractions/base>
  network,
  capability,
  file,
  umount,
  signal (receive) peer=unconfined,
  signal (receive) peer=runc,
  signal (receive) peer=crun,
  signal (send,receive) peer=docker-default,
  signal (send,receive) peer="docker-default//&unconfined",
  deny @{PROC}/* w,
  deny @{PROC}/{[^1-9],[^1-9][^0-9],[^1-9s][^0-9y][^0-9s],[^1-9][^0-9][^0-9][^0-9/]*}/** w,
  deny @{PROC}/sys/[^k]** w,
  deny @{PROC}/sys/kernel/{?,??,[^s][^h][^m]**} w,
  deny @{PROC}/sysrq-trigger rwklx,
  deny @{PROC}/kcore rwklx,
  deny mount,
  deny /sys/[^f]*/** wklx,
  deny /sys/f[^s]*/** wklx,
  deny /sys/fs/[^c]*/** wklx,
  deny /sys/fs/c[^g]*/** wklx,
  deny /sys/fs/cg[^r]*/** wklx,
  deny /sys/firmware/** rwklx,
  deny /sys/devices/virtual/powercap/** rwklx,
  deny /sys/kernel/security/** rwklx,
  ptrace (trace,read,tracedby,readby) peer=docker-default,
  ptrace (trace,read,tracedby,readby) peer="docker-default//&unconfined",
}
PROFILE
apparmor_parser -Kr /etc/apparmor.d/nod-docker.tmp
mv /etc/apparmor.d/nod-docker.tmp /etc/apparmor.d/nod-docker
grep -Fxq 'docker-default (enforce)' /sys/kernel/security/apparmor/profiles
`;

export const protectNetworks = `#!/bin/bash
set -euo pipefail
{
printf '%s\\n' '*filter' ':NOD-WORKLOADS - [0:0]' '-F NOD-WORKLOADS'
for range in 0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16 172.16.0.0/12 192.0.0.0/24 192.168.0.0/16 198.18.0.0/15 224.0.0.0/3; do
  printf '%s\\n' "-A NOD-WORKLOADS -d $range -j REJECT"
done
printf '%s\\n' '-A NOD-WORKLOADS -j RETURN' 'COMMIT'
} | iptables-restore --wait 10 --noflush
for interface in nod-workspace nod-browser; do
  iptables -w 10 -C DOCKER-USER -i "$interface" -j NOD-WORKLOADS 2>/dev/null || iptables -w 10 -I DOCKER-USER 1 -i "$interface" -j NOD-WORKLOADS
  iptables -w 10 -C INPUT -i "$interface" -j DROP 2>/dev/null || iptables -w 10 -I INPUT 1 -i "$interface" -j DROP
done
iptables -w 10 -C DOCKER-USER -i nod-control -m conntrack --ctstate NEW -j REJECT 2>/dev/null || iptables -w 10 -I DOCKER-USER 1 -i nod-control -m conntrack --ctstate NEW -j REJECT
`;

const protectBoot = `#!/bin/bash
grep -q '^#LIMA-START' /etc/environment || printf '#LIMA-START\\n#LIMA-END\\n' >> /etc/environment
command -v iptables >/dev/null || exit 0
iptables -w 10 -N DOCKER-USER 2>/dev/null || true
bash -s <<'NOD'
${protectNetworks}NOD
`;

export function guestConfiguration({
  assets,
  imageDigest,
  port,
  memory,
  cpus,
  arch = process.arch === 'x64' ? 'x86_64' : 'aarch64',
  platform = process.platform,
}) {
  return {
    minimumLimaVersion: '2.2.0',
    vmType: platform === 'linux' ? 'qemu' : 'vz',
    arch,
    images: [{ location: `${assets}/guest.img`, arch, digest: `sha256:${imageDigest}` }],
    cpus,
    memory: typeof memory === 'string' ? memory : `${memory}GiB`,
    mountType: platform === 'linux' ? '9p' : 'virtiofs',
    mounts: [{ location: assets, mountPoint: '/opt/nod-assets', writable: false }],
    user: { name: 'nod', uid: 1000, home: '/home/nod', shell: '/bin/bash' },
    ssh: { overVsock: false, loadDotSSHPubKeys: false, forwardAgent: false, forwardX11: false },
    containerd: { system: false, user: false },
    hostResolver: { enabled: true, ipv6: false },
    portForwards: [
      { guestSocket: '/var/run/docker.sock', hostSocket: '{{.Dir}}/sock/docker.sock' },
      { guestIP: '127.0.0.1', guestPort: 54329, hostIP: '127.0.0.1', hostPort: port, static: true },
      { guestPortRange: [1, 65535], ignore: true },
    ],
    provision: [
      { mode: 'boot', script: protectBoot },
      {
        mode: 'dependency',
        skipDefaultDependencyResolution: true,
        script: `${protectGuest}
export DEBIAN_FRONTEND=noninteractive
if ! command -v iptables >/dev/null; then
  apt-get install -y --no-install-recommends /opt/nod-assets/guest-packages/*.deb || {
    apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 update
    apt-get -o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 install -y --no-install-recommends iptables
  }
fi
`,
      },
      {
        mode: 'system',
        script: `#!/bin/bash
set -euo pipefail
tar -xzf /opt/nod-assets/docker-guest.tar.gz --strip-components=1 -C /usr/local/bin
mkdir -p /etc/docker
cat > /etc/docker/daemon.json <<'JSON'
{"storage-driver":"overlay2","userland-proxy":false,"iptables":true,"ip6tables":false,"ipv6":false,"log-driver":"local","log-opts":{"max-size":"10m","max-file":"2"}}
JSON
rm -f /etc/systemd/system/nod-docker.service
cat > /etc/systemd/system/nod-docker.service <<'UNIT'
[Unit]
Description=nod private container runtime
After=network-online.target
Wants=network-online.target
[Service]
Type=notify
ExecStart=/usr/local/bin/dockerd --host=unix:///var/run/docker.sock
ExecStartPost=/bin/chown nod /var/run/docker.sock
Restart=on-failure
TimeoutStartSec=120
LimitNOFILE=1048576
Delegate=yes
KillMode=process
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl reset-failed nod-docker.service 2>/dev/null || true
systemctl enable --now nod-docker.service
`,
      },
    ],
  };
}

export const guestSwap = `#!/bin/bash
set -euo pipefail
if grep -q '^/dev/zram0 ' /proc/swaps; then exit 0; fi
if ! modinfo zram >/dev/null 2>&1; then echo zram-missing; exit 0; fi
sysctl -qw vm.swappiness=100
modprobe zram
if [ "$(cat /sys/block/zram0/disksize)" = 0 ]; then
  echo zstd > /sys/block/zram0/comp_algorithm
  echo 2560M > /sys/block/zram0/disksize
fi
mkswap /dev/zram0 >/dev/null
swapon --priority 100 /dev/zram0
`;

export const checkNetworks = `#!/bin/bash
set -euo pipefail
for interface in nod-workspace nod-browser; do
  iptables -w 10 -C DOCKER-USER -i "$interface" -j NOD-WORKLOADS
  iptables -w 10 -C INPUT -i "$interface" -j DROP
done
iptables -w 10 -C NOD-WORKLOADS -d 10.0.0.0/8 -j REJECT
`;

const rebuildEngine = `
root=/var/lib/docker
engine() {
  if [ -f /etc/systemd/system/nod-docker.service ]; then
    systemctl reset-failed nod-docker || true
    systemctl start nod-docker || { journalctl -u nod-docker --no-pager -n 20 >&2 || true; return 1; }
  else
    python3 /usr/local/lib/nod/windows-guest.py start </dev/null
  fi
}
halt() {
  systemctl stop nod-docker </dev/null >/dev/null 2>&1 || true
  pkill -TERM -x dockerd || true
  for attempt in $(seq 1 60); do pgrep -x dockerd >/dev/null || break; sleep 0.5; done
  for name in dockerd containerd containerd-shim; do pkill -KILL -x "$name" || true; done
  for file in $(grep -lE 'docker[-/][0-9a-f]{64}' /proc/[0-9]*/cgroup 2>/dev/null || true); do
    pid=\${file#/proc/}
    kill -KILL "\${pid%/cgroup}" 2>/dev/null || true
  done
  awk -v root="$root/" 'index($2, root) == 1 { print $2 }' /proc/mounts | sort -r | while read -r path; do umount -l "$path" || true; done
}
rebuild() {
  touch "$root"
  halt
  old=$(mktemp -d "$root.damaged-XXXXXX") || old=
  for entry in "$root"/* "$root"/.[!.]*; do
    if [ "$entry" = "$root/volumes" ] || { [ ! -e "$entry" ] && [ ! -L "$entry" ]; }; then continue; fi
    { [ -n "$old" ] && mv "$entry" "$old/"; } || rm -rf --one-file-system "$entry"
  done
  rm -rf --one-file-system "$root".damaged-* || true
  if ! engine; then
    halt
    [ ! -e "$root/volumes/metadata.db" ] || mv "$root/volumes/metadata.db" "$root/volumes/metadata.db.damaged"
    engine || exit 65
  fi
}
`;

export const rebuildStore = `#!/bin/bash
set -euo pipefail
${rebuildEngine}
rebuild
`;

export const startEngine = `#!/bin/bash
set -euo pipefail
${rebuildEngine}
for attempt in $(seq 1 300); do [ ! -e /run/lima-boot-done ] || break; sleep 1; done
engine || exit 65
`;

const oldVolumes = '/mnt/nod-rescue/var/lib/docker/volumes';

export const openRescueDisk = `#!/bin/bash
set -eo pipefail
umount /mnt/lima-rescue 2>/dev/null || true
part=$(lsblk -lnbo NAME,SIZE,TYPE /dev/vdb | awk '$3 == "part"' | sort -k2 -n | tail -n 1 | cut -d ' ' -f 1)
e2fsck -fy "/dev/$part" >&2 || true
mkdir -p /mnt/nod-rescue
mount -o ro "/dev/$part" /mnt/nod-rescue
du -sm ${oldVolumes} | cut -f 1
`;

export const copyRescueVolumes = `#!/bin/bash
set -eo pipefail
errors=$(mktemp)
copied=
for old in ${oldVolumes}/nod-*/_data; do
  [ -d "$old" ] || continue
  name=$(basename "$(dirname "$old")")
  /usr/local/bin/docker volume create "$name" >/dev/null
  new=$(/usr/local/bin/docker volume inspect --format '{{.Mountpoint}}' "$name")
  cp -a "$old/." "$new/" 2>>"$errors" || true
  copied=1
done
[ "$copied" ] || { echo 'The old disk has none of the volumes.' >&2; exit 1; }
sync
if sed 's/.*: //' "$errors" | grep -vx 'Input/output error\\|Structure needs cleaning\\|Bad message' | sort | uniq -c >&2; then exit 1; fi
{ cat "$errors"; find /mnt/nod-rescue/lost+found -type f 2>/dev/null || true; } | wc -l
umount /mnt/nod-rescue
`;
