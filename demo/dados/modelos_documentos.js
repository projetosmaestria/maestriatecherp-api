// Modelos de documentos (Parâmetros > Modelos de documentos): orçamento, pedido e contrato de venda no editor do SAX Web,
// pela API (para o histórico e as versões terem alterações reais):
//   - contrato de venda (todas as empresas) com vigência, parcelas repetidas, testemunhas, condição e rodapé "Página X de Y";
//     padrão do tipo e alterado depois (versão 2);
//   - orçamento de venda (empresa 1) com logomarca, cliente, itens, serviços, totais e validade; padrão, liberado para todos;
//   - pedido de venda (todas as empresas) liberado só a um vendedor; e um pedido antigo inativo;
//   - um modelo HTML "do desktop" (publico.config_impressao, TIPO_DOC PV, com »XX[000], »»[PROD] e ¤) para testar
//     "Importar do desktop" — e a versão importada dele, com os marcadores sem equivalente para revisar;
//   - ordem de serviço (padrão) com dados da OS, produto do cliente, check-lists, peças e serviços, e um modelo HTML de OS
//     do desktop (TIPO_DOC OS, LIST_OS, »»[CHEC]/»»[ITEN]); devolução de venda (padrão) com o termo de devolução;
//   - na OS 49 do demo: produto do cliente (prod_clie), dois check-lists marcados (check_os), horas e garantia;
//   - num pedido aprovado do demo: transportadora, IPI e ICMS-ST nos itens e um segundo contato do cliente, para o modelo do desktop mostrar
//     »Q1, »Í7, »V3, a transportadora (»F8) e os contatos (»»[CONT]).
//   - ordem de produção: ficha completa (padrão), ficha de apontamento e um modelo HTML do desktop (TIPO_DOC PR) para importar.
// Sozinho: node demo/dados/modelos_documentos.js [--limpar]   (com a API demo no ar: demo/subir.sh)
const u = require('./util');
const blocos = require('../../services/documentos/catalogo').blocos;

const PREFIXO = 'Exemplo -';
const DESKTOP = 'EXEMPLO - PEDIDO DE VENDA (HTML)';
const DESKTOP_OS = 'EXEMPLO - ORDEM DE SERVICO (HTML)';
const DESKTOP_PR = 'EXEMPLO - ORDEM DE PRODUCAO (HTML)';
const bloco = (tipo, chave) => (blocos(tipo).find((b) => b.chave === chave) || {}).html || '';

const HTML_DESKTOP = [
  '<HTML><HEAD><TITLE>Pedido »F0[000]</TITLE></HEAD><BODY><FONT FACE=¤Arial¤>',
  '<TABLE WIDTH=100%><TR><TD WIDTH=30%><IMG SRC=¤logo.jpg¤></TD><TD ALIGN=RIGHT><B>»H4[000]</B><BR>CNPJ »À3[000]<BR>»H6[000] - »H9[000]/»I0[000]<BR>Fone »I1[000]</TD></TR></TABLE><HR>',
  '<P><B>PEDIDO Nº »F0[000]</B> - Emissão »F1[000] - Vendedor »C0[000]</P>',
  '<P>Cliente: »A0[000] - »A1[000] (»A8[000])<BR>»A3[000] - »A4[000] - »A6[000]/»A7[000] - CEP »A5[000]<BR>Série: »S0[000]</P>',
  '<TABLE BORDER=1 WIDTH=100% CELLSPACING=0><TR><TH>Item</TH><TH>Produto</TH><TH>Qtde.</TH><TH>Unitário</TH><TH>Total</TH><TH>IPI</TH><TH>ICMS-ST</TH><TH>Total + tributos</TH><TH>Cód. barras</TH></TR>',
  '»»[PROD]',
  '<TR><TD>»C5[000]</TD><TD>»C9[000]</TD><TD ALIGN=RIGHT>»D1[010]</TD><TD ALIGN=RIGHT>»D2[000]</TD><TD ALIGN=RIGHT>»N4[000]</TD><TD ALIGN=RIGHT>»Q1[000]</TD><TD ALIGN=RIGHT>»Í7[000]</TD><TD ALIGN=RIGHT>»V3[000]</TD><TD>»C7[000]</TD></TR>',
  '</TABLE>',
  '<P>Transportadora: »F8[000] - »FF5[000]/»FF6[000]</P>',
  '<P>Contatos:</P>',
  '»»[CONT]',
  '<P>»A20[000] - »A25[000] - »A26[000]</P>',
  '<P>Parcelas:</P>',
  '»»[PARC]',
  '<P>»E6[000] - »E8[000] - R$ »E7[000] - »E9[000]</P>',
  '<P ALIGN=RIGHT><B>Total: R$ »H2[000]</B> (»Z9[000])</P>',
  '<P>Observações: »F4[000]</P>',
  '</FONT></BODY></HTML>',
].join('\r\n').split('"').join('¤');

