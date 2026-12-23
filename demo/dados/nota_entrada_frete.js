// Lançar o frete pelos Documentos fiscais recebidos (entrega 4 da nota de entrada), tudo FICTÍCIO: série de terceiros
// modelo 57 (TR) na transação "Frete sobre compras" (tipo H) da empresa 1, com contas a pagar, e uma das duas
// transportadoras do simulador da SEFAZ cadastrada como fornecedor (a outra fica sem cadastro, para mostrar o bloqueio),
// mais o emitente de uma NF-e recebida com o XML completo.
// Reexecutável. Uso: node demo/dados/nota_entrada_frete.js   (com a API demo no ar: DEMO_API)
const u = require('./util');
const { TRANSPORTADORAS, EMITENTES } = require('../sefaz_dfe_simulado');

const EMPRESA = 1;
const SERIE = { nome: 'TR', serie: '1' };
const formatado = (c) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

async function serieDeFrete() {
  const series = u.T('principal', 'series');
  const ler = () => u.sql(`SELECT CODIGO FROM ${series} WHERE FILIAL = ? AND NOME = ? AND TRIM(MODELO) = '57' AND ORIGEM = 'T'`, [EMPRESA, SERIE.nome]);
  let [linha] = await ler();
  if (!linha) {
    await u.sql(`INSERT INTO ${series} (FILIAL, NOME, SERIE, MOD_SINTEGRA, MODELO, NUM_AUTO, ORIGEM, PRIM_NF, ULT_NF, GERAR, TIPO_IMPR) VALUES (?, ?, ?, '57', '57', 3, 'T', 1, 0, 'S', 'DN')`,
      [EMPRESA, SERIE.nome, SERIE.serie]);
    [linha] = await ler();
  }
  return Number(linha.CODIGO);
}

async function cadastrar(nova) {
  const cnpj = formatado(nova.cnpj);
  const [fornecedor] = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_forn')} WHERE CNPJ IN (?, ?)`, [cnpj, nova.cnpj]);
  if (fornecedor) return fornecedor.CODIGO;
  const r = await u.api('POST', '/fornecedor', {
    razao_social: nova.nome.toUpperCase(), nome_fantasia: nova.nome.replace(/ Ltda$/, ''), fis_jur: 'J', regime_tribut: 'N', ativ_empr: 'S', cnpj, contrib: 'S',
    para_consumo: 'N', inscricao: '', suframa: '', cod_cidade_ibge: '4106902', ativo: 'S', telefone: '(41) 3000-0116', celular: '', email: 'contato@fornecedor.exemplo.com.br',
    cep: '81690-100', endereco: 'Rodovia BR 116', numero: '5000', bairro: 'Industrial', complemento: '', cidade: 'Curitiba', estado: 'PR', pais: '1058',
    taf: '', regestadual: '', cnae: '', cliente_copia_id: '', transportadora_id: '', rede_grupo_id: '', depart_id: '', centro_custo_id: '', projeto_id: '', atividade_id: '',
    observacoes: '', observacoes2: '', prazo_entrega_estado: [], banco: '', agencia: '', conta: '', titular: '', chave_pix: '', email_compra_automatica: '', prev_entrega_compra_automatica: '',
    forma_pgto_compra_automatica_id: '', tipo_pgto_compra_automatica_id: '', marketplaces: [], transportadora_mercos: [], percentual_split: '', tipo_pagamento_split_id: '',
    plano_financeiro_split_id: '', centro_custo_split_id: '', projetoatividade_ct_receb_split: 'N', projeto_split_id: '', atividade_split_id: '',
  });
  return u.idDe(r);
}

async function gerar(ctx = null) {
  if (!ctx) await u.prepararApi();
  const transacoes = u.T('principal', 'transacoes');
  const [t] = await u.sql(`SELECT * FROM ${transacoes} WHERE FILIAL = ? AND TIPO = 'H' AND ENT_SAI = 'E' ORDER BY CODIGO LIMIT 1`, [EMPRESA]);
  if (!t) throw new Error('A empresa 1 do demo não tem transação de frete (tipo H): rode antes demo/dados/vendas.js.');
  const serie = await serieDeFrete();
  if (![1, 2, 3, 4, 5, 6, 7, 8].some((i) => Number(t[`SERIE${i}`]) === serie)) {
    const livre = [1, 2, 3, 4, 5, 6, 7, 8].find((i) => !Number(t[`SERIE${i}`]));
    if (!livre) throw new Error(`A transação ${t.CODIGO} não tem posição livre para a série de frete.`);
    await u.sql(`UPDATE ${transacoes} SET SERIE${livre} = ? WHERE FILIAL = ? AND CODIGO = ?`, [serie, EMPRESA, t.CODIGO]);
  }
  await u.sql(`UPDATE ${transacoes} SET GERA_FINANCEIRO = 'S' WHERE FILIAL = ? AND CODIGO = ?`, [EMPRESA, t.CODIGO]);

  const transportadora = await cadastrar(TRANSPORTADORAS[0]);
  const emitente = await cadastrar(EMITENTES[2]);
  if (ctx && ctx.contagem) ctx.contagem['frete por CT-e recebido (série e transportadora)'] = 1;
  return { transacao: Number(t.CODIGO), serie, transportadora, emitente };
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    console.log(JSON.stringify(await gerar(), null, 1));
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
