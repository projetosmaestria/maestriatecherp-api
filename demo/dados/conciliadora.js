// Conciliadora (XKEY Conciliação), fase 1: configuração da integração da empresa, contas de taxa e antecipação
// em duas contas movimento e cartões com produto e meio de captura (pela API, com auditoria). Tudo fictício;
// o token só é aceito pelo simulador (demo/conciliadora_simulada.js). Deixa de propósito pendências para o
// checklist "Falta configurar": a conta Sicredi sem plano de antecipação e um cartão sem meio de captura.
// Sozinho: node demo/dados/conciliadora.js [--limpar]
const u = require('./util');

// [conta (início do nome), número, nome, C/D, integra, produto, meio]
const CARTOES = [
  ['Banco do Brasil', 1, 'Visa crédito', 'C', 'S', '20', '1'],
  ['Banco do Brasil', 2, 'Mastercard crédito', 'C', 'S', '10', '1'],
  ['Banco do Brasil', 3, 'Elo débito', 'D', 'S', '31', '1'],
  ['Banco do Brasil', 4, 'Hipercard crédito', 'C', 'N', '', ''],
  ['Sicredi', 1, 'Visa crédito (link)', 'C', 'S', '21', '4'],
  ['Sicredi', 2, 'Maestro débito', 'D', 'S', '12', ''],
];

async function limpar() {
  const T = u.T;
  await u.sql(`DELETE FROM ${T('principal', 'integracao_conciliadora')}`);
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_cartao')}`);
  await u.sql(`UPDATE ${T('financeiro', 'ct_mvto')} SET FORNECEDOR_CONCILIADORA_ID = NULL, PLANO_FINANCEIR_CONCILIADORA_ID = NULL,
    CENTRO_CUSTO_CONCILIADORA_ID = NULL, TIPO_PAGAMENTO_CONCILIADORA_ID = NULL, PLANO_ANTECIPA_CONCILIADORA_ID = NULL, CENTRO_ANTECIPA_CONCILIADORA_ID = NULL`);
}

const codigoPorNome = async (banco, tabela, nome, campo = 'NOME') => {
  const [l] = await u.sql(`SELECT CODIGO codigo FROM ${u.T(banco, tabela)} WHERE ${campo} LIKE ? ORDER BY CODIGO LIMIT 1`, [nome]);
  return l ? l.codigo : null;
};

