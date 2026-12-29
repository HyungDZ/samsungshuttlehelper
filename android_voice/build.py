"""Build the standalone voice input APK with its own signing key. Never installs anything."""
import argparse
import os
from pathlib import Path
import secrets
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile

SOURCE = Path(__file__).resolve().parent


def run(*args, env=None):
    return subprocess.run([str(arg) for arg in args], check=True, env=env, capture_output=True,
                          text=True, encoding="utf-8", errors="replace").stdout


def signing_env(key_dir, keytool, create):
    """The key stays outside the repository. Losing it means later builds cannot update this app."""
    key, password = key_dir / "voice-key.p12", key_dir / "voice-key.password"
    if create:
        if key.exists() or password.exists():
            raise SystemExit(f"Signing key already exists: {key_dir}")
        key_dir.mkdir(parents=True, exist_ok=True)
        password.write_text(secrets.token_urlsafe(32), encoding="ascii")
    if not password.is_file():
        raise SystemExit("Signing key not found. Use --new-key once.")
    env = {**os.environ, "SHUTTLE_VOICE_KEY_PASSWORD": password.read_text(encoding="ascii")}
    if create:
        run(keytool, "-genkeypair", "-keystore", key, "-storetype", "PKCS12", "-alias", "voice",
            "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000", "-dname", "CN=Shuttle Voice Input",
            "-storepass:env", "SHUTTLE_VOICE_KEY_PASSWORD", env=env)
    return key, env


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--toolchain", type=Path, required=True)
    parser.add_argument("--key-dir", type=Path, required=True)
    parser.add_argument("--new-key", action="store_true")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    java = next(args.toolchain.glob("jdk-*/bin/java.exe"))
    sdk = args.toolchain / "android-14"
    key, env = signing_env(args.key_dir, java.with_name("keytool.exe"), args.new_key)
    with TemporaryDirectory(prefix="voice-build-") as tmp:
        build = Path(tmp)
        # aapt2 cannot open android.jar through a non-ASCII path.
        android = Path(shutil.copy(args.toolchain / "android-34-ext12/android.jar", build))
        manifest = Path(shutil.copy(SOURCE / "AndroidManifest.xml", build))
        code, unsigned, aligned, signed = (build / name for name in ("code", "unsigned.apk", "aligned.apk", "signed.apk"))
        code.mkdir()
        run(java.with_name("javac.exe"), "--release", "8", "-encoding", "UTF-8", "-classpath", android,
            "-d", code, *SOURCE.glob("*.java"))
        run(java, "-cp", sdk / "lib/d8.jar", "com.android.tools.r8.D8", "--min-api", "23", "--lib", android,
            "--output", build, *code.rglob("*.class"))
        run(sdk / "aapt2.exe", "link", "-I", android, "--manifest", manifest, "-o", unsigned)
        with ZipFile(unsigned, "a", compression=ZIP_DEFLATED) as apk:
            apk.write(build / "classes.dex", "classes.dex")
        run(sdk / "zipalign.exe", "4", unsigned, aligned)
        run(java, "-jar", sdk / "lib/apksigner.jar", "sign", "--ks", key,
            "--ks-pass", "env:SHUTTLE_VOICE_KEY_PASSWORD", "--out", signed, aligned, env=env)
        print(run(java, "-jar", sdk / "lib/apksigner.jar", "verify", "--verbose", "--print-certs", signed))
        print(run(sdk / "aapt2.exe", "dump", "badging", signed))
        args.out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(signed, args.out)


if __name__ == "__main__":
    main()
