# 🎅 Secret Santa

A festive Secret Santa site for friends who live far apart. Add everyone's name, WhatsApp number and address, and draw names. Then send each person a private link on WhatsApp that shows who they're gifting and where to ship it.

## How it works
- **No server and no database.** Everything runs in the browser. The organiser's list is saved only in their own browser.
- **The draw** makes one big loop (A→B→C→…→A) when possible, so nobody gets themselves and there are no mutual pairs. Exclusions (couples, siblings) are respected.
- **Private links.** Each person's match is encoded in the part of their link after `#`. That part never reaches the web host, and it isn't shown in the organiser's view, so the organiser can play too.
- **Sending.** The WhatsApp button opens `wa.me` with the message already written; the organiser taps send. There are also SMS and Copy buttons.

> The encoding stops anyone reading a match at a glance. It is not real encryption, so someone determined could decode a link. That's fine for Secret Santa among friends.

## Put it online (needed so friends can open their links)
Pick one. Both are free.

**Netlify Drop (easiest, about 1 minute):** go to https://app.netlify.com/drop and drag this `secret-santa` folder onto the page. You'll get a URL like `https://something.netlify.app`.

**GitHub Pages:** push this folder to a repo, then go to Settings → Pages and choose to deploy from the `main` branch.

Then open the online URL, add everyone, draw names, and send.

## Run locally
```bash
python3 -m http.server 8080
```
Then open http://localhost:8080. Links made from a local copy won't open on other phones. The results screen lets you paste your online URL so the links point there instead.

## Files
- `index.html`: organiser page and reveal page (a link with `#s=…` opens the reveal page)
- `style.css`: snow, string lights, gift box and cards
- `app.js`: the draw, link encoding, WhatsApp/SMS links and the Jingle Bells music synth