const CONTRATO = `${bloco('contrato_venda', 'cabecalho_empresa')}
<h2 style="text-align:center">CONTRATO DE PRESTAÇÃO DE SERVIÇOS Nº {{documento.numero}}</h2>
<p style="text-align:justify"><strong>CONTRATADA:</strong> {{empresa.razao_social}}, CNPJ {{empresa.cnpj}}, com sede em {{empresa.endereco}}, {{empresa.cidade_uf}}.</p>
<p style="text-align:justify"><strong>CONTRATANTE:</strong> {{cliente.nome}}, CPF/CNPJ {{cliente.documento}}, com endereço em {{cliente.endereco}}, {{cliente.bairro}}, {{cliente.cidade_uf}}, CEP {{cliente.cep}}.</p>
<p data-se="contrato.representante_nome" data-se-op="preenchido" style="text-align:justify">Neste ato representada por {{contrato.representante_nome}}, CPF {{contrato.representante_cpf}}.</p>
<h3>Cláusula 1ª - Objeto</h3>
${bloco('contrato_venda', 'tabela_itens')}${bloco('contrato_venda', 'tabela_servicos')}
<h3>Cláusula 2ª - Vigência e pagamento</h3>
${bloco('contrato_venda', 'vigencia')}
<p>Valor total: R$ {{totais.geral}} ({{totais.geral_extenso}}), em {{totais.quantidade_parcelas}} parcelas:</p>
${bloco('contrato_venda', 'tabela_parcelas')}
<p data-se="totais.descontos" data-se-op="maior" data-se-valor="0">Desconto concedido: R$ {{totais.descontos}}.</p>
<hr class="doc-quebra">
<h3>Cláusula 3ª - Foro</h3>
<p style="text-align:justify">Fica eleito o foro da comarca de {{empresa.cidade}} para dirimir as dúvidas deste contrato.</p>
${bloco('contrato_venda', 'assinaturas')}${bloco('contrato_venda', 'testemunhas')}`;

const ORCAMENTO = `${bloco('orcamento_venda', 'cabecalho_empresa')}
<h2>Orçamento nº {{documento.numero}}</h2>
<p>Emitido em {{documento.data_emissao_extenso}} · válido até <strong>{{documento.validade}}</strong> · vendedor {{vendedor.nome}}</p>
${bloco('orcamento_venda', 'dados_cliente')}${bloco('orcamento_venda', 'tabela_itens')}${bloco('orcamento_venda', 'tabela_servicos')}${bloco('orcamento_venda', 'totais')}
<p data-se="documento.observacoes" data-se-op="preenchido"><strong>Observações:</strong> {{documento.observacoes}}</p>`;

// Pedido: frete e forma de pagamento com "Mostrar só se…" (o frete some no pedido sem frete; a forma de pagamento, no
// pedido sem ela); a forma de pagamento sai do bloco de totais para não aparecer duas vezes
const PEDIDO = `${bloco('pedido_venda', 'cabecalho_empresa')}
<h2>Pedido de venda nº {{documento.numero}}</h2>
<p>Aprovado em {{documento.data_aprovacao}} · entrega prevista {{documento.previsao_entrega}}</p>
<p data-se="documento.tipo_frete" data-se-op="diferente" data-se-valor="Sem frete"><strong>Frete por conta de:</strong> {{documento.tipo_frete}}</p>
<p data-se="documento.forma_pagamento" data-se-op="preenchido"><strong>Forma de pagamento:</strong> {{documento.forma_pagamento}}</p>
${bloco('pedido_venda', 'dados_cliente')}${bloco('pedido_venda', 'tabela_itens')}${bloco('pedido_venda', 'totais').replace('<strong>Forma de pagamento:</strong> {{documento.forma_pagamento}}', '')}${bloco('pedido_venda', 'tabela_parcelas')}`;

const RODAPE = bloco('contrato_venda', 'rodape_pagina');

