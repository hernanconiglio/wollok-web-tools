const parent = document.getElementById('game')

const cargarImagen = (nombre) =>
    fetch(nombre)
        .then(response => response.blob())
        .then(blob => new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve({ possiblePaths: [nombre], url: reader.result })
            reader.onerror = reject
            reader.readAsDataURL(blob)
        }))

Promise.all([
    fetch('mouseDemo.txt').then(response => response.text()),
    cargarImagen('elmer.png'),
    cargarImagen('lucas.png'),
    cargarImagen('lucas_enojado.png'),
])
    .then(([content, elmerImg, lucasImg, lucasEnojadoImg]) => ({
        main: 'mouseDemo',
        sources: [{ name: 'mouseDemo.wlk', content }],
        images: [elmerImg, lucasImg, lucasEnojadoImg],
        sounds: [],
    }))
    .then(project => new LocalGame(project).start(parent))