// The price of a parking spot.
const REPLIES = ['Only that much? Try again.', 'She’s going to see this, you know.', 'So close. And yet so wrong.', 'The bus driver is judging you.'];
const END = 1000;

export function sliderToLove(position) {
  return position >= END ? Infinity : Math.floor(10 ** (position / END * 15));
}

export function askLove() {
  return new Promise(resolve => {
    const box = document.createElement('div');
    box.id = 'love'; box.className = 'shade';
    box.innerHTML = `<section role="dialog" aria-modal="true" aria-labelledby="love-title">
      <h2 id="love-title">How much do you love your girlfriend?</h2>
      <output>1</output>
      <input type="range" min="0" max="${END}" value="0" aria-labelledby="love-title">
      <div class="ends"><span>1</span><span>∞</span></div>
      <p class="reply" role="status"></p>
      <button class="main">That’s my answer</button>
      <button class="close">Never mind</button>
    </section>`;
    const $ = q => box.querySelector(q), slider = $('input');
    let tries = 0, done = false;
    const show = () => {
      const love = sliderToLove(+slider.value);
      $('output').textContent = love === Infinity ? '∞' : love.toLocaleString('en-US');
      slider.setAttribute('aria-valuetext', love === Infinity ? 'infinity' : $('output').textContent);
      slider.style.setProperty('--at', slider.value / END);
    };
    const close = answer => { box.remove(); resolve(answer); };

    // Follow the finger directly: sliding past either end counts as that end.
    let dragging = false;
    const follow = e => {
      const b = slider.getBoundingClientRect(), pad = 24;
      slider.value = Math.round(END * Math.max(0, Math.min(1, (e.clientX - b.left - pad) / (b.width - 2 * pad))));
      show();
    };
    slider.addEventListener('pointerdown', e => {
      if (done) return;
      e.preventDefault(); slider.focus(); dragging = true;
      try { slider.setPointerCapture(e.pointerId); } catch { /* the finger already lifted */ }
      follow(e);
    });
    slider.addEventListener('pointermove', e => { if (dragging) follow(e); });
    for (const t of ['pointerup', 'pointercancel']) slider.addEventListener(t, () => { dragging = false; });
    slider.addEventListener('input', show);

    $('.main').onclick = () => {
      if (done) return;
      if (sliderToLove(+slider.value) !== Infinity) { $('.reply').textContent = REPLIES[tries++ % REPLIES.length]; return; }
      done = slider.disabled = true;
      $('.reply').textContent = 'Correct answer. Enjoy your parking spot.';
      setTimeout(() => close(true), 1100);
    };
    $('.close').onclick = () => { if (!done) close(false); };
    document.body.append(box);
    show();
  });
}