async function gerar(ctx) {
  const T = u.T;
  const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'integracao_conciliadora')}`);
  if (existe.qtd > 0) {
    const aviso = 'Conciliadora: a integração já existe no banco demo; use --limpar para gerar de novo';
    if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
    return 0;
  }
  if (!ctx || !ctx.avisos) await u.prepararApi();
  const [{ empresa }] = await u.sql(`SELECT MIN(FILIAL) empresa FROM ${T('principal', 'empresas')}`);

  // Integração da empresa (ativa; a margem é ajustada depois, para o histórico ter uma alteração)
  await u.api('PUT', `/empresa/${empresa}/integracao_conciliadora`, {
    ativo: 'S', url: 'https://api.conciliadora.com.br/api', token: 'token-ficticio-demo', senha: 'senha-ficticia-demo',
    id_empresa: '4321', estabelecimento: 'Loja Centro', valor_margem: '0,05',
  });
  await u.api('PUT', `/empresa/${empresa}/integracao_conciliadora`, { valor_margem: '0,10' });

  // Fornecedor da taxa: a adquirente fictícia
  let adquirente = await codigoPorNome('publico', 'cad_forn', 'Paga Fácil%', 'NOME_FANTASIA');
  if (!adquirente) {
    const r = await u.api('POST', '/fornecedor', {
      razao_social: 'Paga Fácil Meios de Pagamento S.A.', nome_fantasia: 'Paga Fácil Adquirente', fis_jur: 'J', regime_tribut: 'N', ativ_empr: 'S',
      cnpj: u.cnpj(), contrib: 'N', para_consumo: 'N', inscricao: '', suframa: '', cod_cidade_ibge: '3550308', ativo: 'S', telefone: '(11) 3400-1200',
      celular: '', email: 'financeiro@pagafacil.exemplo.com.br', cep: '04538-132', endereco: 'Avenida das Nações', numero: '1500', bairro: 'Itaim Bibi',
      complemento: '10º andar', cidade: 'São Paulo', estado: 'SP', pais: '1058', taf: '', regestadual: '', cnae: '', cliente_copia_id: '', transportadora_id: '',
      rede_grupo_id: '', depart_id: '', centro_custo_id: '', projeto_id: '', atividade_id: '', observacoes: 'Adquirente das maquininhas da loja.', observacoes2: '',
      prazo_entrega_estado: [], banco: '', agencia: '', conta: '', titular: '', chave_pix: '', email_compra_automatica: '', prev_entrega_compra_automatica: '',
      forma_pgto_compra_automatica_id: '', tipo_pgto_compra_automatica_id: '', marketplaces: [], transportadora_mercos: [], percentual_split: '',
      tipo_pagamento_split_id: '', plano_financeiro_split_id: '', centro_custo_split_id: '', projetoatividade_ct_receb_split: 'N', projeto_split_id: '', atividade_split_id: '',
    });
    adquirente = u.idDe(r);
  }
  const taxa = await codigoPorNome('principal', 'plano_financeiro', 'Taxas de cartão');
  const antecipacao = await codigoPorNome('principal', 'plano_financeiro', 'Juros pagos');
  const centro = await codigoPorNome('principal', 'centro_custo', 'Loja');
  const tipo = await codigoPorNome('financeiro', 'tip_rece', 'Transferência bancária');
  const contas = {
    'Banco do Brasil': await codigoPorNome('financeiro', 'ct_mvto', 'Banco do Brasil - conta corrente%'),
    Sicredi: await codigoPorNome('financeiro', 'ct_mvto', 'Sicredi - conta corrente%'),
  };

  await u.api('PUT', `/contas_movimento/${contas['Banco do Brasil']}`, {
    fornecedor_conciliadora_id: adquirente, plano_financeiro_conciliadora_id: taxa, centro_custo_conciliadora_id: centro,
    tipo_pagamento_conciliadora_id: tipo, plano_antecipacao_conciliadora_id: antecipacao, centro_antecipacao_conciliadora_id: centro,
  });
  await u.api('PUT', `/contas_movimento/${contas.Sicredi}`, {
    fornecedor_conciliadora_id: adquirente, plano_financeiro_conciliadora_id: taxa, tipo_pagamento_conciliadora_id: tipo,
  });

  // Cartões (não há inclusão com auditoria na API: SQL) e, pela API, os dados da Conciliadora
  for (const [conta, numero, nome, tipoCartao] of CARTOES) {
    await u.inserir('financeiro', 'ct_cartao', [{ CONTA: contas[conta], CARTAO: numero, NOME: nome, JUROS: tipoCartao === 'C' ? 3.19 : 1.49, TIPO_CAR: tipoCartao, TIPO_FIN: 'A', ATIVO: 'S', INTEGRAR_CONCILIADORA: 'N' }]);
  }
  for (const conta of Object.keys(contas)) {
    const lista = (await u.api('GET', `/contas_movimento/${contas[conta]}/cartoes`)).data;
    const corpo = lista.map((c) => {
      const [, , , , integra, produto, meio] = CARTOES.find((k) => k[0] === conta && k[1] === c.cartao);
      // Cartão com meio de captura faltando fica para o SQL abaixo (a API não aceita integrar sem ele)
      return { codigo: c.codigo, integrar_conciliadora: meio || integra === 'N' ? integra : 'N', produto_conciliadora_id: produto, meio_captura_conciliadora_id: meio };
    });
    await u.api('PUT', `/contas_movimento/${contas[conta]}/cartoes`, { cartoes: corpo });
  }
  await u.sql(`UPDATE ${T('financeiro', 'ct_cartao')} SET INTEGRAR_CONCILIADORA = 'S' WHERE CONTA = ? AND NOME = 'Maestro débito'`, [contas.Sicredi]);

  if (ctx && ctx.contagem) ctx.contagem['Conciliadora (integração/cartões)'] = `1 empresa, ${CARTOES.length} cartões`;
  return CARTOES.length;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    const qtd = await gerar();
    console.log(`Conciliadora: integração da empresa e ${qtd} cartões`);
  })().then(() => u.fechar()).catch((e) => { console.error(e); process.exit(1); });
}
