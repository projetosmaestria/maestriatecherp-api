// Dados do Relatório de clientes (botão Imprimir do desktop) e do cadastro completo: atividades/profissões,
// formas de pagamento, tipos de recebimento e tabelas de preço aceitos, endereço de entrega, crédito e dados
// fiscais, e contatos registrados no histórico (filtro "Último contato") — tudo fictício, para os testes e os
// prints da wiki. Roda depois de clientes_acoes.js, que limpa cad_clie_auditoria.
const u = require('./util');

// Atividades do catálogo (cad_ativ, copiado do CNAE) usadas nos clientes do demo
const ATIVIDADES = [327, 315, 213, 215, 245, 70];

async function gerar() {
  const T = u.T;
  const clientes = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_clie')} ORDER BY CODIGO`);
  if (!clientes.length) return;
  const atividades = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_ativ')} WHERE CODIGO IN (${ATIVIDADES.join(',')})`)).map((a) => a.CODIGO);
  const formas = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_fpgt')} WHERE ATIVO <> 'N' ORDER BY CODIGO LIMIT 6`)).map((f) => f.CODIGO);

  // Reexecutável: no demo essas tabelas só recebem dados daqui
  await u.sql(`DELETE FROM ${T('publico', 'cli_ativ')}`);
  await u.sql(`DELETE FROM ${T('publico', 'cliente_formas_pagamento')}`);
  await u.sql(`DELETE FROM ${T('publico', 'cad_clie_auditoria')} WHERE STATUS IN ('TELEFONE', 'WHATSAPP', 'EMAIL')`);
  await u.sql(`DELETE FROM ${T('publico', 'cliente_tipos_recebimento')}`);
  await u.sql(`DELETE FROM ${T('publico', 'tabprecos_cliente')}`);

  if (atividades.length) {
    await u.inserir('publico', 'cli_ativ', clientes.filter((c, i) => i % 4 !== 3).map((c, i) => ({
      CLIENTE: c.CODIGO, ATIVIDADE: atividades[i % atividades.length], SEQUENCIA: 1,
    })));
  }
  if (formas.length) {
    const linhas = [];
    clientes.forEach((c, i) => {
      linhas.push({ CLIENTE_ID: c.CODIGO, FORMA_PAGAMENTO_ID: formas[i % formas.length], SEQUENCIA: 1 });
      if (i % 3 === 0) linhas.push({ CLIENTE_ID: c.CODIGO, FORMA_PAGAMENTO_ID: formas[(i + 2) % formas.length], SEQUENCIA: 2 });
    });
    await u.inserir('publico', 'cliente_formas_pagamento', linhas);
  }

  // Tipos de recebimento e tabelas de preço aceitos (com o padrão marcado, como o desktop grava)
  const tipos = (await u.sql(`SELECT DISTINCT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 4`)).map((t) => t.CODIGO);
  const tabelas = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'tab_precos')} WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO`)).map((t) => t.CODIGO);
  const linhasTipos = [];
  const linhasTabelas = [];
  for (const [i, c] of clientes.entries()) {
    if (tipos.length) {
      linhasTipos.push({ CLIENTE_ID: c.CODIGO, TIPO_RECEBIMENTO_ID: tipos[i % tipos.length], SEQUENCIA: 1 });
      if (i % 2 === 0 && tipos.length > 1) linhasTipos.push({ CLIENTE_ID: c.CODIGO, TIPO_RECEBIMENTO_ID: tipos[(i + 1) % tipos.length], SEQUENCIA: 2 });
    }
    if (tabelas.length) {
      linhasTabelas.push({ CLIENTE: c.CODIGO, COD_TABELA: tabelas[i % tabelas.length], PADRAO: 'S' });
      if (i % 3 === 0 && tabelas.length > 1) linhasTabelas.push({ CLIENTE: c.CODIGO, COD_TABELA: tabelas[(i + 1) % tabelas.length], PADRAO: 'N' });
    }
    // Padrões no cadastro: a primeira forma e o primeiro tipo de cada cliente
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET FORMA_PAGAMENTO_PADRAO_ID = ?, TIPO_RECEBIMENTO_PADRAO_ID = ? WHERE CODIGO = ?`,
      [formas.length ? formas[i % formas.length] : null, tipos.length ? tipos[i % tipos.length] : null, c.CODIGO]);
  }
  if (linhasTipos.length) await u.inserir('publico', 'cliente_tipos_recebimento', linhasTipos);
  if (linhasTabelas.length) await u.inserir('publico', 'tabprecos_cliente', linhasTabelas);

  // Fiscal, entrega e crédito: pessoas jurídicas contribuintes, entrega em obra, limite e janela de entrega
  const pj = await u.sql(`SELECT CODIGO, CIDADE, ESTADO, COD_CIDADE_IBGE FROM ${T('publico', 'cad_clie')} WHERE FIS_JUR = 'J' ORDER BY CODIGO`);
  const obras = ['Rua das Palmeiras', 'Avenida Colombo', 'Rua Pioneiro José Rosa', 'Avenida Tiradentes', 'Rua Santos Dumont'];
  for (const [i, c] of pj.entries()) {
    await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET CONTRIB = 'S', CONSUMIDOR_FINAL = 'N', ATAC_VAREJO = ?, REGIME_TRIBUT = ?, FRETE = ?, INDICADOR_PRESENCA = 1,
        LIMITE_CREDITO = ?, DIAS_BLOQUEIO = ?, DIA_VENC_PADRAO = ? WHERE CODIGO = ?`,
      [i % 2 ? 'A' : 'V', i % 3 ? 'N' : 'S', i % 2 ? 'F' : 'C', [15000, 8000, 25000, 5000][i % 4], [30, 45, 60][i % 3], [10, 15, 20, 0][i % 4], c.CODIGO]);
    if (i % 2 === 0) {
      await u.sql(`UPDATE ${T('publico', 'cad_clie')} SET ENDERECO_E = ?, NUMERO_E = ?, COMPLEMENTO_E = 'Obra', BAIRRO_E = 'Zona 7', CIDADE_E = ?, ESTADO_E = ?,
          CEP_E = '87020-000', COD_CIDADE_IBGE_ENT = ?, PAIS_E = '1058', HORA_INICIO_JANELA_ENTREGA = '07:30:00', HORA_TERMINO_JANELA_ENTREGA = '16:00:00' WHERE CODIGO = ?`,
        [obras[i % obras.length], String(100 + i * 37), c.CIDADE, c.ESTADO, c.COD_CIDADE_IBGE || 4115200, c.CODIGO]);
    }
  }

  // Contatos com o cliente registrados no histórico (como o CRM do desktop grava)
  const contatos = [
    ['TELEFONE', 'Ligação para apresentar a nova linha de revestimentos.'],
    ['WHATSAPP', 'Enviado catálogo digital e tabela de preços.'],
    ['EMAIL', 'Retorno sobre o orçamento enviado na semana passada.'],
  ];
  const historicos = [];
  clientes.slice(0, 18).forEach((c, i) => {
    const [status, mensagem] = contatos[i % contatos.length];
    historicos.push({ LIG_ID_CLIENTE: c.CODIGO, LIG_ID_USUARIO: [2, 4, 1][i % 3], REGISTRO: 'False', STATUS: status, MENSAGEM: mensagem,
      DATA_REGISTRO: u.dia(-(i * 9 + 3)), HORA_REGISTRO: `${String(9 + (i % 8)).padStart(2, '0')}:15:00`, EFETIVADO: 'S' });
  });
  await u.inserir('publico', 'cad_clie_auditoria', historicos);
}

module.exports = { gerar };
