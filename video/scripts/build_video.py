# Emits the HyperFrames project's index.html and compositions/*.html for the TapeLock film.
# Re-run after changing timings: python video/scripts/build_video.py. Scene slots are sized from the
# narration lengths in audio_meta.json; the HTML it writes stays plain and editable in HyperFrames Studio.
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
meta = json.load(open(os.path.join(ROOT, "audio_meta.json"), encoding="utf-8"))
vdur = {v["id"]: v["duration_s"] for v in meta["voices"]}

VOICE_IN = 0.3  # voice starts this long after its scene
PAD = {"s1-hook": 0.5, "s2-tension": 0.5, "s3-reveal": 0.6, "s4-home": 0.4, "s5-create": 0.5,
       "s6-lock": 0.5, "s7-pay": 0.8, "s8-check": 0.5, "s9-tapeout": 0.4, "s10-model": 0.4, "s11-end": 2.7}
ORDER = list(PAD)
slots, t = {}, 0.0
for sid in ORDER:
    d = round(VOICE_IN + vdur[sid] + PAD[sid], 2)
    slots[sid] = (round(t, 2), d)
    t += d
TOTAL = round(t, 2)

FONTS = "".join(
    f"@font-face {{ font-family: 'IBM Plex Sans'; font-weight: {w}; src: url('assets/fonts/ibm-plex-sans-latin-{w}-normal.woff2') format('woff2'); }}\n"
    for w in (400, 500, 600, 700))

BASE_CSS = FONTS + """
#root { position: absolute; inset: 0; background: #f4f2ec; overflow: hidden; font-family: 'IBM Plex Sans', sans-serif; color: #15140f; }
.mono { font-family: 'IBM Plex Mono', monospace; }
.card { background: #fffefb; border: 1px solid #e0dccf; border-radius: 14px; box-shadow: 0 24px 48px -28px rgba(40,30,10,.35); }
.eyebrow { font-family: 'IBM Plex Mono', monospace; font-size: 28px; letter-spacing: .08em; text-transform: uppercase; color: #7c786d; }
"""

def scene(sid, body, script, extra_css=""):
    return f"""<template>
  <style>
{BASE_CSS}{extra_css}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="1920" data-height="1080">
{body}
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
{script}
    window.__timelines["{sid}"] = tl;
  </script>
</template>
"""

def clip(id_, start, dur, inner, cls="", style=""):
    return f'    <div id="{id_}" class="clip {cls}" data-start="{start}" data-duration="{dur}" style="{style}">{inner}</div>'

LOGO = """<svg viewBox="0 0 32 32" width="100%" height="100%"><rect width="32" height="32" rx="7" fill="#15140f"/><path d="M8 9h7a7 7 0 010 14H8z" fill="none" stroke="#f4f2ec" stroke-width="2.2" stroke-linejoin="round"/><circle cx="24.5" cy="16" r="2.3" fill="#ff5410"/></svg>"""

files = {}

