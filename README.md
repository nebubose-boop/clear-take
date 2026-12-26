# Clear Take

Record a voice-over in your browser, remove the background noise and download a clean WAV.

**[Try it now](https://nebubose-boop.github.io/clear-take/)**

There is nothing to install and no account to make. Your audio never leaves your device.

![Clear Take after cleaning a recording, with Before and After players and a Download WAV button](screenshot.png)

## Use it

1. Open the [live page](https://nebubose-boop.github.io/clear-take/) in a current version of Chrome or Edge.
2. Allow the microphone when the browser asks.
3. Press **Start recording**, stay quiet for one second, then speak. You can also open an audio file you already have.
4. Compare **Before** and **After**, then press **Download WAV**.

To use it offline, choose **Code > Download ZIP**, unzip it and open `index.html`.

## What it does to your voice

- **Removes steady noise** such as fans, hiss and hum. Choose Light, Normal or Strong.
- **Trims silence** at the start and end.
- **Shortens long pauses**. You can turn this off.
- **Evens out the volume**, cuts low rumble and adds a little clarity.

## How the noise removal works

It learns what the noise sounds like from the quietest moments of the recording. It then turns each frequency down according to how much of it is noise (a Wiener filter with decision-directed smoothing). This is plain signal processing, not an AI model, so it needs no download.

All of it is in [`cleaner.js`](cleaner.js), with no libraries.

## Limits

- It works best on steady noise. It will not remove other people talking, music, barking or echo.
- **Strong** can make a voice sound slightly thin. Try Normal first.
- The whole recording is held in memory, so it suits voice-overs of a few minutes, not hour-long files.

## Contributing

Bug reports and ideas are welcome in Issues. Please say which browser you use and what kind of noise you had.

Built with the help of [Claude Code](https://claude.com/claude-code).

## License

[MIT](LICENSE)
