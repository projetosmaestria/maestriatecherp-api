// Solicitações de serviço (Compras > Solicitações de compra, tipo do item "Serviço") e serviços na cotação e no pedido de
// compra, com dados fictícios para os prints e os testes:
//   - fornecedores que já prestaram os serviços (for_serv, que o desktop grava na entrada da nota) com o último custo;
//   - aguardando: serviço do cadastro com anexo que vai ao fornecedor, o mesmo serviço pedido por outra pessoa (aviso de
//     repetida) e uma com descrição livre (serviço não cadastrado, para "Associar ao cadastro");
//   - atendida à mão e rejeitada com motivo;
//   - cotação mista em aberto, respondida pelos dois fornecedores (produtos e serviços), pronta para o mapa;
//   - cotação mista com os orçamentos gerados: um pedido de compra com serviço (ser_comp com o preço oferecido) e as
//     solicitações de serviço atendidas pela cotação.
// Gravado pela API (POST /solicitacoes_compra, /cotacoes_compra, respostas, gerar orçamentos, aprovar e finalizar),
// para o histórico e o sino terem os registros reais; for_serv vai direto por SQL (o desktop grava na nota).
// Reexecutável: apaga antes o que tiver as observações e as cotações marcadas abaixo.
const u = require('./util');

const OBS = {
  calha: 'Telhado do galpão: goteiras no corredor B',
  vitrine: 'Vitrine nova da loja de tintas',
  pintura: 'Fachada da loja desbotada',
  layout: 'Mudança do layout do depósito',
  rejeitada: 'Reforma da copa',
  cotacao: 'Obra Residencial Bela Vista - instalações',
  pedido: 'Manutenção preventiva da frota de empilhadeiras',
};
const COT_ABERTA = 'Cotação mista da obra Bela Vista (produtos e serviços)';
const COT_GERADA = 'Cotação de serviços de manutenção (pedido gerado)';

