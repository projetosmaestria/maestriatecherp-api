// Fotos das marcas de produto (cadastro de marcas): logotipo e materiais desenhados aqui mesmo (nada de arquivo
// externo nem marca real), gravados no banco como o desktop com "Imagem no banco de dados" — para os testes e os
// prints da wiki. Tintas Aurora com três fotos e Hidrotec com uma.
const u = require('./util');

/** Imagem JPG desenhada por código: faixa colorida com o nome da marca e o assunto. */
async function imagem(nome, assunto, cor, forma) {
  const sharp = require('sharp');
  const desenho = {
    logo: `<circle cx="320" cy="170" r="95" fill="${cor}"/><circle cx="320" cy="170" r="55" fill="#ffffff" opacity=".85"/>`,
    lata: `<rect x="230" y="70" width="180" height="210" rx="14" fill="${cor}"/><rect x="230" y="125" width="180" height="70" fill="#ffffff" opacity=".8"/>`,
    expositor: `<rect x="140" y="80" width="360" height="200" fill="#ffffff" stroke="${cor}" stroke-width="10"/><rect x="170" y="110" width="90" height="140" fill="${cor}" opacity=".8"/><rect x="275" y="110" width="90" height="140" fill="${cor}" opacity=".6"/><rect x="380" y="110" width="90" height="140" fill="${cor}" opacity=".4"/>`,
  }[forma];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420">
    <rect width="640" height="420" fill="#eef2f5"/>
    ${desenho}
    <text x="320" y="345" font-family="Arial, sans-serif" font-size="34" font-weight="bold" text-anchor="middle" fill="#1f2937">${nome}</text>
    <text x="320" y="385" font-family="Arial, sans-serif" font-size="20" text-anchor="middle" fill="#4b5563">${assunto}</text>
  </svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer();
}

async function gerar() {
  const T = u.T;
  const marcas = await u.sql(`SELECT CODIGO, TRIM(DESCRICAO) nome FROM ${T('publico', 'cad_pmar')} WHERE DESCRICAO IN ('Tintas Aurora', 'Hidrotec')`);
  const aurora = marcas.find((m) => m.nome === 'Tintas Aurora');
  const hidro = marcas.find((m) => m.nome === 'Hidrotec');
  if (!aurora || !hidro) return;
  await u.sql(`DELETE FROM ${T('publico', 'fotos_marca')} WHERE MARCA IN (?)`, [[aurora.CODIGO, hidro.CODIGO]]);
  const fotos = [
    [aurora, 1, 'Logotipo', await imagem('Tintas Aurora', 'Logotipo', '#e07a5f', 'logo')],
    [aurora, 2, 'Linha acrílica premium', await imagem('Tintas Aurora', 'Linha acrílica premium', '#3d85c6', 'lata')],
    [aurora, 3, 'Expositor da loja', await imagem('Tintas Aurora', 'Expositor da loja', '#81b29a', 'expositor')],
    [hidro, 1, 'Logotipo', await imagem('Hidrotec', 'Logotipo', '#2a9d8f', 'logo')],
  ];
  await u.inserir('publico', 'fotos_marca', fotos.map(([m, seq, descricao, foto]) => ({ MARCA: m.CODIGO, SEQ: seq, DESCRICAO: descricao, FOTO: foto })));
}

module.exports = { gerar };
