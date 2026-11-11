// Teste dourado do cálculo de impostos (services/fiscal/tributacao; docs/fiscal/09_teste_dourado.md): empresas,
// clientes, produtos, regras fiscais e uma nota de origem FICTÍCIOS para os casos que a base de testes não tem (ICMS
// tributado, redução, ST por MVA, ST com redução, base dupla, CTM, DIFAL com base dupla e única, origem importada com
// 4 %, FCP e FCP-ST, Simples com crédito, desoneração, monofásico, IPI, PIS/COFINS e IBS/CBS). Tudo por SQL (são
// tabelas de configuração fiscal sem endpoint de inclusão no SAX Web), com códigos fixos e isolados do restante do demo:
//   empresas 11 (SP, regime normal, desconto explícito), 12 (SP, Simples) e 13 (SP, regime normal, desconto implícito),
//   transações 901 (venda), 902 (devolução de venda) e 903 (venda que não calcula tributos, inativa para não aparecer
//   na lista de transações dos pedidos) em cada uma, clientes 9001–9008, produtos 9001–9011, nota 99001, regras com a
//   descrição começando por "Teste dourado:" (ICMS e IBS/CBS só para emitente de SP; IPI, FCP e PIS/COFINS só para os
//   produtos 9001–9011).
// Empresas, clientes e produtos ficam inativos para não aparecerem nas listagens dos prints da wiki (o cálculo não
// confere a situação). Reexecutável: apaga e recria só o que esta etapa grava.
//
// Uso: node demo/dados/fiscal_dourado.js            (recria)
//      node demo/dados/fiscal_dourado.js --limpar   (só apaga)
const u = require('./util');

const PREFIXO_REGRA = 'Teste dourado:';
const EMPRESAS = [11, 12, 13];
const CLIENTES = [9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008];
const PRODUTOS = [9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008, 9009, 9010, 9011];
const NOTA_ORIGEM = 99001;
const MOVIMENTO_ORIGEM = 990001;
const CNAE_CTM = '4744-0/99'; // comércio varejista de ferragens e materiais de construção (cad_ativ, catálogo)

