"""Build the local Android launcher and package its matching extension."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile


WORK = Path('android_uvis')
ROOT = WORK.parent
OLD = ROOT / 'scratch/uvis_launch_1758'
OUT = ROOT / 'output/cheonan-local'
TOOLS = OLD / 'toolchain'


def run(*args, env=None):
    subprocess.run([str(arg) for arg in args], check=True, env=env)


def build_android():
    java = next(TOOLS.glob('jdk-*/bin/java.exe'))
    android = TOOLS / 'android-34-ext12/android.jar'
    sdk = TOOLS / 'android-14'
    source = WORK
    keystore = OLD / 'launcher-key.p12'
    password = OLD / 'launcher-key.password'
    if not keystore.is_file() or not password.is_file():
        raise RuntimeError("Existing release signing credentials required")
    env = {**os.environ, 'SHUTTLE_LAUNCH_KEY_PASSWORD': password.read_text(encoding='utf-8')}
    with TemporaryDirectory(prefix='android-build-', dir=WORK) as tmp:
        build = Path(tmp)
        code = build / 'code'
        code.mkdir()
        unsigned = build / 'unsigned.apk'
        aligned = build / 'aligned.apk'
        run(java.with_name('javac.exe'), '--release', '8', '-encoding', 'UTF-8', '-classpath', android,
            '-d', code, *source.glob('*.java'))
        run(java, '-cp', sdk / 'lib/d8.jar', 'com.android.tools.r8.D8', '--min-api', '23', '--lib', android,
            '--output', build, *code.rglob('*.class'))
        run(sdk / 'aapt2.exe','compile','--dir',source/'res','-o',build/'res.zip')
        run(sdk / 'aapt2.exe', 'link',build/'res.zip', '-I', android, '--manifest', source / 'AndroidManifest.xml', '-o', unsigned)
        with ZipFile(unsigned, 'a', compression=ZIP_DEFLATED) as apk:
            apk.write(build / 'classes.dex', 'classes.dex')
        run(sdk / 'zipalign.exe', '4', unsigned, aligned)
        target = OUT / 'uvis_bus_android_launcher.apk'
        run(java, '-jar', sdk / 'lib/apksigner.jar', 'sign', '--ks', keystore,
            '--ks-pass', 'env:SHUTTLE_LAUNCH_KEY_PASSWORD', '--out', target, aligned, env=env)
        report = subprocess.check_output([java, '-jar', sdk / 'lib/apksigner.jar', 'verify', '--print-certs', target])
        if b'b79f99a77534cf38702f5f4d56af4379200ab164b2775d7c134a076b96b57941' not in report:
            raise RuntimeError("Unexpected signing certificate")



if __name__ == '__main__':
    OUT.mkdir(exist_ok=True,parents=True)
    build_android()
