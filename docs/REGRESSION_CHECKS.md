# Regression checks (manual)

## Audio-reactive lighting in World Data mode

**Bugfix:** Light parameter "react to audio (low/mid/high/etc)" must work identically regardless of UI mode, including World Data mode.

**Quick check:**
1. Select an audio input (e.g. microphone or demo file) and press Start.
2. In Lighting panel, set a light's modulation source to "LOW", "MID", or "HIGH" (react to audio).
3. Verify the light follows audio (low/mid/high) – intensity changes with sound.
4. Switch to **World Data** in the input dropdown.
5. **Verify:** The light continues to follow audio (low/mid/high) without dropping or freezing.
6. Switch back to audio input – light should still respond normally.

**Expected:** No drop in audio-reactive lighting when switching to or from World Data mode. World Data only changes which panels are shown, not audio→light mapping.
