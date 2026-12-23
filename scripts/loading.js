const loadingScreen = document.getElementById('loading-screen');
let finished = false;

// The loading page is only the ghost (skeleton) preview; there is no progress bar.
window.setLoadingProgress = function () {};

window.finishLoading = function () {
  if (finished) return;
  finished = true;
  setTimeout(() => {
    loadingScreen.classList.add('fade-out');
    setTimeout(() => {
      loadingScreen.hidden = true;
    }, 600);
  }, 300);
};

// Safety net: never leave a visitor on the loading screen, even if
// every model fails to load.
setTimeout(window.finishLoading, 4000);
