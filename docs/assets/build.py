"""Draws the readme artwork. Run: /tmp/venv/bin/python docs/assets/build.py"""

import os

from art import (
    BRAND, CANVAS, INK, INK_SOFT, LINE, LINE_STRONG, LIVE, LIVE_SOFT, MUTED,
    STOP, STOP_SOFT, S, SURFACE, SURFACE2, WAIT, WAIT_SOFT,
    arc, canvas, chip, dot, finish, font, line, logo, pill, ring, rrect,
    save_gif, save_png, text, text_width,
)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = lambda name: os.path.join(HERE, name)


# ── The hero banner ───────────────────────────────────────────────────────
def hero():
    """A still product card. Only two things move: the retry dot and the log line."""
    W, H = 1180, 316
    f_title = font(30, "SemiBold")
    f_sub = font(15)
    f_fact = font(12.5, "Medium")
    f_chip = font(11.5, "Medium")
    f_bold = font(13.5, "SemiBold")
    f_mono = font(11.5, mono=True)
    f_pill = font(11.5, "Medium")

    frames = []
    for step in range(12):
        image, d = canvas(W, H)
        d.rectangle([0, 0, W * S, H * S], fill=CANVAS)
        for i in range(0, W, 30):
            line(d, [(i + 0.5, 0), (i + 0.5, H)], (244, 245, 248), width=1)
        for j in range(0, H, 30):
            line(d, [(0, j + 0.5), (W, j + 0.5)], (244, 245, 248), width=1)

        logo(d, 46, 46, 46)
        text(d, (106, 54), "AFK Studio", f_title, INK)
        text(d, (106, 96), "Keep your Minecraft server awake.", f_sub, MUTED)

        y = 136
        for label in ("Runs on your PC for free", "Or 24/7 in the cloud", "Java and Bedrock"):
            dot(d, (50, y + 7), 3, LIVE)
            text(d, (62, y), label, f_fact, INK_SOFT)
            y += 28
        chip(d, 46, 232, "TypeScript", f_chip)
        chip(d, 46 + 76, 232, "Node 20+", f_chip)
        chip(d, 46 + 76 + 80, 232, "SQLite first", f_chip)

        # Product card on the right, same shape as the dashboard.
        cx, cy, cw = 498, 42, 638
        rrect(d, (cx, cy, cx + cw, cy + 214), 14, fill=SURFACE, outline=LINE, width=1)
        d.rectangle([(cx + 1) * S, (cy + 44) * S, (cx + cw - 1) * S, (cy + 44) * S], fill=LINE)
        dot(d, (cx + 20, cy + 22), 3, LIVE)
        text(d, (cx + 32, cy + 14), "My bots", f_bold, INK)
        text(d, (cx + cw - 18, cy + 16), "3 bots", f_mono, MUTED, anchor="ra")

        rows = [
            ("Aternos keeper", "play.example.net", "In game", LIVE, LIVE_SOFT),
            ("Night watch", "mc.friends.net", "Reconnecting", WAIT, WAIT_SOFT),
            ("Spawn camper", "10.0.0.4:25566", "Offline", MUTED, SURFACE2),
        ]
        ry = cy + 58
        for index, (name, addr, status, tone, tint) in enumerate(rows):
            rrect(d, (cx + 14, ry, cx + cw - 14, ry + 44), 9, fill=SURFACE, outline=LINE, width=1)
            rrect(d, (cx + 24, ry + 11, cx + 46, ry + 33), 6, fill=SURFACE2, outline=LINE, width=1)
            text(d, (cx + 30, ry + 15), name[:2].upper(), font(10, "SemiBold"), INK_SOFT)
            text(d, (cx + 56, ry + 9), name, f_bold, INK)
            text(d, (cx + 56, ry + 26), addr, f_mono, MUTED)
            slot = 14 if index == 1 else 0
            pill_w = text_width(status, f_pill) + 18 + slot
            pill_x = cx + cw - 14 - 9 - pill_w
            pill(d, pill_x, ry + 11, status, f_pill, tone, tint, border=LINE, slot=slot)
            if index == 1:
                # The retry dot pulses; the row itself never moves.
                alpha = (step % 8) / 8
                dot(d, (pill_x + 12, ry + 22), 2.6, WAIT)
            ry += 50

        # The log keeps the raw line so the sentence above can stay human.
        rrect(d, (cx, cy + 222, cx + cw, cy + 252), 8, fill=SURFACE, outline=LINE, width=1)
        text(d, (cx + 14, cy + 232), "log", f_mono, MUTED)
        dots = "." * (step % 4)
        text(d, (cx + 48, cy + 232), f"GETINFO timeout, retrying in 10s{dots}", f_mono, INK_SOFT)

        frames.append(image)

    save_gif(frames, OUT("hero.gif"), duration=150, colors=96)
    save_png(finish(frames[0], W, H), OUT("hero.png"))


