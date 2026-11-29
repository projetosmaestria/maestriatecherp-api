// Orçamento de venda, itens M (29/11/2026): anexos, anexo obrigatório pelo tipo de pedido, PDF no e-mail e
// "Atualizar custos e valores". Tudo fictício:
//   - orçamento em aberto do cliente 2 com dois anexos (PDF "Planta da obra - fictícia" e PNG "Croqui"), pela API;
//   - orçamento em aberto com o tipo de pedido "Bonificação" (16, anexo obrigatório) e sem anexo: o Finalizar recusa;
//   - empresa 1 com o PDF do orçamento no e-mail (RELATORIO_ORCAMENTO_ANEXO_EMAIL) e "Perguntar" para preços e custos;
//   - custo médio do cimento (1) e da argamassa (2) e o preço da massa corrida (8) na tabela 1 mudados depois dos
//     orçamentos, para a prévia de "Atualizar custos e valores" mostrar o antes e o depois.
// Sozinho: node demo/dados/orcamento_itens_m.js (precisa da API demo no ar). Reexecutável (os custos e o preço sobem de novo).
const u = require('./util');

// PDF mínimo válido de uma página com um texto (fictício)
function pdfFicticio(texto) {
  const conteudo = `BT /F1 18 Tf 72 720 Td (${texto}) Tj ET`;
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const posicoes = [];
  objetos.forEach((o, i) => { posicoes.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${posicoes.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1').toString('base64');
}

// PNG 1x1 azul (fictício)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhQH+X0Q3ZwAAAABJRU5ErkJggg==';

async function gerar(ctx) {
  const T = u.T;
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET RELATORIO_ORCAMENTO_ANEXO_EMAIL = 'S', ATUALIZA_PRECO_ORCAMENTO_PEDIDO = 'PERGUNTAR',
    ATUALIZA_CUSTO_ORCAMENTO_PEDIDO = 'PERGUNTAR' WHERE FILIAL = 1`);
  await u.sql(`UPDATE ${T('principal', 'parametros')} SET OBRIGATORIO_ANEXO_PEDIDO = 'S'`);
  await u.sql(`UPDATE ${T('publico', 'tipos_pedidos')} SET OBRIGATORIO_ANEXO_PEDIDO = 'S' WHERE CODIGO = 16`);

  // Orçamento em aberto do cliente 2 (o primeiro de pedidos_venda.js) com dois anexos
  const [orc] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE TIPO = '1' AND SITUACAO = 'EA' AND CLIENTE = 2 AND FILIAL = 1 ORDER BY CODIGO LIMIT 1`);
  if (orc) {
    const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'anexo_pedido')} WHERE PEDIDO_ID = ?`, [orc.c]);
    if (!ja.qtd) {
      await u.api('POST', `/pedidos_venda/${orc.c}/anexos`, {
        arquivos: [
          { nome: 'Planta da obra - ficticia.pdf', descricao: 'Planta da obra (fictícia)', conteudo: pdfFicticio('Planta da obra - documento ficticio do ambiente demo') },
          { nome: 'Croqui.png', descricao: 'Croqui da entrega', conteudo: PNG },
        ],
      }, { tolerar: true });
    }
  } else ctx.avisos.push('Itens M: orçamento em aberto do cliente 2 não encontrado (sem anexos de exemplo).');

  // Orçamento com tipo de pedido que exige anexo, sem anexo (o Finalizar mostra a pendência)
  const [bonif] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE TIPO = '1' AND SITUACAO = 'EA' AND TIPO_PEDIDO = 16 LIMIT 1`);
  if (!bonif) {
    const [setor] = await u.sql(`SELECT SETOR s FROM ${T('principal', 'cad_orca')} WHERE FILIAL = 1 AND SETOR > 0 LIMIT 1`);
    await u.api('POST', '/pedidos_venda', {
      tipo: 1, filial_id: 1, cliente_id: 3, vendedor_id: 2, setor_id: setor ? setor.s : 0, tipo_pedido_id: 16, contato: 'Compras',
      produtos: [{ produto: 17, quantidade: 6 }, { produto: 18, quantidade: 10 }],
      observacoes: 'Bonificação combinada com o cliente (fictícia): precisa do termo assinado em anexo para virar pedido.',
    }, { tolerar: true });
  }

  // Custos e preço mudados depois dos orçamentos (para "Atualizar custos e valores" ter o que mostrar)
  await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ROUND(CUSTO_MEDIO * 1.06, 4) + 0.5, ULT_CUSTO = ROUND(ULT_CUSTO * 1.08, 4) + 0.5 WHERE CODIGO IN (1, 2)`); // precos-somente-leitura
  await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} SET PRECO = ROUND(PRECO * 1.05, 2) WHERE PRODUTO = 8 AND TABELA = 1`); // precos-somente-leitura
  ctx.contagem['Orçamento: anexos e atualização'] = orc ? 2 : 1;
}

module.exports = { gerar };

if (require.main === module) {
  const ctx = { avisos: [], contagem: {} };
  u.prepararApi().then(() => gerar(ctx)).then(async () => {
    console.log('ok', ctx.contagem, ctx.avisos, u.falhas);
    await u.fechar();
  }).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
