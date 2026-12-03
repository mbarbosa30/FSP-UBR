#!/bin/sh
# Rebuild the downloadable gym bundle served at /get/fsp-gym.tar.gz (run after changing gym/ or runner/)
cd "$(dirname "$0")/.." && tar --exclude='__pycache__' --exclude='runs' -czf web/get/fsp-gym.tar.gz gym runner/hj.py runner/hj_agent.py runner/jobs.example.json
