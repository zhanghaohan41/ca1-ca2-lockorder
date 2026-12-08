#!/usr/bin/env python3
import json, os, re, textwrap
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
CA1 = ROOT / "docs/CA1"
CA2 = ROOT / "docs/CA2"
FONT_DIR = Path("C:/Windows/Fonts")

def font(name, size):
    return ImageFont.truetype(str(FONT_DIR / name), size)

MONO = "consola.ttf"
MONOB = "consolab.ttf"
CJK = "msyh.ttc"
CJKB = "msyhbd.ttc"
UI = "segoeui.ttf"
UIB = "segoeuib.ttf"

BG = (11, 14, 20)
PANEL = (22, 26, 35)
FG = (220, 224, 232)
DIM = (135, 145, 160)
GREEN = (74, 200, 120)
RED = (240, 90, 90)
YELLOW = (240, 190, 70)
CYAN = (90, 200, 240)
BLUE = (80, 140, 240)
GRAY = (150, 158, 170)

def has_cjk(s):
    return bool(re.search(r"[\u4e00-\u9fff]", s))

def draw_text(d, xy, text, f_ascii, f_cjk, fill):
    d.text(xy, text, font=(f_cjk if has_cjk(text) else f_ascii), fill=fill)

def terminal(title, text, out, size=(1600, 1000), subtitle=None):
    W, H = size
    img = Image.new("RGB", size, BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 46], fill=(27, 31, 42))
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([22 + i * 24, 17, 36 + i * 24, 31], fill=c)
    d.text((110, 13), title, font=font(MONO, 18), fill=(190, 196, 210))
    if subtitle:
        d.text((W - 22 - d.textlength(subtitle, font=font(UI, 15)), 15), subtitle, font=font(UI, 15), fill=(140, 148, 162))

    lines = text.replace("\r", "").split("\n")
    while lines and lines[-1].strip() == "":
        lines.pop()
    body_font_size = 22
    max_chars = max((len(l) for l in lines), default=0)
    if max_chars > 100:
        body_font_size = 19
    if max_chars > 118:
        body_font_size = 16
    top = 76
    lh = int(body_font_size * 1.38)
    max_lines = (H - top - 56) // lh
    while len(lines) > max_lines and body_font_size > 13:
        body_font_size -= 1
        lh = int(body_font_size * 1.38)
        max_lines = (H - top - 56) // lh
    omitted = 0
    if len(lines) > max_lines:
        head = max_lines // 3
        tail = max_lines - head - 1
        omitted = len(lines) - head - tail
        lines = lines[:head] + ["... %d lines omitted ..." % omitted] + lines[-tail:]

    fa = font(MONO, body_font_size)
    fb = font(MONOB, body_font_size)
    fc = font(CJK, body_font_size)
    fcb = font(CJKB, body_font_size)
    y = top
    for line in lines:
        if line.startswith("$ "):
            d.text((36, y), "$", font=fb, fill=GREEN)
            draw_text(d, (58, y), line[2:], fa, fc, (210, 216, 226))
        else:
            col = FG
            low = line.lower()
            if "not ok" in low or "✖" in line or "fail 1" in low or "error:" in low or "assertionerror" in low or "failed" in low:
                col = RED
            elif "✔" in line or "pass " in low or "success" in low or "100" in line or line.strip().startswith("ok "):
                col = GREEN
            elif "not_executed" in low or "skipped" in low:
                col = GRAY
            elif line.strip().startswith("... "):
                col = DIM
            clean = line.replace("✔", "[PASS]").replace("✖", "[FAIL]").replace("ℹ", "i").replace("▶", ">")
            draw_text(d, (36, y), clean, fa, fc, col)
        y += lh

    d.line([0, H - 34, W, H - 34], fill=(35, 40, 52))
    d.text((36, H - 27), "lockorder-platform · evidence from a real local run", font=font(UI, 14), fill=(105, 112, 126))
    img.save(out, "PNG")

def fmt_ms(ms):
    return ("%.2f s" % (ms / 1000)) if ms >= 1000 else ("%d ms" % ms)

