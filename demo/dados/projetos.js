// Financeiro > Cadastros > Projetos (cadastro completo): status de projeto (Planejamento, Em execução, Concluído e
// Suspenso, um inativo), projetos fictícios gravados pela API (histórico real de inclusão e alteração) com status,
// interessados, clientes vinculados, cidades, planejamento, justificativa/premissas/restrições e outras informações:
//  - "Implantação das lojas do Norte do Paraná": completo, usado numa conta a pagar e numa a receber (exclusão → 409);
//  - "Estudo de viabilidade em Ponta Grossa": só interessado e cidade, sem movimento (exclusão permitida, leva as listas);
//  - "Reforma da sede em Curitiba": justificativa gravada em RTF e um interessado repetido, como o desktop deixa
//    (a tela mostra o texto e o interessado uma vez só).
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

  ctx.contagem['Projetos (cadastro completo)'] = criados;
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
