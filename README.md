# Detachd

A hackathon prototype for simulated conversations. The Mac relay uses the actual Messages app. The web app imports transcripts and also provides a scripted preview that needs no API key.

## Demo in native iMessage

You need a Mac signed into Messages with a dedicated demo Apple Account and a test iPhone using a different account. Keep the Mac awake and the relay terminal open during the demo.

1. On the Mac, install [imsg](https://imsg.sh/quickstart.html) with `brew install steipete/tap/imsg`. Grant the terminal **Full Disk Access** for reading local Messages and **Automation → Messages** when macOS prompts on the first send.
2. On the Mac, set up the app and OpenAI as described below. Start it with `npm run dev -- --hostname 127.0.0.1`. Import the transcript from `http://localhost:3000` on the Mac. The relay uses that local profile and database.
3. Exchange one iMessage manually between the demo account and the test iPhone so the direct chat exists. Set the demo account's display name or save it on the iPhone under an explicit demo name. Use `--to` with the test iPhone's iMessage email or international phone number.

   ```sh
   npm run imessage -- --to tester@example.com --check
   npm run imessage -- --to tester@example.com
   ```

Send a fresh message from the iPhone. The relay combines quick consecutive texts for context and sends each generated bubble as its own iMessage. While the relay is running, it can start a topic after a minute of quiet in the early part of the conversation. It waits for a new incoming text before initiating again. Use `--check-in-seconds 10` for a quicker demo or `--check-in-seconds 0` to disable check-ins. Add `--profile "Imported Name"` if the Mac has multiple open profiles. Press **Ctrl+C** to stop the relay.

Reply to an earlier bubble on the iPhone to give the bot both the original text and your new message. The relay looks up the original by its iMessage ID in the selected chat, including messages sent before the relay started. Quotes with only an attachment appear as an attachment label.

To send native inline replies and attach heart or thumbs-up Tapbacks to a specific bubble, use `--native-actions` on a demo Mac with an already-running [imsg bridge](https://imsg.sh/bridge.html). Check readiness with `npm run imessage -- --to tester@example.com --native-actions --check`, then repeat without `--check`. For a burst of incoming messages, the relay anchors its response and any Tapback to the last bubble in that burst.

The standard relay also supports `--tapbacks` through Messages’ keyboard shortcut. This requires **Accessibility** permission for the terminal and an undisturbed Messages window in front. The relay checks that the target is still the newest message before invoking the shortcut. [imsg Tapback behavior](https://imsg.sh/send.html#standard-tapbacks)

The relay handles new texts in the selected direct chat while it is running. Ask for a picture to receive a generated image as an iMessage attachment. The relay paces delivery between individual sends. Native typing indicators require a different transport.

## Run locally

Use Node.js 24 or later.

```sh
npm ci
npm run dev
```

Open http://localhost:3000. Swipe left and hold to reveal timestamps. Release to hide them. Swipe right on a bubble to reply to it. With a mouse or keyboard, right-click the bubble or focus it and press Shift+F10. Tap the contact name to open their profile and shared photos. Use **+ → Photos** or **Camera** to attach an image. The microphone uses browser dictation to add text to the draft for review before sending. Demo messages and photos stay in the current page and reset on reload.

## Connect OpenAI

Set `OPENAI_API_KEY` in `.env` (see `.env.example`), restart the server, and tap Back to open the inbox. Select the **Import transcript** button next to **Messages**. Paste a speaker-labeled transcript or upload a `.txt` file, then choose the person whose texting style to use. The included `sample.txt` uses the supported `Sam: hey` format. The model defaults to `gpt-6-luna` and can be overridden with `OPENAI_MODEL`.

In an existing chat that has no imported history, tap Back and select **Add previous messages** next to **Messages** to attach the original transcript and keep the replies already in the chat.

Ask for a picture in a live chat, such as “send me a picture of the trail.” The bot uses the same API key to generate an image and attach it to the reply. The image model defaults to `gpt-image-2.6-flare` and can be overridden with `OPENAI_IMAGE_MODEL`.

Representative messages from the selected speaker are sent to OpenAI for style extraction. Both starting a chat and adding earlier messages update the reply profile from those texts, including phrasing, punctuation, emoji, and message bursts. Imported messages appear above new replies in their original order, with speaker labels stripped from the text. Detachd keeps written timestamps and estimates missing ones from message order, gaps, and cues such as morning greetings. The date dividers show the day and time, and swiping left reveals individual times.

When a new message mentions something from the upload, Detachd looks up matching phrases and sends nearby lines with the reply request. The bot can use that context to recall shared names, objects, and events.

Detachd saves the profile and conversation in `.data/detachd.sqlite`. A browser cookie identifies the conversation. Use **Delete conversation** to remove both. The tone becomes more matter-of-fact at turn 31 and more reserved at turn 71. Turn 100 closes the chat with a goodbye. A turn can include several outgoing texts and up to three generated bubbles. In the browser, attached photos are saved with live conversations and sent to OpenAI when needed for a reply.

This draft uses one Node server with a writable working directory.
