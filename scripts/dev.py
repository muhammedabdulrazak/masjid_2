"""Launch an isolated development installation without Docker. Run using Python 3.13."""

import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
from urllib.request import urlopen
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
WEB = ROOT / "admin-web"
DATA = ROOT / ".local" / "development"
PORT = 55432
VENV = ROOT / ".venv"
PY = VENV / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def run(*args, cwd=ROOT):
    subprocess.run(args, cwd=cwd, check=True)


def free(port):
    with socket.socket() as sock:
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            raise SystemExit(
                f"Port {port} is already in use. Stop the conflicting process before running this launcher."
            )


def postgres():
    ctl = shutil.which("pg_ctl")
    if ctl:
        return Path(ctl).parent
    root = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "PostgreSQL"
    choices = sorted(root.glob("*/bin/pg_ctl.exe"), reverse=True)
    if choices:
        return choices[0].parent
    raise SystemExit("Install PostgreSQL 17 or put pg_ctl and initdb on PATH.")


def main(data=DATA):
    browser = "--browser-test" in sys.argv
    check = "--check" in sys.argv or browser
    for port in (8000, 8080, 4173, PORT):
        free(port)
    if not shutil.which("node") or not shutil.which("npm"):
        raise SystemExit("Install Node.js 24 and npm.")
    pg = postgres()
    data.mkdir(parents=True, exist_ok=True)
    if not PY.exists():
        run(sys.executable, "-m", "venv", VENV)
    deps = "requirements-dev.txt" if browser else "requirements.txt"
    run(PY, "-m", "pip", "install", "-q", "-r", deps, cwd=BACKEND)
    if not (WEB / "node_modules" / "vite").exists():
        run(shutil.which("npm"), "ci", cwd=WEB)
    cluster = data / "pg"
    config = data / "local.env"
    if not config.exists():
        if cluster.exists():
            raise SystemExit("Missing development database secrets. Restore local.env.")
        password = secrets.token_hex(32)
        config.write_text(
            f"DATABASE_URL=postgresql+psycopg://masjid:{password}@127.0.0.1:{PORT}/postgres\nSECRET_KEY={secrets.token_hex(48)}\n",
            encoding="ascii",
        )
        config.chmod(0o600)
    for line in config.read_text().splitlines():
        k, v = line.split("=", 1)
        os.environ[k] = v
    os.environ.update(
        PUBLIC_URL="http://127.0.0.1:8080",
        REDIS_URL="",
        SMTP_HOST="",
        S3_BUCKET="",
        MEDIA_ROOT=str(data / "media"),
    )
    if not cluster.exists():
        from urllib.parse import urlsplit

        passwd = data / "init.pw"
        try:
            passwd.write_text(
                urlsplit(os.environ["DATABASE_URL"]).password, encoding="ascii"
            )
            passwd.chmod(0o600)
            run(
                pg / "initdb",
                "-U",
                "masjid",
                "-D",
                cluster,
                "--auth=scram-sha-256",
                "--pwfile=" + str(passwd),
                "-E",
                "UTF8",
                "--locale=C",
            )
        finally:
            passwd.unlink(missing_ok=True)
    processes = []
    run(
        pg / "pg_ctl",
        "-D",
        cluster,
        "-l",
        data / "pg.log",
        "-o",
        f"-h 127.0.0.1 -p {PORT}",
        "-w",
        "start",
    )
    try:
        run(PY, "-m", "alembic", "upgrade", "head", cwd=BACKEND)
        if not check:
            run(PY, "-m", "app.bootstrap", "--if-empty", cwd=BACKEND)
        for cmd, cwd in [
            ([PY, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1"], BACKEND),
            (["node", "server.js"], ROOT),
            (["node", "node_modules/vite/bin/vite.js"], WEB),
        ]:
            processes.append(
                subprocess.Popen(cmd, cwd=cwd, env={**os.environ, "PORT": "4173"})
            )
        for path in (
            "8000/api/health",
            "8080/api/health",
            "8080/admin/",
            "8080/tv/?online",
        ):
            for attempt in range(30):
                try:
                    with urlopen("http://127.0.0.1:" + path, timeout=4) as response:
                        if response.status == 200:
                            break
                except OSError:
                    time.sleep(0.5)
            else:
                raise SystemExit("Could not open " + path)
        if check:
            if browser:
                run(PY, "-m", "tests.browser_flow", cwd=BACKEND)
            print("Local development check passed.")
            return
        print(
            "Admin http://127.0.0.1:8080/admin/   TV http://127.0.0.1:8080/tv/?online",
            flush=True,
        )
        print("Press Ctrl+C to stop the development services.", flush=True)
        while all(p.poll() is None for p in processes):
            time.sleep(1)
        raise SystemExit("A development service stopped.")
    except KeyboardInterrupt:
        pass
    finally:
        for p in processes:
            if p.poll() is None:
                p.terminate()
        for p in processes:
            p.wait()
        run(pg / "pg_ctl", "-D", cluster, "-m", "fast", "-w", "stop")


if __name__ == "__main__":
    if "--browser-test" in sys.argv:
        with TemporaryDirectory(prefix="masjid-browser-") as path:
            main(Path(path))
    else:
        main()
