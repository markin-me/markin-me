(function () {
  window.cropProfilePhoto = async function (file, { container, saveButton, signal }) {
    if (signal.aborted) return null;
    const sourceUrl = URL.createObjectURL(file);
    const bitmap = new Image();
    const releaseImage = () => { bitmap.src = ''; URL.revokeObjectURL(sourceUrl); };
    try {
      await new Promise((resolve, reject) => {
        const cleanup = () => {
          bitmap.onload = bitmap.onerror = null;
          signal.removeEventListener('abort', abort);
        };
        const abort = () => { cleanup(); resolve(); };
        bitmap.onload = () => { cleanup(); resolve(); };
        bitmap.onerror = () => { cleanup(); reject(new Error('PHOTO_DECODE_FAILED')); };
        signal.addEventListener('abort', abort, { once: true });
        bitmap.src = sourceUrl;
      });
    } catch (error) {
      releaseImage();
      throw error;
    }
    if (signal.aborted) { releaseImage(); return null; }
    return new Promise((resolve, reject) => {
      let settled = false;
      const previousText = saveButton.textContent;
      const previousHidden = saveButton.classList.contains('hidden');
      const previousDisabled = saveButton.disabled;
      const canvas = document.createElement('canvas');
      canvas.className = 'shop-profile-photo-crop';
      const mobile = window.matchMedia('(max-width: 768px)').matches;
      const scale = Math.min(1, 700 / Math.max(bitmap.width, bitmap.height));
      canvas.width = mobile ? 700 : Math.round(bitmap.width * scale);
      canvas.height = mobile ? 700 : Math.round(bitmap.height * scale);
      canvas.style.cssText = 'display:block;width:auto;height:auto;max-width:100%;max-height:58dvh;margin:auto;touch-action:none;cursor:move';
      canvas.setAttribute('aria-label', mobile ? 'Переместите фото одним или двумя пальцами. Разведите или сведите пальцы для изменения масштаба.' : 'Переместите рамку или потяните за угол для обрезки фото');
      const ctx = canvas.getContext('2d');
      const limit = Math.min(canvas.width, canvas.height);
      let size = limit * 0.75;
      let x = (canvas.width - size) / 2;
      let y = (canvas.height - size) / 2;
      let drag = null;
      const minImageScale = Math.max(size / bitmap.width, size / bitmap.height);
      let imageScale = minImageScale;
      let imageX = (canvas.width - bitmap.width * imageScale) / 2;
      let imageY = (canvas.height - bitmap.height * imageScale) / 2;
      const pointers = new Map();
      let gesture = null;
      const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
      const corners = () => [[x, y], [x + size, y], [x, y + size], [x + size, y + size]];
      function touchGeometry() {
        const points = [...pointers.values()];
        if (!points.length) return null;
        return points.length === 1 ? { cx: points[0][0], cy: points[0][1], distance: 0 }
          : { cx: (points[0][0] + points[1][0]) / 2, cy: (points[0][1] + points[1][1]) / 2,
              distance: Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) };
      }
      function resetGesture() {
        const geometry = touchGeometry();
        gesture = geometry ? { ...geometry, imageX, imageY, imageScale } : null;
      }
      function draw() {
        if (mobile) {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(bitmap, imageX, imageY, bitmap.width * imageScale, bitmap.height * imageScale);
        } else ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        ctx.fillStyle = 'rgba(0,0,0,0.65)';
        ctx.beginPath();
        ctx.rect(0, 0, canvas.width, canvas.height);
        ctx.moveTo(x + size, y + size / 2);
        ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
        ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, size, size);
        ctx.beginPath();
        for (let i = 1; i < 3; i++) {
          ctx.moveTo(x + size * i / 3, y);
          ctx.lineTo(x + size * i / 3, y + size);
          ctx.moveTo(x, y + size * i / 3);
          ctx.lineTo(x + size, y + size * i / 3);
        }
        ctx.stroke();
        ctx.fillStyle = '#fff';
        const radius = 4 * canvas.width / (canvas.getBoundingClientRect().width || canvas.width);
        corners().forEach(([cx, cy]) => {
          ctx.beginPath(); ctx.arc(cx, cy, radius, 0, Math.PI * 2); ctx.fill();
        });
      }
      function point(event) {
        const rect = canvas.getBoundingClientRect();
        return [(event.clientX - rect.left) * canvas.width / rect.width,
          (event.clientY - rect.top) * canvas.height / rect.height];
      }
      canvas.addEventListener('pointerdown', (event) => {
        if (mobile) {
          if (event.button !== 0 || settled) return;
          pointers.set(event.pointerId, point(event));
          canvas.setPointerCapture(event.pointerId);
          resetGesture();
          return;
        }
        if (drag || event.button !== 0) return;
        const [px, py] = point(event);
        const hit = 24 * canvas.width / canvas.getBoundingClientRect().width;
        const corner = corners().findIndex(([cx, cy]) => Math.hypot(px - cx, py - cy) <= hit);
        if (corner < 0 && (px < x || px > x + size || py < y || py > y + size)) return;
        drag = { id: event.pointerId, px, py, x, y, size, corner };
        canvas.setPointerCapture(event.pointerId);
      });
      canvas.addEventListener('pointermove', (event) => {
        if (mobile) {
          if (!pointers.has(event.pointerId) || !gesture || settled) return;
          pointers.set(event.pointerId, point(event));
          const current = touchGeometry();
          imageScale = gesture.distance > 0
            ? clamp(gesture.imageScale * current.distance / gesture.distance, minImageScale, minImageScale * 8)
            : gesture.imageScale;
          const ratio = imageScale / gesture.imageScale;
          imageX = clamp(current.cx - (gesture.cx - gesture.imageX) * ratio, x + size - bitmap.width * imageScale, x);
          imageY = clamp(current.cy - (gesture.cy - gesture.imageY) * ratio, y + size - bitmap.height * imageScale, y);
          draw();
          return;
        }
        if (drag?.id !== event.pointerId) return;
        const [px, py] = point(event);
        if (drag.corner < 0) {
          x = clamp(drag.x + px - drag.px, 0, canvas.width - size);
          y = clamp(drag.y + py - drag.py, 0, canvas.height - size);
        } else {
          const right = drag.corner % 2 === 1;
          const bottom = drag.corner >= 2;
          const ax = drag.x + (right ? 0 : drag.size);
          const ay = drag.y + (bottom ? 0 : drag.size);
          const delta = ((px - drag.px) * (right ? 1 : -1) + (py - drag.py) * (bottom ? 1 : -1)) / 2;
          const max = Math.min(right ? canvas.width - ax : ax, bottom ? canvas.height - ay : ay);
          size = clamp(drag.size + delta, Math.min(limit, 40), max);
          x = right ? ax : ax - size;
          y = bottom ? ay : ay - size;
        }
        draw();
      });
      const endPointer = (event) => {
        if (mobile) { if (pointers.delete(event.pointerId)) resetGesture(); }
        else if (drag?.id === event.pointerId) drag = null;
      };
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, endPointer);
      function finish(result, error) {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', cancel);
        saveButton.removeEventListener('click', save);
        saveButton.textContent = previousText;
        saveButton.classList.toggle('hidden', previousHidden);
        saveButton.disabled = previousDisabled;
        canvas.remove();
        releaseImage();
        if (error) reject(error);
        else resolve(result);
      }
      const cancel = () => finish(null);
      const save = async (event) => {
          event.preventDefault();
          if (settled || saveButton.disabled) return;
          saveButton.disabled = true;
          try {
            const output = document.createElement('canvas');
            output.width = output.height = 512;
            if (mobile) {
              output.getContext('2d').drawImage(bitmap,
                (x - imageX) / imageScale, (y - imageY) / imageScale,
                size / imageScale, size / imageScale, 0, 0, 512, 512);
            } else output.getContext('2d').drawImage(bitmap,
                x * bitmap.width / canvas.width, y * bitmap.height / canvas.height,
                size * bitmap.width / canvas.width, size * bitmap.height / canvas.height, 0, 0, 512, 512);
            const blob = await new Promise((done) => output.toBlob(done, 'image/png'));
            if (!blob) throw new Error('PHOTO_CROP_FAILED');
            finish(new File([blob], 'profile-photo.png', { type: 'image/png' }));
          } catch (error) { finish(null, error); }
      };
      try {
        container.prepend(canvas);
        saveButton.textContent = 'Сохранить';
        saveButton.classList.remove('hidden');
        saveButton.disabled = false;
        saveButton.addEventListener('click', save);
        signal.addEventListener('abort', cancel, { once: true });
        draw();
      } catch (error) {
        finish(null, error);
      }
    });
  };
})();
