#!/bin/sh
# SKRIP DIAGNOSTIK SEMENTARA -- lihat Dockerfile di folder ini.
set -e
export APP_HOST=127.0.0.1
export APP_PORT=3001
export WHATSAPP_WEBHOOK="http://127.0.0.1:${PORT:-3000}/webhook/gowa"
export WHATSAPP_WEBHOOK_SECRET="${DIAG_WEBHOOK_SECRET:-diag-secret-sementara}"
export WHATSAPP_WEBHOOK_EVENTS="message,device.logged_out"
export WHATSAPP_ACCOUNT_VALIDATION=false
export APP_BASIC_AUTH="internal:${DIAG_WEBHOOK_SECRET:-diag-secret-sementara}"
/app/whatsapp rest &
exec node index.js
