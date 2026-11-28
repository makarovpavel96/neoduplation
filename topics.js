const cases = document.querySelector(".job .topics");
const gallery = document.querySelector(".job__media");
const bridge = gallery.querySelector(".case-bridge");
const desktop = matchMedia("(min-width: 768px)");
const artwork = new Map();
let activePanel = cases.querySelector(".case-panel:not([inert])");
let selection = 0;

// Keep inline images in their panels so both mobile panels can animate at once.
for (const inline of cases.querySelectorAll(".case-image")) {
  const frame = document.createElement("img");
  frame.dataset.src = inline.dataset.src;
  frame.alt = inline.alt;
  frame.width = Number(inline.getAttribute("width"));
  frame.height = Number(inline.getAttribute("height"));
  frame.setAttribute("aria-hidden", "true");
  gallery.append(frame);
  artwork.set(inline.closest(".case-panel"), frame);
}

function loadFrame(frame) {
  if (frame.hasAttribute("src")) return;
  if (frame.dataset.srcset) frame.srcset = frame.dataset.srcset;
  frame.src = frame.dataset.src;
}

function showFrame(target) {
  for (const frame of gallery.children) {
    frame.classList.toggle("is-visible", frame === target);
    frame.setAttribute("aria-hidden", String(frame !== target || frame === bridge));
  }
}

async function updateGallery() {
  const request = ++selection;
  if (!desktop.matches) {
    const inline = activePanel?.querySelector(".case-image");
    if (inline) loadFrame(inline);
    showFrame(null);
    return;
  }

  const target = artwork.get(activePanel);
  if (!target) {
    showFrame(null);
    return;
  }

  loadFrame(target);
  if (target.complete && target.naturalWidth) {
    showFrame(target);
    return;
  }

  // Give cached images a chance to decode before painting the preview.
  const preview = requestAnimationFrame(() => {
    if (request !== selection) return;
    loadFrame(bridge);
    showFrame(bridge);
  });
  try {
    await target.decode();
    if (request === selection) showFrame(target);
  } catch {
    if (request === selection) {
      showFrame(null);
      target.removeAttribute("src");
    }
  } finally {
    cancelAnimationFrame(preview);
  }
}

cases.addEventListener("click", event => {
  const button = event.target.closest("button[aria-controls]");
  if (!button) return;

  const panel = document.getElementById(button.getAttribute("aria-controls"));
  const previous = activePanel;
  activePanel = previous === panel ? null : panel;
  if (previous) {
    cases.querySelector('[aria-expanded="true"]').setAttribute("aria-expanded", "false");
    previous.inert = true;
  }
  if (activePanel) {
    button.setAttribute("aria-expanded", "true");
    activePanel.inert = false;
  }
  updateGallery();
});

const nearby = new IntersectionObserver(entries => {
  if (desktop.matches && entries.some(entry => entry.isIntersecting)) {
    loadFrame(bridge);
    bridge.decode().catch(() => {}); // The preview is optional.
    nearby.disconnect();
  }
}, { rootMargin: "200px 0px" });

function updateViewport() {
  nearby.disconnect();
  if (desktop.matches && !bridge.hasAttribute("src")) nearby.observe(cases);
  updateGallery();
}

desktop.addEventListener("change", updateViewport);
updateViewport();

function selectReview(event) {
  const reviews = event.currentTarget;
  const selected = event.target.closest("button[aria-controls]");
  if (!selected) return;

  const opening = selected.getAttribute("aria-expanded") !== "true";
  for (const button of reviews.querySelectorAll("button[aria-controls]")) {
    const expanded = opening && button === selected;
    button.setAttribute("aria-expanded", String(expanded));
    document.getElementById(button.getAttribute("aria-controls")).inert = !expanded;
  }
}

document.querySelector(".reviews").addEventListener("click", selectReview);
