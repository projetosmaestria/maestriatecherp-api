// Editora > Vendas > Contrato, Direitos autorais, Relatórios gerenciais e Parâmetros gerais (prints da wiki e testes de tela).
// Cria por SQL: autores (fornecedores), edições como produtos (o código da edição é o do produto, como no desktop), as
// transações de envio e de reenvio e os contratos TIPO 4 com assinatura. O faturamento, o envio e o reenvio de edições, a
// apuração e a comissão vão pela API demo, com histórico real. Tudo fictício. Depende de editora.js e faturamento.js.
// Contratos: em aberto; autorizado; com envio, reenvio e parcela vencida; todo faturado; cancelado; com item avulso e serviço.
// Sozinho: node demo/dados/editora_contratos.js [--limpar]   (com a API demo no ar)
const u = require('./util');

const T = u.T;
const MARCA = 'Demo: contrato da Editora';
const AUTORES = ['Helena Vasconcelos Prado', 'Otávio Lins Barreto', 'Marina Couto Albuquerque'];
const TRANSACOES = { ENVIO: 'Assinatura de periódicos', REENVIO: 'Reenvio de edição' };
const STATUS = ['Assinatura ativa', 'Assinatura inadimplente', 'Assinatura encerrada'];
// Autores de cada edição, pela posição: [autor, % de comissão]
const COMISSOES = [[[0, 8], [1, 4]], [[2, 10]], [[1, 6.5], [2, 3.5]]];
const arred = (v) => Math.round(v * 100) / 100;

async function copiar(banco, tabela, onde, valores, novos, chave = 'CODIGO') {
  const trocadas = new Set(Object.keys(novos).map((k) => k.toUpperCase()));
  const colunas = (await u.sql(`SHOW COLUMNS FROM ${T(banco, tabela)}`)).filter((c) => !/auto_increment/i.test(c.Extra) && !trocadas.has(c.Field.toUpperCase())).map((c) => `\`${c.Field}\``);
  const chaves = Object.keys(novos);
  const r = await u.sql(`INSERT INTO ${T(banco, tabela)} (${[...colunas, ...chaves.map((k) => `\`${k}\``)].join(', ')})
    SELECT ${[...colunas, ...chaves.map(() => '?')].join(', ')} FROM ${T(banco, tabela)} WHERE ${onde} ORDER BY ${chave} LIMIT 1`, [...chaves.map((k) => novos[k]), ...valores]);
  return r.insertId;
}

async function limpar() {
  const P = (t) => T('principal', t);
  const ids = (await u.sql(`SELECT CODIGO c FROM ${P('cad_orca')} WHERE OBSERVACOES LIKE ?`, [`${MARCA}%`])).map((x) => x.c);
  for (const t of ['direitosautorais_apurados', 'direitosautorais_ordem', 'direitosautorais_comissao', 'direitosautorais_lotecomissao', 'direitosautorais_despesas', 'direitosautorais_lotedespesas']) await u.sql(`DELETE FROM ${P(t)}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE HISTORICO LIKE 'Comissao Direitos Autorais%' OR HISTORICO LIKE 'Comissão Direitos Autorais%'`);
  if (!ids.length) return;
  const notas = (await u.sql(`SELECT CODIGO c FROM ${P('cad_nf')} WHERE PEDIDO IN (?)`, [ids])).map((x) => x.c);
  if (notas.length) {
    await u.sql(`DELETE FROM ${T('financeiro', 'ct_receb')} WHERE CHAVE_MVTO IN (?)`, [notas]);
    for (const [t, c] of [['mvto_produtos', 'CHAVE_MVTO'], ['mvto_servicos', 'CHAVE_MVTO'], ['mvto_tributos', 'CHAVE_MVTO'], ['vend_nf', 'COD_NF'], ['pedidos_nf', 'NF']]) await u.sql(`DELETE FROM ${P(t)} WHERE ${c} IN (?)`, [notas]);
    await u.sql(`DELETE FROM ${P('cad_nf')} WHERE CODIGO IN (?)`, [notas]);
  }
  for (const t of ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'vend_orca']) await u.sql(`DELETE FROM ${P(t)} WHERE ORCAMENTO IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${P('cad_orca')} WHERE CODIGO IN (?)`, [ids]);
}

async function autor(nome) {
  const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL = ?`, [nome]);
  if (existe) return existe.c;
  return copiar('publico', 'cad_forn', "FIS_JUR = 'F' OR CODIGO > 0", [], { RAZAO_SOCIAL: nome, NOME_FANTASIA: nome.split(' ')[0], CNPJ: u.cpf(), FIS_JUR: 'F', EMAIL: u.emailDe(nome), OBSERVACOES: 'Autor (direitos autorais).' });
}

