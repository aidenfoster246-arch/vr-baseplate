import * as THREE from 'three';

/** A few words that float in front of you for a moment, a bit below where you look. */
export function makeHint(head) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 128;
  const pen = canvas.getContext('2d'), texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.0775), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, opacity: 0 }));
  panel.position.set(0, -0.23, -0.95);
  panel.rotation.x = -0.2;
  panel.renderOrder = 990;
  panel.visible = false;
  head.add(panel);
  let left = 0, now = '';
  return {
    get text() { return left > 0 ? now : ''; },
    say(text, seconds = 3.5) {
      left = seconds;
      if (text === now) return;
      now = text;
      pen.clearRect(0, 0, 1024, 128);
      let size = 52;
      do pen.font = `700 ${size}px system-ui, Roboto, sans-serif`; while (pen.measureText(text).width > 940 && --size > 20);
      const wide = pen.measureText(text).width + 70;
      pen.fillStyle = '#11181acc';
      pen.beginPath();
      pen.roundRect(512 - wide / 2, 16, wide, 96, 48);
      pen.fill();
      pen.fillStyle = '#eef2e6';
      pen.textAlign = 'center';
      pen.fillText(text, 512, 64 + size * 0.35);
      texture.needsUpdate = true;
    },
    update(seconds) {
      left -= seconds;
      const wanted = left > 0 ? 1 : 0;
      panel.material.opacity += (wanted - panel.material.opacity) * Math.min(seconds * 8, 1);
      panel.visible = panel.material.opacity > 0.02;
    },
  };
}
