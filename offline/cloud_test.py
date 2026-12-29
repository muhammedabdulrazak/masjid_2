"""Disposable HTTPS FastAPI fixture for the Kotlin TV provider. No external services."""
import io
import os
import secrets
import sys
import threading
import time
from pathlib import Path

import uvicorn
from fastapi.testclient import TestClient
from PIL import Image

root = Path(sys.argv[1])
port = int(sys.argv[2])
origin = f"https://127.0.0.1:{port}"
os.environ.update(
    DATABASE_URL="sqlite:///" + str(root / "service.db"),
    SECRET_KEY=secrets.token_hex(32),
    MEDIA_ROOT=str(root / "media"),
    PUBLIC_URL=origin, REDIS_URL="", S3_BUCKET="", SMTP_HOST=""
)
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from app.main import app
from app.database import Session, engine, Base
from app.models import User
from app.security import hasher

Base.metadata.create_all(engine)
password = secrets.token_urlsafe(24)
email = "tv-test@example.org"
with Session.begin() as db:
    db.add(User(email=email, role="SUPER_ADMIN", password=hasher.hash(password)))
admin = TestClient(app, base_url=origin, headers={"X-Masjid": "1"})

def ok(res):
    assert res.status_code == 200, (res.status_code, res.text[:240])
    return res.json()

token = ok(admin.post("/api/auth/login", json=dict(email=email, password=password)))["access"]
admin.headers["authorization"] = "Bearer " + token
site = ok(admin.post("/api/masjids", json=dict(name="TV Test", city="Sample",
          latitude=11.0315, longitude=75.951, weatherEnabled=False)))
prefix = "/api/m/" + site["id"]
config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="error", access_log=False,
                        timeout_graceful_shutdown=2, timeout_keep_alive=1,
                        ssl_keyfile=str(root/"key.pem"), ssl_certfile=str(root/"cert.pem"))
server = None
print("ready", flush=True)
try:
    for line in sys.stdin:
        op = line.strip()
        value = "ok"
        if op == "start":
            server = uvicorn.Server(config)
            thread = threading.Thread(target=server.run, daemon=True)
            thread.start()
            for _ in range(200):
                if server.started:
                    break
                time.sleep(.05)
            assert server.started
        elif op == "stop":
            server.should_exit = True
            thread.join(12)
            assert not thread.is_alive()
        elif op.startswith("pair "):
            device = ok(admin.post(prefix+"/devices", json=dict(name="TV", code=op.split()[1])))["id"]
            url = prefix+"/devices/"+device
            image = io.BytesIO()
            Image.new("RGB", (200, 160), "green").save(image, "JPEG")
            (root/"sample.jpg").write_bytes(image.getvalue())
            item = ok(admin.post(prefix+"/content", data={"title":"Sample","kind":"poster"},
                                 files={"file":("image.jpg",image.getvalue())}))
            ok(admin.post(prefix+"/schedules", json=dict(mode="now", content_id=item["id"],
                                                        targets=[device], duration=120)))
        elif op == "capture":
            value = ok(admin.post(url+"/commands", json={"action":"screenshot"}))["id"]
        elif op == "check":
            assert admin.get(url+"/screenshot").headers["content-type"] == "image/jpeg"
        elif op == "revoke":
            ok(admin.delete(url))
        else:
            raise ValueError("unexpected fixture action")
        print(value, flush=True)
finally:
    if server:
        server.should_exit = True
        thread.join(5)
    engine.dispose()