const OS = `${bloco('ordem_servico', 'cabecalho_empresa')}
<h2>Ordem de serviço nº {{documento.numero}}</h2>
${bloco('ordem_servico', 'dados_cliente')}${bloco('ordem_servico', 'dados_os')}${bloco('ordem_servico', 'equipamento')}${bloco('ordem_servico', 'checklists')}
${bloco('ordem_servico', 'tabela_servicos')}${bloco('ordem_servico', 'tabela_itens')}${bloco('ordem_servico', 'totais')}
${bloco('ordem_servico', 'assinaturas')}`;

const DEVOLUCAO = `${bloco('devolucao_venda', 'cabecalho_empresa')}${bloco('devolucao_venda', 'termo_devolucao')}
${bloco('devolucao_venda', 'dados_cliente')}${bloco('devolucao_venda', 'tabela_itens')}
<p data-se="documento.observacoes" data-se-op="preenchido"><strong>Motivo:</strong> {{documento.observacoes}}</p>
${bloco('devolucao_venda', 'assinaturas')}`;

const HTML_DESKTOP_OS = [
  '<HTML><BODY>',
  '<P><B>»H4[000]</B> - O.S. Nº »F0[000] - »R6[000] (»R7[000])</P>',
  '<P>Cliente: »A1[000] - Técnico: »YY[000] - Início »R1[000] »R2[000] - Término »R3[000] »R4[000]</P>',
  '<P>Equipamento: »R8[000] - »R9[000] - Série »S0[000] - Modelo »T10[000] - Voltagem »T11[000] - Lote »T2[000]</P>',
  '<P>Defeito: »F4[000]<BR>Solução: »N9[000]</P>',
  '<TABLE BORDER=1>',
  '»»[CHEC]',
  '<TR><TD COLSPAN=2><B>»S4[000]</B></TD></TR>',
  '»»[ITEN]',
  '<TR><TD>»S5[000]</TD><TD>»S6[000]</TD></TR>',
  '</TABLE>',
  '<TABLE BORDER=1>',
  '»»[SERV]',
  '<TR><TD>»D7[000]</TD><TD>»E1[000]</TD><TD>»N8[000]</TD></TR>',
  '</TABLE>',
  '<P>Total: »H2[000] - Garantia (setor »AA0[000])</P>',
  '</BODY></HTML>',
].join('\r\n');

const OP_COMPLETA = `${bloco('ordem_producao', 'cabecalho_empresa')}
${bloco('ordem_producao', 'op_completa')}`;

const OP_APONTAMENTO = `<table class="doc-sem-borda" style="width:100%"><tbody><tr><td style="width:65%"><h2>Ficha de apontamento - OP {{ordem.codigo}}</h2><p>{{produto.descricao}}<br>{{ordem.quantidade}} {{produto.unidade}} · previsão {{ordem.previsao}}</p></td>
<td style="width:35%;text-align:right"><img src="{{ordem.barras}}" alt="Código de barras da ordem" style="height:40px"></td></tr></tbody></table>
${bloco('ordem_producao', 'op_operacoes')}${bloco('ordem_producao', 'op_apontamentos')}`;

const HTML_DESKTOP_PR = [
  '<HTML><BODY>',
  '<P><B>ORDEM DE PRODUÇÃO »A0[000]</B> - Lote »A1[000] - Início »A2[000] - Previsão »A3[000] - Custo »B3[000]</P>',
  '<TABLE BORDER=1 WIDTH=100%>',
  '»»[PROD]',
  '<TR><TD>»F1[000]</TD><TD>»F5[000]</TD><TD>»A7[000] »G5[000]</TD></TR>',
  '</TABLE>',
  '<P>Componentes:</P>',
  '<TABLE BORDER=1 WIDTH=100%>',
  '»»[COMP]',
  '<TR><TD>»J0[000]</TD><TD>»J3[000]</TD><TD ALIGN=RIGHT>»J9[010]</TD></TR>',
  '</TABLE>',
  '<P>Operações:</P>',
  '<TABLE BORDER=1 WIDTH=100%>',
  '»»[OPER]',
  '<TR><TD>»N6[000]</TD><TD>»N1[000]</TD><TD>»N2[000]</TD></TR>',
  '</TABLE>',
  '<P>Observações: »E0[000]</P>',
  '<P>Impresso por »R1[000]</P>',
  '</BODY></HTML>',
].join('\r\n');

