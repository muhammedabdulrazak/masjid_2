FROM python:3.13-slim
WORKDIR /srv
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home --uid 10001 api && mkdir media && chown api media
COPY alembic.ini .
COPY alembic ./alembic
COPY app ./app
USER api
CMD ["uvicorn","app.main:app","--host","0.0.0.0","--port","8000","--forwarded-allow-ips=*","--ws-max-size","4096"]
