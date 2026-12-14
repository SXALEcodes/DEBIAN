# Omni Linux Desktop (Debian + Openbox, via noVNC) on Render

1. Put these files in a new GitHub repo.
2. Render -> New -> Blueprint -> pick the repo. Copy the generated AUTH_TOKEN (Environment tab).
3. Desktop: open  https://NAME.onrender.com/?token=YOUR_TOKEN
4. OmniAgent terminal host: wss://NAME.onrender.com/terminal?token=YOUR_TOKEN
   (also paste it into Settings -> Terminal Server URL so Omni can run commands)
   Omni's commands run in a tmux session that the desktop's terminal window shares, so you can watch them live.

Free plan: 512 MB RAM, sleeps after ~15 min idle. Set SCREEN_SIZE=1024x600 to save a little memory.
Anyone with the token controls the machine - treat it like a password.