# ---------------------------------------------------------------- s1 hook
sid = "s1-hook"; _, D = slots[sid]
files[sid] = scene(sid, "\n".join([
    clip("s1-day", 0, D, '<span class="eyebrow">Freelance diary</span><div class="day">Day 31</div>', style="position:absolute;left:150px;top:150px;"),
    clip("s1-sent", 0, D, '<div class="bubble me">Final logo files attached. Invoice inside.</div><div class="who">You · 30 days ago</div>', style="position:absolute;left:150px;top:470px;width:640px;"),
    clip("s1-client", 0, D, '<div class="bubble them">will pay next week</div><div class="who">Client · today</div>', style="position:absolute;left:150px;top:690px;width:640px;"),
    clip("s1-invoice", 0, D, """<div class="card inv">
      <div class="eyebrow">Invoice #0142</div>
      <div class="inv-title">Logo design, final files</div>
      <div class="inv-amt mono">1,200 USD₮0</div>
      <div class="inv-row"><span>Delivered</span><span>30 days ago</span></div>
      <div class="inv-row"><span>Status</span><span class="due">Awaiting payment</span></div>
      <div id="s1-stamp" class="stamp">Unpaid</div>
    </div>""", style="position:absolute;left:930px;top:190px;width:840px;"),
]), """
    tl.fromTo("#s1-invoice .inv", { scale: 1 }, { scale: 1.035, duration: %(D)s, ease: "none" }, 0);
    tl.fromTo("#s1-stamp", { opacity: 0, scale: 1.8, rotation: -14 }, { opacity: 1, scale: 1, rotation: -9, duration: 0.28, ease: "back.out(2)" }, 5.9);
    tl.fromTo("#s1-client .bubble", { opacity: 0.0, y: 30 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 7.0);
    tl.fromTo("#s1-client .who", { opacity: 0 }, { opacity: 1, duration: 0.3 }, 7.1);
""" % {"D": D}, """
.day { font-size: 200px; font-weight: 700; letter-spacing: -0.04em; line-height: .95; margin-top: 10px; }
.bubble { display: inline-block; font-size: 38px; padding: 22px 30px; border-radius: 26px; max-width: 640px; line-height: 1.3; }
.bubble.me { background: #15140f; color: #f4f2ec; border-bottom-left-radius: 8px; }
.bubble.them { background: #ebe8df; color: #15140f; border-bottom-left-radius: 8px; font-size: 46px; }
.who { font-size: 30px; color: #7c786d; margin-top: 12px; }
.inv { padding: 56px 64px; position: relative; }
.inv-title { font-size: 46px; font-weight: 600; margin: 18px 0 30px; }
.inv-amt { font-size: 112px; font-weight: 500; letter-spacing: -0.03em; margin-bottom: 40px; }
.inv-row { display: flex; justify-content: space-between; font-size: 32px; padding: 18px 0; border-top: 1px dashed #cbc5b5; color: #45433b; }
.due { color: #9a5a00; font-weight: 600; }
.stamp { position: absolute; right: 48px; bottom: -62px; background: #fffefb; font-family: 'IBM Plex Mono', monospace; font-size: 64px; font-weight: 500; letter-spacing: .06em; text-transform: uppercase;
  color: #ff5410; border: 6px solid #ff5410; border-radius: 12px; padding: 6px 26px; opacity: 0; }
""")

# ---------------------------------------------------------------- s2 tension
sid = "s2-tension"; _, D = slots[sid]
files[sid] = scene(sid, "\n".join([
    clip("s2-head", 0, D, '<span class="eyebrow">The usual fix</span><div class="h">An escrow service</div>', style="position:absolute;left:150px;top:140px;"),
    clip("s2-inv", 0, D, '<div class="card mini"><div class="mono amt">1,200 USD₮0</div><div class="lbl">Logo design, final files</div></div>', style="position:absolute;left:150px;top:420px;width:560px;"),
    clip("s2-box", 0, D, """<div class="card box">
        <div class="box-h"><span class="dot"></span>Middleman</div>
        <ul>
          <li id="s2-l1">Holds your money</li>
          <li id="s2-l2">Takes a cut</li>
          <li id="s2-l3">Decides who wins a dispute</li>
        </ul>
      </div>""", style="position:absolute;left:870px;top:330px;width:900px;"),
    clip("s2-line", 0, D, '<div class="say">You end up trusting <b>a person</b>, <span class="acc">not a rule.</span></div>', style="position:absolute;left:150px;top:860px;width:1620px;"),
]), """
    tl.fromTo("#s2-inv .mini", { x: 0 }, { x: 740, y: -10, scale: 0.6, opacity: 0.0, duration: 0.8, ease: "power2.inOut" }, 1.6);
    tl.fromTo("#s2-l1", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 2.6);
    tl.fromTo("#s2-l2", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 4.2);
    tl.fromTo("#s2-l3", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.4, ease: "power3.out" }, 5.3);
    tl.fromTo("#s2-line .say", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 7.3);
""", """
.h { font-size: 96px; font-weight: 600; letter-spacing: -0.03em; margin-top: 8px; }
.mini { padding: 34px 40px; }
.amt { font-size: 64px; font-weight: 500; }
.lbl { font-size: 30px; color: #45433b; margin-top: 8px; }
.box { padding: 44px 56px; }
.box-h { font-size: 44px; font-weight: 600; display: flex; align-items: center; gap: 18px; margin-bottom: 18px; }
.dot { width: 22px; height: 22px; border-radius: 50%; background: #9a5a00; }
ul { list-style: none; padding: 0; margin: 0; }
li { font-size: 44px; padding: 20px 0; border-top: 1px solid #e0dccf; opacity: 0; }
.say { font-size: 64px; font-weight: 600; letter-spacing: -0.02em; opacity: 0; }
.say b { font-weight: 600; }
.acc { color: #ff5410; }
""")

