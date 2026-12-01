# SKRIP DIAGNOSTIK SEMENTARA -- uji coba GOWA (go-whatsapp-web-multidevice),
# BUKAN bagian aplikasi Rivoir. Image resmi dari GitHub Container Registry.
FROM ghcr.io/aldinokemal/go-whatsapp-web-multidevice:latest
COPY wait-and-start.sh /wait-and-start.sh
USER root
RUN chmod +x /wait-and-start.sh
ENTRYPOINT ["/wait-and-start.sh"]