# ── What happens when you press Join ──────────────────────────────────────
def flow():
    """Four states in order, with the sentence the app actually shows."""
    W, H = 1180, 240
    f_step = font(12, "Medium")
    f_body = font(12.5)
    f_mono = font(11, mono=True)
    f_pill = font(11.5, "Medium")

    steps = [
        ("Press Join", "Joining", "Waking up and joining the server", WAIT, WAIT_SOFT, "connecting"),
        ("In game", "In game", "Online and holding the AFK spot", LIVE, LIVE_SOFT, "online"),
        ("Dropped", "Reconnecting", "The server closed the session, retrying", WAIT, WAIT_SOFT, "reconnecting"),
        ("Back", "In game", "Rejoined after the first retry, still holding the spot", LIVE, LIVE_SOFT, "online"),
    ]

    frames = []
    for i, (caption, label, hint, tone, tint, key) in enumerate(steps):
        for tick in range(6):
            image, d = canvas(W, H)
            d.rectangle([0, 0, W * S, H * S], fill=CANVAS)

            line(d, [(60, 52), (W - 60, 52)], LINE, width=2)
            if i > 0:
                line(d, [(60, 52), (60 + i * ((W - 120) / 3), 52)], LIVE, width=2)

            for index, (name, *_rest) in enumerate(steps):
                x = 60 + index * ((W - 120) / 3)
                done = index < i
                active = index == i
                if done:
                    dot(d, (x, 52), 6, LIVE)
                elif active and (tick % 2 == 0 or key == "online" or i == 0):
                    dot(d, (x, 52), 6, LIVE if key == "online" else tone)
                elif active:
                    dot(d, (x, 52), 6, CANVAS)
                    ring(d, (x, 52), 6, tone, width=2)
                else:
                    dot(d, (x, 52), 6, CANVAS)
                    ring(d, (x, 52), 6, LINE_STRONG, width=2)
                text(d, (x, 70), name, f_step, INK if active else MUTED, anchor="ma")

            # One card, following the active step.
            cx = 60 + i * ((W - 120) / 3)
            box_w = 330
            left = min(max(cx - box_w / 2, 20), W - 20 - box_w)
            rrect(d, (left, 100, left + box_w, 194), 12, fill=SURFACE, outline=LINE, width=1)
            pill(d, left + 16, 116, label, f_pill, tone, tint, border=LINE)
            text(d, (left + 16, 150), hint, f_body, INK_SOFT)
            text(d, (left + 16, 172), f"status: {key}", f_mono, MUTED)

            text(d, (W / 2, 216), "Press Join once. It reconnects on its own from then on.",
                 font(12), MUTED, anchor="ma")
            frames.append(image)

    save_gif(frames, OUT("flow.gif"), duration=380, colors=48, keep_last=8)
    save_png(finish(frames[2], W, H), OUT("flow.png"))