async function transacao(nome, mudancas) {
  const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'transacoes')} WHERE FILIAL = 1 AND NOME = ?`, [nome]);
  if (existe) return existe.c;
  const [{ c }] = await u.sql(`SELECT MAX(CODIGO) + 1 c FROM ${T('principal', 'transacoes')}`);
  await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 1', [], { CODIGO: c, NOME: nome, VERIF_SEPAR_PROD: 'N', ESTOQUE: 'N', ...mudancas });
  return c;
}

async function status(nome) {
  const [existe] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ?`, [nome]);
  if (existe) return existe.c;
  return copiar('publico', 'cad_status', 'CODIGO > 0', [], { DESCRICAO: nome, MOSTRAR_CONTRATO: 'True', EXIBIR_EM_ORCAMENTOS: 'S', EXIBIR_EM_PEDIDOS: 'S' });
}

/** Edição nova: um produto e a edição do periódico com o mesmo código. */
async function edicao(periodico, numero, dias, preco, autores) {
  const nome = `${periodico.nome} nº ${numero}`;
  const [existe] = await u.sql(`SELECT p.CODIGO c FROM ${T('publico', 'cad_prod')} p JOIN ${T('principal', 'editora_edicao')} e ON e.id = p.CODIGO WHERE p.DESCRICAO = ?`, [nome]);
  if (existe) return { codigo: existe.c, nome, preco };
  const codigo = await copiar('publico', 'cad_prod', 'CLASS_FISCAL > 0', [], {
    DESCRICAO: nome, DESCR_REDUZ: '', APLICACAO: '', CARAC_DESCR: '', NUM_ORIGINAL: `ED-${periodico.id}-${numero}`, EDICAO_CONSIDERAR_DESCONTOS: 'S', EDICAO_CONSIDERAR_IMPOSTOS: 'N', EDICAO_CONSIDERAR_COMISSAO_VENDEDOR: 'S',
  });
  await u.sql(`INSERT INTO ${T('principal', 'editora_edicao')} SET id = ?, id_periodico = ?, nomeEdicao = ?, dataLancamento = ?, nroedicao = ?, volume = 1, tiragem = 5000, status = ?`, [codigo, periodico.id, nome, u.dia(dias), numero, dias < 0 ? 'FECHADA' : 'ABERTA']);
  for (const [a, comissao] of autores) await u.sql(`INSERT INTO ${T('publico', 'autores_edicao_produto')} SET PRODUTO_ID = ?, AUTOR_ID = ?, COMISSAO = ?`, [codigo, a, comissao]);
  return { codigo, nome, preco };
}