# ---------------------------------------------------------------- s3 reveal
sid = "s3-reveal"; _, D = slots[sid]
files[sid] = scene(sid, "\n".join([
    clip("s3-mark", 0, D, f'<div class="mark">{LOGO}</div>', style="position:absolute;left:560px;top:300px;width:240px;height:240px;"),
    clip("s3-word", 0, D, '<div class="word">TapeLock</div>', style="position:absolute;left:850px;top:318px;"),
    clip("s3-line", 0, D, '<div class="line">Escrow on X Layer where <b>a rule</b> decides.</div><div class="line2">And the rule is a <span class="acc">chip</span>.</div>', style="position:absolute;left:560px;top:620px;width:1240px;"),
]), """
    tl.fromTo("#s3-mark .mark", { scale: 2.4, rotation: -8, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.6, ease: "power3.out" }, 0.15);
    tl.fromTo("#s3-word .word", { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 0.6, ease: "power2.out" }, 0.55);
    tl.fromTo("#s3-line .line", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 1.3);
    tl.fromTo("#s3-line .line2", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 3.4);
""", """
.mark { width: 100%; height: 100%; }
.word { font-size: 190px; font-weight: 700; letter-spacing: -0.045em; line-height: 1; }
.line { font-size: 60px; font-weight: 500; letter-spacing: -0.015em; opacity: 0; }
.line2 { font-size: 60px; font-weight: 500; color: #45433b; margin-top: 14px; opacity: 0; }
.acc { color: #ff5410; font-weight: 600; }
""")

# ---------------------------------------------------------------- footage scenes
def footage(sid, src, media_start, rate, cams, overlays, overlay_css="", extra_script=""):
    _, D = slots[sid]
    body = [
        '    <div class="cam" id="%s-cam" data-layout-allow-overflow>' % sid,
        f'      <video id="{sid}-v" class="clip" src="assets/footage/{src}" data-start="0" data-duration="{D}" data-media-start="{media_start}" data-playback-rate="{rate}" muted playsinline></video>',
        '    </div>',
    ] + overlays
    t0, cx, cy, s = cams[0]
    js = [f'    tl.set("#{sid}-cam", {{ x: {960 - cx*s:.1f}, y: {540 - cy*s:.1f}, scale: {s} }}, 0);']
    for (t, cx, cy, s), dur in [(c[:4], c[4] if len(c) > 4 else 0.9) for c in cams[1:]]:
        js.append(f'    tl.to("#{sid}-cam", {{ x: {960 - cx*s:.1f}, y: {540 - cy*s:.1f}, scale: {s}, duration: {dur}, ease: "power2.inOut" }}, {t});')
    css = """
.cam { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; transform-origin: 0 0; }
.cam video { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; object-fit: cover; }
.callout { padding: 26px 34px; font-size: 36px; font-weight: 500; line-height: 1.3; }
.callout .sub { font-size: 28px; color: #7c786d; font-weight: 400; margin-top: 6px; }
""" + overlay_css
    return scene(sid, "\n".join(body), "\n".join(js) + extra_script, css)

def callout(id_, start, dur, text, sub="", left=110, top=850, width=900):
    s = f'<div class="sub">{sub}</div>' if sub else ""
    return clip(id_, start, dur, f'<div class="card callout">{text}{s}</div>', style=f"position:absolute;left:{left}px;top:{top}px;width:{width}px;")

def pop(id_, start):
    return f'    tl.fromTo("#{id_} .card", {{ opacity: 0, y: 24 }}, {{ opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }}, {start});\n'

# s4: home page; push to the example rule card, then back out as the page scrolls to the deal types.
sid = "s4-home"; _, D = slots[sid]
files[sid] = footage(sid, "t1-home.mp4", 0.5, 1.0,
    [(0, 960, 520, 1.35), (0.9, 1250, 390, 2.0, 1.0), (5.6, 960, 560, 1.45, 1.0)],
    [callout("s4-c1", 1.9, 3.6, "The rule, in words both sides can read.", left=110, top=860, width=820),
     callout("s4-c2", 8.0, D - 8.0, "Taped out as a TapeOut circuit: nobody can bend it later.", left=110, top=860, width=1000)],
    extra_script=pop("s4-c1", 1.9) + pop("s4-c2", 8.0))

# s5: create; form, then the rule and the live summary.
sid = "s5-create"; _, D = slots[sid]
files[sid] = footage(sid, "t2-create.mp4", 1.0, 1.7,
    [(0, 760, 560, 1.45), (11.5, 800, 600, 1.5, 1.0), (14.6, 1320, 460, 2.0, 1.0)],
    [callout("s5-c1", 15.2, D - 15.2, "Freelancer receives 1,194 USD₮0 · rule already onchain",
             sub="App footage: the live mainnet contract on a local fork, throwaway wallet", left=110, top=880, width=1120)],
    extra_script=pop("s5-c1", 15.2))

