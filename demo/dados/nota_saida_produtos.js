// Nota de saída manual, etapa dos produtos e parcelas (23/12/2026): venda interestadual a consumidor final com impostos na
// empresa 1 (PR), para mostrar as ações em vários itens (unidade, origem, ICMS, IPI, PIS/COFINS), o cálculo do DIFAL e o
// histórico das parcelas. Tudo FICTÍCIO e só destes registros: transação 906, cliente Letícia Prado Martins (SP, não contribuinte),
// produtos 9101 a 9103 com mais de uma unidade, e regras fiscais específicas deles (prefixo "Demo saída:").
// Reexecutável: apaga e recria as regras e a transação; cliente e produtos só são criados se não existem (podem ter notas).
// Rodar sozinho: node demo/dados/nota_saida_produtos.js
const u = require('./util');

const PREFIXO = 'Demo saída:';
const TRANSACAO = 906;
const CLIENTE_CPF = '390.533.447-05'; // achado pelo CPF: o código é o próximo livre, porque outros geradores também incluem clientes
const PRODUTOS = [
  { CODIGO: 9101, DESCRICAO: 'Luva de correr PVC 25 mm', preco: 8.5, unidades: [['UN', 1, 1, 'N', 'S', 'N'], ['CX', 12, 12, 'S', 'N', 'N']] },
  { CODIGO: 9102, DESCRICAO: 'Registro de esfera 3/4"', preco: 32.9, unidades: [['UN', 1, 1, 'N', 'S', 'N'], ['CX', 10, 10, 'S', 'N', 'N']] },
  { CODIGO: 9103, DESCRICAO: 'Cabo flexível 2,5 mm² azul', preco: 2.4, unidades: [['M', 1, 1, 'N', 'S', 'S'], ['RL', 100, 95, 'S', 'N', 'S']] },
];
const CODIGOS = PRODUTOS.map((p) => p.CODIGO);

async function apagarRegras() {
  const T = (t) => u.T('publico', t);
  const comissao = (await u.sql(`SELECT CODIGO id FROM ${u.T('principal', 'regras_comis')} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`])).map((l) => l.id);
  if (comissao.length) {
    await u.sql(`DELETE FROM ${u.T('principal', 'itens_regra_comis')} WHERE REGRA IN (?)`, [comissao]);
    await u.sql(`DELETE FROM ${u.T('principal', 'regras_comis')} WHERE CODIGO IN (?)`, [comissao]);
  }
  for (const [tabela, itens] of [
    ['regras_icms', [['itens_regra_icms', 'REGRA'], ['itens_regra_icms_uf', 'REGRA']]],
    ['regras_ipi_ii', [['itens_regra_ipi_ii', 'REGRA'], ['itens_regra_ipi_ii_uf', 'REGRA_IPI_II_ID']]],
    ['regras_cofins', [['itens_regra_cofins', 'REGRA'], ['itens_regra_cofins_uf', 'REGRA_COFINS_ID']]],
    ['regras_cfop', []],
  ]) {
    const ids = (await u.sql(`SELECT CODIGO id FROM ${T(tabela)} WHERE DESCRICAO LIKE ?`, [`${PREFIXO}%`])).map((l) => l.id);
    if (!ids.length) continue;
    for (const [filha, coluna] of itens) await u.sql(`DELETE FROM ${T(filha)} WHERE ${coluna} IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T(tabela)} WHERE CODIGO IN (?)`, [ids]);
  }
}

async function copiar(banco, tabela, onde, troca, semId) {
  const [modelo] = await u.sql(`SELECT * FROM ${u.T(banco, tabela)} WHERE ${onde} LIMIT 1`);
  if (!modelo) throw new Error(`Sem linha modelo em ${banco}.${tabela} (${onde}).`);
  const linha = { ...modelo, ...Object.fromEntries(Object.entries(troca).filter(([c]) => c in modelo)) };
  if (semId) delete linha[semId];
  return (await u.sql(`INSERT INTO ${u.T(banco, tabela)} SET ?`, [linha])).insertId;
}
const existe = async (tabela, codigo) => (await u.sql(`SELECT CODIGO FROM ${u.T('publico', tabela)} WHERE CODIGO = ?`, [codigo])).length > 0;
const regra = async (tabela, linha) => (await u.sql(`INSERT INTO ${u.T('publico', tabela)} SET ?`, [linha])).insertId;

