// Cadastro completo de transações (Cadastros > Transações): regras de CFOP fictícias e transações com as opções
// do formulário preenchidas (faturar automático, transferência com entrada na empresa destino, permuta, custo
// personalizado, nota complementar), gravadas pela API demo para o histórico ter alterações reais.
const u = require('./util');

// [CFOP sem o primeiro dígito (o domínio "*" gera 5/6/7 e 1/2/3), descrição, entrada/saída]
const REGRAS_CFOP = [
  ['102', 'Venda de mercadoria adquirida de terceiros', 'S'], ['152', 'Transferência de mercadoria adquirida de terceiros', 'S'],
  ['202', 'Devolução de compra para comercialização', 'S'], ['910', 'Remessa em bonificação, doação ou brinde', 'S'],
  ['102', 'Compra para comercialização', 'E'], ['152', 'Transferência para comercialização', 'E'],
  ['202', 'Devolução de venda de mercadoria', 'E'], ['556', 'Compra de material para uso ou consumo', 'E'],
];

/** Regras de CFOP de exemplo (se a tabela estiver vazia). Também usada por dados/vendas.js antes das transações modelo. */
async function garantirRegras() {
  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${u.T('publico', 'regras_cfop')}`);
  if (!Number(qtd)) {
    await u.inserir('publico', 'regras_cfop', REGRAS_CFOP.map(([cfop, descricao, entSai]) => ({ CFOP: cfop, DESCRICAO: descricao, ENT_SAI: entSai, DOMINIO: '*' })));
  }
}
const regra = async (cfop, entSai) => (await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'regras_cfop')} WHERE CFOP = ? AND ENT_SAI = ? ORDER BY CODIGO LIMIT 1`, [cfop, entSai]))[0]?.CODIGO || 0;