# ── Admin panel ───────────────────────────────────────────────────────────
def admin_panel():
    W, H = 1180, 560
    f_nav = font(13, "Medium")
    f_title = font(22, "SemiBold")
    f_sub = font(13.5)
    f_label = font(11, "Medium")
    f_num = font(26, "SemiBold")
    f_tiny = font(11.5)
    f_bold = font(13, "SemiBold")
    f_mono = font(11.5, mono=True)
    f_tab = font(12.5, "Medium")

    image, d = canvas(W, H)
    d.rectangle([0, 0, W * S, H * S], fill=CANVAS)

    # Window.
    rrect(d, (24, 24, W - 24, H - 24), 16, fill=SURFACE, outline=LINE, width=1)
    d.rectangle([25 * S, 24 * S, (W - 25) * S, 62 * S], fill=SURFACE)
    line(d, [(25, 62), (W - 25, 62)], LINE, width=1)
    for i, colour in enumerate([(229, 231, 235)] * 3):
        dot(d, (45 + i * 16, 43), 4.5, colour)
    logo(d, 92, 34, 18)
    text(d, (118, 37), "AFK Studio", font(12.5, "SemiBold"), INK)
    text(d, (W - 44, 37), "admin", f_mono, MUTED, anchor="ra")

    # Sidebar.
    d.rectangle([25 * S, 63 * S, 244 * S, (H - 25) * S], fill=SURFACE)
    line(d, [(244, 63), (244, H - 25)], LINE, width=1)
    nav = ["My bots", "Plugins", "AFK presets", "Hosting & plan", "Settings", "Admin"]
    ny = 86
    for index, item in enumerate(nav):
        active = item == "Admin"
        if active:
            rrect(d, (40, ny - 8, 228, ny + 26), 8, fill=SURFACE2)
        dot(d, (54, ny + 9), 3.5, INK if active else LINE_STRONG)
        text(d, (68, ny + 1), item, f_nav, INK if active else INK_SOFT)
        ny += 38

    # Content: header + tabs + stat row.
    px = 272
    text(d, (px, 84), "Admin", f_title, INK)
    text(d, (px, 118), "AFK Studio · accounts, email, sponsors and the health of this installation.", f_sub, MUTED)

    tabs = ["Overview", "Accounts", "Email", "Sponsors", "Settings", "Your account", "Activity"]
    tx = px
    for index, tab in enumerate(tabs):
        active = index == 0
        width = text_width(tab, f_tab) + 22
        if active:
            rrect(d, (tx - 8, 152, tx + width - 8, 188), 8, fill=SURFACE2)
        text(d, (tx, 162), tab, f_tab, INK if active else MUTED)
        tx += width + 6

    stats = [
        ("Accounts", "42", "3 admins · 6 new this week"),
        ("Bots running", "17", "12 cloud · 5 on a PC"),
        ("Memory", "184 MB", "node 22 · uptime 6d 4h"),
        ("Checks", "5 of 5", "database, email, plugins, isolation"),
    ]
    sx = px
    for label, value, hint in stats:
        rrect(d, (sx, 208, sx + 208, 292), 10, fill=SURFACE, outline=LINE, width=1)
        text(d, (sx + 14, 220), label, f_label, MUTED)
        text(d, (sx + 14, 240), value, f_num, INK)
        text(d, (sx + 14, 274), hint, f_tiny, MUTED)
        sx += 216

    # Recent activity rows.
    rrect(d, (px, 308, W - 46, 470), 10, fill=SURFACE, outline=LINE, width=1)
    text(d, (px + 16, 322), "Recent admin activity", f_bold, INK)
    text(d, (W - 62, 324), "every write is logged", f_tiny, MUTED, anchor="ra")
    rows = [
        ("Changed the sign-in password", "admin · 2 minutes ago", LIVE, LIVE_SOFT, "password"),
        ("Created an account for staff@shop.dev", "admin · 1 hour ago", MUTED, SURFACE2, "user.create"),
        ("Saved outgoing email settings", "admin · yesterday", MUTED, SURFACE2, "email.settings"),
    ]
    ry = 350
    for title, who, tone, tint, action in rows:
        line(d, [(px + 16, ry - 8), (W - 62, ry - 8)], LINE, width=1)
        dot(d, (px + 24, ry + 10), 3, tone)
        text(d, (px + 38, ry + 2), title, font(12.5), INK_SOFT)
        text(d, (W - 62, ry + 2), who, f_tiny, MUTED, anchor="ra")
        text(d, (px + 38, ry + 22), action, f_mono, MUTED)
        ry += 40

    # Footer note: the guard rail, said plainly.
    rrect(d, (px, 484, W - 46, 528), 10, fill=WAIT_SOFT, outline=(253, 230, 138), width=1)
    text(d, (px + 16, 498), "The last admin cannot remove themselves. Pausing an account stops its bots first.", font(12), WAIT)

    save_png(finish(image, W, H), OUT("admin.png"))


