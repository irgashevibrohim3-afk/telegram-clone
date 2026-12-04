# Единый образ для Render: FastAPI + статика фронтенда в одном контейнере
FROM python:3.11-slim

WORKDIR /app

# Зависимости — отдельным слоем (кэшируются, пока не меняется requirements.txt)
COPY backend/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r /app/requirements.txt

# Код приложения и фронтенд
COPY backend/ /app/backend/
COPY frontend/ /app/frontend/

WORKDIR /app/backend

RUN mkdir -p /app/media && chmod 777 /app/media && \
    chmod +x /app/backend/entrypoint.sh

# FRONTEND_DIR — FastAPI отдаёт фронт со статики (см. app/main.py)
ENV PORT=8000 \
    FRONTEND_DIR=/app/frontend \
    LOCAL_MEDIA_DIR=/app/media

EXPOSE 8000

ENTRYPOINT ["/app/backend/entrypoint.sh"]
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT}"]