/** CNPJ com dígitos verificadores válidos a partir dos 12 primeiros dígitos (fictício e fixo). */
function cnpjDe(base12) {
  const dv = (b) => {
    const pesos = b.length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const s = [...b].reduce((t, d, i) => t + Number(d) * pesos[i], 0);
    const r = s % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base12);
  const c = base12 + d1 + dv(base12 + d1);
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}
function cpfDe(base9) {
  const dv = (b) => { let s = 0; for (let i = 0; i < b.length; i++) s += Number(b[i]) * (b.length + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  const d1 = dv(base9);
  const c = base9 + d1 + dv(base9 + d1);
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
}

const SAO_PAULO = { CIDADE: 'São Paulo', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308 };
const BELO_HORIZONTE = { CIDADE: 'Belo Horizonte', ESTADO: 'MG', COD_CIDADE_IBGE: 3106200 };
const RIO = { CIDADE: 'Rio de Janeiro', ESTADO: 'RJ', COD_CIDADE_IBGE: 3304557 };

const EMPRESAS_DADOS = [
  { FILIAL: 11, RAZAO_SOCIAL: 'Exemplo Comércio Paulista Ltda', NOME_FANTASIA: 'Exemplo SP (teste fiscal)', NOME_REDUZ: 'Ex. SP normal', CNPJ: cnpjDe('112223330011'), REGIME_TRIBUT: 'N', TIPO_DESC_TRIBUT: 'E' },
  { FILIAL: 12, RAZAO_SOCIAL: 'Exemplo Simples Paulista Ltda', NOME_FANTASIA: 'Exemplo SP Simples (teste fiscal)', NOME_REDUZ: 'Ex. SP Simples', CNPJ: cnpjDe('112223330012'), REGIME_TRIBUT: 'S', TIPO_DESC_TRIBUT: 'E' },
  { FILIAL: 13, RAZAO_SOCIAL: 'Exemplo Atacado Paulista Ltda', NOME_FANTASIA: 'Exemplo SP implícito (teste fiscal)', NOME_REDUZ: 'Ex. SP implícito', CNPJ: cnpjDe('112223330013'), REGIME_TRIBUT: 'N', TIPO_DESC_TRIBUT: 'I' },
];

const CLIENTES_DADOS = [
  { CODIGO: 9001, NOME: 'Revenda Paulista de Ferragens Ltda', FIS_JUR: 'J', CPF: cnpjDe('445566770001'), CONTRIB: 'S', CONSUMIDOR_FINAL: 'N', ...SAO_PAULO },
  { CODIGO: 9002, NOME: 'Distribuidora Mineira de Materiais Ltda', FIS_JUR: 'J', CPF: cnpjDe('445566770002'), CONTRIB: 'S', CONSUMIDOR_FINAL: 'N', ...BELO_HORIZONTE },
  { CODIGO: 9003, NOME: 'Construtora Serra Azul Ltda', FIS_JUR: 'J', CPF: cnpjDe('445566770003'), CONTRIB: 'S', CONSUMIDOR_FINAL: 'S', ...BELO_HORIZONTE },
  { CODIGO: 9004, NOME: 'Mariana Teixeira Campos', FIS_JUR: 'F', CPF: cpfDe('901234561'), CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', ...BELO_HORIZONTE },
  { CODIGO: 9005, NOME: 'Rodrigo Albuquerque Neves', FIS_JUR: 'F', CPF: cpfDe('901234562'), CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', ...RIO },
  { CODIGO: 9006, NOME: 'Comercial Carioca de Tintas Ltda', FIS_JUR: 'J', CPF: cnpjDe('445566770006'), CONTRIB: 'S', CONSUMIDOR_FINAL: 'N', ...RIO },
  { CODIGO: 9007, NOME: 'Patrícia Moreira Lopes', FIS_JUR: 'F', CPF: cpfDe('901234563'), CONTRIB: 'N', CONSUMIDOR_FINAL: 'S', ...SAO_PAULO },
  { CODIGO: 9008, NOME: 'Ferragens Bandeirantes Ltda', FIS_JUR: 'J', CPF: cnpjDe('445566770008'), CONTRIB: 'S', CONSUMIDOR_FINAL: 'N', ...SAO_PAULO },
];

// CLASS_FISCAL = class_fiscal.CODIGO do catálogo copiado (NCM entre parênteses)
const PRODUTOS_DADOS = [
  { CODIGO: 9001, DESCRICAO: 'Parafuso sextavado zincado 1/2" (teste fiscal)', CLASS_FISCAL: 7032, ORIGEM: '0', CEST: '' }, // 7318.15.00
  { CODIGO: 9002, DESCRICAO: 'Esmerilhadeira angular importada 4 1/2" (teste fiscal)', CLASS_FISCAL: 8339, ORIGEM: '1', CEST: '' }, // 8467.11.10
  { CODIGO: 9003, DESCRICAO: 'Piso cerâmico 60x60 (teste fiscal)', CLASS_FISCAL: 16775, ORIGEM: '0', CEST: '' }, // 6907.21.00
  { CODIGO: 9004, DESCRICAO: 'Tinta acrílica fosca 18 L (teste fiscal)', CLASS_FISCAL: 3880, ORIGEM: '0', CEST: '2400100' }, // 3209.10.10
  { CODIGO: 9005, DESCRICAO: 'Tinta esmalte sintético 3,6 L (teste fiscal)', CLASS_FISCAL: 3880, ORIGEM: '0', CEST: '2400100' },
  { CODIGO: 9006, DESCRICAO: 'Tubo de PVC soldável 50 mm (teste fiscal)', CLASS_FISCAL: 4598, ORIGEM: '0', CEST: '' }, // 3917.23.00
  { CODIGO: 9007, DESCRICAO: 'Fonte de alimentação 12 V (teste fiscal)', CLASS_FISCAL: 8671, ORIGEM: '0', CEST: '' }, // 8504.40.10
  { CODIGO: 9008, DESCRICAO: 'Óleo diesel S10 (teste fiscal)', CLASS_FISCAL: 1352, ORIGEM: '0', CEST: '' }, // 2710.19.21
  { CODIGO: 9009, DESCRICAO: 'Dobradiça de aço 3" (teste fiscal)', CLASS_FISCAL: 7032, ORIGEM: '0', CEST: '' },
  { CODIGO: 9010, DESCRICAO: 'Massa corrida PVA 25 kg (teste fiscal)', CLASS_FISCAL: 3880, ORIGEM: '0', CEST: '2400100' },
  { CODIGO: 9011, DESCRICAO: 'Selador acrílico 18 L (teste fiscal)', CLASS_FISCAL: 3880, ORIGEM: '0', CEST: '2400100' },
];

// Regras de ICMS: emitente de SP, específicas por produto (itens TIPO 'P'), UFs de destino em itens_regra_icms_uf.
// Chave = nome usado nos testes. Campos ausentes = padrão da coluna.
const ICMS = {
  p1Interna: { produtos: [9001], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '00', ALIQ_ICMS: 18, INCID_ICMS: 100 },
  p1Interestadual: { produtos: [9001], ufs: ['MG', 'RJ'], REGIME_EMIT: 'N', TRAT_TRIBUT: '00', ALIQ_ICMS: 12, INCID_ICMS: 100, CALCULAR_ALIQUOTA_DIFAL: 'S', ALIQUOTA_DIFAL: 18, INCIDENCIA_DIFAL: 100, BASE_CALCULO_ALIQUOTA_DIFAL: 'DUPLA' },
  p1Simples: { produtos: [9001], ufs: ['*'], REGIME_EMIT: 'S', TRAT_TRIBUT: '101', ALIQ_ICMS: 0, INCID_ICMS: 100, USAR_REGRA_MESAL: 1 },
  p2Importado: { produtos: [9002], ufs: ['MG', 'RJ'], REGIME_EMIT: 'N', ORIGEM_CST: '1;2;3;8;', TRAT_TRIBUT: '00', ALIQ_ICMS: 4, INCID_ICMS: 100, CALCULAR_ALIQUOTA_DIFAL: 'S', ALIQUOTA_DIFAL: 18, INCIDENCIA_DIFAL: 100, BASE_CALCULO_ALIQUOTA_DIFAL: 'DUPLA' },
  p3Reducao: { produtos: [9003], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '20', ALIQ_ICMS: 18, INCID_ICMS: 70 },
  p4StInterna: { produtos: [9004], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '10', ALIQ_ICMS: 18, INCID_ICMS: 100, ALIQ_SUBST: 18, MARG_SUBST: 40, ALIQ_SUBTR: 18 },
  p4StRj: { produtos: [9004], ufs: ['RJ'], REGIME_EMIT: 'N', TRAT_TRIBUT: '10', ALIQ_ICMS: 12, INCID_ICMS: 100, ALIQ_SUBST: 20, MARG_SUBST: 40, ALIQ_SUBTR: 12 },
  p5StReducao: { produtos: [9005], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '70', ALIQ_ICMS: 18, INCID_ICMS: 70, ALIQ_SUBST: 18, INCID_SUBST: 70, MARG_SUBST: 60, ALIQ_SUBTR: 18 },
  p6Interna: { produtos: [9006], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '00', ALIQ_ICMS: 18, INCID_ICMS: 100 },
  p6StDuplaMg: { produtos: [9006], ufs: ['MG'], REGIME_EMIT: 'N', CONTRIB: 'S', TRAT_TRIBUT: '10', ALIQ_ICMS: 12, INCID_ICMS: 100, ALIQ_SUBST: 18, MARG_SUBST: 0, ALIQ_SUBTR: 12, BASE_CALCULO_ALIQUOTA_ICMSST: 'DUPLA_1' },
  p6DifalUnicaRj: { produtos: [9006], ufs: ['RJ'], REGIME_EMIT: 'N', TRAT_TRIBUT: '00', ALIQ_ICMS: 12, INCID_ICMS: 100, CALCULAR_ALIQUOTA_DIFAL: 'S', ALIQUOTA_DIFAL: 18, INCIDENCIA_DIFAL: 100, BASE_CALCULO_ALIQUOTA_DIFAL: 'UNICA' },
  p7Desoneracao: { produtos: [9007], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '40', ALIQ_ICMS: 18, INCID_ICMS: 100, USAR_DESONERACAO: 'S' },
  p8Monofasico: { produtos: [9008], ufs: ['*'], REGIME_EMIT: 'N', TRAT_TRIBUT: '61', ALIQ_ICMS: 0, INCID_ICMS: 0, ALIQUOTA_ICMS_MONOFASICO: 1.12 },
  p10StComIpi: { produtos: [9010], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '10', ALIQ_ICMS: 18, INCID_ICMS: 100, ALIQ_SUBST: 18, MARG_SUBST: 40, ALIQ_SUBTR: 18, SOMAR_TOTAL_IPI_BASE_ICMSST: 'S' },
  // ST sem alíquota de subtração (ALIQ_SUBTR vazio): deduz o ICMS próprio (ponto 1 do fiscal, 11/11/2026)
  p11StSemSubtracao: { produtos: [9011], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '10', ALIQ_ICMS: 18, INCID_ICMS: 100, ALIQ_SUBST: 18, MARG_SUBST: 40 },
  p9Ctm: { produtos: [9009], ufs: ['SP'], REGIME_EMIT: 'N', TRAT_TRIBUT: '10', ALIQ_ICMS: 18, INCID_ICMS: 100, ALIQ_SUBST: 18, MARG_SUBST: 0, CTM: 'C', ctm: 5 },
};

async function idsRegras(banco, tabela, coluna = 'CODIGO') {
  const l = await u.sql(`SELECT ${coluna} id FROM ${u.T(banco, tabela)} WHERE DESCRICAO LIKE ?`, [`${PREFIXO_REGRA}%`]);
  return l.map((x) => x.id);
}

async function limpar() {
  const T = u.T;
  // Pedidos, orçamentos e OS das empresas de teste (gravados pelo teste de integração ou à mão na tela): os itens têm
  // IBS/CBS com chave estrangeira para regra_ibscbs; sem apagá-los antes, a limpeza das regras trava
  const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE FILIAL IN (?)`, [EMPRESAS])).map((l) => l.c);
  if (pedidos.length) {
    const itens = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'pro_orca')} WHERE ORCAMENTO IN (?)`, [pedidos])).map((l) => l.c);
    if (itens.length && await u.existeTabela('principal', 'pro_orca_ibscbs')) {
      await u.sql(`DELETE FROM ${T('principal', 'pro_orca_ibscbs')} WHERE PRO_ORCA_ID IN (?)`, [itens]);
    }
    const servicos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'ser_orca')} WHERE ORCAMENTO IN (?)`, [pedidos])).map((l) => l.c);
    if (servicos.length && await u.existeTabela('principal', 'ser_orca_ibscbs')) {
      await u.sql(`DELETE FROM ${T('principal', 'ser_orca_ibscbs')} WHERE SER_ORCA_ID IN (?)`, [servicos]);
    }
    for (const tabela of ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'grad_orca', 'hist_orc', 'vend_orca', 'comp_orca']) {
      if (await u.existeTabela('principal', tabela)) await u.sql(`DELETE FROM ${T('principal', tabela)} WHERE ORCAMENTO IN (?)`, [pedidos]);
    }
    await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [pedidos]);
  }
  // Nota de origem antes das regras (mvto_produtos_ibscbs tem chave estrangeira para regra_ibscbs)
  await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos_ibscbs')} WHERE MOVIMENTO_PRODUTO_ID = ?`, [MOVIMENTO_ORIGEM]);
  await u.sql(`DELETE FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ?`, [NOTA_ORIGEM]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [NOTA_ORIGEM]);
  const icms = await idsRegras('publico', 'regras_icms');
  if (icms.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_icms')} WHERE REGRA IN (?)`, [icms]);
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_icms_uf')} WHERE REGRA IN (?)`, [icms]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_ativ')} WHERE REGRA IN (?)`, [icms]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_icms')} WHERE CODIGO IN (?)`, [icms]);
  }
  const ipi = await idsRegras('publico', 'regras_ipi_ii');
  if (ipi.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_ipi_ii')} WHERE REGRA IN (?)`, [ipi]);
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_ipi_ii_uf')} WHERE REGRA_IPI_II_ID IN (?)`, [ipi]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_ipi_ii')} WHERE CODIGO IN (?)`, [ipi]);
  }
  const fcp = await idsRegras('publico', 'regras_fcp');
  if (fcp.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_fcp')} WHERE REGRA IN (?)`, [fcp]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_fcp')} WHERE CODIGO IN (?)`, [fcp]);
  }
  const cofins = await idsRegras('publico', 'regras_cofins');
  if (cofins.length) {
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_cofins')} WHERE REGRA IN (?)`, [cofins]);
    await u.sql(`DELETE FROM ${T('publico', 'itens_regra_cofins_uf')} WHERE REGRA_COFINS_ID IN (?)`, [cofins]);
    await u.sql(`DELETE FROM ${T('publico', 'regras_cofins')} WHERE CODIGO IN (?)`, [cofins]);
  }
  const ibscbs = await idsRegras('principal', 'regra_ibscbs', 'ID');
  if (ibscbs.length) {
    await u.sql(`DELETE FROM ${T('principal', 'itens_regra_ibscbs')} WHERE REGRA_IBSCBS_ID IN (?)`, [ibscbs]);
    await u.sql(`DELETE FROM ${T('principal', 'itens_regra_ibscbs_uf')} WHERE REGRA_IBSCBS_ID IN (?)`, [ibscbs]);
    await u.sql(`DELETE FROM ${T('principal', 'regra_ibscbs')} WHERE ID IN (?)`, [ibscbs]);
  }
  await u.sql(`DELETE FROM ${T('principal', 'aliquota_simples_nacional')} WHERE FILIAL IN (?)`, [EMPRESAS]);
  await u.sql(`DELETE FROM ${T('publico', 'cli_ativ')} WHERE CLIENTE IN (?)`, [CLIENTES]);
  await u.sql(`DELETE FROM ${T('publico', 'cad_clie')} WHERE CODIGO IN (?)`, [CLIENTES]);
  await u.sql(`DELETE FROM ${T('publico', 'cad_prod')} WHERE CODIGO IN (?)`, [PRODUTOS]);
  await u.sql(`DELETE FROM ${T('principal', 'transacoes')} WHERE FILIAL IN (?)`, [EMPRESAS]);
  await u.sql(`DELETE FROM ${T('principal', 'usuario_filial')} WHERE LIG_ID_FILIAL IN (?)`, [EMPRESAS]);
  await u.sql(`DELETE FROM ${T('principal', 'param_nfe')} WHERE FILIAL IN (?)`, [EMPRESAS]);
  await u.sql(`DELETE FROM ${T('principal', 'empresas')} WHERE FILIAL IN (?)`, [EMPRESAS]);
}

