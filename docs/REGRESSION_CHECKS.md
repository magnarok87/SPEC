# Regression checks (manual)

## Audio-reactive lighting in World Data mode

**Bugfix:** Light parameter "react to audio (low/mid/high/etc)" must work identically regardless of UI mode, including World Data mode.

**Quick check:**
1. Open the page and allow the microphone. Sound starts by itself.
2. Under Lightning, set a light's source to Low, Mid or High.
3. Verify the light follows the sound.
4. Press the title of the Input panel to switch to **World data**.
5. **Verify:** The light continues to follow the sound without dropping or freezing.
6. Press the title again to go back to Audio – the light should still respond normally.

**Expected:** No drop in audio-reactive lighting when switching to or from World Data mode. World Data only changes which panels are shown, not audio→light mapping.
