// Produtos: anexos ("Anexar documentos" do desktop, anexos_produto + anexos_produto_itens) e produtos destacados na
// listagem (Mais ações > Destacar, DESTACAR_GRID). PDFs gerados aqui mesmo (nada de arquivo externo); um anexo entra
// direto no banco como o desktop grava (data antiga) e os demais pela API, para o histórico do produto ter a inclusão,
// a troca de descrição e o destaque reais. Tudo fictício, para os testes e os prints da wiki. Reexecutável.
const u = require('./util');

/** PDF pequeno de uma página (pdfkit, já usado pela API). */
function pdf(titulo, linhas) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const partes = [];
    doc.on('data', (p) => partes.push(p));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.fontSize(18).text(titulo).moveDown();
    doc.fontSize(11);
    linhas.forEach((l) => doc.text(l).moveDown(0.5));
    doc.moveDown().fontSize(9).fillColor('#666').text('Documento fictício gerado para o ambiente de demonstração do SAX Web.');
    doc.end();
  });
}

/** Inclui pela API (multipart, como a tela); sem a rota (API demo antiga), grava direto como o desktop. */
async function incluirAnexo(produto, descricao, nome, conteudo, item) {
  const { gerar, tokenAplicacao } = require('../token');
  const form = new FormData();
  form.append('descricao', descricao);
  form.append('arquivo', new Blob([conteudo], { type: 'application/pdf' }), nome);
  const r = await fetch(`${u.API}/produto/${produto}/anexos`, { method: 'POST', headers: { 'token-api-sax': await tokenAplicacao(), 'x-access-token': gerar(1) }, body: form }).catch(() => null);
  if (r && r.ok) return (await r.json()).id;
  return gravarDireto(produto, item, descricao, conteudo, u.dia(0));
}

async function gravarDireto(produto, item, descricao, conteudo, data) {
  const id = await u.inserir('principal', 'anexos_produto', [{ PRODUTO_ID: produto, ITEM: item, DESCRICAO: descricao, TIPO_ARQUIVO: '.PDF', DATA_CADASTRO: data, DATA_ALTERACAO: data }]);
  await u.inserir('principal', 'anexos_produto_itens', [{ ANEXO_ID: id, CONTEUDO: conteudo }]);
  return id;
}

async function gerar() {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'anexos_produto'))) return;
  const produtos = await u.sql(`SELECT CODIGO, TRIM(DESCRICAO) descricao FROM ${T('publico', 'cad_prod')} WHERE CODIGO IN (1, 8, 9, 10) ORDER BY CODIGO`);
  const de = (codigo) => produtos.find((p) => Number(p.CODIGO) === codigo);
  const tubo = de(9) || produtos[0];
  if (!tubo) return;
  const tuboEsgoto = de(10);
  const codigos = [tubo, tuboEsgoto].filter(Boolean).map((p) => p.CODIGO);
  await u.sql(`DELETE FROM ${T('principal', 'anexos_produto_itens')} WHERE ANEXO_ID IN (SELECT ID FROM ${T('principal', 'anexos_produto')} WHERE PRODUTO_ID IN (?))`, [codigos]);
  await u.sql(`DELETE FROM ${T('principal', 'anexos_produto')} WHERE PRODUTO_ID IN (?)`, [codigos]);

  // Anexo "do desktop": gravado direto, com data antiga
  const certificado = await pdf('Certificado de conformidade', [`Produto: ${tubo.descricao}`, 'Norma ABNT NBR 5648 — tubos e conexões de PVC-U.', 'Lote avaliado: 2026/07 · Validade: 24 meses.']);
  await gravarDireto(tubo.CODIGO, 1, 'Certificado de conformidade', certificado, u.dia(-180));

  // Pela API (histórico real): ficha técnica e manual; a descrição do manual é trocada depois
  const ficha = await pdf('Ficha técnica', [`Produto: ${tubo.descricao}`, 'Diâmetro externo: 25 mm · Parede: 1,7 mm.', 'Pressão de serviço: 7,5 kgf/cm² a 20 °C.', 'Cor: marrom · Ponta e bolsa soldável.']);
  await incluirAnexo(tubo.CODIGO, 'Ficha técnica', 'ficha-tecnica.pdf', ficha, 2);
  const manual = await pdf('Manual de instalação', [`Produto: ${tubo.descricao}`, '1. Corte o tubo no esquadro e lixe a ponta.', '2. Limpe com solução preparadora.', '3. Aplique o adesivo e encaixe sem girar.']);
  const idManual = await incluirAnexo(tubo.CODIGO, 'Manual', 'manual.pdf', manual, 3);
  if (idManual) await u.api('PUT', `/produto/${tubo.CODIGO}/anexos/${idManual}`, { descricao: 'Manual de instalação' }, { tolerar: true });
  if (tuboEsgoto) {
    const catalogo = await pdf('Catálogo de conexões de esgoto', [`Produto: ${tuboEsgoto.descricao}`, 'Linha série normal, 40 a 150 mm.']);
    await incluirAnexo(tuboEsgoto.CODIGO, 'Catálogo do fabricante', 'catalogo.pdf', catalogo, 1);
  }

  // Destacados na listagem (Mais ações > Destacar): cimento e bloco de concreto, pela API (com o histórico)
  for (const p of [de(1), de(8)].filter(Boolean)) {
    const r = await u.api('PUT', `/produto/${p.CODIGO}/destaque`, { destacar: true }, { tolerar: true });
    if (!r) await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET DESTACAR_GRID = 'S' WHERE CODIGO = ?`, [p.CODIGO]);
  }
}

module.exports = { gerar };
