const helper = require('../utils/helper.util');

/*
 * Permissões das rotas da Pedagogia (módulo Pedagógico do catálogo, grupos "Cursos", "Disciplinas", "Salas de Aula", "Turmas" e "Pautas de chamada"): responde 403 com o caminho de
 * liberação antes de chegar ao controller. Supervisor e acesso restrito passam (helper.verificarPermissao).
 *
 *   router.post('/', verificarjwt, exigir('1055.02'), ...)
 */

const ITENS = {
	1055: ['Cursos', '1055 - Cursos'],
	1056: ['Cursos', '1056 - Pacotes e sub-pacotes'],
	1057: ['Disciplinas', '1057 - Disciplinas'],
	1058: ['Salas de Aula', '1058 - Salas de aula'],
	434: ['Turmas', '434 - Turmas'],
	1061: ['Turmas', '1061 - Avaliações'],
	1062: ['Turmas', '1062 - Transferências'],
	463: ['Extra Classe', '463 - Lista de Extra-Classe'],
	1059: ['Pautas de chamada', '1059 - Pautas de chamada'],
	180: ['Pautas de chamada', '180 - Excluir chamadas'],
	181: ['Pautas de chamada', '181 - Alterar chamadas'],
	183: ['Pautas de chamada', '183 - Alterar data da aula'],
};
// Itens fora da aba Pedagógico usados pelas telas da Pedagogia (caminho completo)
const CAMINHOS_PROPRIOS = {
	'001': 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Clientes &gt; 001 - Cadastro',
};
const FUNCOES = {
	'1055.02': ['Novo', 'cadastrar cursos'],
	'1055.03': ['Alterar', 'alterar cursos'],
	'1055.04': ['Excluir', 'excluir cursos'],
	'1056.02': ['Novo', 'cadastrar pacotes e sub-pacotes'],
	'1056.03': ['Alterar', 'alterar pacotes e sub-pacotes'],
	'1056.04': ['Excluir', 'excluir pacotes e sub-pacotes'],
	'1057.02': ['Novo', 'cadastrar disciplinas'],
	'1057.03': ['Alterar', 'alterar disciplinas'],
	'1057.04': ['Excluir', 'excluir disciplinas'],
	'1058.02': ['Novo', 'cadastrar salas de aula'],
	'1058.03': ['Alterar', 'alterar salas de aula'],
	'1058.04': ['Excluir', 'excluir salas de aula'],
	'434.01': ['Consultar', 'consultar as turmas'],
	'434.02': ['Inserir', 'cadastrar turmas'],
	'434.03': ['Alterar', 'alterar turmas'],
	'434.04': ['Excluir', 'excluir turmas'],
	'434.06': ['Recalcular pré-pauta', 'recalcular a pré-pauta da turma ou justificar aulas'],
	'434.07': ['Adicionar aluno nesta turma', 'incluir ou remover alunos da turma'],
	'434.08': ['Criar turma a partir desta', 'criar uma turma a partir de outra'],
	'434.09': ['Trocar professor/sala', 'trocar o professor ou a sala da turma'],
	'434.10': ['Adicionar pré-pauta', 'incluir pré-pauta manual na turma'],
	'1061.01': ['Consultar', 'consultar as avaliações e as notas dos alunos'],
	'1061.02': ['Lançar avaliação', 'lançar avaliações e as notas dos alunos'],
	'1061.03': ['Alterar notas', 'alterar as avaliações e as notas dos alunos'],
	'1061.04': ['Excluir', 'excluir avaliações'],
	'1061.05': ['Relatórios', 'emitir os relatórios de avaliações e notas'],
	'1062.01': ['Consultar', 'consultar as transferências de alunos entre turmas'],
	'1062.02': ['Transferir aluno', 'transferir alunos de uma turma para outra'],
	'1062.03': ['Alterar observação', 'alterar a observação das transferências'],
	'1062.04': ['Desfazer transferência', 'desfazer transferências de alunos'],
	'1062.05': ['Relatórios', 'emitir o termo e os relatórios de transferências'],
	'463.01': ['Consultar', 'consultar as atividades extra classe e as matrículas'],
	'463.02': ['Novo', 'cadastrar atividades extra classe'],
	'463.03': ['Alterar', 'alterar atividades extra classe'],
	'463.04': ['Excluir', 'excluir atividades extra classe'],
	'463.05': ['Matricular', 'matricular, alterar ou remover matrículas de atividade extra classe'],
	'463.06': ['Pauta/Chamada', 'lançar ou corrigir a chamada de atividade extra classe'],
	'463.07': ['Imprimir', 'emitir os relatórios, a pauta e os certificados de atividade extra classe'],
	'463.08': ['Matricular Acima da Capacidade', 'matricular acima da capacidade da atividade'],
	'1059.01': ['Consultar', 'consultar as pautas de chamada'],
	'1059.02': ['Lançar chamada', 'lançar a chamada das aulas'],
	'1059.03': ['Relatórios', 'emitir os relatórios das pautas de chamada'],
	'1059.04': ['Finalizar/estornar disciplina', 'finalizar ou estornar a finalização da disciplina na turma'],
	'1059.05': ['Justificar falta', 'justificar faltas dos alunos e marcar o contato efetuado sobre a falta'],
	'1059.06': ['Agendar/excluir reposição', 'agendar ou excluir reposições de aula'],
	'180.01': ['Excluir chamadas', 'excluir a chamada de uma aula'],
	'181.01': ['Alterar chamadas', 'alterar a chamada de uma aula já lançada'],
	'183.01': ['Permitir alterar data da aula', 'alterar a data da aula'],
	'001.19': ['Inserir observações', 'incluir observações no cadastro do aluno (cliente)'],
	'001.20': ['Excluir observações', 'excluir observações do cadastro do aluno (cliente)'],
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Pedagógico';

function mensagem(codigo) {
	const [item] = codigo.split('.');
	const [funcao, acao] = FUNCOES[codigo] || ['', 'fazer esta operação'];
	const caminho = CAMINHOS_PROPRIOS[item] || `${CAMINHO} &gt; ${(ITENS[item] || ['Cursos', item]).join(' &gt; ')}`;
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${funcao || 'a função'} (${codigo})</small>`;
}

function exigir(codigo) {
	return async (req, res, next) => {
		try {
			if (await helper.verificarPermissao(codigo, req.userId)) return next();
			return res.status(403).json({ success: false, message: mensagem(codigo), permissao: codigo });
		} catch (erro) {
			console.error('Erro ao conferir permissão da Pedagogia:', erro);
			return res.status(500).json({ success: false, message: 'Não foi possível conferir a permissão agora.' });
		}
	};
}

module.exports = { exigir, mensagem };
