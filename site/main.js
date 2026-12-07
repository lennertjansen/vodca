// Two small things: the copy button, and the word highlight moving through the player
// illustration. Without this script the page is complete, just still.

for (const button of document.querySelectorAll("button.copy")) {
  if (!navigator.clipboard) continue;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy ?? "");
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select and copy";
    }
    setTimeout(() => {
      button.textContent = "Copy";
    }, 1600);
  });
}

const transcript = document.getElementById("transcript");
const progress = document.getElementById("progress");
const toggle = document.getElementById("toggle");
const player = document.getElementById("player");

if (transcript && progress && toggle && player) {
  // Wrap every word in a span so one of them can carry the accent colour.
  const words = [];
  for (const sentence of transcript.querySelectorAll(".sent")) {
    const parts = (sentence.textContent ?? "").trim().split(/\s+/);
    sentence.textContent = "";
    parts.forEach((part, i) => {
      const word = document.createElement("span");
      word.className = "w";
      word.textContent = part;
      sentence.append(word, i < parts.length - 1 ? " " : "");
      words.push({ word, sentence, segment: sentence.closest(".seg") });
    });
  }

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let at = 0;
  let timer = 0;
  let playing = false;

  const show = () => {
    const now = words[at];
    for (const w of words) {
      w.word.classList.toggle("on", w === now);
      w.sentence.classList.toggle("on", w.sentence === now.sentence);
      w.segment?.classList.toggle("now", w.segment === now.segment);
    }
    progress.style.width = `${((at + 1) / words.length) * 100}%`;
  };

  // Roughly speech at 1.25x: longer words take longer, sentence ends breathe.
  const hold = (text) => {
    const pause = /[.:]$/.test(text) ? 420 : /,$/.test(text) ? 180 : 0;
    return 150 + text.length * 34 + pause;
  };

  const step = () => {
    show();
    const text = words[at].word.textContent ?? "";
    const last = at === words.length - 1;
    timer = setTimeout(
      () => {
        at = last ? 0 : at + 1;
        step();
      },
      last ? 2400 : hold(text),
    );
  };

  const set = (on) => {
    playing = on;
    clearTimeout(timer);
    player.classList.toggle("paused", !on);
    toggle.setAttribute("aria-label", on ? "Pause the illustration" : "Play the illustration");
    if (on) step();
    else show();
  };

  toggle.addEventListener("click", () => set(!playing));
  // Reduced motion: start paused a few words in, so the highlight is visible but nothing moves
  // until the play button is pressed.
  if (still.matches) at = 7;
  set(!still.matches);
}
