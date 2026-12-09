// Colaboradores > Mais ações > Configurações de impressão: modelos de impressão do desktop (publico.config_impressao)
// fictícios e a liberação deles por colaborador (principal.usuario_configuracao_impressao). A Carla (2) tem o orçamento
// e o pedido de venda; o Otávio (8) tem também a liberação de um modelo que não existe mais (órfã, mantida ao gravar).
// Roda depois de "Modelos de documentos", que cria os modelos HTML do desktop para a importação.
// Sozinho: node demo/dados/colaboradores_impressao.js
const u = require('./util');

const MODELOS = [
  ['Exemplo desktop - orçamento de venda', 'OV', 'H', 0],
  ['Exemplo desktop - pedido de venda com fotos', 'PV', 'H', 0],
  ['Exemplo desktop - pedido de venda matricial', 'PV', 'M', 0],
  ['Exemplo desktop - orçamento de compra', 'OC', 'H', 1],
  ['Exemplo desktop - pedido de compra', 'PC', 'H', 1],
  ['Exemplo desktop - contrato de locação', 'C', 'H', 0],
];
// Colaborador → modelos liberados (pela descrição)
const LIBERACOES = {
  2: ['Exemplo desktop - orçamento de venda', 'Exemplo desktop - pedido de venda com fotos'],
  3: ['Exemplo desktop - orçamento de compra', 'Exemplo desktop - pedido de compra'],
  8: ['Exemplo desktop - pedido de venda matricial'],
};
const ORFAO = 9999;

async function gerar(ctx = { avisos: [], contagem: {} }) {
  const cfg = u.T('publico', 'config_impressao');
  const lib = u.T('principal', 'usuario_configuracao_impressao');
  for (const [descricao, tipo, formato, filial] of MODELOS) {
    await u.sql(`INSERT INTO ${cfg} (DESCRICAO, TIPO_DOC, FORMATO, FILIAL, PADRAO, CONFIGURACAO) SELECT ?, ?, ?, ?, '', '' FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM ${cfg} WHERE DESCRICAO = ?)`, [descricao, tipo, formato, filial, descricao]);
  }
  const codigos = new Map((await u.sql(`SELECT CODIGO, DESCRICAO FROM ${cfg}`)).map((l) => [l.DESCRICAO, l.CODIGO]));
  for (const [usuario, descricoes] of Object.entries(LIBERACOES)) {
    for (const d of descricoes) {
      const c = codigos.get(d);
      if (!c) continue;
      await u.sql(`INSERT INTO ${lib} (USUARIO_ID, CONFIGURACAO_IMPRESSAO_ID) SELECT ?, ? FROM DUAL
        WHERE NOT EXISTS (SELECT 1 FROM ${lib} WHERE USUARIO_ID = ? AND CONFIGURACAO_IMPRESSAO_ID = ?)`, [usuario, c, usuario, c]);
    }
  }
  await u.sql(`INSERT INTO ${lib} (USUARIO_ID, CONFIGURACAO_IMPRESSAO_ID) SELECT 8, ? FROM DUAL
    WHERE NOT EXISTS (SELECT 1 FROM ${lib} WHERE USUARIO_ID = 8 AND CONFIGURACAO_IMPRESSAO_ID = ?)`, [ORFAO, ORFAO]);
  ctx.contagem.configuracoes_impressao = (await u.sql(`SELECT COUNT(*) qtd FROM ${lib}`))[0].qtd;
}

module.exports = { gerar };

if (require.main === module) {
  gerar().then(() => u.fechar()).then(() => console.log('Configurações de impressão da demonstração atualizadas.')).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
