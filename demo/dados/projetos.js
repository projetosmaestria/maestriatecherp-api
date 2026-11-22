// Financeiro > Cadastros > Projetos (cadastro completo): status de projeto (Planejamento, Em execução, Concluído e
// Suspenso, um inativo), projetos fictícios gravados pela API (histórico real de inclusão e alteração) com status,
// interessados, clientes vinculados, cidades, planejamento, justificativa/premissas/restrições e outras informações:
//  - "Implantação das lojas do Norte do Paraná": completo, usado numa conta a pagar e numa a receber (exclusão → 409);
//  - "Estudo de viabilidade em Ponta Grossa": só interessado e cidade, sem movimento (exclusão permitida, leva as listas);
//  - "Reforma da sede em Curitiba": justificativa gravada em RTF e um interessado repetido, como o desktop deixa
//    (a tela mostra o texto e o interessado uma vez só).
//  - "Ampliação do centro de distribuição de Sarandi" (carteira da tela inicial e Resumo dos projetos): ver carteira().
//  - "Reforma da loja de Paranavaí" (Painel do projeto): ver painelProjeto().
// Os projetos do demo que estavam sem status recebem "Em execução". Reexecutável: o que já existe não é criado de novo.
// Avulso: node demo/dados/projetos.js (com a API demo no ar).
const u = require('./util');

// [descrição, cor (TColor do desktop), ativo]
const STATUS = [['Planejamento', 16744448, 'True'], ['Em execução', 32768, 'True'], ['Concluído', 8421504, 'True'], ['Suspenso', 255, 'True'], ['Cancelado (projeto)', 4210816, 'False']];

/** Código de um status de projeto do demo (cria os status na primeira vez). Usado também por outros dados do demo. */
async function statusProjeto(descricao = 'Em execução') {
  const T = u.T;
  for (const [nome, cor, ativo] of STATUS) {
    await u.sql(`INSERT IGNORE INTO ${T('publico', 'cad_status')} (DESCRICAO, COR, SITUACAO, STATUS_PROJETO, DATA_CADASTRO, DATA_ALTERACAO) VALUES (?, ?, ?, 'True', ?, ?)`,
      [nome, cor, ativo, u.dia(-200), u.dia(-200)]);
  }
  const [s] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_status')} WHERE DESCRICAO = ? AND STATUS_PROJETO = 'True' ORDER BY CODIGO LIMIT 1`, [descricao]);
  return s.c;
}