/** OS 49 do demo com produto do cliente, check-lists marcados, horas e garantia (fictícios). */
async function prepararOs() {
  const [os] = await u.sql(`SELECT CODIGO, CLIENTE FROM ${u.T('principal', 'cad_orca')} WHERE TIPO = '3' ORDER BY CODIGO LIMIT 1`);
  if (!os) return 0;
  await u.sql(`INSERT IGNORE INTO ${u.T('publico', 'prod_clie')} (CLIENTE, CODIGO, PRODUTO, DESCRICAO, PATRIMONIO, SERIE, MODELO, VOLTAGEM, COR, ACESSORIO, OBSERVACAO_CLIENTE, OBSERVACAO_OFICINA, DEFEITO)
    VALUES (?, 901, 0, 'Impressora térmica de balcão', 'PAT-4410', 'SN-0099812', 'TX-200', 'Bivolt', 'Preta', 'Cabo USB e fonte', 'Usada no caixa 2', 'Gabinete com risco lateral', 'Não liga')`, [os.CLIENTE]);
  for (const [descricao, itens] of [['Exemplo - Recebimento do equipamento', ['Cabo de força', 'Fonte', 'Gabinete sem trincas']], ['Exemplo - Testes finais', ['Impressão de teste', 'Corte do papel']]]) {
    let [c] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'checklists')} WHERE DESCRICAO = ?`, [descricao]);
    if (!c) { await u.sql(`INSERT INTO ${u.T('publico', 'checklists')} (DESCRICAO) VALUES (?)`, [descricao]); [c] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'checklists')} WHERE DESCRICAO = ?`, [descricao]); }
    for (const item of itens) {
      let [i] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'itens_check')} WHERE CHECKLIST = ? AND DESCRICAO = ?`, [c.CODIGO, item]);
      if (!i) { await u.sql(`INSERT INTO ${u.T('publico', 'itens_check')} (CHECKLIST, DESCRICAO) VALUES (?, ?)`, [c.CODIGO, item]); [i] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'itens_check')} WHERE CHECKLIST = ? AND DESCRICAO = ?`, [c.CODIGO, item]); }
      await u.sql(`INSERT IGNORE INTO ${u.T('principal', 'check_os')} (OS, CHECKLIST, ITEM_CHECK) VALUES (?, ?, ?)`, [os.CODIGO, c.CODIGO, i.CODIGO]);
    }
  }
  await u.sql(`UPDATE ${u.T('principal', 'cad_orca')} SET PROD_OS = 'C', COD_PROD_OS = 901, HORA_INICIO = '08:00:00', HORA_TERMINO = '11:45:00', NF_ENT_OS = '4521',
    DATA_GARANTIA = DATE_ADD(CURDATE(), INTERVAL 90 DAY), DIAS_GARANTIA = 90 WHERE CODIGO = ?`, [os.CODIGO]);
  return os.CODIGO;
}

