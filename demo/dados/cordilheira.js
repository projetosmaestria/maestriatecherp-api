// Contábil e Escrita > Exportação > Cordilheira: lotes de exportação fictícios para a listagem, a prévia, a página do
// lote, o relatório e as mensagens (prints da wiki). Usa as empresas 2 e 21, para não mudar os lotes da empresa 1 que as
// outras etapas mostram, e as contas 9101 a 9110 e os históricos 9201 a 9206 de dados/parametros_imobiliaria.js.
//   - mês passado: quatro dias da empresa 21 (um arquivo por dia) e o mês inteiro da empresa 2, gerados pela API;
//     o primeiro dia fica encerrado, e o segundo tem um lançamento alterado depois do envio;
//   - um lote de dois meses atrás como o SAX desktop grava (sem arquivo guardado nem totais);
//   - mês atual: dia 2 pronto para gerar nas duas empresas (a 21 com um histórico sem código, um texto acima de 125
//     posições e o lançamento alterado) e dia 3 com a conta "Energia elétrica (demo)" sem o código do Cordilheira,
//     que impede a geração.
// Reexecutável: os lotes contábeis (histórico "Cordilheira: ...") e as exportações das duas empresas são recriados.
const u = require('./util');

const PREFIXO = 'Cordilheira: ';
const EMPRESAS = [2, 21];
const SEM_CODIGO = 9199;
const HISTORICO_SEM_CODIGO = 'Despesas administrativas (demo)';
const [CAIXA, BANCO, A_RECEBER, REPASSES, PROP_CC, REC_ALUGUEL, REC_TAXA] = [9101, 9102, 9103, 9104, 9105, 9106, 9107];
const [RECEBE, PROVISIONA, TAXA, REPASSA] = [9201, 9202, 9203, 9204];

