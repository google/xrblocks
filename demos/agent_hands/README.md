# Agent Hands

A free-standing pair of agent hands and a glowing orb that gesture while the agent talks and point at real things in the room. Without a Gemini key the demo plays a short scripted monologue of hand poses so you can see the hands move. With a key, you talk, Gemini replies with inline gesture markup, and the hands gesture in sync with the spoken reply while pointing at detected objects.

This demo ports the idea from AgentHands (Liu et al., CHI 2026, [paper](https://www.duruofei.com/papers/Liu_AgentHands-GeneratingInteractiveHandsGesturesForSpatiallyGroundedAgentConversationsInXR_CHI2026.pdf)) to the open web on three.js and WebXR. The paper's insight is that an agent feels more present when it can gesture and physically point at things in your space rather than only talk at you. It drives the gestures from a language model through inline markup, grounds them to real objects, and keeps the embodiment deliberately minimal, a calm orb as the locus of attention plus translucent hands and no face, so it does not tip into the uncanny.

## Running

Serve the repo root and open `/demos/agent_hands/`. Enter a Gemini API key in the prompt to talk to the agent, or skip it for the scripted demo. Use the **talk** and **scan** buttons on the spatial panel or the on-screen controls.

For local prototyping, the demo saves the key in your browser's local storage and reads it directly on reload. If your browser blocks storage, you can still watch the scripted demo. If you supply `?key=...` yourself, the key remains visible in the URL. Don't share that link.

The hands and orb stay where they first appear in the room. If they are out of view when you press **talk** (or **replay** without a key), they come back in front of you. To have them turn to face you as you move, set `FACE_USER` in `main.js` or turn on **face me** on the panel. To have them follow you instead of staying put, set `FOLLOW_USER` or turn on **follow me**; they face you while they follow.

On Meta Quest, open the demo over HTTPS and press **talk** to enable audio and start listening. Each reply makes an extra Gemini text-to-speech request, so you may see the text before you hear the voice. The demo sets the speech volume when each clip starts. Changes during playback apply to the next clip.

The speech request times out after 10 seconds. If it times out, fails, or returns audio that won't play, the panel shows a warning and the demo tries the browser voice. Quest Browser can accept a speech request without playing any sound. The scripted demo without a key shows gestures and text only.

## How it is put together

The demo itself is scene glue (lighting, the world-locked rig, the pointer visualization, the spatial control panel, and the microphone wiring) on top of five modules in [`src/addons/agenthands/`](../../src/addons/agenthands/):

- **World understanding** (`AgentWorld`): scans when you enter XR or the simulator and rescans as you move. The demo uses the detector's 3D positions from the scan, even if you turn your head before the results arrive. Press **scan** to refresh the targets. If a scan or chat request is in progress, the demo queues one more scan. If the camera isn't ready after five seconds or capture fails, press **scan** to retry.
- **Response parser** (`buildGestureSteps` in `AgentGestures`): turns the reply's inline markup into an ordered, timed list of gesture steps, with each point target resolved to a world position.
- **TTS timestamp matcher** (`AgentSpeechConductor`): times gestures using the audio playback clock on Quest or the browser voice's word boundaries when available.
- **Gesture animator** (`AgentGestureAnimator`): turns each step into hand movement (poses, motions, and pointing) and tracks which hand is pointing, for the pointer visualization and the orb's gaze.
- **Placement** (`AgentAnchor`): keeps the hands and orb at one spot in the room or following you, can turn them to face you, and brings them back into view when you press talk.

## Gesture markup

The agent embeds markup inline in its reply, just before the word it emphasizes:

- `[gesture:NAME]` for a static pose, where NAME is `thumbs_up`, `thumbs_down`, `fist`, `victory`, `rock`, or `open`.
- `[wave]`, `[beat]`, `[size:small|big]`, and `[count:N]` for motions.
- `[point:LABEL]` to point at a detected object, where LABEL is one of the objects the last scan found.

## What it can and cannot do right now

The demo can hold a spoken conversation in which the agent's hands gesture in time with its words and point at real objects it has detected in the room. It runs in the desktop simulator without a headset, and the same code path runs on Android XR. The embodiment follows the paper: a glowing orb as the locus of attention plus translucent hands and no face, which keeps a task-focused agent from tipping into the uncanny valley.

It is deliberately a smaller system than the paper, and it differs in a few ways worth being upfront about.

Gesture range. The paper distils a compositional taxonomy of hand gestures across six dimensions (handedness, deictic, iconic, emblematic and regulatory, beat, and affective) and can, for instance, run a beat with one hand while the other mimes holding and draining a pot. This demo ships a smaller, flat set: the static poses (thumbs up and down, fist, victory, rock, open, point) and the motions (wave, beat, size, count) listed above. There is no two-handed compositional iconic gesture, no affective visual effect (the paper pairs a negation gesture with a risk aura), no in-situ measurement gesture, and no interactive gesture such as a high-five with the user.

Timing. On Quest, gestures start with audio playback. The demo uses each gesture's position in the text to estimate when it should fire within the clip's measured duration. Gemini speech does not supply exact word timestamps. On desktop, the demo estimates speech duration and uses the browser voice's word boundaries when available.

Grounding. The paper builds an object registry by having the user look at each object and confirm it ("register this"), casting an eye-gaze ray into a scene-understanding module that returns a semantic label and an estimated 3D bounding box per object. Its own limitation section notes this pre-scan constrains the agent to relatively static scenes. This demo takes a different trade-off: it detects the whole room in a single pass and keeps re-grounding in the background as you move, so it is not tied to a one-time scan, but the grounding is coarser (a single depth-mesh point per object rather than a region-level oriented box) and there is no per-object gaze confirmation step.

Movement. In the paper the agent relocates through the space to reach a target, moving toward the object it is discussing and taking freeform paths (for example passing through a table on the way). This demo keeps the hands and orb at one spot in the room and points from there. Pressing talk brings them back in front of you if they are out of view, **face me** turns them toward you, and **follow me** keeps them in front of you, but they do not travel out to the object.

User gaze. The paper reads where the user is looking, both to register objects and as conversational input. This demo does not read user gaze at all: the orb gazes at whatever the agent is pointing at, but nothing is driven by where you look.

Maturity. Most of the tuning happened in the desktop simulator, so the in-headset path is wired but less exercised. The scripted no-key mode is a lightweight preview that plays a few static poses so you can see the hands move without a Gemini key; the full gesture range only runs in the interactive loop.
