// Parâmetros e Configurações > Configurações: declaração, recibo e holerite configurados na empresa 1 (termo e empresa 2
// ficam sem texto, para mostrar o modelo padrão), dois modelos de notificação de tarefas e o índice dos produtos
// indexados em 1,000 com três produtos marcados. Dados fictícios.
// Reexecutável: regrava os mesmos registros.
const u = require('./util');
const { modelos } = require('../../services/parametro/textos_empresa');
const { paraBanco } = require('../../services/parametro/textos_empresa/regras');

const DECLARACAO = modelos.declaracao.replace('que ... (complete com o texto orientado pela contabilidade).', 'que é optante pelo Simples Nacional (texto fictício, só para demonstração).');
const NOTIFICACOES = [
  ['Novo lote de tarefas', 'H', modelos.notificacao_tarefa],
  ['Aviso simples (texto)', 'M', 'Lote »A00[000] - »A02[000]\nTermino previsto: »A05[000]\nResponsavel: »B01[000]'],
];
const PRODUTOS_INDEXADOS = [3, 5, 8];

async function gerar(ctx) {
  await u.sql(`UPDATE ${u.T('principal', 'empresas')} SET CONFIG_DECLAR = ?, FORMA_DECLAR = 'H', CONFIG_RECIBO = ?, FORMA_RECIBO = 'H', CONFIG_HOLERITE = ?, FORMA_HOLERITE = 'H' WHERE FILIAL = 1`,
    [DECLARACAO, modelos.recibo, modelos.holerite].map(paraBanco));
  await u.sql(`UPDATE ${u.T('principal', 'parametros')} SET INDICE = 1`);
  await u.sql(`UPDATE ${u.T('publico', 'cad_prod')} SET INDEXADO = 'S' WHERE CODIGO IN (?)`, [PRODUTOS_INDEXADOS]);
  if (await u.existeTabela('principal', 'configuracao_notificacao_tarefa')) {
    await u.sql(`DELETE FROM ${u.T('principal', 'configuracao_notificacao_tarefa')} WHERE DESCRICAO IN (?)`, [NOTIFICACOES.map(([descricao]) => descricao)]);
    await u.inserir('principal', 'configuracao_notificacao_tarefa', NOTIFICACOES.map(([DESCRICAO, FORMATO, texto]) => ({ DESCRICAO, FORMATO, CONFIGURACAO: paraBanco(texto) })));
  } else {
    ctx.avisos.push('Textos dos documentos: o banco demo não tem a tabela configuracao_notificacao_tarefa.');
  }
  ctx.contagem['Documentos configurados na empresa 1'] = 3;
  ctx.contagem['Modelos de notificação de tarefas'] = NOTIFICACOES.length;
}

module.exports = { gerar };
