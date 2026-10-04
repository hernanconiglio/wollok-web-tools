// Carga el juego demo 3D en el harness de wollok-web-tools (LocalGame).
// Las imágenes se pasan como data: URLs (FileReader.readAsDataURL) a propósito:
// sketch.ts le agrega "?cb=<timestamp>" a toda URL que no empiece con "data:", y eso rompe
// silenciosamente las URLs blob: de URL.createObjectURL (la imagen cae al fallback).
const parent = document.getElementById('game')

const IMAGENES = [
  'paredPiedra.png', 'paredAzul.png', 'soldado.png', 'soldadoCaido.png', 'arma.png', 'armaFuego.png'
]

const cargarImagen = (nombre) =>
  fetch(nombre)
    .then(r => r.blob())
    .then(blob => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve({ possiblePaths: [nombre], url: reader.result })
      reader.onerror = reject
      reader.readAsDataURL(blob)
    }))

Promise.all([
  fetch('raycaster.txt').then(r => r.text()),
  ...IMAGENES.map(cargarImagen),
]).then(([content, ...images]) => ({
  main: 'raycaster',
  sources: [{ name: 'raycaster.wlk', content }],
  images,
  sounds: [{ possiblePaths: ['disparo.wav'], url: './disparo.wav' }],
})).then(project => new LocalGame(project).start(parent))