async function gerar(ctx = { avisos: [], contagem: {} }) {
  await apagarRegras();
  await u.sql(`DELETE FROM ${u.T('principal', 'transacoes')} WHERE FILIAL = 1 AND CODIGO = ?`, [TRANSACAO]);

  const cfop = await copiar('publico', 'regras_cfop', 'CODIGO = 23', { DESCRICAO: `${PREFIXO} venda a não contribuinte de outro estado`, CFOP: '108' }, 'CODIGO');
  const semCfop = Object.fromEntries([2, 3, 4, 5, 6, 7, 8].map((i) => [`CFOP0${i}`, 0]));
  await copiar('principal', 'transacoes', 'FILIAL = 1 AND CODIGO = 1', {
    CODIGO: TRANSACAO, NOME: 'Venda interestadual com impostos', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', ATIVA: 'S', COMISSAO: 'S', CFOP01: cfop, ...semCfop,
    // Situação do item: cortesia e garantia sem cobrança, tirando do estoque; repasse direto cobrado e comissionado, sem estoque
    MOV_ESTOQUE_CORTESIA_PROD: 'S', MOV_ESTOQUE_GARANTIA_PROD: 'S', CUSTO_REPASSE_PROD: 'S', COMIS_REPASSE_PROD: 'S',
  }, 'ID');

  if (!(await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_clie')} WHERE CPF = ? LIMIT 1`, [CLIENTE_CPF])).length) {
    await copiar('publico', 'cad_clie', 'CODIGO = 9004', {
      NOME: 'Letícia Prado Martins', APELIDO: 'Letícia Prado', CPF: CLIENTE_CPF, CIDADE: 'São Paulo', ESTADO: 'SP', COD_CIDADE_IBGE: 3550308, ATIVO: 'S', BLOQUEADO: 'N',
    }, 'CODIGO');
  }
  const tabelas = await u.sql(`SELECT CODIGO c FROM ${u.T('publico', 'tab_precos')}`);
  for (const p of PRODUTOS) {
    if (await existe('cad_prod', p.CODIGO)) continue;
    await copiar('publico', 'cad_prod', 'CODIGO = 234', { CODIGO: p.CODIGO, DESCRICAO: p.DESCRICAO, ORIGEM: '0', ATIVO: 'S', BLOQ_RECALC: 'N', TIPO: 0, CONTR_LOTE_SERIE: 'N', CUSTO_MEDIO: p.preco / 2, ULT_CUSTO: p.preco / 2, CODIGO_BARRAS: '', NUM_FABRIC: '', NUM_ORIGINAL: '' });
    for (const [i, [sigla, fq, fv, ent, sai, frac]] of p.unidades.entries()) {
      await copiar('publico', 'unid_prod', 'PRODUTO = 234', { PRODUTO: p.CODIGO, ITEM: i + 1, SIGLA: sigla, DESCRICAO: sigla, FATOR_QTDE: fq, FATOR_VAL: fv, PADR_ENT: ent, PADR_SAI: sai, FRACIONAVEL: frac }, 'CODIGO');
    }
  }
  await u.sql(`DELETE FROM ${u.T('publico', 'prod_tabprecos')} WHERE PRODUTO IN (?)`, [CODIGOS]);
  await u.inserir('publico', 'prod_tabprecos', PRODUTOS.flatMap((p) => tabelas.map((t) => ({ PRODUTO: p.CODIGO, TABELA: t.c, PRECO: p.preco }))));

  // ICMS 12 % para SP com DIFAL (18 % no destino, base dupla), IPI 5 %, PIS/COFINS 1,65 % e 7,6 %
  const icms = await regra('regras_icms', {
    DATA_REGRA: '2026-11-01 00:00:00', DESCRICAO: `${PREFIXO} ICMS 12 % com DIFAL`, TIPO_TRANS: 'V', UF_EMIT: 'PR', REGIME_EMIT: 'N', FILIAL: 1, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P',
    APLIC_LOCAL: 'G', APLIC_TRANS: 'G', APLIC_ATIVIDADE: 'G', TRAT_TRIBUT: '00', ALIQ_ICMS: 12, INCID_ICMS: 100, CALCULAR_ALIQUOTA_DIFAL: 'S', ALIQUOTA_DIFAL: 18,
    INCIDENCIA_DIFAL: 100, BASE_CALCULO_ALIQUOTA_DIFAL: 'DUPLA',
  });
  await u.inserir('publico', 'itens_regra_icms', CODIGOS.map((p) => ({ REGRA: icms, TIPO: 'P', COD_ITEM: p, FILIAL: 0 })));
  await u.inserir('publico', 'itens_regra_icms_uf', [{ REGRA: icms, COD_ITEM: 1, UF_DEST: 'SP' }]);
  const ipi = await regra('regras_ipi_ii', {
    DATA_REGRA: '2026-11-01 00:00:00', DESCRICAO: `${PREFIXO} IPI 5 %`, ENT_SAI: 'S', DOMINIO: '*', TIPO_TRANS: 'V', REGIME_EMIT: '*', FILIAL: 1, APLIC_LOCAL: 'G', APLIC_TRANS: 'G',
    APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', CST_IPI: '50', TIPO_TRIBUT_IPI: 'A', ALIQ_VAL_IPI: 5, FRETE_BASE: 'N', SUBTRAI_DESCONTO_BASE_IPI: 'N', ENQ_LEGAL: '999',
  });
  await u.inserir('publico', 'itens_regra_ipi_ii', CODIGOS.map((p) => ({ REGRA: ipi, TIPO: 'P', COD_ITEM: p, FILIAL: 0 })));
  await u.inserir('publico', 'itens_regra_ipi_ii_uf', [{ REGRA_IPI_II_ID: ipi, ITEM: 1, UF: '*' }]);
  const cofins = await regra('regras_cofins', {
    DESCRICAO: `${PREFIXO} PIS/COFINS`, TIPO_TRANS: 'V', ORIGEM: '*', ATIV_EMIT: '*', DESTINO: '*', PESSOA_DEST: '*', CONSUM_FINAL: '*', ATIV_DEST: '*', SUFR_DEST: '*',
    REGIME_TRIBUT: '*', REGIME_EMIT: '*', APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', APLIC_SERV: 'N', APLIC_CFOP: 'G', APLIC_TRANS: 'G', FRETE_BASE: 'N', RETER_VALOR: 'N',
    CST_PIS: '01', CST_COFINS: '01', ALIQ_PIS: 1.65, ALIQ_COFINS: 7.6, INCIDENCIA_PIS: 1, INCIDENCIA_COFINS: 1,
  });
  await u.inserir('publico', 'itens_regra_cofins', CODIGOS.map((p) => ({ PROD_SERV: 'P', COD_ITEM: p, REGRA: cofins, FILIAL: 0 })));
  await u.inserir('publico', 'itens_regra_cofins_uf', [{ REGRA_COFINS_ID: cofins, ITEM: 1, UF: '*' }]);
  // Comissão de 5 % só destes produtos, para o atalho "Ver as comissões" depois de gravar
  const comissao = (await u.sql(`INSERT INTO ${u.T('principal', 'regras_comis')} SET ?`, [{ DESCRICAO: `${PREFIXO} comissão de 5 %`, COMISSAO: 5, INCIDENCIA: 100, APLIC_PROD: 'E', SUBAPLIC_PROD: 'P', APLIC_SERV: 'N' }])).insertId;
  await u.inserir('principal', 'itens_regra_comis', CODIGOS.map((p) => ({ TIPO: 'P', COD_ITEM: p, AUX: 0, REGRA: comissao })));
  ctx.contagem['nota de saída: produtos com impostos'] = PRODUTOS.length;
}

if (require.main === module) {
  (async () => {
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(JSON.stringify(ctx.contagem));
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
