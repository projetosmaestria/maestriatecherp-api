// DRE Gerencial (revisão de 06/11/2026): o que as telas Modelos de DRE, Variáveis de DRE e DRE Gerencial precisam
// mostrar nos prints, com dados fictícios. Roda depois do Financeiro (que cria as variáveis e os 3 primeiros modelos).
//   - modelo "DRE com variáveis digitadas": base do % na receita líquida, CMV calculado pelo sistema, variáveis
//     digitadas (impostos e pró-labore) com valores gravados nos 3 últimos meses e uma conta inativa (selo "inativa");
//   - base do % marcada no "DRE gerencial mensal";
//   - variável "Pró-labore" em uso (exclusão bloqueada com 409) e "Bonificações concedidas" sem uso (pode excluir);
//   - títulos pagos/recebidos com juros e desconto (valor pago diferente do valor: regime de caixa);
//   - títulos pagos com multa (só no valor pago, como a baixa grava) e o modelo "DRE com resultado financeiro", com as
//     variáveis de juros, multas e descontos. Precisa de scripts_banco/script_dre_variaveis_juros_multas.sql;
//   - uma nota de devolução de venda com itens de produto (abatida do CMV);
//   - Juliana (colaboradora 4, liberada só na empresa 1) com acesso ao DRE (149.01), para o filtro de empresas;
//   - modelo "DRE por obra (projetos)" com filtros padrão (empresas 1 e 2, projetos 1 a 3, centros de custo Loja e
//     Administrativo): o DRE Gerencial já preenche os filtros ao escolher o modelo; para a Juliana a empresa 2 é
//     ignorada com aviso. Precisa de scripts_banco/script_dre_modelo_filtros.sql.
// Reexecutável: o que já existe não é criado de novo.
const u = require('./util');