async function gerar(ctx) {
  const T = u.T;
  const empresa = ctx.empresa;
  await garantirRegras();
  const um = async (texto, valores = []) => (await u.sql(texto, valores))[0] || {};

  const plano = (await um(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND ATIVO = 'S' AND RECEITA_DESPESA = 'R' ORDER BY CODIGO LIMIT 1`)).CODIGO || 0;
  const tabela = (await um(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`)).CODIGO || 0;
  const projeto = (await um(`SELECT ID_PROJETO FROM ${T('publico', 'projeto')} ORDER BY ID_PROJETO LIMIT 1`)).ID_PROJETO || 0;
  const fornecedor = (await um(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 1`)).CODIGO || 0;
  const ncm = (await um(`SELECT CODIGO FROM ${T('publico', 'class_fiscal')} WHERE NCM LIKE '8205%' ORDER BY CODIGO LIMIT 1`)).CODIGO || 0;
  const serieFilial2 = (await um(`SELECT CODIGO FROM ${T('principal', 'series')} WHERE FILIAL = 2 ORDER BY CODIGO LIMIT 1`)).CODIGO || 0;

  // As transações do dados/vendas.js entraram com as regras de CFOP "1102" e "5102" digitadas como código: aponta para as regras de exemplo
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET CFOP01 = ? WHERE FILIAL = ? AND ENT_SAI = 'S' AND CFOP01 = 5102`, [await regra('102', 'S'), empresa]);
  await u.sql(`UPDATE ${T('principal', 'transacoes')} SET CFOP01 = ? WHERE FILIAL = ? AND ENT_SAI = 'E' AND CFOP01 = 1102`, [await regra('102', 'E'), empresa]);

  const criar = async (corpo) => u.idDe(await u.api('POST', '/transacoes', corpo), 'id');
  const ids = [];

  // 1) Venda com faturamento automático, comissão com indicação, tabela de preços e projeto (em branco)
  ids.push(await criar({
    filial: empresa, nome: 'Venda com faturamento automático', natureza: 'Venda de mercadoria adquirida de terceiros', tipo: 'V', ent_sai: 'S', cli_for: 'C',
    serie1: 1, faturar_automatico: 'S', centro_custo: plano, projeto_id: projeto || null, cfop01: await regra('102', 'S'), cfop02: await regra('910', 'S'),
    gerar_bi: 'S', comissao: 'S', exigir_indic: 'S', tab_precos: tabela, transmite_sefaz_automaticamente: 'S', tipo_pessoa: 'JURIDICA',
    tipos_prod: 'NNNNNNNSSNNN', mov_estoque: 'NNNNNNNSSNNN', estoque: 'R', calculo_guia_gnre: 'DIFAL', decimal_prod_unit: '4', decimal_prod_qtde: '2',
  }));
  // 2) Entrada da transferência na empresa 2 e 3) saída da empresa 1 que gera essa entrada automaticamente
  let entrada = null;
  if (serieFilial2) {
    const id = await criar({ filial: 2, nome: 'Transferência recebida da matriz', natureza: 'Transferência de mercadoria', tipo: 'T', ent_sai: 'E', cli_for: 'F', serie1: serieFilial2, gera_financeiro: 'N', cfop01: await regra('152', 'E') });
    entrada = (await um(`SELECT CODIGO FROM ${T('principal', 'transacoes')} WHERE ID = ?`, [id])).CODIGO;
  }
  ids.push(await criar({
    filial: empresa, nome: 'Transferência para a filial', natureza: 'Transferência de mercadoria', tipo: 'T', ent_sai: 'S', cli_for: 'C', serie1: 1, gera_financeiro: 'N',
    transf_impostos: 'S', cfop01: await regra('152', 'S'), ...(entrada && fornecedor ? { filial_destino: 2, trans_destino: entrada, fornec_origem: fornecedor } : {}),
  }));
  // 4) Permuta: entrada com a transação de venda do faturamento de saída
  ids.push(await criar({
    filial: empresa, nome: 'Permuta de mercadoria', natureza: 'Permuta de mercadoria', tipo: 'P', ent_sai: 'E', cli_for: 'C', serie1: 1,
    trans_permuta: 1, entrada_permuta_obrigatorio: 'S', total_entrada_desconto_permuta: 'S', cfop01: await regra('102', 'E'),
  }));
  // 5) Compra com recálculo personalizado do custo médio e validação das regras do XML de entrada
  ids.push(await criar({
    filial: empresa, nome: 'Compra com custo personalizado', natureza: 'Compra de mercadoria para revenda', tipo: 'C', ent_sai: 'E', cli_for: 'F', serie1: 1,
    alt_ult_custo: 'S', custo: 'P', atual_custo: 'A', bloq_prod: 'M', custo_somar_frete: 'S', custo_somar_seguro: 'N', custo_somar_ipi: 'S', custo_subtrair_icms: 'S',
    custo_subtrair_pis: 'N', custo_subtrair_cofins: 'N', importar_xml_nfe: 'S', validar_regras_icms_xml_entrada: 'S', validar_regras_cfop_xml_entrada: 'S',
    class_fiscal: ncm, cfop01: await regra('102', 'E'), cfop02: await regra('556', 'E'), centro_custo: plano,
  }));
  // 6) Nota complementar de ICMS ST
  ids.push(await criar({ filial: empresa, nome: 'Complemento de ICMS ST', natureza: 'Nota complementar de ICMS ST', tipo: 'L', ent_sai: 'S', cli_for: 'C', serie1: 1, cst_icms_st_nota_complemento: '10', gera_financeiro: 'N' }));

  // Alterações para o histórico
  await u.api('PUT', `/transacoes/${ids[0]}`, { exigir_indic: 'N', decimal_prod_unit: '3' });
  await u.api('PUT', `/transacoes/${ids[3]}`, { bloq_prod: 'S', perguntar_atualizar_custo_medio: 'N' });
  ctx.contagem['transações (cadastro completo)'] = ids.filter(Boolean).length + (entrada ? 1 : 0);
  await gerarRelacoes(ctx, { compraCusto: ids[3] });
}

/*
 * CFOP relacional (importação de XML) e grupos de serviço aceitos:
 *   - "Compra com custo personalizado": CFOPs do documento ligados às duas regras, gravados pela API (histórico real);
 *   - "Compra com importação de XML (a revisar)": como o SAX desktop deixa, por SQL — uma relação sem regra
 *     (CFOP_ORIGEM 0), o mesmo final em duas regras (conflito) e uma linha repetida —, para os avisos da tela;
 *   - "Prestação de serviços de instalação": venda de serviços que aceita só dois grupos de serviço (pela API),
 *     depois alterada para incluir um terceiro.
 */
async function gerarRelacoes(ctx, { compraCusto } = {}) {
  const T = u.T;
  const empresa = ctx.empresa;
  const regra = async (cfop, entSai) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'regras_cfop')} WHERE CFOP = ? AND ENT_SAI = ? ORDER BY CODIGO LIMIT 1`, [cfop, entSai]))[0]?.CODIGO || 0;
  const grupo = async (nome) => (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_sgru')} WHERE NOME LIKE ? ORDER BY CODIGO LIMIT 1`, [`${nome}%`]))[0]?.CODIGO || 0;
  const compra = await regra('102', 'E');
  const consumo = await regra('556', 'E');
  const devolucao = await regra('202', 'E');
  let qtd = 0;

  if (compraCusto && compra && consumo) {
    await u.api('PUT', `/transacoes/${compraCusto}`, { relacoes_cfop: [{ regra: compra, cfop: '5102' }, { regra: consumo, cfop: '5556' }] });
    await u.api('PUT', `/transacoes/${compraCusto}`, { relacoes_cfop: [{ regra: compra, cfop: '5102' }, { regra: compra, cfop: '5910' }, { regra: consumo, cfop: '5556' }] });
    qtd++;
  }

  if (compra && consumo && devolucao) {
    const id = u.idDe(await u.api('POST', '/transacoes', {
      filial: empresa, nome: 'Compra com importação de XML (a revisar)', natureza: 'Compra de mercadoria para revenda', tipo: 'C', ent_sai: 'E', cli_for: 'F',
      serie1: 1, importar_xml_nfe: 'S', cfop01: compra, cfop02: consumo, cfop03: devolucao,
      relacoes_cfop: [{ regra: compra, cfop: '5102' }, { regra: consumo, cfop: '5556' }],
    }), 'id');
    const [t] = id ? await u.sql(`SELECT CODIGO FROM ${T('principal', 'transacoes')} WHERE ID = ?`, [id]) : [];
    if (t) {
      // Gravado como o SAX desktop deixa: sem regra (0), conflito (102 também na regra de uso e consumo) e repetido
      await u.inserir('principal', 'relacao_cfop_transacao', [
        { FILIAL: empresa, CODIGO_TRANSACAO: t.CODIGO, CFOP_ORIGEM: 0, CFOP_DESTINO: 202 },
        { FILIAL: empresa, CODIGO_TRANSACAO: t.CODIGO, CFOP_ORIGEM: consumo, CFOP_DESTINO: 102 },
        { FILIAL: empresa, CODIGO_TRANSACAO: t.CODIGO, CFOP_ORIGEM: compra, CFOP_DESTINO: 102 },
      ]);
      qtd++;
    }
  }

  const instalacao = await grupo('Instalação');
  const manutencao = await grupo('Contratos de manutenção');
  const oficina = await grupo('Oficina');
  if (instalacao && manutencao) {
    const id = u.idDe(await u.api('POST', '/transacoes', {
      filial: empresa, nome: 'Prestação de serviços de instalação', natureza: 'Prestação de serviços', tipo: 'V', ent_sai: 'S', cli_for: 'C',
      serie1: 1, produtos: 'N', servicos: 'S', cfop01: await regra('102', 'S'), grupos_servico: [instalacao, manutencao],
    }), 'id');
    if (id && oficina) await u.api('PUT', `/transacoes/${id}`, { grupos_servico: [instalacao, manutencao, oficina] });
    if (id) qtd++;
  }
  ctx.contagem['transações (CFOP relacional e grupos de serviço)'] = qtd;
}

module.exports = { gerar, gerarRelacoes, garantirRegras, regra };
