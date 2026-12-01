const u = require('./util');

/*
 * Laudo técnico da OS de "Manutenção corretiva" do demo (tipo de OS que exige laudo), pela API (PUT /pedidos_venda/:id/laudo
 * e POST .../laudo/fotos), para o histórico ter a inclusão e uma alteração reais. As fotos são desenhos gerados aqui
 * (sharp a partir de SVG): nada de foto real. Usado nos prints do post "SAX Web: ordens de serviço".
 */

const DESENHOS = [
  ['Chuveiro aberto - resistência rompida', '#e8eef5', `
    <rect x="250" y="70" width="300" height="420" rx="40" fill="#cfd8e3" stroke="#5b6b7f" stroke-width="6"/>
    <circle cx="400" cy="210" r="90" fill="#f4f6f9" stroke="#5b6b7f" stroke-width="6"/>
    <path d="M330 210 q35 -40 70 0 t70 0" fill="none" stroke="#c0392b" stroke-width="10"/>
    <line x1="395" y1="190" x2="410" y2="230" stroke="#2c3e50" stroke-width="8"/>
    <rect x="320" y="360" width="160" height="80" rx="10" fill="#f4f6f9" stroke="#5b6b7f" stroke-width="5"/>`],
  ['Quadro de distribuição - disjuntor de 32 A', '#eef3ea', `
    <rect x="180" y="60" width="440" height="460" rx="16" fill="#dfe6dc" stroke="#4d5f4a" stroke-width="6"/>
    ${[0, 1, 2, 3, 4].map((i) => `<rect x="${230 + i * 72}" y="150" width="50" height="120" rx="6" fill="${i === 2 ? '#e67e22' : '#f7f9f6'}" stroke="#4d5f4a" stroke-width="4"/>`).join('')}
    ${[0, 1, 2, 3, 4].map((i) => `<rect x="${230 + i * 72}" y="320" width="50" height="120" rx="6" fill="#f7f9f6" stroke="#4d5f4a" stroke-width="4"/>`).join('')}`],
  ['Medição da tensão na tomada - 221 V', '#f5efe6', `
    <rect x="270" y="80" width="260" height="400" rx="30" fill="#f3c55a" stroke="#7a5b16" stroke-width="6"/>
    <rect x="305" y="120" width="190" height="110" rx="8" fill="#2d3a2e"/>
    <text x="400" y="200" font-family="DejaVu Sans, Arial" font-size="64" fill="#9ef0a6" text-anchor="middle">221 V</text>
    <circle cx="400" cy="330" r="70" fill="#fdf3d8" stroke="#7a5b16" stroke-width="6"/>
    <line x1="400" y1="330" x2="440" y2="290" stroke="#7a5b16" stroke-width="8"/>`],
];

async function imagem(titulo, fundo, desenho) {
  const sharp = require('sharp');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
    <rect width="800" height="600" fill="${fundo}"/>${desenho}
    <rect x="0" y="540" width="800" height="60" fill="rgba(0,0,0,0.55)"/>
    <text x="24" y="580" font-family="DejaVu Sans, Arial" font-size="26" fill="#fff">${titulo}</text></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer();
}

async function gerar(ctx) {
  const T = u.T;
  const [os] = await u.sql(`SELECT o.CODIGO, o.TECNICO_EXECUCAO_OS_ID TECNICO FROM ${T('principal', 'cad_orca')} o
      JOIN ${T('publico', 'tipos_os')} t ON t.CODIGO = o.TIPO_OS WHERE o.TIPO = '3' AND TRIM(t.DESCRICAO) = 'Manutenção corretiva' ORDER BY o.CODIGO LIMIT 1`);
  if (!os) { (ctx && ctx.avisos ? ctx.avisos : []).push('laudo técnico: nenhuma OS de manutenção corretiva no demo'); return 0; }
  await u.sql(`DELETE FROM ${T('principal', 'fotos_laudo')} WHERE LAUDO = ?`, [os.CODIGO]);
  await u.sql(`DELETE FROM ${T('principal', 'laudo_orca')} WHERE CODIGO = ?`, [os.CODIGO]);

  const tecnico = Number(os.TECNICO) || 1;
  const base = { tecnico, data: u.dia(-1), hora: '14:20' };
  await u.api('PUT', `/pedidos_venda/${os.CODIGO}/laudo`, { ...base, descricao: 'Chuveiro sem aquecer. Resistência rompida.' });
  await u.api('PUT', `/pedidos_venda/${os.CODIGO}/laudo`, {
    ...base,
    descricao: 'Chuveiro sem aquecer na posição inverno.\n\n'
      + 'Diagnóstico: resistência rompida e disjuntor de 32 A aquecido no quadro de distribuição. Tensão na tomada: 221 V (normal).\n\n'
      + 'Recomendações: trocar a resistência por uma de 5.500 W, reapertar os bornes do disjuntor e trocar o cabo do circuito para 6 mm².',
  });

  const { gerar: token, tokenAplicacao } = require('../token');
  const cabecalhos = { 'token-api-sax': await tokenAplicacao(), 'x-access-token': token(1) };
  let fotos = 0;
  for (const [titulo, fundo, desenho] of DESENHOS) {
    const form = new FormData();
    form.append('foto', new Blob([await imagem(titulo, fundo, desenho)], { type: 'image/jpeg' }), `${titulo}.jpg`);
    const r = await fetch(`${u.API}/pedidos_venda/${os.CODIGO}/laudo/fotos`, { method: 'POST', headers: cabecalhos, body: form });
    if (r.ok) fotos++; else u.falhas.push(`POST laudo/fotos -> ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  if (ctx && ctx.contagem) ctx.contagem['Laudo técnico (fotos)'] = fotos;
  return fotos;
}

module.exports = { gerar };
