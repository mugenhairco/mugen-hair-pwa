# SKRIP DIAGNOSTIK SEMENTARA -- uji coba GOWA (go-whatsapp-web-multidevice),
# BUKAN bagian aplikasi Rivoir. Image resmi dari GitHub Container Registry.
FROM ghcr.io/aldinokemal/go-whatsapp-web-multidevice:latest
USER root
RUN apk add --no-cache curl
COPY wait-and-start.sh /wait-and-start.sh
RUN chmod +x /wait-and-start.sh
ENTRYPOINT ["/wait-and-start.sh"]
