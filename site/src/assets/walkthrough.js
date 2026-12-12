// Play once, then leave the comparison in the visitor's hands.
(function () {
  const stage = document.querySelector('.stage');
  const controls = stage.querySelector('.switch');
  const result = document.getElementById('result');
  const steps = ['Screenshot', 'Blur email', 'Highlight date', 'Circle button', 'Ready to paste'];
  let timer;

  function show(step) {
    stage.dataset.step = step;
    result.textContent = steps[step];
    controls.querySelector(step === 0 ? '[value="before"]' : '[value="after"]').checked = true;
  }

  function play(step) {
    show(step);
    if (step < steps.length - 1) timer = setTimeout(() => play(step + 1), 650);
  }

  controls.hidden = false;
  controls.addEventListener('click', event => {
    if (!event.target.matches('input')) return;
    clearTimeout(timer);
    show(event.target.value === 'before' ? 0 : steps.length - 1);
  });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) show(steps.length - 1);
  else play(0);
})();