async function gerar(ctx) {
  const T = u.T;
  const P = (tabela) => T('principal', tabela);
  for (const tabela of ['contabil_lote_exportacao_envio', 'contabil_lote_exportacao_arquivo']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push('Cordilheira: rode scripts_banco/script_exportacao_cordilheira.sql no demo.'); return; }
  }
  const [{ contas }] = await u.sql(`SELECT COUNT(*) contas FROM ${P('plano_contabil')} WHERE CODIGO BETWEEN 9101 AND 9107`);
  if (contas < 7) { ctx.avisos.push('Cordilheira: faltam as contas 9101 a 9107 do plano contábil (rode dados/parametros_imobiliaria.js antes).'); return; }

  // Limpa a geração anterior
  const exportados = (await u.sql(`SELECT ID_LOTE FROM ${P('contabil_lote_exportacao')} WHERE LIG_ID_FILIAL IN (?)`, [EMPRESAS])).map((l) => l.ID_LOTE);
  if (exportados.length) {
    for (const tabela of ['contabil_lote_exportacao_envio', 'contabil_lote_exportacao_arquivo', 'contabil_lote_exportacao']) await u.sql(`DELETE FROM ${P(tabela)} WHERE ID_LOTE IN (?)`, [exportados]);
    await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'contabil_lote_exportacao' AND REGISTRO_ID IN (?)`, [exportados.map(String)]);
  }
  const antigos = (await u.sql(`SELECT ID_LOTE FROM ${P('contabil_lote')} WHERE FILIAL IN (?) AND HISTORICO LIKE ?`, [EMPRESAS, `${PREFIXO}%`])).map((l) => l.ID_LOTE);
  if (antigos.length) {
    await u.sql(`DELETE FROM ${P('contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${P('contabil_lote')} WHERE ID_LOTE IN (?)`, [antigos]);
  }

  const hoje = u.dia(0);
  if (!(await u.sql(`SELECT 1 FROM ${P('plano_contabil')} WHERE CODIGO = ?`, [SEM_CODIGO])).length) {
    await u.inserir('principal', 'plano_contabil', [{ CODIGO: SEM_CODIGO, NOME: 'Energia elétrica (demo)', COD_CONTABIL: '3.2.09.001', TIPO_CONTA: 'R', COD_RELACIONAL: '', DATA_CADASTRO: hoje }]);
  }
  const historico = async () => (await u.sql(`SELECT ID_HISTORICO id FROM ${P('contabil_historico')} WHERE DESCRICAO = ? LIMIT 1`, [HISTORICO_SEM_CODIGO]))[0];
  if (!(await historico())) await u.inserir('principal', 'contabil_historico', [{ DESCRICAO: HISTORICO_SEM_CODIGO, COD_RELACIONAL: '', DATA_CADASTRO: hoje }]);
  const DESPESAS = Number((await historico()).id);

  const mesAtras = (n) => { const d = new Date(Date.UTC(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1 - n, 1)); return d.toISOString().slice(0, 7); };
  const br = (mes) => mes.split('-').reverse().join('/');
  /** Lote contábil como a integração grava; lancamentos: [débito, crédito, valor, histórico padrão, texto]. */
  const lote = async (filial, data, descricao, lancamentos, exportacao = 0) => {
    const [ano, mes] = data.split('-').map(Number);
    const chave = [filial, ano, mes];
    const ler = () => u.sql(`SELECT CODIGO FROM ${P('contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ? AND COMPETENCIA = ?`, chave);
    if (!(await ler()).length) await u.inserir('principal', 'contabil_competencia', [{ FILIAL: filial, EXERCICIO: ano, COMPETENCIA: mes, STATUS: 'A', DATA_CADASTRO: hoje }]);
    const id = await u.inserir('principal', 'contabil_lote', [{
      FILIAL: filial, EXERCICIO: ano, COMPETENCIA: mes, DATA_LANCAMENTO: data, DATA_CADASTRO: data, DATA_ALTERACAO: data, LIG_ID_COMPETENCIA: (await ler())[0].CODIGO,
      TOTAL_LOTE: Math.round(lancamentos.reduce((s, l) => s + l[2], 0) * 100) / 100, STATUS: 'A', LIG_ID_HISTORICO: 0, HISTORICO: `${PREFIXO}${descricao}`, CONTA_DEBITO: 0, CONTA_CREDITO: 0, MODULO: 'M',
    }]);
    await u.inserir('principal', 'contabil_lote_mvto', lancamentos.map(([debito, credito, valor, padrao, texto]) => ({
      LIG_ID_LOTE: id, EXERCICIO: ano, COMPETENCIA: mes, DEB_CRE: 'D', LIG_ID_DEBITO: debito, LIG_ID_CREDITO: credito, VALOR: valor, HISTORICO: texto, STATUS: 'A',
      CHAVE_MVTO: 0, DOCUMENTO: '', COD_BAIXA: 0, TIPO_LANCAMENTO: 'D', LOTE_EXPORTACAO: exportacao, LIG_ID_HISTORICO: padrao,
    })));
    return id;
  };

  const [atual, passado, dois] = [mesAtras(0), mesAtras(1), mesAtras(2)];
  const r = br(passado);
  const aluguel = (sala, locatario, valor) => [BANCO, A_RECEBER, valor, RECEBE, `Sala ${sala} REF: ${r} LOC: ${locatario}`];
  const taxa = (sala, valor) => [PROP_CC, REC_TAXA, valor, TAXA, `Taxa de administração Sala ${sala} REF: ${r}`];
  await lote(21, `${passado}-05`, `provisão dos aluguéis de ${r}`, [
    [A_RECEBER, REC_ALUGUEL, 3850, PROVISIONA, `Provisão Sala 101 REF: ${r}`], [A_RECEBER, REC_ALUGUEL, 2790.5, PROVISIONA, `Provisão Sala 102 REF: ${r}`],
    [A_RECEBER, REC_ALUGUEL, 5120, PROVISIONA, `Provisão Loja térrea REF: ${r}`]]);
  await lote(21, `${passado}-10`, 'aluguéis recebidos', [
    aluguel('101', 'Papelaria Ponto Final Ltda', 3850), taxa('101', 385), aluguel('102', 'Estúdio Traço Livre', 2790.5), taxa('102', 279.05)]);
  await lote(21, `${passado}-15`, 'aluguel da loja e repasse', [
    aluguel('térrea', 'Cafeteria Grão da Serra Ltda', 5120), taxa('térrea', 512), [REPASSES, BANCO, 5976.95, REPASSA, `REPASSE: ${r} PROP: Helena Prado Exemplo`]]);
  await lote(21, `${passado}-28`, 'suprimento de caixa', [[CAIXA, BANCO, 600, DESPESAS, 'Suprimento do caixa do escritório']]);
  for (const [dia, valor] of [['08', 2200], ['18', 1475.9], ['27', 980]]) {
    await lote(2, `${passado}-${dia}`, `aluguéis recebidos no dia ${dia}`, [[BANCO, A_RECEBER, valor, RECEBE, `Depósito ${dia} REF: ${r} LOC: Oficina Boa Partida Ltda`]]);
  }

  // Como o desktop grava: só o cabeçalho do lote e o número nos lançamentos
  const doDesktop = await u.inserir('principal', 'contabil_lote_exportacao', [{
    DATA_INICIAL: `${dois}-10`, DATA_FINAL: `${dois}-10`, DATA_GERACAO: `${dois}-11 09:12:40`, LIG_ID_RESPONSAVEL: 1, ARQUIVO_GERADO: '', LIG_ID_FILIAL: 21, STATUS: 'E',
  }]);
  await u.sql(`UPDATE ${P('contabil_lote_exportacao')} SET ARQUIVO_GERADO = ? WHERE ID_LOTE = ?`, [`LOTD${String(doDesktop).padStart(5, '0')}_11222333002125.TXT`, doDesktop]);
  await lote(21, `${dois}-10`, 'aluguéis de dois meses atrás', [[BANCO, A_RECEBER, 3850, RECEBE, `Sala 101 REF: ${br(dois)} LOC: Papelaria Ponto Final Ltda`], [BANCO, A_RECEBER, 5120, RECEBE, `Sala térrea REF: ${br(dois)} LOC: Cafeteria Grão da Serra Ltda`]], doDesktop);

  // Gerados pela API: histórico real, arquivo guardado e totais
  const fim = new Date(Date.UTC(Number(passado.slice(0, 4)), Number(passado.slice(5)), 0)).toISOString().slice(0, 10);
  const periodo = { data_inicial: `${passado}-01`, data_final: fim };
  await u.api('POST', '/contabil_cordilheira', { empresas: [2], ...periodo }, { tolerar: true });
  const dias = await u.api('POST', '/contabil_cordilheira', { empresas: [21], ...periodo, um_por_dia: 'S' }, { tolerar: true });
  if (dias && dias.lotes.length > 1) {
    await u.api('POST', `/contabil_cordilheira/${dias.lotes[0].lote}/encerrar`, {}, { tolerar: true });
    // Alterar o lançamento no lote contábil tira o número da exportação dele: volta para a fila
    await u.sql(`UPDATE ${P('contabil_lote_mvto')} SET VALOR = 2890.5, LOTE_EXPORTACAO = 0 WHERE LOTE_EXPORTACAO = ? AND VALOR = 2790.5`, [dias.lotes[1].lote]);
  }

  const m = br(atual);
  await lote(21, `${atual}-02`, `lançamentos de ${m}`, [
    [A_RECEBER, REC_ALUGUEL, 3850, PROVISIONA, `Provisão Sala 101 REF: ${m}`],
    [CAIXA, BANCO, 450, DESPESAS, 'Suprimento do caixa do escritório'],
    [BANCO, A_RECEBER, 2890.5, RECEBE, `Sala 102 REF: ${m} LOC: Estúdio Traço Livre, acordo de parcelamento assinado na recepção do prédio com desconto da multa e juros do atraso anterior`]]);
  await lote(2, `${atual}-02`, `aluguéis recebidos em ${m}`, [[BANCO, A_RECEBER, 2200, RECEBE, `Depósito 08 REF: ${m} LOC: Oficina Boa Partida Ltda`]]);
  await lote(21, `${atual}-03`, 'conta de energia', [[SEM_CODIGO, BANCO, 318.77, DESPESAS, 'Energia das áreas comuns'], [SEM_CODIGO, CAIXA, 42.3, DESPESAS, 'Religação da sala 102']]);

  const total = await u.api('GET', '/contabil_cordilheira?somente_total=1', undefined, { tolerar: true });
  ctx.contagem['Lotes do Cordilheira'] = (total && total.total) || 0;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(ctx.contagem);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar };
