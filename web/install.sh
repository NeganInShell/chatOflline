#!/usr/bin/env bash
# =====================================================
# 💬 Beacon Chat — Installer & Launcher
# =====================================================
set -e

cd "$(dirname "$0")"

echo "📦 Installing Beacon Chat dependencies..."
python3 -m pip install --upgrade pip >/dev/null 2>&1 || true
if ! python3 -m pip install -r requirements.txt; then
  echo "⚠️  First attempt failed, retrying with --break-system-packages ..."
  python3 -m pip install --break-system-packages -r requirements.txt
fi

echo "✅ Dependencies installed."
echo "🚀 Starting Beacon Chat server..."
echo "   Open in browser: http://localhost:8080"
echo ""
python3 server_ws.py