/** Copia uma linha existente (modelo) trocando os campos informados; sem a coluna auto_increment quando `semId`. */
async function copiar(banco, tabela, onde, valores, linhas, { semId = null } = {}) {
  const [modelo] = await u.sql(`SELECT * FROM ${u.T(banco, tabela)} WHERE ${onde} LIMIT 1`, valores);
  if (!modelo) throw new Error(`Sem linha modelo em ${banco}.${tabela} (${onde}). Rode o gerador completo antes (demo/recriar.sh).`);
  // Só as colunas que a tabela tem (o modelo traz todas)
  const novas = linhas.map((l) => {
    const n = { ...modelo, ...Object.fromEntries(Object.entries(l).filter(([c]) => c in modelo)) };
    if (semId) delete n[semId];
    return n;
  });
  for (const n of novas) await u.inserir(banco, tabela, [n]);
}

/** Insere a regra e devolve o código gerado. */
async function regra(banco, tabela, linha) {
  const dados = ['regras_icms', 'regras_fcp', 'regras_ipi_ii'].includes(tabela) ? { DATA_REGRA: '2026-11-01 00:00:00', ...linha } : linha;
  const r = await u.sql(`INSERT INTO ${u.T(banco, tabela)} SET ?`, [dados]);
  return r.insertId;
}

