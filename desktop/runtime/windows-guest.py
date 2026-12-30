import hashlib
import json
import os
import re
import subprocess
import sys
import time

docker = '/usr/local/bin/docker'
os.environ.pop('XDG_RUNTIME_DIR', None)

if sys.argv[1] == 'docker':
    args = sys.argv[2:]
    if args and args[0] == 'exec' and '--workdir' in args:
        index = args.index('--workdir')
        directory = args[index + 1]
        container = args[index + 2]
        if re.fullmatch(r'/workspace/[a-zA-Z0-9_-]{1,100}', directory) and re.fullmatch(r'nod-workspace-[a-f0-9]{12}', container):
            subprocess.run([docker, 'exec', '--user', 'node', '--workdir', '/workspace', container, 'mkdir', '-p', '--', directory], check=True, stdout=subprocess.DEVNULL)
    os.execv(docker, [docker, *args])

def ready():
    try:
        return subprocess.run([docker, 'info'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20).returncode == 0
    except subprocess.TimeoutExpired:
        return False

def running():
    return subprocess.run(['pgrep', '-x', 'dockerd'], stdout=subprocess.DEVNULL).returncode == 0

if sys.argv[1] == 'start':
    os.makedirs('/etc/docker', exist_ok=True)
    with open('/etc/docker/daemon.json', 'w') as file:
        json.dump({
            'bridge': 'none',
            'dns': ['1.1.1.1', '8.8.8.8'],
            'storage-driver': 'overlay2',
            'userland-proxy': True,
            'iptables': True,
            'ip6tables': False,
            'ipv6': False,
            'log-driver': 'local',
            'log-opts': {'max-size': '10m', 'max-file': '2'},
        }, file)
    daemon = None
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        if ready():
            sys.exit(0)
        if daemon is None and not running():
            with open('/var/log/nod-docker.log', 'ab') as log:
                daemon = subprocess.Popen(['/usr/local/bin/dockerd', '--config-file=/etc/docker/daemon.json', '--host=unix:///var/run/docker.sock'], stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
        elif daemon and daemon.poll() is not None and not running():
            break
        time.sleep(0.5)
    with open('/var/log/nod-docker.log', 'rb') as log:
        log.seek(max(0, log.seek(0, os.SEEK_END) - 4096))
        lines = [line for line in log.read().decode(errors='replace').split('\n') if line.strip()]
    sys.exit('Docker did not start: ' + (lines[-1][-200:] if lines else 'no log'))

if sys.argv[1] != 'image':
    sys.exit(64)
image = json.load(sys.stdin)
name = image['name']

def loaded():
    result = subprocess.run([docker, 'image', 'inspect', '--format', '{{.Id}}', image['id']], capture_output=True, text=True)
    return result.returncode == 0 and result.stdout.strip() == image['id']

if loaded():
    sys.exit(0)
path = '/opt/nod-assets/' + image['file']
try:
    with open(path, 'rb') as file:
        digest = hashlib.file_digest(file, 'sha256').hexdigest()
except FileNotFoundError:
    digest = None
if digest != image['sha256']:
    print(f'The packed {name} image is missing or damaged.', file=sys.stderr)
    sys.exit(65)
result = subprocess.run([docker, 'load', '--input', path], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
if result.returncode:
    sys.exit(f'Docker could not load the {name} image: {result.stderr.strip()[-200:]}')
if not loaded():
    sys.exit(f'The {name} image does not match the Nod computer manifest.')
