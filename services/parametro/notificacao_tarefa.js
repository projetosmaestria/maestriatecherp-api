const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const textos = require('./textos_empresa');
const regras = require('./textos_empresa/regras');

/*
 * Configuração de notificação de tarefas (SAX desktop: u_consultaConfiguracaoNotificacaoTarefa.pas e
 * u_cadastroConfiguracaoNotificacaoTarefa.pas): modelos do e-mail que o desktop envia aos envolvidos de um lote de tarefas
 * do CRM (uLoteTarefaUtils.pas). Mesma tabela do desktop: principal.configuracao_notificacao_tarefa.
 */

const { ErroTexto } = textos;
const LIMITE_DESCRICAO = 100;
const LIMITE_LISTA = 500;
const SEM_TABELA = 'As notificações de tarefas ainda não existem nesta base: atualize o banco pelo MaestriaTech desktop ou peça ao suporte.';
const semTabela = (erro) => (erro && (erro.original || erro).errno) === 1146;

async function executar(sql, { tipo = QueryTypes.SELECT, replacements = {}, transaction } = {}) {
	try {
		return await principal.query(sql, { replacements, type: tipo, transaction });
	} catch (erro) {
		if (semTabela(erro)) throw new ErroTexto(409, SEM_TABELA);
		throw erro;
	}
}

const paraTela = (l) => ({ id: Number(l.id), descricao: String(l.descricao || '').trim(), forma: String(l.forma || '').trim().toUpperCase() === 'M' ? 'M' : 'H' });

/** Modelos em ordem de descrição (texto: parte da descrição ou o código). */
async function listar({ texto = '' } = {}) {
	const busca = String(texto).trim();
	const filtro = busca ? 'WHERE DESCRICAO LIKE :parte OR ID = :codigo' : '';
	const linhas = await executar(`SELECT ID id, DESCRICAO descricao, FORMATO forma FROM configuracao_notificacao_tarefa ${filtro} ORDER BY DESCRICAO, ID LIMIT ${LIMITE_LISTA}`,
		{ replacements: { parte: `%${busca.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, codigo: /^\d{1,9}$/.test(busca) ? Number(busca) : 0 } });
	return linhas.map(paraTela);
}

async function ler(id, { transaction, travar = false } = {}) {
	const [linha] = await executar(`SELECT ID id, DESCRICAO descricao, FORMATO forma, CONFIGURACAO texto FROM configuracao_notificacao_tarefa WHERE ID = :id${travar ? ' FOR UPDATE' : ''}`,
		{ replacements: { id: Number(id) || 0 }, transaction });
	if (!linha) throw new ErroTexto(404, 'Modelo de notificação não encontrado.');
	return { ...paraTela(linha), texto: regras.doBanco(linha.texto) };
}

function validar(corpo = {}) {
	const dados = { descricao: String(corpo.descricao ?? '').trim().replace(/\s+/g, ' '), forma: String(corpo.forma ?? '').toUpperCase(), texto: String(corpo.texto ?? '') };
	const erros = [];
	if (!dados.descricao) erros.push('Informe a descrição.');
	if (dados.descricao.length > LIMITE_DESCRICAO) erros.push(`A descrição tem até ${LIMITE_DESCRICAO} caracteres.`);
	if (regras.naoSuportados(dados.descricao).length) erros.push('A descrição tem caracteres que o MaestriaTech não grava (emojis, por exemplo).');
	if (!dados.texto.trim()) erros.push('Escreva o texto da notificação.');
	erros.push(...regras.problemas(dados));
	if (erros.length) throw new ErroTexto(422, erros);
	return dados;
}

/** Inclui (id nulo) ou altera. Devolve { antes, depois }. */
async function salvar(id, corpo) {
	const dados = validar(corpo);
	const replacements = { ...dados, texto: regras.paraBanco(dados.texto) };
	return principal.transaction(async (transaction) => {
		if (!id) {
			const [novo] = await executar('INSERT INTO configuracao_notificacao_tarefa (DESCRICAO, FORMATO, CONFIGURACAO) VALUES (:descricao, :forma, :texto)',
				{ tipo: QueryTypes.INSERT, replacements, transaction });
			return { antes: null, depois: await ler(novo, { transaction }) };
		}
		const antes = await ler(id, { transaction, travar: true });
		await executar('UPDATE configuracao_notificacao_tarefa SET DESCRICAO = :descricao, FORMATO = :forma, CONFIGURACAO = :texto WHERE ID = :id',
			{ tipo: QueryTypes.UPDATE, replacements: { ...replacements, id: antes.id }, transaction });
		return { antes, depois: await ler(antes.id, { transaction }) };
	});
}

/** Exclui e devolve o modelo excluído. */
async function excluir(id) {
	return principal.transaction(async (transaction) => {
		const antes = await ler(id, { transaction, travar: true });
		await executar('DELETE FROM configuracao_notificacao_tarefa WHERE ID = :id', { tipo: QueryTypes.DELETE, replacements: { id: antes.id }, transaction });
		return antes;
	});
}

module.exports = {
	ErroTexto, listar, ler, validar, salvar, excluir,
	previa: (corpo) => textos.previa('notificacao_tarefa', corpo), editor: () => textos.editor('notificacao_tarefa'),
};
