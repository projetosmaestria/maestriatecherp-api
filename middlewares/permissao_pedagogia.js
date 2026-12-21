const helper = require('../utils/helper.util');

/*
 * Permissões das rotas da Pedagogia (módulo Pedagógico do catálogo, grupos "Cursos", "Disciplinas", "Salas de Aula" e "Turmas"): responde 403 com o caminho de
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
	'434.02': ['Inserir', 'cadastrar turmas'],
	'434.03': ['Alterar', 'alterar turmas'],
	'434.04': ['Excluir', 'excluir turmas'],
	'434.06': ['Recalcular pré-pauta', 'recalcular a pré-pauta da turma ou justificar aulas'],
	'434.07': ['Adicionar aluno nesta turma', 'incluir ou remover alunos da turma'],
	'434.08': ['Criar turma a partir desta', 'criar uma turma a partir de outra'],
	'434.09': ['Trocar professor/sala', 'trocar o professor ou a sala da turma'],
	'434.10': ['Adicionar pré-pauta', 'incluir pré-pauta manual na turma'],
};
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Pedagógico';

function mensagem(codigo) {
	const [item] = codigo.split('.');
	const [funcao, acao] = FUNCOES[codigo] || ['', 'fazer esta operação'];
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${(ITENS[item] || ['Cursos', item]).join(' &gt; ')} &gt; Marcar ${funcao || 'a função'} (${codigo})</small>`;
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