# ── Plugin card ───────────────────────────────────────────────────────────
def plugin_panel():
    W, H = 1180, 400
    f_head = font(20, "SemiBold")
    f_sub = font(13.5)
    f_card = font(14, "SemiBold")
    f_body = font(12.5)
    f_tiny = font(11, "Medium")
    f_mono = font(11, mono=True)

    image, d = canvas(W, H)
    d.rectangle([0, 0, W * S, H * S], fill=CANVAS)
    text(d, (40, 40), "Plugins", f_head, INK)
    text(d, (40, 72), "Installed once per account. Switched on per bot. Each one runs sandboxed.", f_sub, MUTED)

    cards = [
        ("Health Guard", "Eats before food runs out", ["chat", "inventory"], True),
        ("Chat Responder", "Answers a keyword and counts what it hears", ["chat"], True),
        ("AFK Patroller", "Small movement on a timer", ["movement"], False),
    ]
    x = 40
    for name, blurb, perms, on in cards:
        rrect(d, (x, 110, x + 348, 330), 14, fill=SURFACE, outline=LINE, width=1)
        rrect(d, (x + 20, 132, x + 52, 164), 8, fill=SURFACE2, outline=LINE, width=1)
        text(d, (x + 26, 140), name[:2].upper(), font(11, "SemiBold"), INK_SOFT)
        text(d, (x + 66, 132), name, f_card, INK)
        text(d, (x + 66, 152), "per bot", f_tiny, MUTED)
        text(d, (x + 20, 180), blurb, f_body, INK_SOFT)

        text(d, (x + 20, 210), "Asks for", f_tiny, MUTED)
        px = x + 20
        for perm in perms:
            px += chip(d, px, 224, perm, f_mono) + 6

        # Toggle.
        rrect(d, (x + 20, 268, x + 64, 292), 12, fill=LIVE if on else SURFACE2, outline=None if on else LINE, width=1)
        dot(d, (x + 52 if on else x + 32, 280), 8, SURFACE if on else MUTED)
        text(d, (x + 74, 272), "On for this bot" if on else "Off", f_tiny, INK_SOFT if on else MUTED)

        text(d, (x + 20, 306), "Runs inside this bot's worker thread", f_mono, MUTED)
        x += 372

    rrect(d, (40, 348, 1124, 384), 10, fill=SURFACE2, outline=LINE, width=1)
    text(d, (56, 359), "No require, no process, no filesystem, no sockets — a plugin can only do what it declares.",
         font(12), INK_SOFT)
    save_png(finish(image, W, H), OUT("plugins.png"))