async function apagarAnteriores() {
  const T = u.T;
  const cot = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_cota')} WHERE OBSERVACOES IN (?)`, [[COT_ABERTA, COT_GERADA]])).map((l) => l.c);
  if (cot.length) {
    const orc = (await u.sql(`SELECT ORCAMENTO o FROM ${T('principal', 'for_cota')} WHERE COTACAO IN (?) AND ORCAMENTO > 0`, [cot])).map((l) => l.o);
    if (orc.length) {
      for (const t of ['pro_comp', 'par_comp', 'ser_comp', 'observacao_compras']) {
        await u.sql(`DELETE FROM ${T('principal', t)} WHERE ${t === 'observacao_compras' ? 'ORCAMENTO_ID' : 'ORDEM'} IN (?)`, [orc]).catch(() => {});
      }
      await u.sql(`DELETE FROM ${T('principal', 'cad_comp')} WHERE CODIGO IN (?)`, [orc]);
    }
    for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'cotacao_complemento', 'cotacao_servico_complemento', 'valor_cota', 'for_cota', 'pro_cota', 'ser_cota']) {
      await u.sql(`DELETE FROM ${T('principal', t)} WHERE COTACAO IN (?)`, [cot]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'cad_cota')} WHERE CODIGO IN (?)`, [cot]);
  }
  const solic = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'solic_servico')} WHERE OBSERVACAO IN (?)`, [Object.values(OBS)])).map((l) => l.c);
  if (solic.length) {
    await u.sql(`DELETE FROM ${T('principal', 'solic_servico_anexo')} WHERE SOLICITACAO IN (?)`, [solic]);
    await u.sql(`DELETE FROM ${T('principal', 'solic_servico')} WHERE CODIGO IN (?)`, [solic]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'solic_compra')} WHERE CAST(CONVERT(OBSERVACAO USING latin1) AS CHAR) IN (?)`, [[OBS.cotacao, OBS.pedido]]);
}

// PDF mínimo válido (uma página em branco com um texto), para o anexo que vai ao fornecedor
function pdfFicticio(texto) {
  const corpo = `BT /F1 14 Tf 72 720 Td (${texto}) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${corpo.length} >>\nstream\n${corpo}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const pos = [];
  objs.forEach((o, i) => { pos.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}`;
  pdf += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, 'latin1').toString('base64');
}

const criar = async (filial, solicitante, itens) => (await u.api('POST', '/solicitacoes_compra/', { filial, solicitante, itens })) || {};

async function gerar(ctx) {
  const T = u.T;
  await apagarAnteriores();
  const servicos = (await u.sql(`SELECT CODIGO c, APLICACAO a FROM ${T('publico', 'cad_serv')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 4`)).map((l) => Number(l.c));
  const fornecedores = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 3`)).map((l) => Number(l.c));
  if (servicos.length < 3 || fornecedores.length < 3) {
    if (ctx && ctx.avisos) ctx.avisos.push('Solicitações de serviço: a base demo precisa de 3 serviços e 3 fornecedores ativos.');
    return { qtd: 0 };
  }
  const [s1, s2, s3, s4] = servicos;
  const [f1, f2, f3] = fornecedores;

  // Fornecedores que já prestaram (o desktop grava na entrada da nota de serviço)
  const forServ = [[f1, s1, -40, 180], [f2, s1, -120, 165], [f3, s2, -15, 950], [f1, s3, -200, 420], [f2, s3, -60, 395]];
  for (const [f, s, d, custo] of forServ) {
    await u.sql(`INSERT INTO ${T('principal', 'for_serv')} (FORNECEDOR, SERVICO, ULT_COMPRA, ULT_CUSTO, COD_SERV) VALUES (?, ?, ?, ?, '')
      ON DUPLICATE KEY UPDATE ULT_COMPRA = VALUES(ULT_COMPRA), ULT_CUSTO = VALUES(ULT_CUSTO)`, [f, s, u.dia(d), custo]);
  }

  let qtd = 0;
  // Aguardando: serviço do cadastro com anexo (vai ao fornecedor) — Rafael (3)
  const a = await criar(1, 3, [{
    tipo: 'S', servico: s1, quantidade: 12, unidade: 'H', local_execucao: 'Galpão de estoque, corredor B', data_desejada: u.dia(15), observacao: OBS.calha,
    escopo: 'Limpar e desentupir as calhas do galpão, trocar 6 metros de calha furada e vedar as emendas com manta asfáltica. Levar o próprio andaime.',
    anexos_novos: [{ nome: 'croqui_calhas.pdf', conteudo: pdfFicticio('Croqui das calhas - corredor B'), enviar_fornecedor: true }],
  }]);
  qtd += (a.servicos || []).length;
  // Mesmo serviço, outra pessoa (aviso de repetida) — Carla (2)
  const b = await criar(1, 2, [{
    tipo: 'S', servico: s1, quantidade: 4, unidade: 'H', local_execucao: 'Loja, vitrine da frente', data_desejada: u.dia(20), observacao: OBS.vitrine,
    escopo: 'Revisar a calha da marquise da vitrine, que transborda na chuva e molha a calçada.',
  }]);
  qtd += (b.servicos || []).length;
  // Descrição livre (serviço não cadastrado) — Juliana (4)
  const c = await criar(1, 4, [{
    tipo: 'S', descricao_livre: 'Pintura da fachada da loja', quantidade: 1, unidade: 'VB', local_execucao: 'Fachada principal', data_desejada: u.dia(30), observacao: OBS.pintura,
    escopo: 'Lixar e pintar a fachada principal (cerca de 80 m²) com tinta acrílica premium, duas demãos, na cor atual.',
  }]);
  qtd += (c.servicos || []).length;
  // Atendida à mão e rejeitada com motivo
  const d = await criar(1, 5, [{
    tipo: 'S', servico: s2, quantidade: 1, unidade: 'VB', observacao: OBS.layout,
    escopo: 'Projeto do novo layout do depósito com a posição das prateleiras e das rotas das empilhadeiras.',
  }]);
  const e = await criar(1, 3, [{
    tipo: 'S', servico: s3, quantidade: 2, unidade: 'DIA', observacao: OBS.rejeitada,
    escopo: 'Trocar a bancada da copa e refazer a instalação da pia com sifão novo.',
  }]);
  qtd += (d.servicos || []).length + (e.servicos || []).length;
  if (d.servicos) await u.api('POST', '/solicitacoes_compra/situacao', { codigos: d.servicos.map((x) => `S-${x}`), situacao: 'A' }, { tolerar: true });
  if (e.servicos) await u.api('POST', '/solicitacoes_compra/situacao', { codigos: e.servicos.map((x) => `S-${x}`), situacao: 'R', motivo: 'A reforma da copa ficou para o orçamento do ano que vem.' }, { tolerar: true });

  // Cotação mista em aberto, respondida pelos dois fornecedores
  const setor = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'setores')} WHERE FILIAL = 1 ORDER BY CODIGO LIMIT 1`))[0];
  const prod = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE ATIVO = 'S' AND COALESCE(GRADE, 0) = 0 ORDER BY CODIGO LIMIT 2`)).map((l) => Number(l.c));
  const mista = await criar(1, 3, [
    { tipo: 'P', produto: prod[0], quantidade: 40, observacao: OBS.cotacao },
    { tipo: 'S', servico: s3, quantidade: 3, unidade: 'DIA', local_execucao: 'Obra Bela Vista, bloco B', data_desejada: u.dia(25), observacao: OBS.cotacao,
      escopo: 'Instalação elétrica dos 8 apartamentos do bloco B: passagem de fios, tomadas e quadros de distribuição.' },
  ]);
  qtd += (mista.servicos || []).length;
  const cab = { filial: 1, comprador: 1, setor: setor ? setor.c : 0, centro_custo: 0, prazo_resposta: `${u.dia(5)} 17:00`, mensagem_fornecedor: '' };
  const cot1 = await u.api('POST', '/cotacoes_compra/', {
    ...cab, observacoes: COT_ABERTA,
    itens: [{ produto: prod[0], quantidade: 40, solicitacao: (mista.codigos || [])[0] || 0 }],
    servicos: [{ servico: s3, quantidade: 3, unidade: 'DIA', local_execucao: 'Obra Bela Vista, bloco B', data_desejada: u.dia(25),
      escopo: 'Instalação elétrica dos 8 apartamentos do bloco B: passagem de fios, tomadas e quadros de distribuição.', solicitacoes: mista.servicos || [] }],
    fornecedores: [{ fornecedor: f1 }, { fornecedor: f2 }],
  }, { tolerar: true });
  const k1 = u.idDe(cot1);
  if (k1) {
    await u.api('PUT', `/cotacoes_compra/${k1}/respostas/${f1}`, { contato_nome: 'Marcos Teixeira', prazos_dias: '30/60', prazo_entrega_dias: 7,
      itens: [{ produto: prod[0], preco: 32.9, prazo_entrega_dias: 5 }], servicos: [{ servico: s3, preco: 1450, desconto: 50, prazo_entrega_dias: 10, observacao: 'Inclui material miúdo' }] }, { tolerar: true });
    await u.api('PUT', `/cotacoes_compra/${k1}/respostas/${f2}`, { contato_nome: 'Patrícia Lemos', prazos_dias: '28',
      itens: [{ produto: prod[0], preco: 31.5 }], servicos: [{ servico: s3, preco: 1390, prazo_entrega_dias: 15 }] }, { tolerar: true });
  }

  // Cotação de serviços com os orçamentos gerados e o pedido finalizado (ser_comp com o preço oferecido)
  const ped = await criar(1, 5, [
    { tipo: 'S', servico: s4 || s2, quantidade: 2, unidade: 'UN', observacao: OBS.pedido, data_desejada: u.dia(10),
      escopo: 'Revisão preventiva de 2 empilhadeiras: troca de óleo, filtros e inspeção dos garfos e correntes.' },
  ]);
  qtd += (ped.servicos || []).length;
  const tipo = (await u.sql(`SELECT CODIGO c FROM ${T('financeiro', 'tip_rece')} ORDER BY CODIGO LIMIT 1`))[0];
  const cot2 = await u.api('POST', '/cotacoes_compra/', {
    ...cab, observacoes: COT_GERADA,
    itens: [],
    servicos: [{ servico: s4 || s2, quantidade: 2, unidade: 'UN', escopo: 'Revisão preventiva de 2 empilhadeiras: troca de óleo, filtros e inspeção dos garfos e correntes.', solicitacoes: ped.servicos || [] }],
    fornecedores: [{ fornecedor: f2 }, { fornecedor: f3 }],
  }, { tolerar: true });
  const k2 = u.idDe(cot2);
  let pedido = null;
  if (k2) {
    await u.api('PUT', `/cotacoes_compra/${k2}/respostas/${f2}`, { contato_nome: 'Patrícia Lemos', prazos_dias: '30', servicos: [{ servico: s4 || s2, preco: 680, prazo_entrega_dias: 3 }] }, { tolerar: true });
    await u.api('PUT', `/cotacoes_compra/${k2}/respostas/${f3}`, { contato_nome: 'Lucas Almeida', servicos: [{ servico: s4 || s2, preco: 720, prazo_entrega_dias: 2 }] }, { tolerar: true });
    await u.api('POST', `/cotacoes_compra/${k2}/marcar_menores`, {}, { tolerar: true });
    const gerados = await u.api('POST', `/cotacoes_compra/${k2}/gerar_orcamentos`, { tipo_recebimento: tipo ? tipo.c : 0 }, { tolerar: true });
    pedido = gerados && gerados.orcamentos && gerados.orcamentos[0] ? gerados.orcamentos[0].codigo : null;
    if (pedido) {
      await u.api('POST', `/orcamentos_compra/${pedido}/aprovar`, {}, { tolerar: true });
      await u.api('POST', `/orcamentos_compra/${pedido}/finalizar`, {}, { tolerar: true });
    }
  }

  if (ctx && ctx.contagem) {
    ctx.contagem['Solicitações de serviço'] = qtd;
    ctx.contagem['Cotações mistas'] = [k1, k2].filter(Boolean).length;
  }
  return { qtd, cotacoes: [k1, k2], pedido };
}

module.exports = { gerar };

// node demo/dados/solicitacoes_servico.js   (com a API demo no ar; DEMO_API=http://localhost:PORTA para outra porta)
if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const r = await gerar();
    console.log(`solicitacoes_servico: ${r.qtd} solicitações de serviço; cotações ${r.cotacoes}; pedido ${r.pedido || '(não gerado)'}`);
    if (u.falhas.length) u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