async function gerar(ctx) {
  const T = u.T;
  const st = {};
  for (const [nome] of STATUS) st[nome] = await statusProjeto(nome);
  // Projetos de outras etapas do demo sem status (criados antes do status obrigatório)
  await u.sql(`UPDATE ${T('publico', 'projeto')} SET LIG_ID_STATUS = ? WHERE COALESCE(LIG_ID_STATUS, 0) = 0`, [st['Em execução']]);

  const colab = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_vend')} WHERE ATIVO = 'S' AND CODIGO BETWEEN 2 AND 8 ORDER BY CODIGO`)).map((l) => l.c);
  const cli = (await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_clie')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 4`)).map((l) => l.c);
  const [forn] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
  const [rede] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'redes_grupos')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
  const [grupo] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_pgru')} ORDER BY CODIGO LIMIT 1`);
  const ibge = { maringa: 4115200, londrina: 4113700, cascavel: 4104808, pontaGrossa: 4119905, curitiba: 4106902 };

  const existe = async (descricao) => (await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [descricao]))[0];
  let criados = 0;

  // 1. Completo e em uso
  const NORTE = 'Implantação das lojas do Norte do Paraná';
  let norte = await existe(NORTE);
  if (!norte) {
    const corpo = {
      descricao: NORTE, status_id: st.Planejamento, ativo: 'S', cliente_id: cli[1], responsavel_id: colab[0], fornecedor_id: forn && forn.c,
      data_inicio_estimado: u.dia(-60), data_fim_estimado: u.dia(-5), data_inicio_real: u.dia(-55),
      esforco_estimado: 320, esforco_real: 280.5, custo_estimado: 185000, custo_real: 171250.4, receita_estimada: 18, receita_real: 15.5,
      justificativa: 'Atender a demanda da região sem depender do centro de distribuição de Curitiba.\nReduzir o prazo de entrega para 48 horas.',
      premissas: 'Pontos comerciais já locados.\nEquipe de montagem própria disponível a partir do segundo mês.',
      restricoes: 'Orçamento máximo aprovado pela diretoria: R$ 190.000,00.\nInauguração antes do fim do trimestre.',
      qtde_clientes_estimado: 850, faturamento_estimado: 420000, grupo_cliente_id: rede && rede.c, grupo_produto_id: grupo && grupo.c,
      data_aprovacao: u.dia(-62), observacao: 'Acompanhamento semanal com a diretoria comercial.',
      interessados: colab.slice(1, 3), clientes_vinculados: [cli[0], cli[2]], cidades: [ibge.maringa, ibge.londrina],
    };
    const id = u.idDe(await u.api('POST', '/projeto', corpo), 'id_projeto');
    // Alteração (histórico): começou a execução, entrou Cascavel e mais um interessado
    await u.api('PUT', `/projeto/${id}`, { ...corpo, status_id: st['Em execução'], interessados: colab.slice(1, 4), cidades: [ibge.maringa, ibge.londrina, ibge.cascavel] });
    norte = { c: id };
    criados += 1;
  }
  // Movimento: uma conta a pagar e uma a receber do projeto (a exclusão responde 409)
  for (const tabela of ['ct_pagar', 'ct_receb']) {
    const [ja] = await u.sql(`SELECT 1 FROM ${T('financeiro', tabela)} WHERE ID_PROJETO = ? AND AGRUP_DESTINO = 0 LIMIT 1`, [norte.c]);
    if (!ja) {
      await u.sql(`UPDATE ${T('financeiro', tabela)} SET ID_PROJETO = ?
        WHERE CODIGO = (SELECT m FROM (SELECT MIN(CODIGO) m FROM ${T('financeiro', tabela)} WHERE COALESCE(ID_PROJETO, 0) = 0 AND AGRUP_DESTINO = 0 AND AGRUP_ORIGEM = 0) x)`, [norte.c]);
    }
  }

  // 2. Sem movimento (pode ser excluído; interessado e cidade saem junto)
  const PG = 'Estudo de viabilidade em Ponta Grossa';
  if (!(await existe(PG))) {
    await u.api('POST', '/projeto', {
      descricao: PG, status_id: st.Planejamento, ativo: 'S', responsavel_id: colab[2], data_inicio_estimado: u.dia(15), data_fim_estimado: u.dia(75),
      esforco_estimado: 40, custo_estimado: 12000, interessados: [colab[4]], cidades: [ibge.pontaGrossa],
    });
    criados += 1;
  }

  // 3. Como o desktop deixa: justificativa em RTF e interessado repetido
  const SEDE = 'Reforma da sede em Curitiba';
  if (!(await existe(SEDE))) {
    const id = u.idDe(await u.api('POST', '/projeto', {
      descricao: SEDE, status_id: st.Suspenso, ativo: 'S', cliente_id: cli[3], responsavel_id: colab[1],
      data_inicio_estimado: u.dia(-120), data_fim_estimado: u.dia(-30), data_inicio_real: u.dia(-118),
      interessados: [colab[0]], cidades: [ibge.curitiba],
    }), 'id_projeto');
    const rtf = "{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fnil Arial;}}{\\colortbl ;\\red255\\green0\\blue0;}\\viewkind4\\uc1\\pard\\f0\\fs20 Obra parada \\cf1\\b aguardando o alvar\\'e1\\cf0\\b0  da prefeitura.\\par Retomar ap\\'f3s a libera\\'e7\\'e3o.\\par}";
    await u.sql(`UPDATE ${T('publico', 'projeto')} SET JUSTIFICATIVA = ? WHERE ID_PROJETO = ?`, [Buffer.from(rtf, 'latin1'), id]);
    await u.sql(`INSERT INTO ${T('publico', 'projeto_interessado')} (LIG_ID_PROJETO, LIG_ID_COLABORADOR) VALUES (?, ?)`, [id, colab[0]]);
    criados += 1;
  }

  criados += await carteira(st, colab, cli);
  criados += await painelProjeto(st, cli);
  ctx.contagem['Projetos (cadastro completo)'] = criados;
}

