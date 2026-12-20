#!/usr/bin/env python3
"""Server unduhan bertanda tangan untuk Sorbit.

Agen menyalin berkas ke ~/.sorbit/unduh/ lalu membagikan tautan
https://sorbit-bos.tailddeeae.ts.net/unduh/<token>/<nama>.
Tautan hanya berlaku sampai waktu kedaluwarsa dan hanya di dalam tailnet.
Berkas lama (> 7 hari) dibersihkan otomatis secara berkala.
"""
import base64
import hashlib
import hmac
import http.server
import mimetypes
import os
import re
import socketserver
import time
import urllib.parse

DIR = os.path.expanduser('~/.sorbit/unduh')
SECRET_PATH = os.path.expanduser('~/.sorbit/unduh-secret')
BIND = ('127.0.0.1', 8795)
MAX_UMUR_DETIK = 7 * 86400
_terakhir_bersih = 0.0


def bersihkan_lama() -> None:
    global _terakhir_bersih
    sekarang = time.time()
    if sekarang - _terakhir_bersih < 3600:
        return
    _terakhir_bersih = sekarang
    batas = sekarang - MAX_UMUR_DETIK
    try:
        for entri in os.scandir(DIR):
            if not entri.is_file():
                continue
            try:
                if entri.stat().st_mtime < batas:
                    os.unlink(entri.path)
            except OSError:
                continue
    except OSError:
        return


def secret() -> bytes:
    if not os.path.exists(SECRET_PATH):
        with open(SECRET_PATH, 'wb') as handle:
            handle.write(os.urandom(32))
        os.chmod(SECRET_PATH, 0o600)
    with open(SECRET_PATH, 'rb') as handle:
        return handle.read()


def sign(nama: str, exp: int) -> str:
    mac = hmac.new(secret(), ('%s\n%d' % (nama, exp)).encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip('=')[:24]


def header_disposition(nama: str) -> str:
    ascii_aman = re.sub(r'[^A-Za-z0-9._ -]+', '_', nama).strip() or 'berkas'
    utf8_enc = urllib.parse.quote(nama, safe='')
    return 'attachment; filename="%s"; filename*=UTF-8\'\'%s' % (ascii_aman, utf8_enc)


class Handler(http.server.BaseHTTPRequestHandler):
    server_version = 'unduh/1.1'

    def log_message(self, fmt, *args):  # senyap; jejak ada di journal bila perlu
        return

    def do_GET(self):
        bersihkan_lama()
        jalur = urllib.parse.urlparse(self.path).path
        if jalur.startswith('/unduh/'):
            jalur = jalur[len('/unduh'):]
        bagian = [urllib.parse.unquote(x) for x in jalur.strip('/').split('/')]
        if len(bagian) != 2:
            self.send_error(404, 'Tautan tidak dikenal')
            return
        token, nama = bagian
        try:
            exp_str, sig = token.split('.', 1)
            exp = int(exp_str)
        except ValueError:
            self.send_error(403, 'Token tidak sah')
            return
        if exp < int(time.time()):
            self.send_error(410, 'Tautan kedaluwarsa')
            return
        if not hmac.compare_digest(sig, sign(nama, exp)):
            self.send_error(403, 'Token tidak sah')
            return
        nama_aman = os.path.basename(nama)
        path = os.path.join(DIR, nama_aman)
        if not os.path.isfile(path):
            self.send_error(404, 'Berkas tidak ada')
            return
        ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
        ukuran = os.path.getsize(path)
        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(ukuran))
        self.send_header('Content-Disposition', header_disposition(nama_aman))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        with open(path, 'rb') as berkas:
            while True:
                potong = berkas.read(65536)
                if not potong:
                    break
                self.wfile.write(potong)


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == '__main__':
    os.makedirs(DIR, exist_ok=True)
    bersihkan_lama()
    Server(BIND, Handler).serve_forever()
