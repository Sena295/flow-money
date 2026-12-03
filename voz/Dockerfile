FROM python:3.12-slim
RUN pip install --no-cache-dir faster-whisper requests "av==15.1.0"
WORKDIR /app
COPY server.py .
ENV WHISPER_MODELO=base WHISPER_PASTA=/models PYTHONUNBUFFERED=1
EXPOSE 9000
CMD ["python", "server.py"]