# s6: lock; the click, then the escrow page leading with "Waiting on you".
sid = "s6-lock"; _, D = slots[sid]
files[sid] = footage(sid, "t3-lock.mp4", 0.5, 2.2,
    [(0, 960, 560, 1.45), (5.2, 770, 330, 1.9, 1.0)],
    [callout("s6-c1", 6.6, D - 6.6, "Escrow #1 · waiting on the client", left=110, top=880, width=760)],
    extra_script=pop("s6-c1", 6.6))

# s7: sign, ready, pay out; payoff card when the escrow closes.
sid = "s7-pay"; _, D = slots[sid]
files[sid] = footage(sid, "t4-sign-pay.mp4", 0.3, 1.2,
    [(0, 770, 360, 1.9), (4.4, 800, 520, 1.55, 1.0)],
    [clip("s7-pay", 10.4, D - 10.4, '<div class="card paid"><div class="eyebrow">Paid out</div><div class="mono big">1,194 USD₮0</div><div class="to">→ freelancer · 6 USD₮0 fee · one transaction</div></div>',
          style="position:absolute;left:470px;top:300px;width:980px;")],
    overlay_css="""
.paid { padding: 46px 56px; border-top: 6px solid #14744a; }
.big { font-size: 112px; white-space: nowrap; font-weight: 500; letter-spacing: -0.03em; color: #14744a; margin: 6px 0 10px; }
.to { font-size: 34px; color: #45433b; }
""",
    extra_script='    tl.fromTo("#s7-pay .card", { opacity: 0, scale: 0.86, y: 30 }, { opacity: 1, scale: 1, y: 0, duration: 0.55, ease: "back.out(1.6)" }, 10.4);\n')

# s8: check it yourself.
sid = "s8-check"; _, D = slots[sid]
files[sid] = footage(sid, "t5-check.mp4", 0.2, 1.25,
    [(0, 1320, 700, 1.9)],
    [callout("s8-c1", 3.4, D - 3.4, "The circuit re-runs in your browser and matches the chain.", left=110, top=880, width=1000)],
    extra_script=pop("s8-c1", 3.4))

# s9: TapeOut stack on the live DeWEB site.
sid = "s9-tapeout"; _, D = slots[sid]
files[sid] = footage(sid, "t6-deweb-circuit.mp4", 0.3, 0.82,
    [(0, 960, 560, 1.4)],
    [callout("s9-c1", 3.6, D - 3.6, "Milestone rule: 11 NAND gates", sub="circuit #8 · Stamp processor · X Layer", left=110, top=150, width=760),
     callout("s9-c2", 8.4, D - 8.4, "Committee deal reuses FAB-Genisis #65", sub="a community circuit, verified equal to the rule", left=110, top=370, width=760),
     callout("s9-c3", 13.2, D - 13.2, "This page is served from DeWEB", sub="8-2-436.tapekit.org · 8.2.436.tape", left=110, top=590, width=760)],
    extra_script=pop("s9-c1", 3.6) + pop("s9-c2", 8.4) + pop("s9-c3", 13.2))

# ---------------------------------------------------------------- s10 users + model
sid = "s10-model"; _, D = slots[sid]
files[sid] = scene(sid, "\n".join([
    clip("s10-who", 0, D, """<span class="eyebrow">Who it's for</span>
      <div class="who" id="s10-w1">Freelancers &amp; agencies</div>
      <div class="who" id="s10-w2">Peer-to-peer sellers</div>
      <div class="who" id="s10-w3">DAOs paying out grants</div>""", style="position:absolute;left:150px;top:200px;width:820px;"),
    clip("s10-fee", 0, D, """<span class="eyebrow">How it earns</span>
      <div class="num mono" id="s10-n">0.5%</div>
      <div class="numl" id="s10-nl">when money is paid out</div>
      <div class="fact" id="s10-f1">Refunds are free</div>
      <div class="fact" id="s10-f2">Ready-made rules cost nothing extra</div>""", style="position:absolute;left:1080px;top:200px;width:720px;"),
]), """
    tl.fromTo("#s10-w1", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, 0.9);
    tl.fromTo("#s10-w2", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, 2.4);
    tl.fromTo("#s10-w3", { opacity: 0, x: -30 }, { opacity: 1, x: 0, duration: 0.45, ease: "power3.out" }, 3.6);
    tl.fromTo("#s10-n", { opacity: 0, scale: 0.7 }, { opacity: 1, scale: 1, duration: 0.5, ease: "back.out(1.7)" }, 6.4);
    tl.fromTo("#s10-nl", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 6.7);
    tl.fromTo("#s10-f1", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.4, ease: "power3.out" }, 9.0);
    tl.fromTo("#s10-f2", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.4, ease: "power3.out" }, 10.3);
""", """
.who { font-size: 64px; font-weight: 600; letter-spacing: -0.02em; padding: 30px 0; border-bottom: 1px solid #e0dccf; opacity: 0; }
.num { font-size: 240px; font-weight: 500; letter-spacing: -0.05em; line-height: 1; margin-top: 20px; opacity: 0; transform-origin: 0 50%; }
.numl { font-size: 44px; color: #45433b; margin: 10px 0 40px; opacity: 0; }
.fact { font-size: 44px; font-weight: 500; padding: 18px 0; border-top: 1px dashed #cbc5b5; opacity: 0; }
""")

