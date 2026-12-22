// Vendas > Contratos com o módulo Pedagógico: depois de pedagogia_painel.js.
// Liga o módulo no demo (empresas_liberacao) e cria contratos de matrícula fictícios, com o curso (serviço), a apostila
// (produto com estoque) e as condições de parcelamento por item que só o SAX desktop grava (SQL): matrícula em parcela
// única e mensalidades com bônus de pontualidade, cada uma com o seu plano financeiro e centro de custo.
//   0 e 1  em aberto, para autorizar       2  autorizado (títulos), para separar, estornar e o carnê
//   3      autorizado com a matrícula paga (o estorno é bloqueado)       4  em aberto sem parcelas (autorizar é recusado)
// O módulo fica 10 minutos em cache na API: se ela já estava no ar com ele desligado, reinicie antes.
// Sozinho: node demo/dados/pedagogia_contratos.js [--limpar]
const u = require('./util');

const OBS = 'Matrícula demo (contrato de curso fictício)';
const CURSO = 'Curso de Informática completa (mensalidades)';
const APOSTILA = 'Apostila Informática completa - volume único';
const RESPONSAVEL = 31;
const ALUNOS = [25, 26, 33, 20, 15];

async function limpar() {
  const T = u.T;
  const ids = (await u.sql(`SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE TIPO = '4' AND OBSERVACOES LIKE ?`, [`${OBS}%`])).map((r) => r.CODIGO);
  if (!ids.length) return;
  // O MySQL 5.6 exige banco selecionado em DELETE com apelido: os códigos são lidos antes
  const codigos = async (tabela, coluna, valores, banco = 'principal') => (valores.length
    ? (await u.sql(`SELECT CODIGO c FROM ${T(banco, tabela)} WHERE ${coluna} IN (?)`, [valores])).map((r) => r.c) : []);
  const apagar = async (tabela, lista, banco = 'principal') => { if (lista.length) await u.sql(`DELETE FROM ${T(banco, tabela)} WHERE CODIGO IN (?)`, [lista]); };
  await apagar('ct_receb', await codigos('ct_receb', 'PARCELA_ID', await codigos('par_orca', 'ORCAMENTO', ids), 'financeiro'), 'financeiro');
  const condicoes = await codigos('condicoes_orcamento', 'ORCAMENTO', ids);
  for (const x of ['servico', 'produto']) {
    const itens = await codigos(`${x}_condicoes_orcamento`, 'CONDICOES_ORCAMENTO', condicoes);
    await apagar(`parcela_${x}_condicoes_orca`, await codigos(`parcela_${x}_condicoes_orca`, `${x.toUpperCase()}_CONDICOES_ORCA`, itens));
    await apagar(`${x}_condicoes_orcamento`, itens);
  }
  await u.sql(`DELETE FROM ${T('principal', 'movimento_pro_orca')} WHERE ORCAMENTO_ID IN (?)`, [ids]).catch(() => {});
  await u.sql(`DELETE FROM ${T('principal', 'condicoes_orcamento')} WHERE ORCAMENTO IN (?)`, [ids]);
  for (const t of ['pro_orca', 'ser_orca', 'par_orca', 'obs_orc', 'vend_orca']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ORCAMENTO IN (?)`, [ids]);
  await u.sql(`DELETE FROM ${T('principal', 'cad_orca')} WHERE CODIGO IN (?)`, [ids]);
}

async function curso() {
  const T = u.T;
  const [ja] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_serv')} WHERE APLICACAO = ?`, [CURSO]);
  if (ja) return ja.c;
  const TMP = T('publico', 'tmp_servico_demo');
  await u.sql(`DROP TEMPORARY TABLE IF EXISTS ${TMP}`);
  await u.sql(`CREATE TEMPORARY TABLE ${TMP} AS SELECT * FROM ${T('publico', 'cad_serv')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
  const [m] = await u.sql(`SELECT MAX(CODIGO) + 1 c FROM ${T('publico', 'cad_serv')}`);
  await u.sql(`UPDATE ${TMP} SET CODIGO = ?, APLICACAO = ?, VALOR = 1980`, [m.c, CURSO]);
  await u.sql(`INSERT INTO ${T('publico', 'cad_serv')} SELECT * FROM ${TMP}`);
  await u.sql(`DROP TEMPORARY TABLE ${TMP}`);
  return m.c;
}

async function apostila() {
  const T = u.T;
  let [p] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE DESCRICAO = ?`, [APOSTILA]);
  if (!p) {
    const [modelo] = await u.sql(`SELECT GRUPO, CATEGORIA, CLASS_FISCAL FROM ${T('publico', 'cad_prod')} WHERE CLASS_FISCAL > 0 ORDER BY CODIGO LIMIT 1`);
    const [un] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_unid')} WHERE TRIM(SIGLA) = 'UN' ORDER BY CODIGO LIMIT 1`);
    p = { c: u.idDe(await u.api('POST', '/produto', {
      descricao: APOSTILA, descr_reduz: APOSTILA.slice(0, 60), tipo: 1, ativo: 'S', grupo: modelo.GRUPO, subgrupo: 0, marca: 0, categoria: modelo.CATEGORIA || 0,
      class_fiscal: modelo.CLASS_FISCAL, num_original: 'APOST-INF', origem: '0', estoque_min: 0, estoque_max: 0, mov_saldo: 'S', peso: 0.4,
      unidades: [{ codunid: un.c, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S', fracionavel: 'N' }], precos: [{ tabela: 1, preco: 120 }],
    })) };
  }
  await u.sql(`UPDATE ${T('principal', 'prod_setor')} SET ESTOQUE = 50 WHERE PRODUTO = ? AND SETOR = 1`, [p.c]);
  return p.c;
}

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'condicoes_orcamento'))) return 0;
  if (!ctx) await u.prepararApi();
  await limpar();
  await u.sql(`UPDATE ${T('principal', 'empresas_liberacao')} SET PEDAGOGICO = 'True'`);
  await u.sql(`UPDATE ${T('principal', 'empresas')} SET CRIAR_PARCELA_APROVAR_CONTRATO = 'S' WHERE FILIAL = 1`);
  const servico = await curso();
  const produto = await apostila();
  const tipoDe = async (descricao) => {
    const [t] = await u.sql(`SELECT ID id FROM ${T('principal', 'tipo_condicao_parcela_orcamento')} WHERE DESCRICAO = ?`, [descricao]);
    return t ? t.id : u.inserir('principal', 'tipo_condicao_parcela_orcamento', [{ DESCRICAO: descricao, entrada_matricula: 'False', DataCad: u.dia(-30) }]);
  };
  const tipos = [await tipoDe('Matrícula'), await tipoDe('Mensalidades')];
  const [setor] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'setores')} ORDER BY CODIGO LIMIT 1`);

  /** Condição de parcelamento de um item, com as parcelas (par_orca) e a ligação de cada uma, como o desktop grava. */
  const condicao = async (contrato, x, item, sequencia, { tipo, plano, centro, qtd, valor, primeiro, bonus }) => {
    const c = await u.inserir('principal', 'condicoes_orcamento', [{
      ORCAMENTO: contrato, FORMA_DE_PAGAMENTO: qtd > 1 ? 'MENSAL' : 'À VISTA', DATA_INICIO: primeiro, TIPO_RECEBIMENTO: 2, TIPO_CONDICAO_ID: tipo,
      PLANO_FINANCEIRO_ID: plano, CENTRO_DE_CUSTO_ID: centro, VALORDESCONTOPONTUALIDADE: bonus, NUM_PARCELAS: qtd, INTERVALO: 30, DATA_PRIMEIRA_PARCELA: primeiro,
    }]);
    const i = await u.inserir('principal', `${x}_condicoes_orcamento`, [{ CONDICOES_ORCAMENTO: c, [x.toUpperCase()]: item, SEQUENCIA: sequencia }]);
    for (let n = 1; n <= qtd; n++) {
      const [{ v }] = await u.sql('SELECT DATE_FORMAT(DATE_ADD(?, INTERVAL ? MONTH), "%Y-%m-%d") v', [primeiro, n - 1]);
      const p = await u.inserir('principal', 'par_orca', [{ ORCAMENTO: contrato, PARCELA: n, VALOR: valor, VENCIMENTO: v, TIPO_RECEB: 2, VALORDESCONTOPONTUALIDADE: bonus }]);
      await u.inserir('principal', `parcela_${x}_condicoes_orca`, [{ [`${x.toUpperCase()}_CONDICOES_ORCA`]: i, VALOR: valor, VENCIMENTO: v, TIPO_RECEBIMENTO: 2, PARCELA: n, CODIGO_PARCELA_GERADA: p }]);
    }
  };

  const ids = [];
  for (const [i, aluno] of ALUNOS.entries()) {
    const r = await u.api('POST', '/pedidos_venda', {
      tipo: 4, filial_id: 1, cliente_id: aluno, vendedor_id: 2, setor_id: setor.CODIGO, inicio_vigencia: u.dia(-5), fim_vigencia: u.dia(360), periodicidade: 'M',
      dia_vencimento: 10, responsavel_financeiro_id: RESPONSAVEL, observacoes: `${OBS} ${i + 1}`,
      servicos: [{ sequencia: 1, servico, quantidade: 1, unitario: 1980, desconto: 0 }],
      produtos: [{ sequencia: 1, produto, quantidade: 1, unitario: 120, desconto: 0 }], parcelas: [],
    });
    const codigo = r.codigo;
    ids.push(codigo);
    if (i === 4) continue;
    await condicao(codigo, 'produto', produto, 1, { tipo: tipos[0], plano: 3, centro: 1, qtd: 1, valor: 120, primeiro: u.dia(3), bonus: null });
    await condicao(codigo, 'servico', servico, 1, { tipo: tipos[1], plano: 6, centro: 3, qtd: 11, valor: 180, primeiro: u.dia(20), bonus: 20 });
  }
  for (const c of [ids[2], ids[3]]) {
    if (!(await u.api('POST', `/pedidos_venda/${c}/contrato/autorizar`, {}, { tolerar: true }))) {
      const aviso = 'Contratos pedagógicos: a API ainda tem o módulo desligado em cache; reinicie-a e rode demo/dados/pedagogia_contratos.js';
      if (ctx && ctx.avisos) ctx.avisos.push(aviso); else console.warn(aviso);
      break;
    }
  }
  await u.sql(`UPDATE ${T('financeiro', 'ct_receb')} t JOIN ${T('principal', 'par_orca')} p ON p.CODIGO = t.PARCELA_ID SET t.VALOR_PAGO = t.VALOR, t.DATA_PGTO = CURDATE()
    WHERE p.ORCAMENTO = ? AND t.VALOR = 120`, [ids[3]]);
  if (ctx && ctx.contagem) ctx.contagem.pedagogia_contratos = ids.length;
  return ids;
}

module.exports = { gerar, limpar };

if (require.main === module) {
  require('dotenv').config({ path: require('path').join(__dirname, '..', '..', '.env') });
  (async () => {
    if (process.argv.includes('--limpar')) return limpar();
    console.log('contratos de matrícula:', await gerar());
    u.falhas.forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
