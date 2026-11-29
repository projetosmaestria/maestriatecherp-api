// Orçamento de venda, itens M (29/11/2026): anexos, anexo obrigatório pelo tipo de pedido, PDF no e-mail e
// "Atualizar custos e valores". Tudo fictício:
//   - orçamento em aberto do cliente 2 com dois anexos (PDF "Planta da obra - fictícia" e PNG "Croqui"), pela API;
//   - orçamento em aberto com o tipo de pedido "Bonificação" (16, anexo obrigatório) e sem anexo: o Finalizar recusa;
//   - empresa 1 com o PDF do orçamento no e-mail (RELATORIO_ORCAMENTO_ANEXO_EMAIL) e "Perguntar" para preços e custos;
//   - preços e custos fixos dos produtos dos orçamentos em aberto (PRECOS abaixo): o preço de tabela de alguns subiu
//     de 4% a 7% depois do orçamento e o custo médio subiu um pouco; o custo fica sempre abaixo do preço. Os itens
//     dos orçamentos em aberto ganham o custo da época (antes), para a prévia de "Atualizar custos e valores" mostrar o
//     antes e o depois.
// Sozinho: node demo/dados/orcamento_itens_m.js (precisa da API demo no ar). Reexecutável: grava sempre os mesmos
// valores (não soma nem multiplica o que já está no banco).
const u = require('./util');

// produto -> [preço na tabela 1 hoje, custo médio na época do orçamento, custo médio hoje]. Os produtos são os dos
// orçamentos em aberto de pedidos_venda.js (preço do orçamento entre parênteses). O preço do cliente é o da tabela 1
// com o acréscimo da forma de pagamento (orçamento 1: +12,1%; orçamento 3: +7,6%) ou o da tabela 2 com o desconto do
// cliente (orçamento 2); os valores abaixo fazem os itens dos orçamentos 1 a 3 subirem de 4% a 7% na prévia. Os
// produtos que só aparecem nos outros orçamentos têm custo igual na época e hoje.
const PRECOS = {
  1: [40.55, 30.4, 31.9], //    Cimento CP II-E 32 50 kg (42,90)
  2: [24.25, 15.8, 16.6], //    Argamassa colante AC-I 20 kg (24,50)
  8: [4.15, 2.9, 3.05], //     Bloco de concreto 14 x 19 x 39 (4,35)
  41: [185.2, 96.0, 99.8], //  Tinta acrílica premium fosca - Branco/3,6 L (149,90)
  27: [38.3, 19.2, 20.1], //   Rolo de lã 23 cm com cabo (32,50)
  14: [340.5, 231.0, 240.0], // Cabo PP 2 x 2,5 mm² rolo 50 m (349,00)
  15: [59.0, 38.5, 40.1], //   Disjuntor DIN bipolar 32 A (59,90)
  17: [12.7, 7.6, 7.95], //    Tomada 2P+T 10 A branca (12,90)
  18: [9.65, 5.8, 6.05], //    Interruptor simples 10 A branco (9,90)
  4: [21.9, 12.8, 12.8], //    Rejunte flexível cinza platina 1 kg (21,90)
  9: [29.9, 18.4, 18.4], //    Tubo PVC soldável 25 mm barra 6 m (29,90)
  11: [2.6, 1.45, 1.45], //    Joelho PVC soldável 90° 25 mm (2,60)
  12: [64.9, 39.5, 39.5], //   Registro de gaveta 3/4" bruto (64,90)
  33: [689.0, 420.0, 420.0], // Vaso sanitário com caixa acoplada (689,00)
  34: [159.0, 96.5, 96.5], //  Torneira de cozinha bica móvel (159,00)
  35: [129.9, 78.0, 78.0], //  Chuveiro elétrico 5500 W 220 V (129,90)
  36: [119.9, 72.0, 72.0], //  Piso cerâmico 60 x 60 (caixa) (119,90)
};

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

  // Preços e custos de hoje (valores fixos) e o custo da época nos itens dos orçamentos em aberto, para "Atualizar
  // custos e valores" ter o que mostrar. As outras tabelas e a promoção acompanham a tabela 1 na mesma proporção que
  // já tinham (com a tabela 1 no valor fixo, a proporção não muda e repetir não altera nada).
  for (const [produto, [preco, custoAntes, custoHoje]] of Object.entries(PRECOS)) {
    await u.sql(`UPDATE ${T('publico', 'prod_tabprecos')} t
      JOIN (SELECT PRODUTO, PRECO FROM ${T('publico', 'prod_tabprecos')} WHERE PRODUTO = ? AND TABELA = 1 AND PRECO > 0) b ON b.PRODUTO = t.PRODUTO
      SET t.PROMOCAO = IF(t.PROMOCAO > 0, ROUND(t.PROMOCAO * ? / b.PRECO, 2), t.PROMOCAO),
          t.PRECO = IF(t.PRECO > 0, ROUND(t.PRECO * ? / b.PRECO, 2), t.PRECO)`, [produto, preco, preco]); // precos-somente-leitura
    await u.sql(`UPDATE ${T('publico', 'cad_prod')} SET CUSTO_MEDIO = ?, ULT_CUSTO = ? WHERE CODIGO = ?`, // precos-somente-leitura
      [custoHoje, Math.round(custoHoje * 1.03 * 100) / 100, produto]);
    await u.sql(`UPDATE ${T('principal', 'pro_orca')} p JOIN ${T('principal', 'cad_orca')} o ON o.CODIGO = p.ORCAMENTO
      SET p.CUSTO_MEDIO = ? WHERE p.PRODUTO = ? AND o.SITUACAO = 'EA' AND o.TIPO IN ('1', '3')`, [custoAntes, produto]);
  }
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
