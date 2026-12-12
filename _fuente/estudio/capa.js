// Producción de LOOPA: las capas flotantes (menús, editores, el fantasma de
// arrastre) se dibujan fuera del árbol de la pantalla. Van a una capa propia
// con la clase .estudio, para que tengan los estilos de producción sin que
// esos estilos toquen el resto de LOOPA.
const capaEstudio = () => {
  let c = document.getElementById('estudio-capa');
  if (!c) {
    c = document.createElement('div');
    c.id = 'estudio-capa';
    c.className = 'estudio';
    // .estudio trae height: 100% (el html/body de FRAME) y la capa va después
    // de #root: el body quedaba con el doble de alto y, si algo llevaba un
    // botón a la vista (foco con Tab), toda la app se corría hacia arriba sin
    // poder volver. Sin alto, las capas flotantes se dibujan igual.
    c.style.height = '0';
    document.body.appendChild(c);
  }
  return c;
};