// Dia `d` do mês anterior ao de hoje (AAAA-MM-DD)
function mesAnterior(d) {
  const [a, m] = u.dia(0).split('-').map(Number);
  const x = new Date(Date.UTC(a, m - 2, d));
  return x.toISOString().slice(0, 10);
}

/*
 * Tela inicial do módulo Projetos (carteira) e Resumo dos projetos: um projeto com movimento no mês atual e no
 * anterior, pago acima do custo estimado, títulos agrupados (contados uma vez), orçamentos/pedidos (faturado,
 * em aberto, cancelado, OS pelo projeto de serviço, com OP), atividades vencida e concluídas; o supervisor responsável
 * e interessado (papel "ambos"), Rafael (3) interessado e responsável da "Reforma da sede" (atrasada), com 1023.01, 1023.05 (exportar o painel) e
 * 1033.01 mas sem 115.01/102.01/017.03/019.03 (blocos com cadeado). Reexecutável (documentos PRJ-SAR-*).
 */
async function carteira(st, colab, cli) {
  const T = u.T;
  const RAFAEL = 3;
  for (const p of ['1023.01', '1023.05', '1033.01']) {
    await u.sql(`INSERT IGNORE INTO ${T('principal', 'permissoes')} (VENDEDOR, OPCOES) VALUES (?, ?)`, [RAFAEL, p]);
  }
  const SAR = 'Ampliação do centro de distribuição de Sarandi';
  let [sar] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [SAR]);
  let criados = 0;
  if (!sar) {
    const id = u.idDe(await u.api('POST', '/projeto', {
      descricao: SAR, status_id: st['Em execução'], ativo: 'S', cliente_id: cli[0], responsavel_id: 1,
      data_inicio_estimado: u.dia(-60), data_fim_estimado: u.dia(20), data_inicio_real: u.dia(-50),
      esforco_estimado: 160, custo_estimado: 8000, receita_estimada: 20,
      interessados: [1, RAFAEL], cidades: [4126256],
    }), 'id_projeto');
    sar = { c: id };
    criados += 1;
  }
  // Supervisor interessado no projeto do Norte (papel "interessado"); Rafael já é interessado nele e responsável da Sede
  const [norte] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = 'Implantação das lojas do Norte do Paraná' LIMIT 1`);
  if (norte) {
    const [ja] = await u.sql(`SELECT 1 FROM ${T('publico', 'projeto_interessado')} WHERE LIG_ID_PROJETO = ? AND LIG_ID_COLABORADOR = 1`, [norte.c]);
    if (!ja) await u.sql(`INSERT INTO ${T('publico', 'projeto_interessado')} (LIG_ID_PROJETO, LIG_ID_COLABORADOR) VALUES (?, 1)`, [norte.c]);
  }

  // Títulos (por SQL, como "lançados no desktop"): modelo de fornecedor/cliente/plano de um título existente
  const [mp] = await u.sql(`SELECT FILIAL, FORNECEDOR, CENTRO_CUSTO, DEPART, TIPO_PAGAMENTO FROM ${T('financeiro', 'ct_pagar')}
    WHERE FILIAL = 1 AND IFNULL(AGRUP_DESTINO, 0) = 0 AND CENTRO_CUSTO IN (SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TOTAL_RESULT = 'S') ORDER BY CODIGO LIMIT 1`);
  const [mr] = await u.sql(`SELECT FILIAL, CLIENTE, CENTRO_CUSTO, DEPART, TIPO_RECEBIMENTO, VENDEDOR FROM ${T('financeiro', 'ct_receb')}
    WHERE FILIAL = 1 AND IFNULL(AGRUP_DESTINO, 0) = 0 ORDER BY CODIGO LIMIT 1`);
  const comp = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const existe = async (tabela, doc) => (await u.sql(`SELECT 1 FROM ${T('financeiro', tabela)} WHERE DOCUMENTO = ? LIMIT 1`, [doc])).length > 0;
  // [documento, valor, vencimento, data do pagamento ou null, histórico]
  const PAGAR = [
    ['PRJ-SAR-P1', 4200, mesAnterior(8), mesAnterior(10), 'Fundação do galpão (medição 1)'],
    ['PRJ-SAR-P2', 5300, u.dia(-3), u.dia(-2), 'Estrutura metálica (medição 2)'],
    ['PRJ-SAR-P3', 2100, u.dia(10), null, 'Instalações elétricas (medição 3)'],
    ['PRJ-SAR-P4', 900, u.dia(-5), null, 'Locação de andaimes'],
  ];
  if (mp) {
    for (const [doc, valor, venc, pgto, hist] of PAGAR) {
      if (await existe('ct_pagar', doc)) continue;
      await u.sql(`INSERT INTO ${T('financeiro', 'ct_pagar')} (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, DEPART, DATA_LANCAMENTO, PARCELA,
        TIPO_PAGAMENTO, COMPETENCIA, PROVISAO, VALOR_PAGO, DATA_PGTO, ID_PROJETO, LIBERADO_PAGAMENTO) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'N', ?, ?, ?, 'S')`,
      [mp.FILIAL, doc, mp.FORNECEDOR, valor, venc, hist, mp.CENTRO_CUSTO, mp.DEPART, pgto || u.dia(-1), mp.TIPO_PAGAMENTO, comp(venc), pgto ? valor : 0, pgto || '1899-12-30', sar.c]);
    }
  }
  const RECEBER = [
    ['PRJ-SAR-R1', 7000, mesAnterior(12), mesAnterior(12), 'Sinal do contrato'],
    ['PRJ-SAR-R2', 6500, u.dia(-1), u.dia(-1), 'Medição 1'],
    ['PRJ-SAR-R3', 3000, u.dia(-8), null, 'Medição 2'],
  ];
  if (mr) {
    const inserir = async (doc, valor, venc, pgto, hist, origem = 0, destino = 0) => {
      if (await existe('ct_receb', doc)) return;
      await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO,
          TIPO_RECEBIMENTO, COMPETENCIA, VENDEDOR, DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO, ID_PROJETO)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`,
      [mr.FILIAL, doc, mr.CLIENTE, valor, venc, hist, mr.CENTRO_CUSTO, mr.DEPART, pgto ? valor : 0, pgto || '1899-12-30', mr.TIPO_RECEBIMENTO, comp(venc), mr.VENDEDOR,
        pgto || u.dia(-1), origem, destino, sar.c]);
    };
    for (const [doc, valor, venc, pgto, hist] of RECEBER) await inserir(doc, valor, venc, pgto, hist);
    // Agrupamento: dois títulos de origem (com AGRUP_DESTINO) e o gerado; só o gerado entra nas somas
    await inserir('PRJ-SAR-R4A', 1000, u.dia(5), null, 'Medição 3 (parte 1, agrupada)', 0, 902);
    await inserir('PRJ-SAR-R4B', 1000, u.dia(6), null, 'Medição 3 (parte 2, agrupada)', 0, 902);
    await inserir('PRJ-SAR-R4', 2000, u.dia(15), null, 'Medição 3 (título gerado por agrupamento)', 902, 0);
  }

  // Orçamentos/pedidos sem projeto ligados ao de Sarandi: faturado do mês anterior e do mês atual, em aberto, cancelado
  // (fica fora) e uma ordem de serviço pelo projeto de serviço; um pedido com OP (ped_prod) para o bloco de produção
  const [ligados] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'cad_orca')} WHERE ? IN (ID_PROJETO, PROJETO_SERVICO_ID)`, [sar.c]);
  if (!Number(ligados.q)) {
    const mes = u.dia(0).slice(0, 7);
    const ant = mesAnterior(1).slice(0, 7);
    const livre = `COALESCE(ID_PROJETO, 0) = 0 AND COALESCE(PROJETO_SERVICO_ID, 0) = 0`;
    const um = async (cond, valores) => (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ${livre} AND ${cond} ORDER BY CODIGO LIMIT 1`, valores))[0];
    const escolhidos = [
      [await um(`TIPO = '1' AND SITUACAO IN ('FI', 'FP') AND DATE_FORMAT(DATA_CADASTRO, '%Y-%m') = ?`, [ant]), 'ID_PROJETO'],
      [await um(`TIPO = '1' AND SITUACAO IN ('FI', 'FP') AND DATE_FORMAT(DATA_CADASTRO, '%Y-%m') = ?`, [mes]), 'ID_PROJETO'],
      [await um(`TIPO = '1' AND SITUACAO = 'EA' AND DATE_FORMAT(DATA_CADASTRO, '%Y-%m') = ?`, [mes]), 'ID_PROJETO'],
      [await um(`TIPO = '1' AND SITUACAO = 'CA'`, []), 'ID_PROJETO'],
      [await um(`TIPO = '3'`, []), 'PROJETO_SERVICO_ID'],
      [await um(`TIPO = '1' AND CODIGO IN (SELECT PEDIDO FROM ${T('producao', 'ped_prod')})`, []), 'ID_PROJETO'],
    ];
    for (const [p, coluna] of escolhidos) {
      if (p) await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET ${coluna} = ? WHERE CODIGO = ?`, [sar.c, p.c]);
    }
  }

  // Atividades (pela API, com histórico): uma concluída no mês anterior, uma neste mês e uma vencida
  let [tipo] = await u.sql(`SELECT ID_CADATIVIDADE c FROM ${T('publico', 'projeto_cadatividade')} ORDER BY ID_CADATIVIDADE LIMIT 1`);
  if (!tipo) {
    await u.sql(`INSERT IGNORE INTO ${T('publico', 'projeto_cadatividade')} (DESCRICAO, DATA_CADASTRO, DATA_ALTERACAO) VALUES ('Execução', ?, ?)`, [u.dia(-120), u.dia(-120)]);
    [tipo] = await u.sql(`SELECT ID_CADATIVIDADE c FROM ${T('publico', 'projeto_cadatividade')} ORDER BY ID_CADATIVIDADE LIMIT 1`);
  }
  const ATIV = [
    ['Terraplenagem e fundação', mesAnterior(1), mesAnterior(14), mesAnterior(2), mesAnterior(15)],
    ['Montagem da estrutura metálica', mesAnterior(16), u.dia(-4), mesAnterior(18), u.dia(-3)],
    ['Instalações elétricas do galpão', u.dia(-10), u.dia(-2), u.dia(-8), ''],
    ['Pintura e sinalização', u.dia(5), u.dia(18), '', ''],
  ];
  for (const [descricao, ie, fe, ir, fr] of ATIV) {
    const [ja] = await u.sql(`SELECT 1 FROM ${T('publico', 'projeto_atividades')} WHERE LIG_ID_PROJETO = ? AND DESCRICAO = ?`, [sar.c, descricao]);
    if (ja) continue;
    await u.api('POST', '/projeto_atividade', {
      descricao, projeto_id: sar.c, tipo_id: tipo.c, data_inicio_estimado: ie, data_fim_estimado: fe, data_inicio_real: ir, data_fim_real: fr,
      esforco_estimado: '24:00', custo_estimado: 2000,
    });
  }
  return criados;
}

// Dia `d` de `n` meses antes do mês de hoje (n negativo = meses à frente), AAAA-MM-DD
function mesesAtras(n, d) {
  const [a, m] = u.dia(0).split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m - 1 - n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 - n, Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/*
 * Painel do projeto (Projetos > Consultas): "Reforma da loja de Paranavaí", sem custo nem faturamento estimados no
 * planejamento (valem os das atividades, decisão 13), com atividades com custo/receita estimados e títulos ligados a
 * elas, títulos sem atividade, movimento em meses diferentes (de 4 meses atrás a 2 à frente, para o gráfico), uma
 * baixa parcial como o desktop faz (o título pago fica com o valor pago, PARCIAL = 'S', e o restante vira um título
 * novo em aberto), recebimento com juros e pagamento com desconto (o realizado é o valor pago), orçamentos/pedidos em
 * várias situações (em aberto, reprovado, aprovado a faturar, faturado) e comissões geradas de dois vendedores
 * sobre o pedido (comis_gerorca), também nos pedidos faturados do projeto de Sarandi, e comissão sobre o faturamento
 * (comis_ger) nas notas de Sarandi — o painel usa uma ou outra conforme COMIS_ORC. Reexecutável (documentos PRJ-PVI-*).
 */
async function painelProjeto(st, cli) {
  const T = u.T;
  const NOME = 'Reforma da loja de Paranavaí';
  let criados = 0;
  let [pvi] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = ? LIMIT 1`, [NOME]);
  if (!pvi) {
    const id = u.idDe(await u.api('POST', '/projeto', {
      descricao: NOME, status_id: st['Em execução'], ativo: 'S', cliente_id: cli[2], responsavel_id: 1,
      data_inicio_estimado: mesesAtras(4, 1), data_fim_estimado: mesesAtras(-2, 28), data_inicio_real: mesesAtras(4, 3),
      esforco_estimado: 400, esforco_real: 260, interessados: [1, 3], cidades: [4118402],
      justificativa: 'Modernizar a loja e ampliar a área de vendas.',
    }), 'id_projeto');
    pvi = { c: id };
    criados += 1;
  }

  // Atividades com custo e receita estimados (pela API, com histórico)
  let [tipo] = await u.sql(`SELECT ID_CADATIVIDADE c FROM ${T('publico', 'projeto_cadatividade')} ORDER BY ID_CADATIVIDADE LIMIT 1`);
  const ATIV = [
    // [descrição, início est., fim est., início real, fim real, custo est., receita est.]
    ['Projeto e aprovação na prefeitura', mesesAtras(4, 1), mesesAtras(4, 25), mesesAtras(4, 3), mesesAtras(4, 24), 3000, 8000],
    ['Demolição e preparo da área', mesesAtras(3, 1), mesesAtras(2, 10), mesesAtras(3, 2), mesesAtras(2, 12), 4000, 6000],
    ['Acabamento e iluminação', mesesAtras(2, 11), u.dia(-5), mesesAtras(2, 15), '', 6000, 12000],
    ['Entrega e inauguração', u.dia(20), mesesAtras(-2, 28), '', '', 1000, 4000],
  ];
  const atividade = {};
  for (const [descricao, ie, fe, ir, fr, custo, receita] of ATIV) {
    let [ja] = await u.sql(`SELECT ID_ATIVIDADE c FROM ${T('publico', 'projeto_atividades')} WHERE LIG_ID_PROJETO = ? AND DESCRICAO = ?`, [pvi.c, descricao]);
    if (!ja && tipo) {
      await u.api('POST', '/projeto_atividade', {
        descricao, projeto_id: pvi.c, tipo_id: tipo.c, data_inicio_estimado: ie, data_fim_estimado: fe, data_inicio_real: ir, data_fim_real: fr,
        esforco_estimado: '40:00', custo_estimado: custo, recebimento_estimado: receita,
      });
      [ja] = await u.sql(`SELECT ID_ATIVIDADE c FROM ${T('publico', 'projeto_atividades')} WHERE LIG_ID_PROJETO = ? AND DESCRICAO = ?`, [pvi.c, descricao]);
    }
    atividade[descricao] = ja ? ja.c : 0;
  }
  const [a1, a2, a3] = ATIV.map((x) => atividade[x[0]]);

  const [mp] = await u.sql(`SELECT FILIAL, FORNECEDOR, CENTRO_CUSTO, DEPART, TIPO_PAGAMENTO FROM ${T('financeiro', 'ct_pagar')}
    WHERE FILIAL = 1 AND IFNULL(AGRUP_DESTINO, 0) = 0 AND CENTRO_CUSTO IN (SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} WHERE TOTAL_RESULT = 'S') ORDER BY CODIGO LIMIT 1`);
  const [mr] = await u.sql(`SELECT FILIAL, CLIENTE, CENTRO_CUSTO, DEPART, TIPO_RECEBIMENTO, VENDEDOR FROM ${T('financeiro', 'ct_receb')}
    WHERE FILIAL = 1 AND IFNULL(AGRUP_DESTINO, 0) = 0 ORDER BY CODIGO LIMIT 1`);
  const comp = (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const existe = async (tabela, doc) => (await u.sql(`SELECT 1 FROM ${T('financeiro', tabela)} WHERE DOCUMENTO = ? LIMIT 1`, [doc])).length > 0;
  const hist = (t) => Buffer.from(t, 'latin1');
  // [documento, valor, vencimento, pagamento ou null, valor pago, desconto, juros, parcial, atividade, histórico]
  const RECEBER = [
    ['PRJ-PVI-R1', 8000, mesesAtras(4, 20), mesesAtras(4, 20), 8000, 0, 0, 'N', a1, 'Entrada do contrato (projeto aprovado)'],
    // Baixa parcial como o desktop: a medição de 6.000 recebeu 3.500 — o título pago fica com 3.500 e o restante de
    // 2.500 vira um título novo em aberto
    ['PRJ-PVI-R2', 3500, mesesAtras(2, 15), mesesAtras(2, 15), 3500, 0, 0, 'S', a2, 'Medição da demolição (parte recebida)'],
    ['PRJ-PVI-R2B', 2500, u.dia(10), null, 0, 0, 0, 'N', a2, 'Medição da demolição (restante)'],
    ['PRJ-PVI-R3', 12000, mesesAtras(-1, 10), null, 0, 0, 0, 'N', a3, 'Medição do acabamento'],
    ['PRJ-PVI-R4', 2000, mesesAtras(1, 5), mesesAtras(1, 12), 2080, 0, 80, 'N', 0, 'Projeto luminotécnico (pago com juros)'],
  ];
  if (mr) {
    for (const [doc, valor, venc, pgto, pago, desc, juros, parcial, ativ, h] of RECEBER) {
      if (await existe('ct_receb', doc)) continue;
      await u.sql(`INSERT INTO ${T('financeiro', 'ct_receb')} (FILIAL, DOCUMENTO, CLIENTE, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO,
          TIPO_RECEBIMENTO, COMPETENCIA, VENDEDOR, DATA_LANCAMENTO, CHAVE_MVTO, PARCELA, AGRUP_ORIGEM, AGRUP_DESTINO, ID_PROJETO, ID_ATIVIDADE, DESCONTO, JUROS, PARCIAL)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0, ?, ?, ?, ?, ?)`, // baixas-somente-leitura (dados fictícios do demo)
      [mr.FILIAL, doc, mr.CLIENTE, valor, venc, hist(h), mr.CENTRO_CUSTO, mr.DEPART, pago, pgto || '1899-12-30', mr.TIPO_RECEBIMENTO, comp(venc), mr.VENDEDOR,
        pgto || mesesAtras(4, 1), pvi.c, ativ || 0, desc, juros, parcial]);
    }
  }
  const PAGAR = [
    ['PRJ-PVI-P1', 3000, mesesAtras(4, 15), mesesAtras(4, 15), 3000, 0, a1, 'Projeto arquitetônico'],
    ['PRJ-PVI-P2', 4200, mesesAtras(2, 5), mesesAtras(2, 5), 4000, 200, a2, 'Demolição (pago com desconto)'],
    ['PRJ-PVI-P3', 2500, u.dia(20), null, 0, 0, a3, 'Luminárias e acabamento'],
    ['PRJ-PVI-P4', 800, mesesAtras(3, 8), mesesAtras(3, 8), 800, 0, 0, 'Taxas da prefeitura'],
  ];
  if (mp) {
    for (const [doc, valor, venc, pgto, pago, desc, ativ, h] of PAGAR) {
      if (await existe('ct_pagar', doc)) continue;
      await u.sql(`INSERT INTO ${T('financeiro', 'ct_pagar')} (FILIAL, DOCUMENTO, FORNECEDOR, VALOR, VENCIMENTO, HISTORICO, CENTRO_CUSTO, DEPART, DATA_LANCAMENTO, PARCELA,
        TIPO_PAGAMENTO, COMPETENCIA, PROVISAO, VALOR_PAGO, DATA_PGTO, ID_PROJETO, ID_ATIVIDADE, DESCONTO, LIBERADO_PAGAMENTO) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'N', ?, ?, ?, ?, ?, 'S')`, // baixas-somente-leitura (dados fictícios do demo)
      [mp.FILIAL, doc, mp.FORNECEDOR, valor, venc, hist(h), mp.CENTRO_CUSTO, mp.DEPART, pgto || mesesAtras(4, 1), mp.TIPO_PAGAMENTO, comp(venc), pago, pgto || '1899-12-30', pvi.c, ativ || 0, desc]);
    }
  }

  // Orçamentos/pedidos em várias situações (em aberto, reprovado, aprovado a faturar, faturado)
  const [ligados] = await u.sql(`SELECT COUNT(*) q FROM ${T('principal', 'cad_orca')} WHERE ? IN (ID_PROJETO, PROJETO_SERVICO_ID)`, [pvi.c]);
  if (!Number(ligados.q)) {
    const livre = 'COALESCE(ID_PROJETO, 0) = 0 AND COALESCE(PROJETO_SERVICO_ID, 0) = 0';
    for (const sit of ['EA', 'RE', 'AI', 'AI', 'FI']) {
      const [o] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ${livre} AND TIPO = '1' AND SITUACAO = ? ORDER BY CODIGO DESC LIMIT 1`, [sit]);
      if (o) await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET ID_PROJETO = ? WHERE CODIGO = ?`, [pvi.c, o.c]);
    }
  }

  // Comissões geradas (comis_gerorca, como o gerador de comissões do desktop): o vendedor do pedido (3%) e um segundo
  // vendedor (1%) nos pedidos vendidos dos projetos de Paranavaí e Sarandi
  const [sar] = await u.sql(`SELECT ID_PROJETO c FROM ${T('publico', 'projeto')} WHERE DESCRICAO = 'Ampliação do centro de distribuição de Sarandi' LIMIT 1`);
  const projetos = [pvi.c, sar ? sar.c : 0].filter(Boolean);
  const vendidos = await u.sql(`SELECT CODIGO c, VENDEDOR v, TOTAL_GERAL t FROM ${T('principal', 'cad_orca')}
    WHERE (ID_PROJETO IN (?) OR PROJETO_SERVICO_ID IN (?)) AND SITUACAO IN ('AI', 'AP', 'FI', 'FP', 'BM')`, [projetos, projetos]);
  for (const o of vendidos) {
    const [ja] = await u.sql(`SELECT 1 FROM ${T('principal', 'comis_gerorca')} WHERE COD_PED = ? LIMIT 1`, [o.c]);
    if (ja) continue;
    const outro = Number(o.v) === 4 ? 2 : 4;
    for (const [vend, perc, item] of [[o.v || 2, 0.03, 1], [outro, 0.01, 2]]) {
      const base = Math.round(Number(o.t) * 100) / 100;
      await u.sql(`INSERT INTO ${T('principal', 'comis_gerorca')} (COD_PED, VEND, ITEM, CHAVE, TIPO, BASE, COMISSAO) VALUES (?, ?, ?, 0, 'P', ?, ?)`,
        [o.c, vend, item, base, Math.round(base * perc * 100) / 100]);
    }
  }

  // Comissão sobre o faturamento (COMIS_ORC = N, comis_ger por item da nota × vendedor, COD_PED 0): 2% do vendedor do
  // pedido nas notas de venda dos pedidos do projeto de Sarandi — o painel mostra este modo quando o parâmetro é N
  if (sar) {
    const notas = await u.sql(`SELECT DISTINCT nf.CODIGO nf, nf.TOTAL_NF t, c.VENDEDOR v FROM ${T('principal', 'cad_orca')} c
      JOIN ${T('principal', 'pedidos_nf')} pn ON pn.PEDIDO = c.CODIGO AND pn.COMP_VEND = 'V'
      JOIN ${T('principal', 'cad_nf')} nf ON nf.CODIGO = pn.NF AND IFNULL(nf.CANCELADA, 'N') <> 'S'
      WHERE ? IN (c.ID_PROJETO, c.PROJETO_SERVICO_ID) AND c.SITUACAO <> 'CA'`, [sar.c]);
    for (const nf of notas) {
      const [ja] = await u.sql(`SELECT 1 FROM ${T('principal', 'comis_ger')} WHERE COD_NF = ? LIMIT 1`, [nf.nf]);
      if (ja) continue;
      const base = Math.round(Number(nf.t) * 100) / 100;
      await u.sql(`INSERT INTO ${T('principal', 'comis_ger')} (COD_PED, COD_NF, VEND, ITEM, TIPO, CHAVE, BASE, COMISSAO) VALUES (0, ?, ?, 1, 'P', 0, ?, ?)`,
        [nf.nf, nf.v || 2, base, Math.round(base * 0.02 * 100) / 100]);
    }
  }
  return criados;
}

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    const ctx = { contagem: {}, avisos: [] };
    await gerar(ctx);
    console.log(`Projetos: ${ctx.contagem['Projetos (cadastro completo)'] || 0} projeto(s) criado(s) no demo.`);
    [...ctx.avisos, ...u.falhas].forEach((f) => console.log('  ! ' + f));
  })().then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}

module.exports = { gerar, statusProjeto };
