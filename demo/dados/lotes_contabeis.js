// Contábil > Lote de lançamentos: lotes fictícios para a listagem, o cadastro, a prévia, a exclusão bloqueada e o
// relatório de conferência (prints da wiki). Roda no fim (depois de dados/competencias.js e dos títulos da imobiliária),
// para as contas novas do plano financeiro não mudarem os códigos que as outras etapas sorteiam.
//   - contas 9101 a 9110 do plano contábil demo também no plano financeiro (o lote escolhe as contas no plano
//     financeiro e mostra o código contábil, como o desktop);
//   - lotes manuais pela API (histórico real): folha, despesas administrativas (um valor corrigido depois), aluguéis
//     com histórico padrão, tarifa de dezembro (um lançamento só) e um da empresa 2;
//   - lotes da integração como o desktop grava: recebimento de aluguel (com a taxa de administração), baixa múltipla
//     de três títulos, repasse a proprietário e um repasse de outubro já exportado para a contabilidade;
//   - lote aberto numa competência encerrada (dez do ano passado), que não pode ser alterado nem excluído.
// Reexecutável: os lotes desta etapa (os que não são das competências, histórico "Demo: ...") são recriados.
const u = require('./util');

const PREFIXO_COMPETENCIAS = 'Demo: ';

const CONTAS = [
  // código, código contábil, nome, tipo da conta (A ativo, P passivo, R resultado)
  [9101, '1.1.01.001', 'Caixa geral', 'A'],
  [9102, '1.1.01.002', 'Banco conta movimento', 'A'],
  [9103, '1.1.03.001', 'Aluguéis a receber', 'A'],
  [9104, '2.1.04.001', 'Repasses a pagar a proprietários', 'P'],
  [9105, '2.1.04.002', 'Proprietários - conta corrente', 'P'],
  [9106, '3.1.01.001', 'Receita de aluguéis', 'R'],
  [9107, '3.1.01.002', 'Receita de taxa de administração', 'R'],
  [9108, '3.1.01.003', 'Receita de faturamento de loja', 'R'],
  [9109, '3.1.01.004', 'Receita de res sperata', 'R'],
  [9110, '2.1.05.001', 'IPTU a repassar', 'P'],
];

