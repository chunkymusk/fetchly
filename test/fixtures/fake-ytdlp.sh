#!/bin/bash
# Stand-in for yt-dlp: records each call, prints the error chosen by FAKE_ERR, exits 1.
echo "call: $*" >> "$COUNT_FILE"
case "$1" in --version) echo "2026.12.06"; exit 0;; esac
echo "ERROR: [youtube] abc123: ${FAKE_ERR}" >&2
exit 1