/** Pedido do demo com IPI e ICMS-ST nos itens e um segundo contato do cliente (fictícios). */
async function prepararPedido() {
  // Pedido aprovado (em aberto) de um cliente com contato, com dois itens ou mais; sem transportadora, recebe a de outro pedido
  const [ped] = await u.sql(`SELECT o.CODIGO, o.CLIENTE, o.TRANSPORTADORA FROM ${u.T('principal', 'cad_orca')} o
    WHERE o.TIPO IN ('1', '2') AND o.SITUACAO = 'AI' AND EXISTS (SELECT 1 FROM ${u.T('publico', 'cli_cont')} c WHERE c.CLIENTE = o.CLIENTE)
      AND (SELECT COUNT(*) FROM ${u.T('principal', 'pro_orca')} p WHERE p.ORCAMENTO = o.CODIGO) > 1 ORDER BY o.CODIGO LIMIT 1`);
  if (!ped) return 0;
  if (!Number(ped.TRANSPORTADORA)) {
    await u.sql(`UPDATE ${u.T('principal', 'cad_orca')} SET TRANSPORTADORA = (SELECT t FROM (SELECT MIN(TRANSPORTADORA) t FROM ${u.T('principal', 'cad_orca')} WHERE TRANSPORTADORA > 0) x) WHERE CODIGO = ?`, [ped.CODIGO]);
  }
  // Todos os itens com IPI de 5%; o primeiro com IPI de 10% e ICMS-ST (MVA de 40%, alíquota de 18%)
  await u.sql(`UPDATE ${u.T('principal', 'pro_orca')} SET ALIQ_VAL_IPI = 5, TIPO_TRIBUT_IPI = 'A' WHERE ORCAMENTO = ?`, [ped.CODIGO]);
  await u.sql(`UPDATE ${u.T('principal', 'pro_orca')} SET ALIQ_VAL_IPI = 10, CST = '010', MARG_SUBST = 40, ALIQ_SUBST = 18, APLIC_MVA = 'A'
    WHERE ORCAMENTO = ? ORDER BY CODIGO LIMIT 1`, [ped.CODIGO]);
  const [c] = await u.sql(`SELECT COUNT(*) n FROM ${u.T('publico', 'cli_cont')} WHERE CLIENTE = ? AND NOME = 'Mariana Exemplo Duarte'`, [ped.CLIENTE]);
  if (!Number(c.n)) {
    const [s] = await u.sql(`SELECT IFNULL(MAX(SEQUENCIA), 0) + 1 seq FROM ${u.T('publico', 'cli_cont')} WHERE CLIENTE = ?`, [ped.CLIENTE]);
    await u.sql(`INSERT INTO ${u.T('publico', 'cli_cont')} (CLIENTE, SEQUENCIA, NOME, CELULAR, EMAIL, SETOR, ATIVO) VALUES (?, ?, 'Mariana Exemplo Duarte', '(44) 99812-4470', 'mariana.duarte@exemplo.com.br', 'Compras', 'S')`, [ped.CLIENTE, s.seq]);
  }
  return ped.CODIGO;
}

async function limpar() {
  await u.sql(`DELETE FROM ${u.T('principal', 'documento_modelo')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`]).catch(() => {});
  await u.sql(`DELETE FROM ${u.T('publico', 'config_impressao')} WHERE DESCRICAO IN (?, ?, ?)`, [DESKTOP, DESKTOP_OS, DESKTOP_PR]);
}

/** Modelos da ordem de produção: a ficha completa (padrão), a de apontamento e um HTML do desktop para importar. */
async function gerarOrdemProducao(criar, pagina) {
  const completa = await criar({ descricao: `${PREFIXO} ficha completa da ordem de produção`, tipo: 'ordem_producao', filial: 0, todos: 'S', conteudo: OP_COMPLETA, rodape: RODAPE, pagina });
  await criar({ descricao: `${PREFIXO} ficha de apontamento`, tipo: 'ordem_producao', filial: 0, todos: 'S', conteudo: OP_APONTAMENTO, rodape: RODAPE, pagina });
  if (completa && completa.id) await u.api('POST', `/documento_modelo/${completa.id}/padrao`, {}, { tolerar: true });
  await u.sql(`INSERT INTO ${u.T('publico', 'config_impressao')} (DESCRICAO, TIPO_DOC, FORMATO, FILIAL, PADRAO, CONFIGURACAO) VALUES (?, 'PR', 'H', 0, '', ?)`, [DESKTOP_PR, HTML_DESKTOP_PR]);
}

/** Só os modelos da ordem de produção: node demo/dados/modelos_documentos.js --ordem-producao */
async function soOrdemProducao() {
  await u.prepararApi();
  await u.sql(`DELETE FROM ${u.T('principal', 'documento_modelo')} WHERE TIPO = 'ordem_producao' AND DESCRICAO LIKE ?`, [`${PREFIXO}%`]);
  await u.sql(`DELETE FROM ${u.T('publico', 'config_impressao')} WHERE DESCRICAO = ?`, [DESKTOP_PR]);
  await gerarOrdemProducao((corpo) => u.api('POST', '/documento_modelo/', corpo, { tolerar: true }), { altura_rodape: 10 });
}