# ---------------------------------------------------------------- s11 end card
sid = "s11-end"; _, D = slots[sid]
files[sid] = scene(sid, "\n".join([
    clip("s11-mark", 0, D, f'<div class="mark">{LOGO}</div>', style="position:absolute;left:600px;top:250px;width:200px;height:200px;"),
    clip("s11-word", 0, D, '<div class="word">TapeLock</div>', style="position:absolute;left:840px;top:262px;"),
    clip("s11-tag", 0, D, '<div class="tag">Paid when the work is done. <span>Refunded when it isn\'t.</span></div>', style="position:absolute;left:600px;top:520px;width:1200px;"),
    clip("s11-cta", 0, D, '<div class="btn mono">8-2-436.tapekit.org</div><div class="by">Built on TapeOut · X Layer</div>', style="position:absolute;left:600px;top:700px;"),
]), """
    tl.fromTo("#s11-mark .mark", { scale: 0.3, opacity: 0, rotation: -20 }, { scale: 1, opacity: 1, rotation: 0, duration: 0.55, ease: "back.out(1.8)" }, 0.1);
    tl.fromTo("#s11-word .word", { clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0 0% 0 0)", duration: 0.55, ease: "power2.out" }, 0.45);
    tl.fromTo("#s11-tag .tag", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 1.1);
    tl.fromTo("#s11-cta .btn", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 2.3);
    tl.fromTo("#s11-cta .by", { opacity: 0 }, { opacity: 1, duration: 0.4 }, 2.6);
""", """
.mark { width: 100%; height: 100%; }
.word { font-size: 160px; font-weight: 700; letter-spacing: -0.045em; line-height: 1; }
.tag { font-size: 54px; white-space: nowrap; font-weight: 600; letter-spacing: -0.02em; opacity: 0; }
.tag span { color: #7c786d; }
.btn { display: inline-block; background: #15140f; color: #f4f2ec; font-size: 44px; font-weight: 500; padding: 22px 40px; border-radius: 12px; opacity: 0; }
.by { font-size: 30px; color: #7c786d; margin-top: 26px; opacity: 0; }
""")

os.makedirs(os.path.join(ROOT, "compositions"), exist_ok=True)
for sid, html in files.items():
    open(os.path.join(ROOT, "compositions", f"{sid}.html"), "w", encoding="utf-8").write(html)

# ---------------------------------------------------------------- root
hosts, voices = [], []
for sid in ORDER:
    s, d = slots[sid]
    hosts.append(f'      <div id="{sid}" data-composition-id="{sid}" data-composition-src="compositions/{sid}.html" data-start="{s}" data-duration="{d}" data-track-index="1" data-track-kind="graphics" data-width="1920" data-height="1080"></div>')
    voices.append(f'      <audio id="vo-{sid}" class="clip" src="assets/voice/{sid}.wav" data-start="{round(s + VOICE_IN, 2)}" data-duration="{round(vdur[sid], 2)}" data-track-index="2" data-volume="1.35"></audio>')
music = [f'      <audio id="bgm" class="clip" src="assets/bgm/track-long.mp3" data-start="0" data-duration="{TOTAL}" data-track-index="3" data-volume="0.16" data-fade-out="2.5"></audio>']

index = f"""<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: #f4f2ec; }}
      #root {{ width: 100%; height: 100%; }}
      #ground {{ position: absolute; inset: 0; background: #f4f2ec; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{TOTAL}" data-width="1920" data-height="1080">
      <div id="ground"></div>
{chr(10).join(hosts)}
{chr(10).join(voices)}
{chr(10).join(music)}
    </div>
    <script>
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
"""
open(os.path.join(ROOT, "index.html"), "w", encoding="utf-8").write(index)
print("total", TOTAL)
for sid in ORDER:
    print(sid, slots[sid])