const dinheiro = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function gerar(ctx) {
  const T = u.T;
  for (const tabela of ['contabil_competencia', 'contabil_lote', 'contabil_lote_mvto', 'contabil_mvto_baixa', 'plano_contabil', 'contabil_historico']) {
    if (!(await u.existeTabela('principal', tabela))) { ctx.avisos.push(`Lotes contábeis: o banco demo não tem a tabela ${tabela}.`); return; }
  }

  // Recria os lotes desta etapa (os das competências ficam)
  const antigos = await u.sql(`SELECT ID_LOTE FROM ${T('principal', 'contabil_lote')} WHERE HISTORICO NOT LIKE ?`, [`${PREFIXO_COMPETENCIAS}%`]);
  if (antigos.length) {
    const ids = antigos.map((l) => l.ID_LOTE);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_mvto_baixa')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote_mvto')} WHERE LIG_ID_LOTE IN (?)`, [ids]);
    await u.sql(`DELETE FROM ${T('principal', 'contabil_lote')} WHERE ID_LOTE IN (?)`, [ids]);
  }
  // Numeração de volta para depois do maior lote que ficou (os prints da wiki mostram os mesmos números a cada geração)
  // e o histórico dos números acima dele sai (senão o lote novo herdaria as alterações do antigo de mesmo número)
  for (const tabela of ['contabil_lote', 'contabil_lote_mvto']) await u.sql(`ALTER TABLE ${T('principal', tabela)} AUTO_INCREMENT = 1`);
  const [{ maior }] = await u.sql(`SELECT COALESCE(MAX(ID_LOTE), 0) maior FROM ${T('principal', 'contabil_lote')}`);
  await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'contabil_lote' AND CAST(REGISTRO_ID AS UNSIGNED) > ?`, [Number(maior)]).catch(() => {});
  // O mesmo para os lançamentos (histórico da tela Lançamentos contábeis)
  const [{ maiorMvto }] = await u.sql(`SELECT COALESCE(MAX(ID_MVTO), 0) maiorMvto FROM ${T('principal', 'contabil_lote_mvto')}`);
  await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'contabil_lote_mvto' AND CAST(REGISTRO_ID AS UNSIGNED) > ?`, [Number(maiorMvto)]).catch(() => {});

  // Contas do plano contábil demo no plano financeiro, com o mesmo código (como nos clientes que usam o contábil)
  const existentes = new Set((await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE CODIGO BETWEEN 9101 AND 9110`)).map((c) => Number(c.CODIGO)));
  const novas = CONTAS.filter(([codigo]) => !existentes.has(codigo));
  if (novas.length) {
    await u.inserir('principal', 'plano_financeiro', novas.map(([codigo, cod, nome, tipo]) => ({
      CODIGO: codigo, NOME: nome, TIPO: 'O', SUPERIOR: 0, COD_CONTABIL: cod, TIPO_CONTA: tipo, ATIVO: 'S',
      RECEITA_DESPESA: tipo === 'R' ? 'R' : '', DATA_CADASTRO: u.dia(-120), ID_CODIGO_CONTABIL: codigo,
    })));
  }

  // Contas do plano financeiro demo usadas nos lotes manuais
  const porNome = async (nome) => {
    const [c] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE NOME = ? AND TIPO = 'O' LIMIT 1`, [nome]);
    return c ? Number(c.CODIGO) : 0;
  };
  const salarios = await porNome('Salários');
  const encargos = await porNome('Encargos sociais (INSS e FGTS)');
  const vales = await porNome('Vale-transporte e alimentação');
  const aluguel = await porNome('Aluguel');
  const energia = await porNome('Energia elétrica');
  const telefone = await porNome('Telefone e internet');
  const honorarios = await porNome('Honorários contábeis e jurídicos');
  const [tarifa] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TIPO = 'O' AND NOME LIKE 'Tarifas banc%' LIMIT 1`);
  if (![salarios, encargos, vales, aluguel, energia, telefone, honorarios].every(Boolean) || !tarifa) {
    ctx.avisos.push('Lotes contábeis: o plano financeiro demo não tem as contas de despesa esperadas (Salários, Aluguel, Tarifas bancárias...).');
    return;
  }
  const [caixa, banco, aReceber, repasses, propCC, recAluguel, recTaxa, recLoja] = [9101, 9102, 9103, 9104, 9105, 9106, 9107, 9108];

  // Competências (as das empresas 1 e 2 vêm de dados/competencias.js)
  const hoje = u.dia(0);
  const ano = Number(hoje.slice(0, 4));
  const mesAtual = Number(hoje.slice(5, 7));
  const competencia = async (filial, exercicio, mes) => {
    const [c] = await u.sql(`SELECT CODIGO, STATUS FROM ${T('principal', 'contabil_competencia')} WHERE FILIAL = ? AND EXERCICIO = ? AND COMPETENCIA = ?`, [filial, exercicio, mes]);
    return c ? { codigo: Number(c.CODIGO), status: c.STATUS } : null;
  };
  const anterior = mesAtual > 1 ? { ano, mes: mesAtual - 1 } : { ano: ano - 1, mes: 12 };
  const mm = (m) => String(m).padStart(2, '0');
  const data = (a, m, d) => `${a}-${mm(m)}-${String(Math.min(d, new Date(a, m, 0).getDate())).padStart(2, '0')}`;
  const compAnterior = await competencia(1, anterior.ano, anterior.mes);
  const compAtual = await competencia(1, ano, mesAtual);
  const compEmpresa2 = await competencia(2, ano, 3);
  const compEncerrada = await competencia(1, ano - 1, 12);
  const doisAntes = anterior.mes > 1 ? { ano: anterior.ano, mes: anterior.mes - 1 } : { ano: anterior.ano - 1, mes: 12 };
  const compDoisAntes = await competencia(1, doisAntes.ano, doisAntes.mes);
  if (!compAnterior || !compAtual) { ctx.avisos.push('Lotes contábeis: faltam as competências abertas da empresa 1 (rode dados/competencias.js).'); return; }
  const refAnterior = `${mm(anterior.mes)}/${anterior.ano}`;

  // ---- Lotes manuais pela API (histórico de inclusão real)
  const manuais = [];
  const incluir = async (corpo) => {
    const r = await u.api('POST', '/contabil_lote', corpo, { tolerar: true });
    if (r && r.codigo) manuais.push(r);
    return r;
  };
  await incluir({
    filial: 1, competencia: compAnterior.codigo, data_lancamento: data(anterior.ano, anterior.mes, 30),
    historico: `Folha de pagamento de ${refAnterior}`,
    lancamentos: [
      { conta_debito: salarios, conta_credito: banco, valor: 18450, complemento: `Salários de ${refAnterior} (12 colaboradores)` },
      { conta_debito: encargos, conta_credito: banco, valor: 6120.35, complemento: `INSS e FGTS de ${refAnterior}` },
      { conta_debito: vales, conta_credito: banco, valor: 2340, complemento: `Vale-transporte e alimentação de ${refAnterior}` },
    ],
  });
  const despesas = await incluir({
    filial: 1, competencia: compAnterior.codigo, data_lancamento: data(anterior.ano, anterior.mes, 28),
    historico: `Despesas administrativas de ${refAnterior}`,
    lancamentos: [
      { conta_debito: aluguel, conta_credito: banco, valor: 4800, complemento: 'Aluguel do galpão' },
      { conta_debito: energia, conta_credito: banco, valor: 1236.78, complemento: 'Conta de energia' },
      { conta_debito: telefone, conta_credito: banco, valor: 389.9, complemento: 'Telefone e internet' },
      { conta_debito: honorarios, conta_credito: caixa, valor: 1500, complemento: 'Honorários do escritório contábil' },
    ],
  });
  // Valor da energia digitado com os números trocados e corrigido: alteração no histórico do lote
  if (despesas && despesas.codigo) {
    const lido = await u.api('GET', `/contabil_lote/${despesas.codigo}`, undefined, { tolerar: true });
    if (lido && Array.isArray(lido.lancamentos)) {
      await u.api('PUT', `/contabil_lote/${despesas.codigo}`, {
        filial: 1, competencia: compAnterior.codigo, data_lancamento: lido.data_lancamento, historico: lido.historico,
        lancamentos: lido.lancamentos.map((l) => ({
          id: l.id, conta_debito: l.conta_debito.codigo, conta_credito: l.conta_credito.codigo,
          valor: l.conta_debito.codigo === energia ? 1263.87 : l.valor, historico_codigo: l.historico_codigo, complemento: l.complemento,
        })),
      }, { tolerar: true });
    }
  }
  // Histórico padrão sem complemento: o lançamento grava a descrição do histórico, como o desktop
  await incluir({
    filial: 1, competencia: compAnterior.codigo, data_lancamento: data(anterior.ano, anterior.mes, 10),
    historico: `Provisão e recebimento de aluguéis de ${refAnterior}`,
    lancamentos: [
      { conta_debito: aReceber, conta_credito: recAluguel, valor: 12600, historico_codigo: 9202 },
      { conta_debito: banco, conta_credito: aReceber, valor: 9850, historico_codigo: 9201, complemento: 'Aluguéis recebidos até o dia 10' },
    ],
  });
  const tarifas = await incluir({
    filial: 1, competencia: compAtual.codigo, data_lancamento: data(ano, mesAtual, 3),
    historico: `Tarifas bancárias de ${mm(mesAtual)}/${ano}`,
    lancamentos: [{ conta_debito: tarifa.CODIGO, conta_credito: banco, valor: 87.4, complemento: 'Pacote de serviços e tarifas de Pix' }],
  });
  // Tarifa conferida com o extrato e corrigida pela tela Lançamentos contábeis: alteração no histórico do lançamento e do lote
  const tarifaLanc = tarifas && Array.isArray(tarifas.lancamentos) ? tarifas.lancamentos[0] : null;
  if (tarifaLanc) {
    await u.api('PUT', `/contabil_lancamento/${tarifaLanc.id}`, {
      conta_debito: tarifaLanc.conta_debito.codigo, conta_credito: tarifaLanc.conta_credito.codigo, valor: 92.15,
      historico_codigo: tarifaLanc.historico_codigo, complemento: `Pacote de serviços e tarifas de Pix de ${mm(mesAtual)}/${ano}`,
    }, { tolerar: true });
  }
  if (compEmpresa2 && compEmpresa2.status === 'A') {
    await incluir({
      filial: 2, competencia: compEmpresa2.codigo, data_lancamento: data(ano, 3, 31),
      historico: `Despesas da filial de 03/${ano}`,
      lancamentos: [
        { conta_debito: aluguel, conta_credito: caixa, valor: 2200, complemento: 'Aluguel da loja da filial' },
        { conta_debito: energia, conta_credito: caixa, valor: 418.6, complemento: 'Energia da loja da filial' },
      ],
    });
  }

  // ---- Lotes da integração, gravados como a integração do desktop grava (cabeçalho com o título e a baixa)
  const titulo = async (tabela, codigo) => {
    const [t] = await u.sql(`SELECT CODIGO, DOCUMENTO, VALOR, VALOR_PAGO, DATE_FORMAT(DATA_PGTO, '%Y-%m-%d') pago FROM ${T('financeiro', tabela)} WHERE CODIGO = ?`, [codigo]);
    return t ? { codigo: Number(t.CODIGO), documento: t.DOCUMENTO, valor: Number(t.VALOR_PAGO) || Number(t.VALOR), pago: t.pago } : null;
  };
  const integracao = async ({ filial = 1, comp, ano: exercicio, mes, modulo, chave, codBaixa, multipla = 'N', historico, data: dataLote, lancamentos, exportacao = 0, status = 'A' }) => {
    const total = Math.round(lancamentos.reduce((s, l) => s + l.valor, 0) * 100) / 100;
    const unico = lancamentos.length === 1 ? lancamentos[0] : null;
    const id = await u.inserir('principal', 'contabil_lote', [{
      FILIAL: filial, EXERCICIO: exercicio, COMPETENCIA: mes, DATA_LANCAMENTO: dataLote, DATA_CADASTRO: dataLote, DATA_ALTERACAO: dataLote,
      LIG_ID_COMPETENCIA: comp, TOTAL_LOTE: total, STATUS: status, LIG_ID_HISTORICO: 0, HISTORICO: historico,
      CONTA_DEBITO: unico ? unico.debito : 0, CONTA_CREDITO: unico ? unico.credito : 0, MODULO: modulo,
      LIG_ID_CHAVE: chave, LIG_ID_CODBAIXA: codBaixa, BAIXA_MULTIPLA: multipla,
    }]);
    await u.inserir('principal', 'contabil_lote_mvto', lancamentos.map((l) => ({
      LIG_ID_LOTE: id, EXERCICIO: exercicio, COMPETENCIA: mes, DEB_CRE: 'D', LIG_ID_DEBITO: l.debito, LIG_ID_CREDITO: l.credito,
      VALOR: l.valor, HISTORICO: l.historico, STATUS: status, CHAVE_MVTO: l.chave || chave || 0, DOCUMENTO: l.documento || '',
      COD_BAIXA: codBaixa || 0, TIPO_LANCAMENTO: { P: 'P', R: 'R', I: 'R' }[modulo] || 'D', LOTE_EXPORTACAO: exportacao, LIG_ID_HISTORICO: l.historicoPadrao || 0,
    })));
    return id;
  };

  let daIntegracao = 0;
  const [r1, r2, r3, r4] = [await titulo('ct_receb', 1193), await titulo('ct_receb', 1194), await titulo('ct_receb', 1196), await titulo('ct_receb', 1198)];
  if (r1) {
    await integracao({
      comp: compAnterior.codigo, ano: anterior.ano, mes: anterior.mes, modulo: 'R', chave: r1.codigo, codBaixa: 5021,
      historico: ` DOCUMENTO: ${r1.documento} VALOR PAGO: ${dinheiro(r1.valor)} CÓDIGOS: ${r1.codigo} BAIXA: 5021 Filial: 1`,
      data: r1.pago || data(anterior.ano, anterior.mes, 22),
      lancamentos: [
        { debito: banco, credito: aReceber, valor: r1.valor, historicoPadrao: 9201, documento: r1.documento, historico: `Sala Demo 601 REF: ${refAnterior} LOC: Incorporadora Novo Rumo S.A.` },
        { debito: propCC, credito: recTaxa, valor: Math.round(r1.valor * 10) / 100, historicoPadrao: 9203, documento: r1.documento, historico: `Taxa de administração Sala Demo 601 REF: ${refAnterior}` },
      ],
    });
    daIntegracao++;
  }
  if (r2 && r3 && r4) {
    await integracao({
      comp: compAnterior.codigo, ano: anterior.ano, mes: anterior.mes, modulo: 'R', chave: r2.codigo, codBaixa: 5022, multipla: 'S',
      historico: ` DOCUMENTO: ${r2.documento} VALOR PAGO: ${dinheiro(r2.valor + r3.valor + r4.valor)} CÓDIGOS: ${r2.codigo}, ${r3.codigo}, ${r4.codigo} BAIXA: 5022 Filial: 1`,
      data: r2.pago || data(anterior.ano, anterior.mes, 22),
      lancamentos: [
        { chave: r2.codigo, debito: banco, credito: recLoja, valor: r2.valor, historicoPadrao: 9205, documento: r2.documento, historico: `Faturamento de loja Sala Demo 601 REF: ${refAnterior}` },
        { chave: r3.codigo, debito: banco, credito: aReceber, valor: r3.valor, historicoPadrao: 9201, documento: r3.documento, historico: `Sala Demo 602 REF: ${refAnterior} LOC: Serralheria Ferro Firme Ltda` },
        { chave: r4.codigo, debito: banco, credito: aReceber, valor: r4.valor, historicoPadrao: 9201, documento: r4.documento, historico: `Sala Demo 603 REF: ${refAnterior} LOC: Pousada Recanto do Sol Ltda` },
      ],
    });
    daIntegracao++;
  }
  const p1 = await titulo('ct_pagar', 341);
  if (p1) {
    await integracao({
      comp: compAnterior.codigo, ano: anterior.ano, mes: anterior.mes, modulo: 'P', chave: p1.codigo, codBaixa: 5023,
      historico: ` DOCUMENTO: ${p1.documento} VALOR PAGO: ${dinheiro(p1.valor)} CÓDIGOS: ${p1.codigo} BAIXA: 5023 Filial: 1`,
      data: p1.pago || data(anterior.ano, anterior.mes, 5),
      lancamentos: [{ debito: repasses, credito: banco, valor: p1.valor, historicoPadrao: 9204, documento: p1.documento, historico: `REPASSE: ${refAnterior} PROP: Cimentex Sala Demo 601` }],
    });
    daIntegracao++;
  }
  // Repasse de dois meses atrás já exportado para a contabilidade (número do lote de exportação nos lançamentos)
  const [p2, p3] = [await titulo('ct_pagar', 339), await titulo('ct_pagar', 340)];
  if (p2 && p3 && compDoisAntes && compDoisAntes.status === 'A') {
    const refDois = `${mm(doisAntes.mes)}/${doisAntes.ano}`;
    await integracao({
      comp: compDoisAntes.codigo, ano: doisAntes.ano, mes: doisAntes.mes, modulo: 'P', chave: p2.codigo, codBaixa: 5011, multipla: 'S', exportacao: 3,
      historico: ` DOCUMENTO: ${p2.documento} VALOR PAGO: ${dinheiro(p2.valor + p3.valor)} CÓDIGOS: ${p2.codigo}, ${p3.codigo} BAIXA: 5011 Filial: 1`,
      data: p2.pago || data(doisAntes.ano, doisAntes.mes, 20),
      lancamentos: [
        { chave: p2.codigo, debito: repasses, credito: banco, valor: p2.valor, historicoPadrao: 9204, documento: p2.documento, historico: `REPASSE: ${refDois} PROP: Cimentex Sala Demo 601` },
        { chave: p3.codigo, debito: repasses, credito: banco, valor: p3.valor, historicoPadrao: 9204, documento: p3.documento, historico: `REPASSE: ${refDois} PROP: Hidrotec Sala Demo 602` },
      ],
    });
    daIntegracao++;
  }

  // Lote aberto numa competência encerrada (lançado pelo desktop antigo depois do encerramento): fica bloqueado
  if (compEncerrada && compEncerrada.status === 'E') {
    await integracao({
      comp: compEncerrada.codigo, ano: ano - 1, mes: 12, modulo: 'M', chave: null, codBaixa: null,
      historico: `Aluguel recebido em dinheiro em 12/${ano - 1}`, data: data(ano - 1, 12, 31),
      lancamentos: [{ debito: caixa, credito: recAluguel, valor: 350, historico: 'Aluguel do depósito recebido no caixa' }],
    });
  }

  const [{ qtd }] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'contabil_lote')}`);
  ctx.contagem['Lotes contábeis'] = qtd;
  ctx.contagem['Lotes contábeis: manuais pela API'] = manuais.length;
  ctx.contagem['Lotes contábeis: da integração'] = daIntegracao;
}

module.exports = { gerar };
