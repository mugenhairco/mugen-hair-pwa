# FITUR Live Chat via WhatsApp Web sendiri -- engine GOWA
# (go-whatsapp-web-multidevice, resmi dari project whatsmeow), lihat
# docstring index.js untuk arsitektur lengkap (dua proses dalam satu
# container: binary GOWA di 127.0.0.1:3001 TIDAK PERNAH diekspos keluar,
# Node.js index.js yang Render expose lewat $PORT).
#
# Pola USER root + apk add + ENTRYPOINT PENUH (bukan CMD saja) sudah
# diverifikasi lewat trial-error di branch diagnostik claude/diag-gowa-test:
# override CMD saja gagal karena base image punya ENTRYPOINT sendiri yang
# menafsirkan argumen sebagai subcommand CLI, bukan path script untuk
# di-exec.
FROM ghcr.io/aldinokemal/go-whatsapp-web-multidevice:latest
USER root
RUN apk add --no-cache nodejs npm
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev
COPY index.js backend-client.js ack.js penahan.js ./
COPY start.sh /start.sh
RUN chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
