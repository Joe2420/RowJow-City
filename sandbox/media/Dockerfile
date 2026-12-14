# Rowjow City media renderer (Phase 7, Video and Media).
# FFmpeg (LGPL/GPL build from Debian) and DejaVu fonts. Runs with no network,
# no capabilities and a read-only root; only the job folder is writable.
FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp
WORKDIR /job