async function gerar(ctx) {
  if (!ctx || !ctx.avisos) await u.prepararApi();
  await limpar();
  const criar = (corpo) => u.api('POST', '/documento_modelo/', corpo, { tolerar: true });
  const pagina = { altura_rodape: 10 };

  const contrato = await criar({ descricao: `${PREFIXO} contrato de prestação de serviços`, tipo: 'contrato_venda', filial: 0, todos: 'S', conteudo: CONTRATO, rodape: RODAPE, pagina });
  if (contrato && contrato.id) {
    await u.api('PUT', `/documento_modelo/${contrato.id}`, { descricao: `${PREFIXO} contrato de prestação de serviços`, tipo: 'contrato_venda', filial: 0, todos: 'S',
      conteudo: CONTRATO.replace('Cláusula 3ª - Foro', 'Cláusula 3ª - Do foro'), rodape: RODAPE, pagina }, { tolerar: true });
  }
  const orcamento = await criar({ descricao: `${PREFIXO} orçamento com totais`, tipo: 'orcamento_venda', filial: 1, todos: 'S', conteudo: ORCAMENTO, rodape: RODAPE, pagina });
  const [vendedor] = await u.sql(`SELECT CODIGO c FROM ${u.T('publico', 'cad_vend')} WHERE IFNULL(SUPERVISOR, 'N') <> 'S' ORDER BY CODIGO LIMIT 1`);
  await criar({ descricao: `${PREFIXO} pedido de venda`, tipo: 'pedido_venda', filial: 0, todos: 'N', usuarios: vendedor ? [vendedor.c] : [], conteudo: PEDIDO, rodape: RODAPE, pagina });
  await criar({ descricao: `${PREFIXO} pedido antigo (inativo)`, tipo: 'pedido_venda', filial: 0, ativo: 'N', conteudo: '<p>Pedido {{documento.numero}} - {{cliente.nome}}</p>' });
  if (orcamento && orcamento.id) await u.api('POST', `/documento_modelo/${orcamento.id}/padrao`, {}, { tolerar: true });
  const osDemo = await prepararOs();
  const pedidoDemo = await prepararPedido();
  await criar({ descricao: `${PREFIXO} ordem de serviço com check-lists`, tipo: 'ordem_servico', filial: 0, todos: 'S', conteudo: OS, rodape: RODAPE, pagina });
  await criar({ descricao: `${PREFIXO} termo de devolução`, tipo: 'devolucao_venda', filial: 0, todos: 'S', conteudo: DEVOLUCAO, rodape: RODAPE, pagina });
  await u.sql(`INSERT INTO ${u.T('publico', 'config_impressao')} (DESCRICAO, TIPO_DOC, FORMATO, FILIAL, PADRAO, CONFIGURACAO) VALUES (?, 'OS', 'H', 0, '', ?)`, [DESKTOP_OS, HTML_DESKTOP_OS]);
  await gerarOrdemProducao(criar, pagina);

  // Modelo HTML do desktop para a importação (TIPO_DOC PV usa a lista LIST_OS)
  await u.sql(`INSERT INTO ${u.T('publico', 'config_impressao')} (DESCRICAO, TIPO_DOC, FORMATO, FILIAL, PADRAO, CONFIGURACAO) VALUES (?, 'PV', 'H', 0, '', ?)`, [DESKTOP, HTML_DESKTOP]);
  const [d] = await u.sql(`SELECT CODIGO c FROM ${u.T('publico', 'config_impressao')} WHERE DESCRICAO = ? ORDER BY CODIGO DESC LIMIT 1`, [DESKTOP]);
  if (d) {
    const conv = await u.api('GET', `/documento_modelo/desktop/${d.c}`, undefined, { tolerar: true });
    if (conv) await criar({ ...conv, descricao: `${PREFIXO} pedido importado do desktop`, ativo: 'S', todos: 'N' });
  }

  const [r] = await u.sql(`SELECT COUNT(*) total FROM ${u.T('principal', 'documento_modelo')}`);
  const resumo = `${r.total} modelos de documentos e 3 modelos HTML do desktop para importar (pedido, OS e ordem de produção)${osDemo ? `; OS ${osDemo} com produto do cliente e check-lists` : ''}${pedidoDemo ? `; pedido ${pedidoDemo} com IPI, ST, transportadora e contatos` : ''}`;
  if (ctx && ctx.contagem) ctx.contagem['Modelos de documentos'] = resumo; else console.log('Modelos de documentos:', resumo);
  return Number(r.total) || 0;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    try {
      if (process.argv.includes('--limpar')) { await limpar(); console.log('Modelos de documentos: dados do demo apagados'); }
      if (process.argv.includes('--ordem-producao')) { await soOrdemProducao(); console.log('Modelos da ordem de produção criados'); } else await gerar(null);
      if (u.falhas.length) console.log('Avisos:\n  ' + u.falhas.join('\n  '));
    } catch (e) { console.error(e); process.exitCode = 1; } finally { await u.fechar(); }
  })();
}
