/* Dirección vieja (GitHub Pages) → https://pohl-taller.web.app
   Los clientes con un link de seguimiento pasan directo; el sistema y el panel pasan por pase.html,
   que lleva lo guardado en este equipo. Sin internet, y si todavía no se pasó, se sigue trabajando acá. */
(function () {
  if (location.hostname !== 'cesar385.github.io') return;
  var pag = location.pathname.split('/').pop() || 'index.html', pasado = null, quedar = null;
  try { pasado = localStorage.getItem('pohl_pasado'); quedar = sessionStorage.getItem('pohl_quedarse'); } catch (e) {}
  var datos = /^(index|dueno|version-anterior)\.html$/.test(pag);
  if (!pasado && datos && (quedar || !navigator.onLine)) return;
  document.write('<plaintext style="display:none">');
  location.replace(datos && !pasado ? 'pase.html#ir=' + encodeURIComponent(pag + location.hash) : 'https://pohl-taller.web.app/' + (pag === 'index.html' ? '' : pag) + location.hash);
})();
