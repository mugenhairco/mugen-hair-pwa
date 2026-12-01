#!/bin/sh
# SKRIP DIAGNOSTIK SEMENTARA -- uji coba go-whatsapp-web-multidevice (GOWA),
# BUKAN bagian aplikasi Rivoir. Tujuan: tambah device (tenant), ambil QR,
# dan log status login-nya.
echo "[DIAG] wrapper mulai, PID $$"
(
  echo "[DIAG] menunggu server GOWA siap (polling tiap 5 detik, maks 2 menit)..."
  i=0
  READY=0
  while [ $i -lt 24 ]; do
    i=$((i+1))
    sleep 5
    CODE=$(curl -s -o /dev/null -w "%{http_code}" -u "admin:${APP_BASIC_AUTH_PASS}" http://127.0.0.1:3000/health 2>&1)
    echo "[DIAG] percobaan ke-$i cek server, HTTP code: $CODE"
    if [ "$CODE" != "000" ]; then READY=1; break; fi
  done
  if [ "$READY" != "1" ]; then
    echo "[DIAG] MENYERAH -- server tidak pernah merespons"
    exit 0
  fi

  echo "[DIAG] server merespons, coba tambah device (tenant) baru..."
  TAMBAH=$(curl -s -u "admin:${APP_BASIC_AUTH_PASS}" \
    -X POST http://127.0.0.1:3000/devices \
    -H "Content-Type: application/json" \
    -d '{"name":"diag-test-tenant"}')
  echo "[DIAG] hasil tambah device: $TAMBAH"

  DEVICE_ID=$(echo "$TAMBAH" | sed -n 's/.*"id":"\([^"]*\)".*/\1/p')
  echo "[DIAG] device_id yang diambil: $DEVICE_ID"

  if [ -z "$DEVICE_ID" ]; then
    echo "[DIAG] MENYERAH -- tidak bisa ekstrak device_id dari respons"
    exit 0
  fi

  sleep 2
  echo "[DIAG] minta QR login untuk device $DEVICE_ID..."
  LOGIN=$(curl -s -w "\n[DIAG] HTTP_CODE:%{http_code}" -u "admin:${APP_BASIC_AUTH_PASS}" \
    "http://127.0.0.1:3000/devices/${DEVICE_ID}/login")
  echo "[DIAG] hasil login QR (panjang respons $(echo -n "$LOGIN" | wc -c) karakter): $(echo "$LOGIN" | head -c 500)"

  sleep 3
  echo "[DIAG] cek status device setelah minta QR..."
  STATUS=$(curl -s -u "admin:${APP_BASIC_AUTH_PASS}" "http://127.0.0.1:3000/devices/${DEVICE_ID}")
  echo "[DIAG] status device: $STATUS"
) &
echo "[DIAG] background job dilempar (pid $!)"
exec /entrypoint.sh rest
