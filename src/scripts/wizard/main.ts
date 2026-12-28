import { createScene, type Scene, type Spell } from './scene';

const root = document.documentElement;
const stage = document.querySelector<HTMLElement>('.stage')!;
const canvas = stage.querySelector('canvas')!;
const heading = stage.querySelector('h1')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-spell]')];

let scene: Scene | null = null;

function start() {
  try {
    scene = createScene(canvas, {
      heading,
      words: [...heading.querySelectorAll('span')],
      hidden: 'hidden' in stage.dataset,
      onSpellEnd: (spell) => buttons.find((b) => b.dataset.spell === spell)?.removeAttribute('data-casting'),
    });
  } catch (error) {
    console.error(error);
    scene = null;
  }
  // Without WebGL the page still reads; there is just nothing to cast.
  root.classList.toggle('lit', !!scene);
  root.classList.toggle('unlit', !scene);
}

canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  scene?.stop();
  scene = null;
  root.classList.replace('lit', 'unlit');
});
canvas.addEventListener('webglcontextrestored', start);
canvas.addEventListener('pointerdown', (e) => scene?.pulse(e.clientX, e.clientY));

for (const button of buttons) {
  button.addEventListener('click', () => {
    if (!scene) return;
    buttons.forEach((other) => other.removeAttribute('data-casting'));
    button.setAttribute('data-casting', '');
    scene.cast(button.dataset.spell as Spell);
  });
}

// The wordmark is drawn from its font, so give that a moment to arrive.
const face = `900 40px ${getComputedStyle(heading).fontFamily}`;
Promise.race([document.fonts.load(face), new Promise((done) => setTimeout(done, 1200))]).then(start, start);