async function contrato({ marca, cliente, vendedor, situacao = 'EA', statusId, inicio, fim, itens, servicos = [], parcelas, frete = 0, envio }) {
  const [c] = await u.sql(`SELECT ENDERECO, NUMERO, BAIRRO, CIDADE, ESTADO, CEP, TRIM(APELIDO) APELIDO FROM ${T('publico', 'cad_clie')} WHERE CODIGO = ?`, [cliente]);
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY TRIM(NOME) = 'Loja' DESC, CODIGO LIMIT 1`);
  const produtos = arred(itens.reduce((s, i) => s + i.preco * (i.quantidade || 1), 0));
  const servico = arred(servicos.reduce((s, [, v]) => s + v, 0));
  const total = arred(produtos + servico + frete);
  const { insertId: codigo } = await u.sql(`INSERT INTO ${T('principal', 'cad_orca')} SET TIPO = '4', FILIAL = 1, CLIENTE = ?, VENDEDOR = ?, SITUACAO = ?, STATUS = ?, DATA_CADASTRO = ?, HORA_CADASTRO = '09:00:00',
      DATA_PEDIDO = ?, INICIO_VIGENCIA = ?, FIM_VIGENCIA = ?, DATA_VALIDADE = ?, PREVISAO_ENTREGA = ?, FORMA_PAGAMENTO = 2, TIPO_PEDIDO = 1, QTDE_PARCELAS = ?, DIAS_PRIMEIRA = 30, INTERVALO_PARCELAS = 30,
      TOTAL_PRODUTOS = ?, TOTAL_SERVICOS = ?, DESC_PROD = 0, VALOR_FRETE = ?, TOTAL_GERAL = ?, VAL_PROD_MANIP = ?, FRETE = 'S', ENDERECO_CLI = ?, NUMERO_CLI = ?, BAIRRO_CLI = ?, CIDADE_CLI = ?, ESTADO_CLI = ?, CEP_CLI = ?,
      CONTATO = ?, LIG_ID_USUARIO = ?, SIT_SEPAR = 'I', LIG_ID_CURSO = 0, OBSERVACOES = ?, OBSERVACOES2 = '', SETOR = ?, TRANSACAO = ?`,
  [cliente, vendedor, situacao, statusId, u.dia(inicio), situacao === 'EA' ? '0000-00-00' : u.dia(inicio), u.dia(inicio), u.dia(fim), u.dia(fim), u.dia(fim), parcelas, produtos, servico, frete, total, produtos,
    c.ENDERECO || '', c.NUMERO || '', c.BAIRRO || '', c.CIDADE || '', c.ESTADO || '', c.CEP || '', c.APELIDO || '', vendedor, `${MARCA} (${marca})`, setor.CODIGO, envio]);
  await u.inserir('principal', 'pro_orca', itens.map((i, n) => ({
    ORCAMENTO: codigo, SEQUENCIA: n + 1, PRODUTO: i.codigo, UNIDADE: 'UN', SETOR_ESTOQUE_ID: setor.CODIGO, ITEM_UNID: 1, FATOR_QTDE: 1, FATOR_VAL: 1, QUANTIDADE: i.quantidade || 1, QTDE_SEPARADA: i.quantidade || 1,
    UNITARIO: i.preco, UNIT_ORIG: i.preco, PRECO_TABELA: i.preco, DESCONTO: 0, TOTAL_LIQ: arred(i.preco * (i.quantidade || 1)), APROVADO: i.tipo || 'A', PERIODICO_ID: i.periodico || null, Id_Midia: i.midia || null,
    Id_Periodicidade: i.periodicidade || null, Id_TabPreco: i.tabela || null, QUANTIDADE_EDICOES: i.edicoes || 0, EDICAO_INICIAL_ID: i.inicial || null,
  })));
  if (servicos.length) await u.inserir('principal', 'ser_orca', servicos.map(([s, v], n) => ({ ORCAMENTO: codigo, SEQUENCIA: n + 1, SERVICO: s, QUANTIDADE: 1, UNITARIO: v, DESCONTO: 0 })));
  const valor = arred(total / parcelas);
  await u.inserir('principal', 'par_orca', Array.from({ length: parcelas }, (_, i) => ({ ORCAMENTO: codigo, PARCELA: i + 1, VENCIMENTO: u.dia(inicio + 30 * (i + 1)), TIPO_RECEB: 2, FATURADO: 'N', VALOR: i === parcelas - 1 ? arred(total - valor * (parcelas - 1)) : valor })));
  await u.inserir('principal', 'vend_orca', [{ ORCAMENTO: codigo, VENDEDOR: vendedor, SEQ: 1, COMISSIONADO: 'S' }]);
  return codigo;
}

/** Fatura pela prévia da própria API (série e itens que ela sugere). */
async function emitir(rota, trans, extra = {}) {
  const p = await u.api('GET', `${rota}?transacao=${trans}`);
  const serie = (p.series || [])[0] || p.serie;
  return u.api('POST', rota, { transacao: trans, serie: serie && serie.codigo, itens: p.itens.filter((i) => i.maximo > 0).map((i) => ({ tipo: i.tipo, sequencia: i.sequencia, quantidade: i.maximo })), ...extra });
}

async function gerar(ctx = { contagem: {}, avisos: [] }) {
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_orca')} WHERE OBSERVACOES LIKE ?`, [`${MARCA}%`]);
  if (qtd) { ctx.avisos.push('editora_contratos: já há contratos; use --limpar para gerar de novo'); return 0; }
  const [casa] = await u.sql(`SELECT id, nomePeriodico nome FROM ${T('principal', 'editora_periodico')} WHERE nomePeriodico = 'Revista Casa & Obra'`);
  if (!casa) { ctx.avisos.push('editora_contratos: rode antes demo/dados/editora.js'); return 0; }
  await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET EDITORA = 'True'`).catch(() => {});
  const [arq] = await u.sql(`SELECT id, nomePeriodico nome FROM ${T('principal', 'editora_periodico')} WHERE nomePeriodico = 'Revista Arquitetura Hoje'`);
  const [midia] = await u.sql(`SELECT id FROM ${T('principal', 'editora_midias')} ORDER BY nome = 'Impresso' DESC, id LIMIT 1`).catch(() => u.sql(`SELECT id FROM ${T('principal', 'editora_midias')} ORDER BY id LIMIT 1`));
  const [anual] = await u.sql(`SELECT id FROM ${T('principal', 'editora_periodicidade')} WHERE periodicidade = 'Mensal'`);

  const autores = [];
  for (const a of AUTORES) autores.push(await autor(a));
  const st = [];
  for (const s of STATUS) st.push(await status(s));
  const envio = await transacao(TRANSACOES.ENVIO, { COMISSAO_DIREITOSAUTORAIS: 'S' });
  const reenvio = await transacao(TRANSACOES.REENVIO, { TIPO: 'O', GERA_FINANCEIRO: 'N', REENVIO_PRODUTO_EDICOES: 'S' });

  // As edições de editora.js não têm produto (o código coincide com o de outro produto do demo): saem, no lugar entram as com produto
  await u.sql(`DELETE FROM ${T('principal', 'editora_edicao')} WHERE id_periodico = ? AND id < 100`, [casa.id]);
  const revista = [];
  for (let n = 0; n < 9; n++) revista.push(await edicao(casa, 201 + n, -150 + 30 * n, 24.9, COMISSOES[n % 3].map(([a, p]) => [autores[a], p])));
  const arquitetura = [];
  for (let n = 0; n < 5; n++) arquitetura.push(await edicao(arq, 11 + n, -60 + 30 * n, 32, COMISSOES[(n + 1) % 3].map(([a, p]) => [autores[a], p])));
  const assinatura = (periodico, lista, tipo, quantidade = 1) => lista.map((e) => ({ ...e, quantidade, periodico: periodico.id, midia: midia.id, periodicidade: anual.id, tabela: 1, edicoes: lista.length, inicial: lista[0].codigo, tipo }));

  const novo = (dados) => contrato({ envio, statusId: st[0], ...dados });
  const ids = {
    aberto: await novo({ marca: 'em aberto', cliente: 14, vendedor: 2, inicio: -5, fim: 170, itens: assinatura(casa, revista.slice(3, 9)), parcelas: 3 }),
    autorizar: await novo({ marca: 'autorizado', cliente: 5, vendedor: 4, inicio: -12, fim: 120, itens: assinatura(arq, arquitetura), parcelas: 2 }),
    enviando: await novo({ marca: 'envio por edição', cliente: 16, vendedor: 2, statusId: st[1], inicio: -120, fim: 90, itens: assinatura(casa, revista.slice(0, 6), 'A', 25), parcelas: 3, frete: 90 }),
    faturado: await novo({ marca: 'faturado', cliente: 18, vendedor: 5, inicio: -95, fim: 60, itens: [...assinatura(casa, revista.slice(1, 5), 'A', 40), ...assinatura(arq, arquitetura.slice(0, 1), 'C', 5)], parcelas: 3 }),
    misto: await novo({ marca: 'com item e serviço', cliente: 21, vendedor: 4, inicio: -40, fim: 100, itens: [...assinatura(arq, arquitetura.slice(0, 3)), { codigo: 4, preco: 21.9, quantidade: 2 }], servicos: [[1, 120]], parcelas: 2 }),
    cancelado: await novo({ marca: 'cancelado', cliente: 22, vendedor: 5, situacao: 'CA', statusId: st[2], inicio: -155, fim: 40, itens: assinatura(casa, revista.slice(0, 3)), parcelas: 1 }),
  };
  for (const k of ['autorizar', 'enviando', 'faturado', 'misto']) await u.api('POST', `/editora/contratos/${ids[k]}/autorizar`, {});

  // Faturado inteiro; envio de duas edições e reenvio da primeira; títulos antigos recebidos
  await emitir(`/editora/contratos/${ids.faturado}/faturar`, envio);
  await emitir(`/editora/contratos/${ids.enviando}/edicao/1/enviar`, envio);
  await emitir(`/editora/contratos/${ids.enviando}/edicao/2/enviar`, envio);
  await emitir(`/editora/contratos/${ids.enviando}/edicao/1/reenviar`, reenvio, { motivo: 'Extraviada no transporte' });
  const titulos = await u.sql(`SELECT r.CODIGO c, nf.PEDIDO pedido FROM ${T('financeiro', 'ct_receb')} r JOIN ${T('principal', 'cad_nf')} nf ON nf.CODIGO = r.CHAVE_MVTO WHERE nf.PEDIDO IN (?) ORDER BY r.VENCIMENTO, r.CODIGO`, [[ids.faturado, ids.enviando]]);
  // Um título recebido por contrato e um vencido em aberto no contrato com envios
  for (const pedido of [ids.faturado, ids.enviando]) {
    const [primeiro, segundo] = titulos.filter((t) => t.pedido === pedido);
    if (primeiro) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET VALOR_PAGO = VALOR, DATA_PGTO = ?, VENCIMENTO = ? WHERE CODIGO = ?`, [u.dia(-8), u.dia(-10), primeiro.c]);
    if (segundo && pedido === ids.enviando) await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} SET VENCIMENTO = ? WHERE CODIGO = ?`, [u.dia(-15), segundo.c]);
  }

  // Parâmetros, apuração do período e um lote de comissões
  await u.api('PUT', '/editora/parametros/1', { inicial: st[0], inadimplente: st[1], recebimento: st[0], ultima_edicao: st[2] });
  const ap = await u.api('POST', '/editora/apuracao_direitos', { empresa: 1, inicio: u.dia(-30), fim: u.dia(0), descricao: '' });
  const filtro = { empresa: 1, inicio: u.dia(-60), fim: u.dia(0), recebidos: 'S' };
  const previa = await u.api('GET', `/editora/comissao_direitos/previa?${new URLSearchParams(filtro)}`);
  const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE RECEITA_DESPESA = 'D' ORDER BY CODIGO DESC LIMIT 1`);
  const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE CODIGO > 0 ORDER BY CODIGO LIMIT 1`);
  if (previa.comissoes.length) await u.api('POST', '/editora/comissao_direitos', { ...filtro, vencimento: u.dia(15), plano: plano.c, tipo_pagamento: 3, centro_custo: centro.c, total: previa.totais.pagar });
  ctx.contagem['Editora (contratos)'] = `${Object.keys(ids).length} contratos, apuração ${ap.codigo} com ${ap.itens} itens, ${previa.comissoes.length} comissões`;
  return Object.keys(ids).length;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(...Object.values(ctx.contagem), ...ctx.avisos);
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