async function gerar(ctx = { avisos: [], contagem: {} }) {
  const T = u.T;
  await limpar();

  // Empresas (cópia da filial 1, em São Paulo), parâmetros da NF-e e liberação ao supervisor
  await copiar('principal', 'empresas', 'FILIAL = 1', [], EMPRESAS_DADOS.map((e) => ({
    ...e, ...SAO_PAULO, CONTRIB: 'S', ATIV_EMPR: 'R', INSCRICAO: 'ISENTO', INDICADOR_PRESENCA: -1, FRETE: 'C', SITUACAO: 'I', ATIVO: 'N',
  })));
  await u.inserir('principal', 'param_nfe', EMPRESAS.map((f) => ({ FILIAL: f, VENDA_ESTADUAL_OP_PRESENCIAL: 'N' })));
  await u.inserir('principal', 'usuario_filial', EMPRESAS.map((f, i) => ({ LIG_ID_USUARIO: 1, LIG_ID_FILIAL: f, PRIORIDADE: 10 + i })));

  // Transações que calculam tributos (as do demo são TRIBUT = 'N'): 901 venda e 902 devolução de venda, sem CFOP; 903
  // venda que não calcula tributos (IBS/CBS pela regra, ponto 14 do fiscal), inativa
  const transacoes = [];
  for (const f of EMPRESAS) {
    transacoes.push(
      { FILIAL: f, CODIGO: 901, NOME: 'Venda de mercadoria (teste fiscal)', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'N' },
      { FILIAL: f, CODIGO: 902, NOME: 'Devolução de venda (teste fiscal)', TIPO: 'D', ENT_SAI: 'E', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'N' },
      { FILIAL: f, CODIGO: 903, NOME: 'Venda sem tributos (teste fiscal)', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'N', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'N', ATIVA: 'N' },
    );
  }
  const semCfop = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`CFOP0${i}`, 0]));
  await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 1', [], transacoes.map((t) => ({ ...t, ...semCfop })), { semId: 'ID' });

  // Clientes (cópia do cliente 2) e produtos (cópia do produto 1)
  await copiar('publico', 'cad_clie', 'CODIGO = 2', [], CLIENTES_DADOS.map((c) => ({
    ...c, SUFRAMA: '', ATIV_EMPR: 'U', REGIME_TRIBUT: 'N', INDICADOR_PRESENCA: -1, FRETE: null, ATIVO: 'N',
    INSCRICAO: c.CONTRIB === 'S' ? 'ISENTO' : '',
  })));
  const [cnae] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_ativ')} WHERE CNAE = ? ORDER BY CODIGO LIMIT 1`, [CNAE_CTM]);
  if (!cnae) throw new Error(`CNAE ${CNAE_CTM} não encontrado em cad_ativ (rode demo/copiar_catalogos.sh).`);
  await u.inserir('publico', 'cli_ativ', [{ CLIENTE: 9008, ATIVIDADE: cnae.CODIGO, SEQUENCIA: 1 }]);
  await copiar('publico', 'cad_prod', 'CODIGO = 1', [], PRODUTOS_DADOS.map((p) => ({ ...p, TIPO: 0, PPB: '', ATIVO: 'N' })));

  // Alíquota mensal do Simples (empresa 12): outubro, novembro e um mês futuro (dezembro), que não pode ser usado
  await u.inserir('principal', 'aliquota_simples_nacional', [
    { FILIAL: 12, ANO: '2026', MES: 'OUTUBRO', ALIQUOTA: 2.31, UTILIZADA: 0 },
    { FILIAL: 12, ANO: '2026', MES: 'NOVEMBRO', ALIQUOTA: 2.56, UTILIZADA: 0 },
    { FILIAL: 12, ANO: '2026', MES: 'DEZEMBRO', ALIQUOTA: 9.99, UTILIZADA: 0 },
  ]);

  // ICMS
  const ids = { icms: {}, ipi: {}, fcp: {}, cofins: {}, ibscbs: {} };
  for (const [nome, r] of Object.entries(ICMS)) {
    const { produtos, ufs, ctm, ...colunas } = r;
    const codigo = await regra('publico', 'regras_icms', {
      DESCRICAO: `${PREFIXO_REGRA} ICMS ${nome}`, TIPO_TRANS: 'V', UF_EMIT: 'SP', FILIAL: 0,
      APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_ATIVIDADE: 'G', ...colunas,
    });
    ids.icms[nome] = codigo;
    await u.inserir('publico', 'itens_regra_icms', produtos.map((p) => ({ REGRA: codigo, TIPO: 'P', COD_ITEM: p, FILIAL: 0 })));
    await u.inserir('publico', 'itens_regra_icms_uf', ufs.map((uf, i) => ({ REGRA: codigo, COD_ITEM: i + 1, UF_DEST: uf })));
    if (ctm) await u.inserir('publico', 'regras_ativ', [{ REGRA: codigo, CNAE: cnae.CODIGO, CTM: ctm }]);
  }

  // IPI: 10 % na saída do parafuso (9001), emitente do regime normal, sem subtrair o desconto da base
  ids.ipi.p1 = await regra('publico', 'regras_ipi_ii', {
    DESCRICAO: `${PREFIXO_REGRA} IPI 10 % parafuso`, ENT_SAI: 'S', DOMINIO: '*', TIPO_TRANS: '*', REGIME_EMIT: 'N', FILIAL: 0,
    APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 10,
    FRETE_BASE: 'N', SUBTRAI_DESCONTO_BASE_IPI: 'N', ENQ_LEGAL: '999',
  });
  await u.inserir('publico', 'itens_regra_ipi_ii', [{ REGRA: ids.ipi.p1, TIPO: 'P', COD_ITEM: 9001, FILIAL: 0 }]);
  await u.inserir('publico', 'itens_regra_ipi_ii_uf', [{ REGRA_IPI_II_ID: ids.ipi.p1, ITEM: 1, UF: '*' }]);
  // IPI 5 % da massa corrida (9010), que também entra na base da ST
  ids.ipi.p10 = await regra('publico', 'regras_ipi_ii', {
    DESCRICAO: `${PREFIXO_REGRA} IPI 5 % massa corrida`, ENT_SAI: 'S', DOMINIO: '*', TIPO_TRANS: '*', REGIME_EMIT: 'N', FILIAL: 0,
    APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 5,
    FRETE_BASE: 'N', SUBTRAI_DESCONTO_BASE_IPI: 'N', ENQ_LEGAL: '999',
  });
  await u.inserir('publico', 'itens_regra_ipi_ii', [{ REGRA: ids.ipi.p10, TIPO: 'P', COD_ITEM: 9010, FILIAL: 0 }]);
  await u.inserir('publico', 'itens_regra_ipi_ii_uf', [{ REGRA_IPI_II_ID: ids.ipi.p10, ITEM: 1, UF: '*' }]);

  // FCP do RJ (2 %): próprio do parafuso (base do ICMS), destino do tubo (DIFAL) e FCP-ST da tinta (somado no total)
  const fcp = [
    ['p1Rj', 9001, { ALIQUOTA: 2, BASE_ALIQUOTA: 'BASE_ICMS', SOMAR_TOTAL_NOTA: 'N' }],
    ['p6Rj', 9006, { ALIQUOTA: 2, BASE_ALIQUOTA: 'BASE_ICMSST_DIFAL', SOMAR_TOTAL_NOTA: 'N' }],
    ['p4Rj', 9004, { ALIQUOTA: 2, BASE_ALIQUOTA: 'BASE_ICMSST_DIFAL', SOMAR_TOTAL_NOTA: 'S' }],
  ];
  for (const [nome, produto, colunas] of fcp) {
    ids.fcp[nome] = await regra('publico', 'regras_fcp', {
      DESCRICAO: `${PREFIXO_REGRA} FCP RJ ${nome}`, TIPO_TRANS: '*', UF_DEST: 'RJ', CONTRIBUINTE: '*', CONSUMIDOR_FINAL: '*',
      ATIVIDADE_EMPRESA: '*', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', ...colunas,
    });
    await u.inserir('publico', 'itens_regra_fcp', [{ REGRA: ids.fcp[nome], TIPO: 'P', COD_ITEM: produto, FILIAL: 0 }]);
  }

  // PIS/COFINS: regime normal 1,65 % / 7,6 % com o ICMS fora da base (incidência 1); diesel monofásico (CST 04);
  // Simples (CST 49, sem alíquota)
  const cofins = [
    ['normal', [9001, 9002, 9003, 9004, 9005, 9006, 9007, 9009, 9010, 9011], { REGIME_EMIT: 'N', CST_PIS: '01', CST_COFINS: '01', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 1 }],
    ['monofasico', [9008], { REGIME_EMIT: 'N', CST_PIS: '04', CST_COFINS: '04', ALIQ_PIS: 0, ALIQ_COFINS: 0, INCIDENCIA_PIS: 0, INCIDENCIA_COFINS: 0 }],
    ['simples', PRODUTOS, { REGIME_EMIT: 'S', CST_PIS: '49', CST_COFINS: '49', ALIQ_PIS: 0, ALIQ_COFINS: 0, INCIDENCIA_PIS: 0, INCIDENCIA_COFINS: 0 }],
  ];
  for (const [nome, produtos, colunas] of cofins) {
    ids.cofins[nome] = await regra('publico', 'regras_cofins', {
      DESCRICAO: `${PREFIXO_REGRA} PIS/COFINS ${nome}`, TIPO_TRANS: '*', ORIGEM: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*',
      CONSUM_FINAL: '*', ATIV_DEST: '*', SUFR_DEST: '*', REGIME_TRIBUT: '*', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', APLIC_SERV: 'N',
      APLIC_CFOP: 'G', APLIC_TRANS: 'G', FRETE_BASE: 'N', RETER_VALOR: 'N', ...colunas,
    });
    await u.inserir('publico', 'itens_regra_cofins', produtos.map((p) => ({ PROD_SERV: 'P', COD_ITEM: p, REGRA: ids.cofins[nome], FILIAL: 0 })));
    await u.inserir('publico', 'itens_regra_cofins_uf', [{ REGRA_COFINS_ID: ids.cofins[nome], ITEM: 1, UF: '*' }]);
  }

  // IBS/CBS de 2026 (teste): 0,1 % IBS estadual e 0,9 % CBS, emitente de SP do regime normal, todos os produtos
  const [classificacao] = await u.sql(`SELECT ID FROM ${T('principal', 'classificacao_tributaria_ibscbs')} WHERE CODIGO = '000001' ORDER BY ID LIMIT 1`);
  ids.ibscbs.geral = await regra('principal', 'regra_ibscbs', {
    DATA_CADASTRO: '2026-11-01 00:00:00', DESCRICAO: `${PREFIXO_REGRA} IBS/CBS 2026`, EMPRESA_ID: 0,
    SITUACAO_TRIBUTARIA_ID: '000', CLASSIFICACAO_TRIBUTARIA_ID: classificacao ? classificacao.ID : 0, TIPO_TRANSACAO: '*',
    UF_EMITENTE: 'SP', REGIME_EMITENTE: 'N', INVERTER_DESTINATARIO_EMITENTE: 'N', APLICACAO_ATIVIDADE: 'G', APLICACAO_LOCAL: 'G',
    APLICACAO_PRODUTO: 'G', APLICACAO_SERVICO: 'N', APLICACAO_TRANSACAO: 'G', ORIGEM_CST: '*', DOCUMENTO_FISCAL: 'NFE',
    ALIQUOTA_IBS_ESTADUAL: 0.1, ALIQUOTA_IBS_MUNICIPAL: 0, ALIQUOTA_CBS: 0.9,
    ALIQUOTA_EFETIVA_IBS_ESTADUAL: 0.1, ALIQUOTA_EFETIVA_IBS_MUNICIPAL: 0, ALIQUOTA_EFETIVA_CBS: 0.9,
  });

  // Nota de origem para a devolução: venda de 10 parafusos a R$ 100,00 (empresa 11, cliente 9001), como a gravaria
  await copiar('principal', 'cad_nf', 'CODIGO > 0 ORDER BY CODIGO', [], [{
    CODIGO: NOTA_ORIGEM, FILIAL: 11, NUMERO_NF: NOTA_ORIGEM, TRANSACAO: 901, DATA_EMISSAO: '2026-11-03', CANCELADA: 'N', NF_DEVOLVIDA: 0,
    CLI_FOR: 'C', CODIGO_CLI_FOR: 9001,
  }]);
  await u.inserir('principal', 'mvto_produtos', [{
    CODIGO: MOVIMENTO_ORIGEM, CHAVE_MVTO: NOTA_ORIGEM, ITEM: 1, TIPO: 'F', ENT_SAI: 'S', PRODUTO: 9001, GRADE: 0, FATOR_QTDE: 1,
    QUANTIDADE: 10, VALOR_UNITARIO: 100, TOTAL: 1000, VALOR_DESCONTO: 0, CANCELADA: 'N',
    REGRA_ICMS: ids.icms.p1Interna, CST: '000', ALIQ_ICMS: 18, INCI_ICMS: 100, SOMA_FRETE_BASE_ICMS: 'S', SUBTRAIR_DESCONTO_BASE_ICMS: 'S',
    REGRA_IPI: ids.ipi.p1, CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 10, FRETE_IPI: 'N', IPI_DEVOLVIDO: 'N',
    REGRA_COFINS: ids.cofins.normal, CST_PIS: '01', CST_COFINS: '01', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 1,
  }]);
  await u.inserir('principal', 'mvto_produtos_ibscbs', [{
    MOVIMENTO_PRODUTO_ID: MOVIMENTO_ORIGEM, REGRA_IBSCBS_ID: ids.ibscbs.geral, SITUACAO_TRIBUTARIA_IBSCBS: '000',
    CLASSIFICACAO_TRIBUTARIA_IBSCBS: '000001', VALOR_BASE_CALCULO: 820, ALIQUOTA_IBS_ESTADUAL: 0.1, ALIQUOTA_CBS: 0.9,
    ALIQUOTA_EFETIVA_IBS_ESTADUAL: 0.1, ALIQUOTA_EFETIVA_CBS: 0.9, VALOR_IBS_ESTADUAL: 0.82, VALOR_CBS: 7.38,
  }]);

  ctx.contagem['teste dourado (regras)'] = Object.values(ids).reduce((s, g) => s + Object.keys(g).length, 0);
  return ids;
}

module.exports = { gerar, limpar, EMPRESAS, CLIENTES, PRODUTOS, NOTA_ORIGEM, MOVIMENTO_ORIGEM, PREFIXO_REGRA };

if (require.main === module) {
  (async () => {
    if (process.argv.includes('--limpar')) await limpar();
    else console.log(JSON.stringify(await gerar(), null, 1));
    await u.fechar();
  })().catch(async (e) => {
    console.error('FALHOU: ' + (e.stack || e.message));
    await u.fechar();
    process.exit(1);
  });
}
