const { exigir } = require('./permissao_supervisor');

/*
 * Permissões das telas do grupo Configurações de Parâmetros e Configurações (as mesmas do SAX desktop). O desktop só tem
 * a função Acessar em cada uma: quem acessa também altera. Uso:
 *
 *   if (!(await permissao.exigir(req, res, permissao.RECIBO))) return;
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const ABA_VENDA = 'Aba Venda e Faturamento &gt; Configurações';
const ABA_FINANCEIRO = 'Aba Financeiro &gt; Configurações';
const item = (codigo, aba, nome, acao, funcao = 'Acessar') => ({
	codigo, acao, orientacao: `<b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${aba} &gt; ${nome} &gt; Marcar ${funcao} (${codigo})</small>`,
});
const ITEM_IBPT = '1072 - Tabela IBPT';
const ITEM_ASSISTENTES = '1073 - Assistentes de IA';

module.exports = {
	exigir,
	DECLARACAO: item('099.01', ABA_VENDA, '099 - Configurar Declaração (CSLL, PIS/Pasep)', 'configurar a declaração de CSLL e PIS/Pasep'),
	RECIBO: item('326.01', ABA_VENDA, '326 - Configurar Recibo', 'configurar o recibo'),
	TERMO: item('334.01', ABA_VENDA, '334 - Configurar Termo de Abertura/Encerramento dos Livros Fiscais', 'configurar o termo dos livros fiscais'),
	INDICE: item('066.01', ABA_VENDA, '066 - Índice financeiro', 'alterar o índice dos produtos indexados'),
	// Permissão criada pelo SAX Web: no desktop a importação não confere nenhuma
	IBPT_CONSULTAR: item('1072.01', ABA_VENDA, ITEM_IBPT, 'consultar a Tabela IBPT', 'Consultar'),
	IBPT_IMPORTAR: item('1072.02', ABA_VENDA, ITEM_IBPT, 'importar a Tabela IBPT', 'Importar'),
	// Assistentes de IA (servidor MCP, docs/mcp/decisoes.md); criada pelo SAX Web
	ASSISTENTES: item('1073.01', ABA_VENDA, ITEM_ASSISTENTES, 'conectar assistentes de IA', 'Conectar assistente'),
	ASSISTENTES_TODOS: item('1073.03', ABA_VENDA, ITEM_ASSISTENTES, 'ver e cancelar os assistentes de outros colaboradores', 'Ver e cancelar conexões de todos'),
	HOLERITE: item('140.01', ABA_FINANCEIRO, '140 - Configurar impressão de holerite', 'configurar o holerite'),
	NOTIFICACAO_TAREFA: item('412.01', ABA_FINANCEIRO, '412 - Configurar Notificação de Tarefas', 'configurar as notificações de tarefas'),
};
