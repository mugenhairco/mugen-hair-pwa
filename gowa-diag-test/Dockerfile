# SKRIP DIAGNOSTIK SEMENTARA -- uji coba arsitektur GOWA + Node wrapper
# (dua proses satu container) sebelum diterapkan ke baileys-service/
# sungguhan. BUKAN bagian aplikasi Rivoir.
FROM ghcr.io/aldinokemal/go-whatsapp-web-multidevice:latest
USER root
RUN apk add --no-cache nodejs npm
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY index.js ./
COPY start.sh /start.sh
RUN chmod +x /start.sh
ENTRYPOINT ["/start.sh"]
