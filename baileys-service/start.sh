#!/bin/sh
# Jalankan binary GOWA di loopback (TIDAK PERNAH diekspos keluar container
# -- aman tanpa APP_BASIC_AUTH, lihat docstring index.js), lalu jalankan
# Node.js index.js sebagai proses utama ($PORT, inilah yang Render expose).
set -e
export APP_HOST=127.0.0.1
export APP_PORT=3001
export WHATSAPP_WEBHOOK="http://127.0.0.1:${PORT:-3000}/webhook/gowa"
export WHATSAPP_WEBHOOK_SECRET="${BAILEYS_INTERNAL_SECRET}"
export WHATSAPP_WEBHOOK_EVENTS="message,message.ack,device.logged_out"
# BUGFIX (dibuktikan lewat uji coba nyata branch diagnostik claude/diag-
# gowa-test): GOWA PANIC kalau skema connection string "postgresql://"
# (yang justru nilai DEFAULT dikasih Neon/provider Postgres lain) --
# parsernya CUMA terima "postgres://" secara harfiah ("unknown database
# type ... Currently only sqlite3(file:) and postgres are supported").
# Normalisasi otomatis di sini supaya Owner tidak perlu edit manual
# connection string yang disalin apa adanya dari Neon.
export DB_URI="$(echo "${WA_STORE_BASE_URL}" | sed 's|^postgresql://|postgres://|')"
# BUGFIX (dibuktikan lewat uji coba nyata branch diagnostik claude/diag-
# gowa-test): dokumentasi resmi GOWA bilang "loopback stays open for local
# dev" seakan APP_BASIC_AUTH opsional kalau bind-nya 127.0.0.1 -- TERNYATA
# TIDAK, request tanpa Basic Auth tetap ditolak 401 walau APP_HOST
# loopback. Isi kredensial internal (TIDAK PERNAH keluar container, lihat
# index.js) supaya index.js bisa bicara ke GOWA sama sekali.
export APP_BASIC_AUTH="internal:${BAILEYS_INTERNAL_SECRET}"
/app/whatsapp rest &
exec node index.js
