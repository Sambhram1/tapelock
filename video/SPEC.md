GOAL:    a judge understands in one viewing that TapeLock replaces the escrow middleman with a TapeOut circuit, sees it work end to end, and knows who pays for it.
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps
TIME:    the voice is the clock; ~150 s (4,500 frames). Each scene's slot = its line + 0.4-0.8 s.
LOOK:    ground #f4f2ec (the app's paper), card #fffefb, sunk #ebe8df, ink #15140f, ink-2 #45433b, muted #7c786d,
         line #e0dccf. Accent #ff5410 only on: the Day 31 stamp, the logo dot, the one key word per type scene.
         Money-to-payee green #14744a, refund amber #9a5a00 (product status colours, kept).
         Display: IBM Plex Sans 600, 96 px titles / 64 px statements, tracking -2%. Data: IBM Plex Mono 500.
         Medium: real product UI (4K screen recordings of the app) on the paper ground; cards with 1 px #e0dccf
         border, radius 14 px, shadow 0 24px 48px -28px rgba(40,30,10,.35). No grain, no vignette.
OBJECTS: the invoice: a card with "Invoice · Logo design, final files", amount 1,200 USD₮0, "Unpaid", a Day 31 stamp.
         the chat bubble: a grey message bubble from "Client", text "will pay next week".
         the TapeLock mark: the app's NAND-gate logo (black rounded square, paper gate, orange dot).
MOTION:  enter power3.out 0.5 s; move power2.inOut 0.6 s; camera push power2.inOut 0.8-1.0 s; exit power2.in 0.35 s.
         staggers 4-6 frames. Text holds still once landed.
SHOTS:   s1 0-? hook: bubble lands, then the invoice; stamp "Day 31" thumps on the word "unpaid".
         s2 tension: invoice slides right into a "middleman" panel; three lines tick in on "holds / cut / decides".
         s3 reveal: the invoice card shrinks into the TapeLock mark; wordmark wipes; line "Escrow where a rule decides."
         s4 home (t1): full app window, push to the example rule card at 1.7x on "a rule both sides can read".
         s5 create (t2): window → punch-in on the form while typing → push to the rule in plain English → summary card.
         s6 lock (t3): click Lock → escrow page; push to "Waiting on you".
         s7 sign + pay (t4): push to Sign button; release ticks green; Pay out; payoff overlay "1,194 USD₮0 → freelancer".
         s8 check (t5): push to "Check it yourself" badges.
         s9 TapeOut (t6, live DeWEB site): circuit section; labels: "Milestone rule = 11 NAND gates · circuit #8",
            "Committee deal reuses FAB-Genisis #65", "Hosted onchain: 8-2-436.tapekit.org".
         s10 users + model: three audience lines, then "0.5% on payout · refunds free".
         s11 end card: mark lands, "TapeLock", URL button held 3 s.
BANNED:  dark void ground; glow, neon, particles; purple/blue gradients, glass; tilted 3D UI; everything centred and
         fading up at once; text moving while read; invented UI; emoji; a feature list as three cards.
QA:      frame 0 shows the bubble + invoice (thumbnail); every UI shot shows real app pixels with text >= 26 px after push;
         the payout overlay matches the recorded 1,194 USD₮0; end card holds >= 2.5 s; no clipped captions.
