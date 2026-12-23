// PPCP > Ordens de produção: características e imagens da ordem, PELA API. A grade de proteção (PCP-08) ganha as
// características no cadastro do produto; uma OP aberta (lote L-2612-CAR) nasce com elas, com o comprimento mudado só na
// ordem e a cor incluída, e recebe duas imagens (desenho e detalhe da solda) e uma ficha técnica em PDF. Tudo desenhado
// aqui, sem arquivo externo. Roda depois de dados/ppcp.js e dados/caracteristicas.js. Reexecutável: não repete a OP.
//   node demo/dados/ppcp_caracteristicas_imagens.js
const u = require('./util');

const PRODUTO = { Comprimento: '1200,0000000', Altura: '100,0000000', Espessura: '3,0000000', Material: 'Aço carbono' };
const LOTE = 'L-2612-CAR';

const moldura = (conteudo, titulo) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#fff"/><rect x="20" y="20" width="1160" height="860" fill="none" stroke="#375265" stroke-width="4"/>${conteudo}<text x="600" y="850" font-family="Helvetica" font-size="32" text-anchor="middle" fill="#375265">${titulo}</text></svg>`);
const barras = Array.from({ length: 9 }, (_, i) => `<rect x="${270 + i * 80}" y="190" width="14" height="500" fill="#8796a5"/>`).join('');
const DESENHO = moldura(`<rect x="200" y="170" width="800" height="540" fill="none" stroke="#2b3a4a" stroke-width="22"/>${barras}<path d="M200 130H1000M200 115V145M1000 115V145M130 170V710M115 170H145M115 710H145" stroke="#c0392b" stroke-width="4"/><text x="600" y="110" font-family="Helvetica" font-size="34" text-anchor="middle" fill="#c0392b">1200 mm</text><text x="95" y="450" font-family="Helvetica" font-size="34" text-anchor="middle" fill="#c0392b" transform="rotate(-90 95 450)">1000 mm</text>`, 'Grade de proteção - vista frontal');
const SOLDA = moldura('<rect x="180" y="420" width="840" height="110" fill="#8796a5"/><rect x="540" y="130" width="120" height="290" fill="#2b3a4a"/><path d="M440 420L540 320V420ZM760 420L660 320V420Z" fill="#e67e22"/><text x="800" y="350" font-family="Helvetica" font-size="34" fill="#e67e22">Filete 3 mm, dois lados</text>', 'Detalhe da solda das barras');

/** PDF de uma página com texto simples (sem biblioteca). */
function pdf(linhas) {
  const texto = `BT /F1 16 Tf 60 780 Td 24 TL ${linhas.map((l) => `(${l}) Tj T*`).join(' ')} ET`;
  const objetos = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${texto.length} >>\nstream\n${texto}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let corpo = '%PDF-1.4\n';
  const posicoes = objetos.map((o, i) => { const p = corpo.length; corpo += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const inicio = corpo.length;
  corpo += `xref\n0 6\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${inicio}\n%%EOF`;
  return Buffer.from(corpo, 'latin1');
}

async function enviar(op, conteudo, tipo, nome, descricao) {
  const form = new FormData();
  form.append('descricao', descricao);
  form.append('foto', new Blob([conteudo], { type: tipo }), nome);
  await u.apiForm(`/ordens_producao/${op}/imagens`, form);
}

async function gerar(ctx = {}) {
  const T = u.T;
  const [grade] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE NUM_ORIGINAL = 'PCP-08' LIMIT 1`);
  const cad = Object.fromEntries((await u.sql(`SELECT CODIGO c, TRIM(DESCRICAO) d FROM ${T('publico', 'caracteristicas')}`)).map((l) => [l.d, l.c]));
  if (!grade || !cad.Comprimento || !cad.Cor) { if (ctx.avisos) ctx.avisos.push('Características da OP: rode antes dados/ppcp.js e dados/caracteristicas.js (etapa ignorada).'); return { ignorado: true }; }
  for (const [nome, valor] of Object.entries(PRODUTO)) await u.sql(`INSERT IGNORE INTO ${T('publico', 'carac_prod')} (PRODUTO, CARAC, VALOR, MULT) VALUES (?, ?, ?, 'N')`, [grade.c, cad[nome], valor]);
  const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE = ? LIMIT 1`, [LOTE]);
  if (ja) return { ordem: ja.c };
  const prep = await u.api('GET', `/ordens_producao/preparar?produto=${grade.c}&quantidade=6`);
  const op = await u.api('POST', '/ordens_producao', { produto: grade.c, quantidade: 6, inicio: `${u.dia(1)} 08:00`, lote: LOTE, observacoes: 'Demonstração: características e imagens da ordem.' });
  await u.api('PUT', `/ordens_producao/${op.codigo}`, {
    caracteristicas: [...prep.caracteristicas.map((c) => ({ caracteristica: c.caracteristica, valor: c.descricao === 'Comprimento' ? 1180 : c.valor })), { caracteristica: cad.Cor, valor: 'Preto fosco' }],
  });
  const sharp = require('sharp');
  await enviar(op.codigo, await sharp(DESENHO).png().toBuffer(), 'image/png', 'desenho.png', 'Desenho com as medidas');
  await enviar(op.codigo, await sharp(SOLDA).jpeg().toBuffer(), 'image/jpeg', 'solda.jpg', 'Detalhe da solda');
  await enviar(op.codigo, pdf(['Ficha tecnica - Grade de protecao', 'Aco carbono 3 mm', 'Pintura eletrostatica preto fosco', 'Documento ficticio de demonstracao']), 'application/pdf', 'ficha.pdf', 'Ficha técnica');
  if (ctx.contagem) ctx.contagem['características e imagens da OP'] = `OP ${op.codigo}`;
  return { ordem: op.codigo };
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    console.log('Características e imagens da OP:', JSON.stringify(await gerar(ctx)));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