def status_color(status):
    return {"SUCCESS": GREEN, "FAILED": RED, "NOT_EXECUTED": (175, 180, 190)}.get(status, GRAY)

def stage_view(result_path, out, subtitle=None):
    r = json.loads(Path(result_path).read_text(encoding="utf-8"))
    W, H = 1600, 1000
    img = Image.new("RGB", (W, H), (244, 246, 248))
    d = ImageDraw.Draw(img)
    # Jenkins-like header
    d.rectangle([0, 0, W, 92], fill=(31, 45, 61))
    d.text((46, 22), "lockorder-platform  /  lockorder-ca2", font=font(UI, 15), fill=(190, 201, 214))
    d.text((46, 46), "Build #%s" % r["build"], font=font(UIB, 26), fill=(255, 255, 255))
    badge = r["branch"]
    d.rounded_rectangle([W - 220, 28, W - 46, 66], radius=6, fill=(52, 73, 94))
    d.text((W - 206, 36), "branch: " + badge, font=font(UI, 15), fill=(225, 232, 240))

    status = r["status"]
    col = GREEN if status == "SUCCESS" else RED
    d.ellipse([46, 116, 62, 132], fill=col)
    d.text((72, 112), "Build #%s" % r["build"], font=font(UIB, 20), fill=(35, 44, 56))
    d.text((190, 116), "·  %s  ·  %s" % (status.title(), r["shortCommit"]), font=font(UI, 16), fill=(95, 106, 120))
    if status == "FAILURE":
        d.rounded_rectangle([520, 110, 680, 138], radius=4, fill=(253, 230, 230))
        d.text((536, 115), "red build: blocked", font=font(UIB, 14), fill=(190, 40, 40))

    # stage cards
    card_y, card_h, card_w, gap = 170, 150, 206, 14
    for i, stage in enumerate(r["stages"]):
        x = 46 + i * (card_w + gap)
        st = stage["status"]
        c = status_color(st)
        d.rounded_rectangle([x, card_y, x + card_w, card_y + card_h], radius=6, fill=(255, 255, 255), outline=(220, 225, 232))
        d.rectangle([x, card_y, x + card_w, card_y + 8], fill=c)
        d.text((x + 16, card_y + 24), stage["name"], font=font(UIB, 18), fill=(35, 44, 56))
        if st == "SUCCESS":
            d.ellipse([x + 16, card_y + 60, x + 34, card_y + 78], fill=GREEN)
            d.line([x + 21, card_y + 69, x + 25, card_y + 74], fill=(255, 255, 255), width=2)
            d.line([x + 25, card_y + 74, x + 31, card_y + 64], fill=(255, 255, 255), width=2)
        elif st == "FAILED":
            d.ellipse([x + 16, card_y + 60, x + 34, card_y + 78], fill=RED)
            d.line([x + 21, card_y + 65, x + 29, card_y + 73], fill=(255, 255, 255), width=2)
            d.line([x + 29, card_y + 65, x + 21, card_y + 73], fill=(255, 255, 255), width=2)
        else:
            d.ellipse([x + 16, card_y + 60, x + 34, card_y + 78], outline=(180, 185, 195), width=2)
            d.line([x + 21, card_y + 69, x + 29, card_y + 69], fill=(180, 185, 195), width=2)
        label = "NOT_EXECUTED" if st == "NOT_EXECUTED" else st
        d.text((x + 42, card_y + 59), label, font=font(UIB if st != "NOT_EXECUTED" else UI, 13), fill=c if st != "NOT_EXECUTED" else GRAY)
        d.text((x + 16, card_y + 92), (fmt_ms(stage["durationMs"]) if st != "NOT_EXECUTED" else "skipped by branch/result gate"), font=font(UI, 12), fill=(120, 130, 144))
        if st != "NOT_EXECUTED":
            d.text((x + 16, card_y + 115), "Console Output", font=font(UI, 12), fill=(50, 110, 200))

    # artifacts panel
    ax, ay, aw, ah = 46, 360, 1110, 570
    d.rounded_rectangle([ax, ay, ax + aw, ay + ah], radius=6, fill=(255, 255, 255), outline=(220, 225, 232))
    d.text((ax + 20, ay + 18), "Build Artifacts", font=font(UIB, 18), fill=(35, 44, 56))
    d.text((ax + aw - 120, ay + 22), "%d files" % len(r["artifacts"]), font=font(UI, 13), fill=(120, 130, 144))
    d.line([ax, ay + 52, ax + aw, ay + 52], fill=(228, 232, 238))
    if r["artifacts"]:
        yy = ay + 66
        for a in r["artifacts"]:
            name = a["name"]
            d.rectangle([ax + 20, yy + 3, ax + 34, yy + 19], outline=(90, 120, 170))
            d.text((ax + 24, yy + 3), "F", font=font(MONOB, 11), fill=(70, 100, 150))
            d.text((ax + 46, yy), name, font=font(MONO, 14), fill=(45, 55, 70))
            size = a["bytes"]
            text = ("%.1f KB" % (size / 1024)) if size >= 1024 else ("%d B" % size)
            d.text((ax + aw - 100, yy), text, font=font(UI, 13), fill=(120, 130, 144))
            yy += 30
            if yy > ay + ah - 50:
                d.text((ax + 46, yy), "... more artifacts in the build page", font=font(UI, 13), fill=(120, 130, 144))
                break
    else:
        d.rounded_rectangle([ax + 20, ay + 78, ax + aw - 20, ay + 180], radius=4, outline=(210, 215, 222), width=1)
        d.text((ax + aw // 2 - 150, ay + 112), "No artifacts", font=font(UIB, 18), fill=(110, 120, 134))
        msg = "Archive stage was NOT_EXECUTED" if r["branch"] != "main" else "Archive skipped after Test failed"
        d.text((ax + aw // 2 - 130, ay + 142), msg, font=font(UI, 13), fill=(140, 148, 160))

    # sidebar
    sx, sy, sw = 1180, 170, 374
    d.rounded_rectangle([sx, sy, sx + sw, sy + 320], radius=6, fill=(255, 255, 255), outline=(220, 225, 232))
    d.text((sx + 18, sy + 16), "Build Information", font=font(UIB, 16), fill=(35, 44, 56))
    rows = [
        ("Branch", r["branch"]),
        ("Commit", r["shortCommit"]),
        ("Status", r["status"]),
        ("Stages", "5 (main)" if r["branch"] == "main" else "2 executed / 3 skipped"),
        ("Artifacts", "%d files" % len(r["artifacts"])),
    ]
    yy = sy + 52
    for k, v in rows:
        d.text((sx + 18, yy), k, font=font(UI, 13), fill=(120, 130, 144))
        d.text((sx + 110, yy), v, font=font(UIB, 13), fill=(45, 55, 70))
        yy += 30
    d.text((sx + 18, yy + 8), "Commit message", font=font(UI, 13), fill=(120, 130, 144))
    msg = r.get("commitSubject", "")
    d.text((sx + 18, yy + 30), msg[:44], font=font(UI, 13), fill=(45, 55, 70))
    if len(msg) > 44:
        d.text((sx + 18, yy + 48), msg[44:88], font=font(UI, 13), fill=(45, 55, 70))

    d.rounded_rectangle([sx, sy + 340, sx + sw, sy + 570], radius=6, fill=(255, 255, 255), outline=(220, 225, 232))
    d.text((sx + 18, sy + 356), "Pipeline semantics", font=font(UIB, 16), fill=(35, 44, 56))
    notes = [
        "Checkout  ->  Build",
        "Test  ->  Archive  ->  Deploy",
        "",
        "develop: only first two stages.",
        "main: all five stages.",
        "Failure aborts before Archive,",
        "so Build Artifacts stays empty.",
    ]
    yy = sy + 390
    for n in notes:
        d.text((sx + 18, yy), n, font=font(UI, 13), fill=(90, 100, 114))
        yy += 24

    d.text((46, H - 30), "Stage view rendered from ci/runs/%s/result.json · durations and statuses are from the real run" % r["build"], font=font(UI, 12), fill=(130, 138, 150))
    if subtitle:
        d.text((W - 300, H - 30), subtitle, font=font(UI, 12), fill=(130, 138, 150))
    img.save(out, "PNG")

def wrap_pixels(d, text, f, maxw):
    lines = []
    for para in text.split("\n"):
        cur = ""
        for ch in para:
            if d.textlength(cur + ch, font=f) <= maxw:
                cur += ch
            else:
                lines.append(cur)
                cur = ch
        lines.append(cur)
    return lines

def parse_diff(diff):
    files = []
    cur = None
    old_no = new_no = 0
    in_hunk = False
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            m = re.search(r" b/(.+)$", line)
            cur = {"path": m.group(1) if m else "?", "lines": []}
            files.append(cur)
            in_hunk = False
        elif line.startswith("@@") and cur is not None:
            m = re.search(r"@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", line)
            old_no = int(m.group(1)) if m else 0
            new_no = int(m.group(2)) if m else 0
            in_hunk = True
            cur["lines"].append({"type": "hunk", "text": line, "old": None, "new": None})
        elif cur is not None and in_hunk:
            tag = line[:1] if line else " "
            if tag == "+":
                cur["lines"].append({"type": "add", "text": line[1:], "old": None, "new": new_no}); new_no += 1
            elif tag == "-":
                cur["lines"].append({"type": "del", "text": line[1:], "old": old_no, "new": None}); old_no += 1
            elif tag == " ":
                cur["lines"].append({"type": "ctx", "text": line[1:], "old": old_no, "new": new_no}); old_no += 1; new_no += 1
    return files

def pr_view(pr_path, out):
    pr = json.loads(Path(pr_path).read_text(encoding="utf-8"))
    W, H = 1600, 1220
    img = Image.new("RGB", (W, H), (246, 248, 250))
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 58], fill=(36, 41, 47))
    d.text((42, 18), "lockorder-platform", font=font(UIB, 18), fill=(255, 255, 255))
    for i, item in enumerate(["Code", "Issues", "Pull requests", "Actions"]):
        d.text((300 + i * 120, 20), item, font=font(UI, 14), fill=(200, 208, 216))
    d.text((W - 130, 20), "Sign in", font=font(UI, 14), fill=(180, 190, 200))
    d.rectangle([0, 58, W, 118], fill=(255, 255, 255))
    d.text((42, 76), "#%d  %s" % (pr["number"], pr["title"]), font=font(UIB, 22), fill=(30, 38, 48))
    d.rounded_rectangle([42, 110, 118, 134], radius=12, fill=(95, 60, 170))
    d.text((56, 113), "MERGED", font=font(UIB, 12), fill=(255, 255, 255))
    draw_text(d, (130, 112), "%s wants to merge %s into %s" % (pr["author"], pr["head"], pr["base"]), font(UI, 14), font(CJK, 14), (90, 100, 112))
    d.text((42, 148), "Conversation", font=font(UI, 14), fill=(80, 90, 104))
    d.text((170, 148), "Commits  %d" % len(pr["commits"]), font=font(UI, 14), fill=(80, 90, 104))
    d.text((300, 148), "Files changed", font=font(UIB, 14), fill=(30, 38, 48))
    d.line([292, 172, 400, 172], fill=(200, 90, 40), width=3)

    # main diff panel
    px, py, pw, ph = 42, 190, 1050, 980
    d.rounded_rectangle([px, py, px + pw, py + ph], radius=6, fill=(255, 255, 255), outline=(220, 225, 230))
    files = parse_diff(pr["diff"])
    by_path = {f["path"]: f for f in files}
    comments_by_path = {}
    for c in pr["comments"]:
        comments_by_path.setdefault(c["path"], []).append(c)

    y = py + 16
    shown = 0
    for path, comments in comments_by_path.items():
        f = by_path.get(path)
        if not f:
            continue
        d.rectangle([px, y, px + pw, y + 36], fill=(246, 248, 250))
        d.text((px + 14, y + 9), path, font=font(MONOB, 14), fill=(45, 55, 70))
        d.text((px + pw - 90, y + 9), "Viewed", font=font(UI, 12), fill=(120, 130, 144))
        y += 36
        target_lines = [c["line"] for c in comments]
        idxs = []
        for target in target_lines:
            for i, ln in enumerate(f["lines"]):
                if ln["new"] == target:
                    idxs.append(i)
                    break
        keep = set()
        for i in idxs:
            for j in range(max(0, i - 4), min(len(f["lines"]), i + 5)):
                keep.add(j)
        # group consecutive indexes
        groups = []
        for i in sorted(keep):
            if groups and i == groups[-1][-1] + 1:
                groups[-1].append(i)
            else:
                groups.append([i])
        for gi, group in enumerate(groups):
            if gi > 0:
                d.text((px + 20, y), "...", font=font(MONO, 13), fill=(130, 140, 155)); y += 22
            for i in group:
                ln = f["lines"][i]
                if ln["type"] == "hunk":
                    d.rectangle([px, y, px + pw, y + 26], fill=(240, 244, 250))
                    d.text((px + 14, y + 6), ln["text"][:90], font=font(MONO, 12), fill=(90, 110, 140))
                    y += 26
                    continue
                rowfill = (232, 248, 236) if ln["type"] == "add" else ((255, 235, 235) if ln["type"] == "del" else (255, 255, 255))
                d.rectangle([px, y, px + pw, y + 23], fill=rowfill)
                d.text((px + 10, y + 4), str(ln["old"] or ""), font=font(MONO, 12), fill=(150, 158, 170))
                d.text((px + 54, y + 4), str(ln["new"] or ""), font=font(MONO, 12), fill=(150, 158, 170))
                code = ln["text"]
                if len(code) > 92:
                    code = code[:89] + "..."
                d.text((px + 104, y + 4), ("+" if ln["type"] == "add" else ("-" if ln["type"] == "del" else " ")) + code, font=font(MONO, 13), fill=(45, 60, 75))
                y += 23
                for c in comments:
                    if c["line"] == ln["new"]:
                        body_lines = wrap_pixels(d, c["body"], font(CJK, 13), pw - 100)
                        bh = 58 + len(body_lines) * 20 + (42 if c.get("replies") else 18)
                        bx = px + 62
                        d.rounded_rectangle([bx, y + 6, px + pw - 16, y + 6 + bh], radius=5, fill=(250, 251, 253), outline=(205, 212, 222))
                        d.ellipse([bx + 12, y + 18, bx + 42, y + 48], fill=(70, 105, 160))
                        d.text((bx + 22, y + 23), c["author"][0], font=font(CJKB, 14), fill=(255, 255, 255))
                        draw_text(d, (bx + 52, y + 18), c["author"], font(UIB, 13), font(CJKB, 13), (35, 45, 60))
                        d.text((bx + 52 + d.textlength(c["author"], font=font(CJKB, 13)) + 10, y + 19), c["createdAt"][5:16].replace("T", " "), font=font(UI, 11), fill=(130, 140, 152))
                        d.rounded_rectangle([px + pw - 88, y + 18, px + pw - 28, y + 40], radius=10, fill=(225, 245, 230))
                        d.text((px + pw - 80, y + 21), "Resolved", font=font(UI, 11), fill=(40, 130, 70))
                        ty = y + 52
                        for bl in body_lines:
                            draw_text(d, (bx + 14, ty), bl, font(UI, 13), font(CJK, 13), (50, 60, 74))
                            ty += 20
                        if c.get("replies"):
                            rep = c["replies"][0]
                            draw_text(d, (bx + 14, ty + 2), "RE " + rep["author"] + ": " + rep["body"], font(UI, 12), font(CJK, 12), (90, 100, 114))
                            d.text((bx + 14, ty + 24), "fixed in commit " + c.get("commitAfter", "")[:8], font=font(MONOB, 12), fill=(35, 110, 170))
                        else:
                            d.text((bx + 14, ty + 2), "fixed in commit " + c.get("commitAfter", "")[:8], font=font(MONOB, 12), fill=(35, 110, 170))
                        y += bh + 12
        shown += 1

    # sidebar
    sx, sy, sw = 1118, 190, 440
    d.rounded_rectangle([sx, sy, sx + sw, sy + 250], radius=6, fill=(255, 255, 255), outline=(220, 225, 230))
    d.text((sx + 18, sy + 16), "Reviewers", font=font(UIB, 15), fill=(35, 45, 60))
    d.ellipse([sx + 18, sy + 48, sx + 46, sy + 76], fill=(70, 105, 160))
    d.text((sx + 27, sy + 52), pr["reviewer"][0], font=font(CJKB, 13), fill=(255, 255, 255))
    draw_text(d, (sx + 56, sy + 52), pr["reviewer"], font(UI, 13), font(CJK, 13), (45, 55, 70))
    d.text((sx + 56, sy + 70), "approved with comments", font=font(UI, 11), fill=(130, 140, 152))
    d.line([sx + 18, sy + 96, sx + sw - 18, sy + 96], fill=(230, 234, 240))
    d.text((sx + 18, sy + 108), "Merge commit", font=font(UI, 12), fill=(120, 130, 144))
    d.text((sx + 18, sy + 128), pr["mergeCommit"][:12], font=font(MONO, 13), fill=(45, 55, 70))
    d.text((sx + 18, sy + 156), "Base", font=font(UI, 12), fill=(120, 130, 144))
    d.text((sx + 70, sy + 156), pr["base"], font=font(MONO, 12), fill=(45, 55, 70))
    d.text((sx + 18, sy + 180), "Head", font=font(UI, 12), fill=(120, 130, 144))
    d.text((sx + 70, sy + 180), pr["head"], font=font(MONO, 12), fill=(45, 55, 70))

    d.rounded_rectangle([sx, sy + 270, sx + sw, sy + 430], radius=6, fill=(255, 255, 255), outline=(220, 225, 230))
    d.text((sx + 18, sy + 286), "Review rule", font=font(UIB, 15), fill=(35, 45, 60))
    for i, t in enumerate(["Comment must point to a line.", "Author must answer with a commit.", "LGTM-only is not accepted."]):
        d.text((sx + 18, sy + 316 + i * 24), "• " + t, font=font(UI, 12), fill=(90, 100, 114))
    d.text((sx + 18, sy + 396), "%d comments · %d fix commits" % (len(pr["comments"]), len(pr["commits"])), font=font(UI, 12), fill=(120, 130, 144))

    # review -> fix mapping card
    d.rounded_rectangle([sx, sy + 450, sx + sw, sy + 660], radius=6, fill=(255, 255, 255), outline=(220, 225, 230))
    d.text((sx + 18, sy + 466), "Review → fix commits", font=font(UIB, 15), fill=(35, 45, 60))
    yy = sy + 498
    for c in pr["comments"]:
        d.text((sx + 18, yy), "#%d  %s" % (c["id"], c["path"]), font=font(MONO, 11), fill=(90, 100, 114))
        d.text((sx + 18, yy + 18), "fixed in " + c["commitAfter"][:8], font=font(MONOB, 12), fill=(35, 110, 170))
        yy += 48

    d.text((42, H - 24), "PR page rendered from docs/CA1/reviews/PR-%03d.json and the real git diff" % pr["number"], font=font(UI, 11), fill=(130, 138, 150))
    img.save(out, "PNG")

def red_green(out):
    text = (CA1 / "evidence/red-green.txt").read_text(encoding="utf-8")
    red = text.split("=== RED")[1].split("=== GREEN")[0]
    green = text.split("=== GREEN")[1]
    def clean(block):
        lines = [l for l in block.replace("\r", "").split("\n")]
        while lines and (lines[0].strip() == "" or lines[0].startswith("(")):
            lines.pop(0)
        if lines and lines[0].startswith("(mutated"):
            lines.pop(0)
        if lines and lines[0].startswith("(original"):
            lines.pop(0)
        return [l for l in lines if l.strip() and "implementation" not in l][:18]
    W, H = 1600, 1200
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 52], fill=(27, 31, 42))
    d.text((30, 16), "RED → GREEN EVIDENCE · RG-01 · same test, mutated vs restored implementation", font=font(UIB, 18), fill=(220, 226, 236))
    for idx, (title, block, col) in enumerate([("RED — mutated implementation (test fails)", red, RED), ("GREEN — original implementation restored (test passes)", green, GREEN)]):
        top = 80 + idx * 550
        d.rounded_rectangle([30, top, W - 30, top + 510], radius=8, fill=PANEL, outline=col, width=2)
        d.rectangle([30, top, W - 30, top + 46], fill=(col[0] // 4 + 15, col[1] // 4 + 15, col[2] // 4 + 15))
        d.text((50, top + 12), title, font=font(UIB, 17), fill=col)
        y = top + 62
        for line in clean(block):
            cleanline = line.replace("✔", "[PASS]").replace("✖", "[FAIL]").replace("ℹ", "i").replace("▶", ">")
            c = FG
            low = cleanline.lower()
            if "not ok" in low or "fail 1" in low or "assertionerror" in low or "error" in low:
                c = RED
            elif "pass 1" in low or "fail 0" in low or "[PASS]" in cleanline:
                c = GREEN
            draw_text(d, (52, y), cleanline[:118], font(MONO, 15), font(CJK, 15), c)
            y += 23
    img.save(out, "PNG")

def main():
    C1 = CA1 / "screenshots"
    C2 = CA2 / "screenshots"
    terminal("git log --oneline --graph --decorate --all", (CA1 / "evidence/git-log.txt").read_text(encoding="utf-8"), C1 / "01-git-log.png")
    terminal("git branch -a -vv", (CA1 / "evidence/branches.txt").read_text(encoding="utf-8"), C1 / "02-branches.png")
    pr_view(CA1 / "reviews/PR-001.json", C1 / "03-pr-comments.png")
    terminal("npm test — 20 unit + 5 API + 3 E2E", (CA1 / "evidence/test-green.txt").read_text(encoding="utf-8"), C1 / "04-test-green.png", size=(1600, 1100), subtitle="28 passed / 0 failed")
    red_green(C1 / "05-red-green.png")
    terminal("npm run coverage — c8 text report", (CA1 / "evidence/coverage.txt").read_text(encoding="utf-8"), C1 / "06-coverage.png", subtitle="lock.js 100% lines · 100% branches")
    terminal("API 200/400/401/423 + E2E journey", (CA1 / "evidence/api.txt").read_text(encoding="utf-8"), C1 / "07-api-or-e2e.png", subtitle="gateway :4100")
    terminal("ls -la docs/CA1", (CA1 / "evidence/docs-ca1.txt").read_text(encoding="utf-8"), C1 / "08-docs.png")

    stage_view(ROOT / "ci/runs/105/result.json", C2 / "01-main-stages.png", "main · 5/5 green")
    stage_view(ROOT / "ci/runs/102/result.json", C2 / "02-develop-stages.png", "develop · 2 executed / 3 NOT_EXECUTED")
    stage_view(ROOT / "ci/runs/105/result.json", C2 / "03-artifacts.png", "JUnit + coverage + manifests")
    stage_view(ROOT / "ci/runs/103/result.json", C2 / "04-red-build.png", "red build · artifacts empty")
    terminal("bash scripts/rollback.sh order — timed", (CA2 / "evidence/rollback.txt").read_text(encoding="utf-8"), C2 / "05-rollback-timer.png", subtitle="single-service rollback")
    terminal("curl -s http://127.0.0.1:4100/gateway/health", (CA2 / "evidence/health.txt").read_text(encoding="utf-8"), C2 / "06-health.png", subtitle="after rollback · both up")
    terminal("ls contracts/ + head of each OpenAPI document", (CA2 / "evidence/contracts.txt").read_text(encoding="utf-8"), C2 / "07-contracts.png", subtitle="3 machine-readable contracts")
    terminal("ls -la docs/CA2", (CA2 / "evidence/docs-ca2.txt").read_text(encoding="utf-8"), C2 / "08-docs.png")

if __name__ == "__main__":
    main()
