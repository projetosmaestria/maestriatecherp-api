// Imobiliária > Cadastros > Tipos de administração: tipos gravados pela API (para o histórico ter inclusões e
// alterações reais) e imóveis fictícios usando os tipos da empresa 1 (exclusão bloqueada, 409).
//   - empresa 1: Própria (gera contas a receber e contabiliza) e Administrada (com repasse; depois alterada para
//     contabilizar a taxa no repasse, para aparecer no histórico);
//   - empresa 2: só Própria, sem imóveis (pode ser excluída; a Administrada fica livre para o print do cadastro novo).
// Reexecutável: tipo que já existe (empresa + tipo) não é criado de novo; os imóveis "Loja Demo" são recriados.
// Roda depois de empresas.js (filial 2).
const u = require('./util');

const TIPOS = [
  {
    filial: 1, tipo: 'P', opcoes: { aluguel_gerar_receber: 'S', aluguel_contabilizar_recebimento: 'S' },
  },
  {
    filial: 1, tipo: 'A',
    opcoes: { aluguel_gerar_receber: 'S', aluguel_contabilizar_recebimento: 'S', repasse_gerar: 'S', repasse_contabilizar_pagamento: 'S', taxa_contabilizar_repasse: 'N' },
    depois: { taxa_contabilizar_repasse: 'S' },
  },
  { filial: 2, tipo: 'P', opcoes: { aluguel_gerar_receber: 'S' } },
];
// Imóveis fictícios: [número, tipo da empresa 1]
const IMOVEIS = [['Loja Demo 101', 'A'], ['Loja Demo 102', 'A'], ['Loja Demo 103', 'A'], ['Sala Demo 201', 'P'], ['Sala Demo 202', 'P']];

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'box_tipoadmin'))) {
    ctx.avisos.push('Tipos de administração: o banco demo não tem a tabela box_tipoadmin.');
    return;
  }
  const codigos = {};
  for (const t of TIPOS) {
    const [existe] = await u.sql(`SELECT ID_TIPO FROM ${T('principal', 'box_tipoadmin')} WHERE LIG_ID_FILIAL = ? AND TIPOADM = ?`, [t.filial, t.tipo]);
    let codigo = existe && existe.ID_TIPO;
    if (!codigo) {
      codigo = u.idDe(await u.api('POST', '/tipo_administracao/', { filial: t.filial, tipo: t.tipo, ...t.opcoes }));
      if (t.depois) await u.api('PUT', `/tipo_administracao/${codigo}`, { filial: t.filial, ...t.opcoes, ...t.depois });
    }
    codigos[`${t.filial}${t.tipo}`] = codigo;
  }

  if (await u.existeTabela('principal', 'boxes')) {
    await u.sql(`DELETE FROM ${T('principal', 'boxes')} WHERE NUMERO LIKE 'Loja Demo %' OR NUMERO LIKE 'Sala Demo %'`);
    await u.inserir('principal', 'boxes', IMOVEIS.map(([numero, tipo]) => ({
      NUMERO: numero, LIG_ID_FILIAL: 1, LIG_ID_TIPOADMIN: codigos[`1${tipo}`], ENDERECO_END: 'Rua das Palmeiras', NUMERO_END: '500', DATA_CADASTRO: u.dia(-60),
    })));
  }

  ctx.contagem['Tipos de administração'] = Object.keys(codigos).length;
}

module.exports = { gerar };
