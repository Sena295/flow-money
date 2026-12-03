"""Transcrição de voz do Flux com faster-whisper (mesmo motor do Sena Planner).

Serviço interno (só na rede do Docker): POST /transcribe com o áudio cru no corpo (webm, ogg, mp4/m4a, wav...)
responde {"ok": true, "texto": "...", "duracao": 3.2, "segundos": 1.1}. GET /health diz se o modelo carregou.
"""
import json
import os
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODELO = os.environ.get("WHISPER_MODELO", "base")
PASTA = os.environ.get("WHISPER_PASTA", "/models")
THREADS = int(os.environ.get("WHISPER_THREADS", "0")) or max(1, (os.cpu_count() or 4) // 2)
LIMITE = 12 * 1024 * 1024
# frases que o Whisper costuma inventar em trechos de silêncio
INVENTADAS = ("legenda", "inscreva-se", "obrigado por assistir", "amara.org", "transcrição e legendas")
PROMPT = ("Pergunta ou comando sobre finanças pessoais em português do Brasil: gastos, entradas, saldo, VR, Nubank, Revolut, "
          "fatura, investimento, dólar, Selic, Pix, transferência.")

modelo = None
erro_modelo = ""
trava = threading.Lock()


def carregar():
    global modelo, erro_modelo
    try:
        from faster_whisper import WhisperModel
        modelo = WhisperModel(MODELO, device="cpu", compute_type="int8", cpu_threads=THREADS, download_root=PASTA)
    except Exception as e:  # o backend avisa que a voz está indisponível
        erro_modelo = str(e)[:300]


def transcrever(caminho):
    inicio = time.time()
    with trava:  # um áudio por vez: o modelo usa os núcleos todos
        segmentos, info = modelo.transcribe(
            caminho, language="pt", beam_size=1, vad_filter=True, condition_on_previous_text=False,
            initial_prompt=PROMPT, temperature=[0.0, 0.3])
        texto = " ".join(s.text.strip() for s in segmentos
                         if s.text.strip() and s.no_speech_prob < 0.7 and not any(x in s.text.lower() for x in INVENTADAS))
    return {"ok": True, "texto": texto.strip(), "duracao": round(info.duration, 1), "segundos": round(time.time() - inicio, 1)}


class Handler(BaseHTTPRequestHandler):
    def _json(self, status, corpo):
        dados = json.dumps(corpo, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(dados)))
        self.end_headers()
        self.wfile.write(dados)

    def do_GET(self):
        if self.path == "/health":
            self._json(200 if modelo else 503, {"pronto": bool(modelo), "modelo": MODELO, "erro": erro_modelo})
        else:
            self._json(404, {"ok": False})

    def do_POST(self):
        if self.path != "/transcribe":
            return self._json(404, {"ok": False})
        if not modelo:
            return self._json(503, {"ok": False, "erro": erro_modelo or "modelo ainda carregando"})
        tamanho = int(self.headers.get("Content-Length") or 0)
        if tamanho <= 0 or tamanho > LIMITE:
            return self._json(413, {"ok": False, "erro": "áudio vazio ou grande demais"})
        dados = self.rfile.read(tamanho)
        with tempfile.NamedTemporaryFile(delete=False, suffix=".audio") as f:
            f.write(dados)
            caminho = f.name
        try:
            self._json(200, transcrever(caminho))
        except Exception as e:
            self._json(500, {"ok": False, "erro": str(e)[:300]})
        finally:
            try:
                os.remove(caminho)
            except OSError:
                pass

    def log_message(self, *args):
        pass  # sem log do conteúdo


if __name__ == "__main__":
    threading.Thread(target=carregar, daemon=True).start()
    ThreadingHTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
