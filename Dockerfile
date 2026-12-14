FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive

# Light desktop: TigerVNC (X + VNC in one process), Openbox, tint2 panel, xterm, tmux, noVNC.
# Want a browser? Add `firefox-esr` to the list (needs ~1 GB+ RAM, i.e. a paid Render plan).
# Want a fuller desktop? Replace openbox/tint2 with `xfce4` (also needs ~1.5-2 GB).
RUN apt-get update && apt-get install -y --no-install-recommends \
      nodejs npm build-essential python3 make g++ \
      tigervnc-standalone-server novnc \
      openbox tint2 feh xterm lxterminal pcmanfm mousepad tmux \
      python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 netsurf-gtk \
      papirus-icon-theme adwaita-icon-theme librsvg2-common fonts-noto-core \
      fonts-dejavu-core xfonts-base xfonts-75dpi xfonts-100dpi x11-xserver-utils x11-utils xauth dbus-x11 xdg-utils \
      ca-certificates curl wget git nano vim-tiny procps \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -s /bin/bash user
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js wallpaper.png browser.py ./
RUN chown -R user:user /app

USER user
ENV HOME=/home/user
EXPOSE 10000
CMD ["sh", "-c", "dbus-launch --exit-with-session node server.js || node server.js"]
