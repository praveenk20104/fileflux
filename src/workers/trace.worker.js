import ImageTracer from 'imagetracerjs';

self.onmessage = (e) => {
  try {
    const { data, options } = e.data;
    const svg = ImageTracer.imagedataToSVG(data, { ...options, viewbox: false, desc: false });
    self.postMessage({ svg });
  } catch (err) {
    self.postMessage({ error: err.message || String(err) });
  }
};