const NOME_MODELO = 'DRE com variáveis digitadas';
const NOME_MODELO_FILTROS = 'DRE por obra (projetos)';
const NOME_MODELO_VARIAS = 'DRE com várias variáveis no bloco';
const NOME_MODELO_MISTO = 'DRE com blocos mistos';
const NOME_MODELO_FINANCEIRO = 'DRE com resultado financeiro';
const mes = (deslocamento) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + deslocamento);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('financeiro', 'dre_variavel_valor'))) {
    ctx.avisos.push('DRE: tabela dre_variavel_valor ausente — aplique scripts_banco/script_dre_revisao.sql no demo');
    return;
  }
  const variavel = async (identificador) => (await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_variavel')} WHERE IDENTIFICADOR = ?`, [identificador]))[0];
  const plano = async (cod) => (await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'plano_financeiro')} WHERE COD_CONTABIL = ?`, [cod]))[0];
  const planosDe = async (prefixo) => (await u.sql(`SELECT CODIGO codigo FROM ${T('principal', 'plano_financeiro')} WHERE COD_CONTABIL LIKE ? AND TIPO = 'O' AND ATIVO = 'S'`, [`${prefixo}%`])).map((p) => p.codigo);

  // CMV calculado pelo sistema (o script já marca; garante em bancos recriados antes dele)
  await u.sql(`UPDATE ${T('financeiro', 'dre_variavel')} SET ORIGEM = 'C' WHERE IDENTIFICADOR = 'cmv'`);
  const cmv = await variavel('cmv');
  const impostos = await variavel('impostos_vendas');
  const proLabore = await variavel('pro_labore');

  // Modelo novo com variáveis digitadas
  let [modelo] = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_modelo')} WHERE NOME = ?`, [NOME_MODELO]);
  const material = await plano('03.02.005'); // conta inativa no plano demo: aparece com o selo "inativa"
  if (!modelo && cmv && impostos && proLabore) {
    const despesasAdm = [...(await planosDe('03.02')), ...(material ? [material.codigo] : [])];
    const blocos = [
      { nome: 'Receita bruta de vendas', tipo: 'contas', sinal: '+', destaque: true, contas: await planosDe('01.01') },
      { nome: 'Impostos sobre vendas', tipo: 'variavel', sinal: '-', variavel_id: impostos.codigo },
      { nome: 'Receita líquida', tipo: 'formula', sinal: '+', destaque: true, base_percentual: true, formula: [{ bloco_ordem: 1, operador: '+' }, { bloco_ordem: 2, operador: '-' }] },
      { nome: 'Custo das mercadorias vendidas', tipo: 'variavel', sinal: '-', variavel_id: cmv.codigo },
      { nome: 'Lucro bruto', tipo: 'formula', sinal: '+', destaque: true, formula: [{ bloco_ordem: 3, operador: '+' }, { bloco_ordem: 4, operador: '-' }] },
      { nome: 'Despesas com pessoal', tipo: 'contas', sinal: '-', contas: await planosDe('03.01') },
      { nome: 'Despesas administrativas', tipo: 'contas', sinal: '-', contas: despesasAdm },
      { nome: 'Pró-labore dos sócios', tipo: 'variavel', sinal: '-', variavel_id: proLabore.codigo },
      { nome: 'Receitas financeiras', tipo: 'contas', sinal: '+', contas: await planosDe('01.02') },
      { nome: 'Resultado do período', tipo: 'formula', sinal: '+', destaque: true, formula: [5, 6, 7, 8, 9].map((o) => ({ bloco_ordem: o, operador: o === 5 || o === 9 ? '+' : '-' })) },
    ];
    const r = await u.api('POST', '/dre_modelo', { nome: NOME_MODELO, descricao: 'Modelo mensal com impostos e pró-labore informados pela contabilidade', ativo: 'S', blocos: blocos.map((b, i) => ({ ordem: i + 1, ...b })) }, { tolerar: true });
    modelo = r ? { codigo: u.idDe(r) } : null;
  }

  // Base do % no modelo mensal (pela API, para o histórico registrar a alteração)
  const [mensal] = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_modelo')} WHERE NOME = 'DRE gerencial mensal'`);
  if (mensal) {
    const [marcado] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'dre_modelo_bloco')} WHERE DRE_MODELO_ID = ? AND BASE_PERCENTUAL = 'S'`, [mensal.codigo]);
    if (!marcado.qtd) {
      const atual = await u.api('GET', `/dre_modelo/${mensal.codigo}`, undefined, { tolerar: true });
      if (atual && atual.blocos) {
        const blocos = atual.blocos.map((b) => ({ ...b, base_percentual: /receita l[ií]quida/i.test(b.nome) }));
        await u.api('PUT', `/dre_modelo/${mensal.codigo}`, { nome: atual.nome, descricao: atual.descricao, ativo: atual.ativo, blocos }, { tolerar: true });
      }
    }
  }

  // Modelo com mais de uma variável no mesmo bloco (somando e subtraindo; calculadas e digitadas)
  const [jaVarias] = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_modelo')} WHERE NOME = ?`, [NOME_MODELO_VARIAS]);
  const [faturamento, frete, devolucoes, comissoes] = [await variavel('faturamento'), await variavel('frete'), await variavel('devolucoes'), await variavel('comissoes')];
  if (!(await u.existeTabela('financeiro', 'dre_modelo_bloco_variavel'))) {
    ctx.avisos.push('DRE: tabela dre_modelo_bloco_variavel ausente — aplique scripts_banco/script_dre_bloco_variaveis.sql no demo');
  } else if (!jaVarias && faturamento && frete && devolucoes && comissoes && impostos && proLabore && cmv) {
    const usar = (v, operador = '+') => ({ variavel_id: v.codigo, operador });
    const blocos = [
      { nome: 'Receita bruta', tipo: 'variavel', sinal: '+', destaque: true, variaveis: [usar(faturamento), usar(frete), usar(devolucoes, '-')] },
      { nome: 'Impostos e comissões', tipo: 'variavel', sinal: '-', variaveis: [usar(impostos), usar(comissoes)] },
      { nome: 'Receita líquida', tipo: 'formula', sinal: '+', destaque: true, base_percentual: true, formula: [{ bloco_ordem: 1, operador: '+' }, { bloco_ordem: 2, operador: '-' }] },
      { nome: 'Custo das mercadorias vendidas', tipo: 'variavel', sinal: '-', variaveis: [usar(cmv)] },
      { nome: 'Lucro bruto', tipo: 'formula', sinal: '+', destaque: true, formula: [{ bloco_ordem: 3, operador: '+' }, { bloco_ordem: 4, operador: '-' }] },
    ];
    const r = await u.api('POST', '/dre_modelo', { nome: NOME_MODELO_VARIAS, descricao: 'Receita e deduções compostas por mais de uma variável', ativo: 'S', blocos: blocos.map((b, i) => ({ ordem: i + 1, ...b })) }, { tolerar: true });
    const codigo = r ? u.idDe(r) : null;
    if (codigo) {
      const lista = [];
      [-3, -2, -1].forEach((d, i) => {
        lista.push({ variavel_id: devolucoes.codigo, periodo: mes(d), valor: [2150.4, 1890, 3275.65][i] });
        lista.push({ variavel_id: impostos.codigo, periodo: mes(d), valor: [18420.35, 19876.1, 21304.72][i] });
        lista.push({ variavel_id: comissoes.codigo, periodo: mes(d), valor: [7310.2, 7985.55, 9120][i] });
      });
      await u.api('PUT', `/dre_modelo/${codigo}/valores`, { filial: 0, valores: lista }, { tolerar: true });
    }
  }

  // Modelo com contas, variáveis e fórmula no mesmo bloco
  const [jaMisto] = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_modelo')} WHERE NOME = ?`, [NOME_MODELO_MISTO]);
  const doMensal = mensal ? await u.api('GET', `/dre_modelo/${mensal.codigo}`, undefined, { tolerar: true }) : null;
  const comContas = ((doMensal && doMensal.blocos) || []).filter((b) => b.contas && b.contas.length);
  if (!jaMisto && comContas.length > 1 && frete && devolucoes && comissoes && impostos && cmv) {
    const usar = (v, operador = '+') => ({ variavel_id: v.codigo, operador });
    const blocos = [
      { nome: 'Receita bruta', tipo: 'misto', sinal: '+', destaque: true, contas: comContas[0].contas, variaveis: [usar(frete), usar(devolucoes, '-')] },
      { nome: 'Receita líquida', tipo: 'misto', sinal: '+', destaque: true, base_percentual: true, formula: [{ bloco_ordem: 1, operador: '+' }], variaveis: [usar(impostos, '-')] },
      { nome: 'Resultado operacional', tipo: 'misto', sinal: '+', destaque: true, formula: [{ bloco_ordem: 2, operador: '+' }], contas: comContas[1].contas, variaveis: [usar(cmv, '-'), usar(comissoes, '-')] },
    ];
    const r = await u.api('POST', '/dre_modelo', { nome: NOME_MODELO_MISTO, descricao: 'Contas do plano, variáveis e fórmula no mesmo bloco', ativo: 'S', blocos: blocos.map((b, i) => ({ ordem: i + 1, ...b })) }, { tolerar: true });
    const codigo = r ? u.idDe(r) : null;
    if (codigo) {
      const lista = [];
      [-3, -2, -1].forEach((d, i) => {
        lista.push({ variavel_id: devolucoes.codigo, periodo: mes(d), valor: [2150.4, 1890, 3275.65][i] });
        lista.push({ variavel_id: impostos.codigo, periodo: mes(d), valor: [18420.35, 19876.1, 21304.72][i] });
        lista.push({ variavel_id: comissoes.codigo, periodo: mes(d), valor: [7310.2, 7985.55, 9120][i] });
      });
      await u.api('PUT', `/dre_modelo/${codigo}/valores`, { filial: 0, valores: lista }, { tolerar: true });
    }
  }

  // Modelo com filtros padrão no DRE (mesma estrutura do mensal), cadastrado pela API para o histórico registrar
  let comFiltros = 0;
  const [temColunas] = await u.sql(`SELECT COUNT(*) qtd FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'dre_modelo' AND COLUMN_NAME = 'FILTRO_PROJETOS'`, [`${u.PREFIXO}_financeiro`]);
  const [jaFiltros] = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_modelo')} WHERE NOME = ?`, [NOME_MODELO_FILTROS]);
  if (!temColunas.qtd) {
    ctx.avisos.push('DRE: colunas FILTRO_* ausentes em dre_modelo — aplique scripts_banco/script_dre_modelo_filtros.sql no demo');
  } else if (!jaFiltros && mensal) {
    const base = await u.api('GET', `/dre_modelo/${mensal.codigo}`, undefined, { tolerar: true });
    if (base && base.blocos) {
      const r = await u.api('POST', '/dre_modelo', {
        nome: NOME_MODELO_FILTROS,
        descricao: 'Resultado das obras: já abre filtrado pelas empresas, projetos e centros de custo das obras',
        ativo: 'S',
        blocos: base.blocos.map((b) => ({ ...b, contas: b.contas })),
        filtros_padrao: { empresas: [1, 2], projetos: [1, 2, 3], centros_custo: [1, 3] },
      }, { tolerar: true });
      const codigo = r ? u.idDe(r) : null;
      // Uma alteração depois do cadastro, para o histórico mostrar o filtro padrão mudando
      if (codigo) {
        await u.api('PUT', `/dre_modelo/${codigo}`, { filtros_padrao: { empresas: [1, 2], projetos: [1, 2, 3, 6], centros_custo: [1, 3] } }, { tolerar: true });
        comFiltros = 1;
      }
    }
  }

  // Valores digitados (todas as empresas) nos 3 últimos meses fechados
  let valores = 0;
  if (modelo && impostos && proLabore) {
    const lista = [];
    [-3, -2, -1].forEach((d, i) => {
      lista.push({ variavel_id: impostos.codigo, periodo: mes(d), valor: [18420.35, 19876.1, 21304.72][i] });
      lista.push({ variavel_id: proLabore.codigo, periodo: mes(d), valor: 15000 });
    });
    const r = await u.api('PUT', `/dre_modelo/${modelo.codigo}/valores`, { filial: 0, valores: lista }, { tolerar: true });
    valores = lista.length;
    void r;
  }

  // Competência dos títulos no formato do desktop (MM/AAAA): o gerador do Financeiro gravava AAAA-MM em contas a pagar,
  // e o DRE (e o dashboard) por competência não os encontrava
  for (const tabela of ['ct_pagar', 'ct_receb']) {
    await u.sql(`UPDATE ${T('financeiro', tabela)} SET COMPETENCIA = CONCAT(SUBSTRING(COMPETENCIA, 6, 2), '/', LEFT(COMPETENCIA, 4))
      WHERE COMPETENCIA REGEXP '^[0-9]{4}-[0-9]{2}'`);
  }

  // Títulos pagos com juros e com desconto (valor pago diferente do valor) nos 2 últimos meses
  const ajustar = async (tabela, juros) => {
    const linhas = await u.sql(`SELECT CODIGO codigo, VALOR valor FROM ${T('financeiro', tabela)}
      WHERE DATA_PGTO >= ? AND VALOR_PAGO = VALOR AND VALOR > 100 AND IFNULL(JUROS, 0) = 0 AND IFNULL(DESCONTO, 0) = 0 ORDER BY CODIGO LIMIT 4`, [`${mes(-2)}-01`]);
    for (const [i, t] of linhas.entries()) {
      const valor = Number(t.valor);
      const j = i % 2 === 0 && juros ? Math.round(valor * 0.03 * 100) / 100 : 0;
      const d = i % 2 === 1 ? Math.round(valor * 0.05 * 100) / 100 : 0;
      await u.sql(`UPDATE ${T('financeiro', tabela)} SET JUROS = ?, DESCONTO = ?, VALOR_PAGO = ? WHERE CODIGO = ?`, [j, d, Math.round((valor + j - d) * 100) / 100, t.codigo]);
    }
    return linhas.length;
  };
  const [jaTem] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'ct_pagar')} WHERE DESCONTO > 0 AND VALOR_PAGO > 0 AND VALOR_PAGO <> VALOR`);
  const titulos = jaTem.qtd ? 0 : (await ajustar('ct_pagar', true)) + (await ajustar('ct_receb', true));

  // Títulos pagos com multa nos 3 últimos meses fechados: a baixa soma a multa no valor pago, sem gravar VALOR_MULTA
  const [jaMulta] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('financeiro', 'ct_pagar')} WHERE VALOR_PAGO > VALOR + IFNULL(JUROS, 0) - IFNULL(DESCONTO, 0) + 0.01`);
  let multas = 0;
  if (!jaMulta.qtd) {
    for (const d of [-3, -2, -1]) {
      const r = await u.sql(`UPDATE ${T('financeiro', 'ct_pagar')} SET VALOR_PAGO = ROUND(VALOR * 1.02, 2)
        WHERE DATA_PGTO > '1900-01-01' AND LEFT(VENCIMENTO, 7) = ? AND VALOR_PAGO = VALOR AND VALOR > 1000 AND IFNULL(JUROS, 0) = 0 AND IFNULL(DESCONTO, 0) = 0 ORDER BY CODIGO LIMIT 2`, [mes(d)]);
      multas += r.affectedRows || 0;
    }
  }

  // Modelo com o resultado financeiro calculado pelo sistema (juros, multas e descontos dos títulos)
  const [jaFinanceiro] = await u.sql(`SELECT CODIGO codigo FROM ${T('financeiro', 'dre_modelo')} WHERE NOME = ?`, [NOME_MODELO_FINANCEIRO]);
  const doTitulo = {};
  for (const i of ['juros_recebidos', 'multas_recebidas', 'desconto_recebido', 'juros_pagos', 'multas_pagas', 'desconto_concedido']) doTitulo[i] = await variavel(i);
  if (Object.values(doTitulo).some((v) => !v)) {
    ctx.avisos.push('DRE: variáveis de juros, multas e descontos ausentes — aplique scripts_banco/script_dre_variaveis_juros_multas.sql no demo');
  } else if (!jaFinanceiro) {
    const somar = (...ids) => ids.map((i) => ({ variavel_id: doTitulo[i].codigo, operador: '+' }));
    const blocos = [
      { nome: 'Receita bruta de vendas', tipo: 'contas', sinal: '+', destaque: true, base_percentual: true, contas: await planosDe('01.01') },
      { nome: 'Despesas com pessoal', tipo: 'contas', sinal: '-', contas: await planosDe('03.01') },
      { nome: 'Despesas administrativas', tipo: 'contas', sinal: '-', contas: await planosDe('03.02') },
      { nome: 'Resultado operacional', tipo: 'formula', sinal: '+', destaque: true, formula: [{ bloco_ordem: 1, operador: '+' }, { bloco_ordem: 2, operador: '-' }, { bloco_ordem: 3, operador: '-' }] },
      { nome: 'Receitas financeiras', tipo: 'variavel', sinal: '+', variaveis: somar('juros_recebidos', 'multas_recebidas', 'desconto_recebido') },
      { nome: 'Despesas financeiras', tipo: 'variavel', sinal: '-', variaveis: somar('juros_pagos', 'multas_pagas', 'desconto_concedido') },
      { nome: 'Resultado do período', tipo: 'formula', sinal: '+', destaque: true, formula: [{ bloco_ordem: 4, operador: '+' }, { bloco_ordem: 5, operador: '+' }, { bloco_ordem: 6, operador: '-' }] },
    ];
    await u.api('POST', '/dre_modelo', { nome: NOME_MODELO_FINANCEIRO, descricao: 'Juros, multas e descontos dos títulos calculados pelo sistema', ativo: 'S', blocos: blocos.map((b, i) => ({ ordem: i + 1, ...b })) }, { tolerar: true });
  }

  // Devolução de venda (transação de devolução do lado de entrada) com itens de produto: abatida do CMV
  let devolucao = 0;
  const [tx] = await u.sql(`SELECT FILIAL filial, CODIGO codigo FROM ${T('principal', 'transacoes')} WHERE TIPO = 'D' AND ENT_SAI = 'E' AND ATIVA = 'S' ORDER BY FILIAL, CODIGO LIMIT 1`);
  if (tx) {
    const [existe] = await u.sql(`SELECT COUNT(*) qtd FROM ${T('principal', 'cad_nf')} WHERE TRANSACAO = ? AND FILIAL = ?`, [tx.codigo, tx.filial]);
    const [origem] = await u.sql(`SELECT CN.CODIGO codigo FROM ${T('principal', 'cad_nf')} CN JOIN ${T('principal', 'transacoes')} TT ON TT.CODIGO = CN.TRANSACAO AND TT.FILIAL = CN.FILIAL
      WHERE CN.FILIAL = ? AND TT.TIPO = 'V' AND CN.DATA_SAIDA_ENTRADA >= ? AND IFNULL(CN.CANCELADA, 'N') <> 'S'
        AND EXISTS (SELECT 1 FROM ${T('principal', 'mvto_produtos')} M WHERE M.CHAVE_MVTO = CN.CODIGO AND M.TIPO = 'F' AND M.CUSTO_MEDIO > 0)
      ORDER BY CN.DATA_SAIDA_ENTRADA DESC, CN.CODIGO LIMIT 1`, [tx.filial, `${mes(-1)}-01`]);
    if (!existe.qtd && origem) {
      const colunas = async (tabela) => (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME <> 'CODIGO'`, [`${u.PREFIXO}_principal`, tabela])).map((x) => x.c);
      const cn = await colunas('cad_nf');
      const sel = cn.map((c) => (c === 'TRANSACAO' ? '?' : c === 'DATA_SAIDA_ENTRADA' || c === 'DATA_EMISSAO' ? '?' : `\`${c}\``)).join(', ');
      const hoje = `${mes(-1)}-28`; // no último mês fechado, para aparecer no DRE dos meses anteriores
      const params = cn.filter((c) => ['TRANSACAO', 'DATA_SAIDA_ENTRADA', 'DATA_EMISSAO'].includes(c)).map((c) => (c === 'TRANSACAO' ? tx.codigo : hoje));
      const r = await u.sql(`INSERT INTO ${T('principal', 'cad_nf')} (${cn.map((c) => `\`${c}\``).join(', ')}) SELECT ${sel} FROM ${T('principal', 'cad_nf')} WHERE CODIGO = ?`, [...params, origem.codigo]);
      const nova = r.insertId;
      const mp = await colunas('mvto_produtos');
      const selMp = mp.map((c) => (c === 'CHAVE_MVTO' ? '?' : c === 'ENT_SAI' ? "'E'" : c === 'QUANTIDADE' ? 'GREATEST(ROUND(QUANTIDADE / 2, 0), 1)' : `\`${c}\``)).join(', ');
      await u.sql(`INSERT INTO ${T('principal', 'mvto_produtos')} (${mp.map((c) => `\`${c}\``).join(', ')}) SELECT ${selMp} FROM ${T('principal', 'mvto_produtos')} WHERE CHAVE_MVTO = ? AND TIPO = 'F' ORDER BY CODIGO LIMIT 2`, [nova, origem.codigo]);
      devolucao = 1;
    }
  }

  // Juliana (4): acesso ao DRE; liberada só na empresa 1 (filtro de empresas e títulos de outra empresa)
  await u.sql(`INSERT INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) SELECT 4, '149.01' FROM DUAL
    WHERE NOT EXISTS (SELECT 1 FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 4 AND OPCOES = '149.01')`);

  Object.assign(ctx.contagem, { 'DRE: modelo com filtros padrão': comFiltros, 'DRE: valores digitados': valores, 'DRE: títulos com juros/desconto': titulos, 'DRE: títulos pagos com multa': multas, 'DRE: devoluções de venda': devolucao });
}

module.exports = { gerar };