# ── Where bots run ────────────────────────────────────────────────────────
def modes():
    W, H = 1180, 330
    f_head = font(15, "SemiBold")
    f_body = font(12.5)
    f_mono = font(11, mono=True)
    f_tiny = font(11, "Medium")

    image, d = canvas(W, H)
    d.rectangle([0, 0, W * S, H * S], fill=CANVAS)

    # Left column: the browser shell, shared by both modes.
    rrect(d, (40, 40, 300, 290), 14, fill=SURFACE, outline=LINE, width=1)
    text(d, (60, 58), "One interface", f_head, INK)
    text(d, (60, 82), "Browser, desktop or phone", f_body, MUTED)
    for index, (name, note) in enumerate([("My bots", "cards, status, chat"), ("Bot console", "live chat, logs"),
                                          ("Plugins", "per bot"), ("Admin", "for the owner")]):
        rrect(d, (60, 108 + index * 42, 280, 142 + index * 42), 8, fill=SURFACE, outline=LINE, width=1)
        text(d, (72, 116 + index * 42), name, font(12.5, "SemiBold"), INK)
        text(d, (72, 132 + index * 42), note, f_mono, MUTED)

    line(d, [(300, 165), (360, 165)], LINE_STRONG, width=2)
    arc(d, (348, 120, 372, 210), 300, 60, LINE_STRONG, width=2)

    # Top path: your own PC.
    rrect(d, (372, 64, 740, 196), 14, fill=SURFACE, outline=LINE, width=1)
    text(d, (392, 82), "On your PC", f_head, INK)
    pill(d, 392, 108, "Free, unlimited bots", f_tiny, LIVE, LIVE_SOFT, border=LINE)
    text(d, (392, 142), "npm run dev — one Node process,", f_mono, MUTED)
    text(d, (392, 160), "SQLite file, bots in worker threads", f_mono, MUTED)

    # Bottom path: the cloud.
    rrect(d, (372, 212, 740, 300), 14, fill=SURFACE, outline=LINE, width=1)
    text(d, (392, 226), "In the cloud", f_head, INK)
    pill(d, 392, 250, "24/7, Pro", f_tiny, BRAND, (239, 246, 255), border=LINE)
    text(d, (470, 254), "same API, Neon and Mongo", f_mono, MUTED)

    line(d, [(740, 130), (786, 130), (786, 256), (740, 256)], LINE_STRONG, width=1)

    # Right: the bot engine, shared.
    rrect(d, (786, 88, W - 40, 272), 14, fill=SURFACE, outline=LINE, width=1)
    text(d, (806, 106), "Bot engine", f_head, INK)
    text(d, (806, 130), "Mineflayer · bedrock-protocol", f_mono, MUTED)
    rows = [("Aternos keeper", LIVE), ("Night watch", LIVE), ("Spawn camper", WAIT)]
    for index, (name, tone) in enumerate(rows):
        rrect(d, (806, 152 + index * 36, W - 60, 182 + index * 36), 8, fill=SURFACE2, outline=LINE, width=1)
        dot(d, (824, 167 + index * 36), 3.5, tone)
        text(d, (838, 158 + index * 36), name, font(12), INK_SOFT)
        text(d, (W - 76, 159 + index * 36), "worker thread", f_mono, MUTED, anchor="ra")

    text(d, (40, 306), "The client never knows which mode it is talking to. It calls the same API either way.",
         font(12), MUTED)
    save_png(finish(image, W, H), OUT("modes.png"))


# ── Sponsor card, the promise in one still ────────────────────────────────
def sponsor():
    W, H = 1180, 200
    f_head = font(14, "SemiBold")
    f_body = font(12.5)
    f_tiny = font(11, "Medium")

    image, d = canvas(W, H)
    d.rectangle([0, 0, W * S, H * S], fill=CANVAS)

    rrect(d, (40, 40, 500, 160), 14, fill=SURFACE, outline=LINE, width=1)
    text(d, (58, 62), "Sponsor card lives here", f_head, INK)
    text(d, (58, 84), "Fixed height. Same box on every load.", f_body, MUTED)
    rrect(d, (58, 110, 482, 142), 8, fill=SURFACE2, outline=LINE, width=1)
    text(d, (70, 119), "sponsored box · 90px · never resizes", f_tiny, MUTED)

    allowed = ["No popups", "No interstitials", "No autoplay", "No layout shift", "Hidden for Pro"]
    x = 540
    for label in allowed:
        w = text_width(label, f_tiny) + 34
        rrect(d, (x, 52, x + w, 84), 16, fill=LIVE_SOFT, outline=(167, 243, 208), width=1)
        dot(d, (x + 14, 68), 3, LIVE)
        text(d, (x + 24, 61), label, f_tiny, LIVE)
        x += w + 10

    text(d, (540, 108), "https only", f_tiny, MUTED)
    text(d, (540, 126), "Links and images are checked when you save.", f_body, INK_SOFT)
    text(d, (540, 150), "Enquiries go to the address you set, and are logged.", f_body, MUTED)
    save_png(finish(image, W, H), OUT("sponsor.png"))


if __name__ == "__main__":
    hero()
    flow()
    admin_panel()
    plugin_panel()
    modes()
    sponsor()
    for name in ("hero.gif", "flow.gif", "hero.png", "flow.png", "admin.png", "plugins.png", "modes.png", "sponsor.png"):
        size = os.path.getsize(OUT(name))
        print(f"  {name:14} {size / 1024:7.1f} kB")
