const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const feriados = require('../../services/financeiro/feriado');
const filtrosFeriado = require('./feriado_filtros');

/*
 * Financeiro > Cadastros > Feriados: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/financeiro/feriado.js. A consulta (GET) não é barrada (o desktop não tem permissão
 * para os feriados); só as empresas liberadas ao usuário aparecem.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Financeiro > Cadastros > 1026 - Feriados
const PERMISSAO = {
	novo: { codigo: '1026.02', funcao: 'Novo (1026.02)', acao: 'cadastrar' },
	alterar: { codigo: '1026.03', funcao: 'Alterar (1026.03)', acao: 'alterar' },
	excluir: { codigo: '1026.04', funcao: 'Excluir (1026.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1026 - Feriados';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, sem_tabela: 409, so_desktop: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela; os S/N viram Sim/Não
const LOG = { tabela: 'feriado', entidade: 'Feriado', rotulos: {
	empresa: 'Empresa', descricao: 'Descrição', data_inicial: 'Período inicial', data_final: 'Período final',
	administrativo: 'Feriado administrativo', pedagogico: 'Feriado pedagógico (sem aula)', ativo: 'Ativo',
} };
const simNao = (v) => (v === 'S' ? 'Sim' : 'Não');
const paraLog = (f) => ({
	empresa: `${f.filial} - ${f.empresa}`, descricao: f.descricao, data_inicial: f.data_inicial, data_final: f.data_final,
	administrativo: simNao(f.administrativo), pedagogico: simNao(f.pedagogico), ativo: simNao(f.ativo),
});

/** Histórico das turmas cuja pré-pauta foi recalculada por causa do feriado. */
async function registrarRecalculo(req, recalculo) {
	for (const t of (recalculo && recalculo.turmas) || []) {
		await auditoria.registrar(req, {
			tabela: 'turma', entidade: 'Turma', registroId: t.codigo, acao: 'A', descricao: `${t.descricao}: pré-pauta recalculada (feriado)`,
			antes: { data_termino: t.termino_antes || '' }, depois: { data_termino: t.termino || '' }, rotulos: { data_termino: 'Data de término' },
		});
	}
}

async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} feriados.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof feriados.ErroFeriado) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Feriados: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /feriado — listagem (texto, filial, data_inicial, data_final, situacao, tipo, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await feriados.listar(req.query, { permitido: await filtrosFeriado.permitido(req), req }));
	} catch (erro) {
		responderErro(res, erro, 'carregar os feriados');
	}
};

/** GET /feriado/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosFeriado.catalogo(req, res);

/** GET /feriado/empresas — empresas (filiais) liberadas ao usuário. */
module.exports.empresas = async function (req, res) {
	try {
		res.json({ data: await feriados.empresas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as empresas');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await feriados.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0, req));
	} catch (erro) {
		responderErro(res, erro, 'carregar o feriado');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const feriado = await feriados.incluir(req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: feriado.codigo, acao: 'I', depois: paraLog(feriado), descricao: feriado.descricao });
		await registrarRecalculo(req, feriado.recalculo);
		res.status(201).json(feriado);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar o feriado');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois, recalculo } = await feriados.alterar(req.params.id, req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		await registrarRecalculo(req, recalculo);
		res.json({ ...depois, recalculo });
	} catch (erro) {
		responderErro(res, erro, 'alterar o feriado');
	}
};

/** DELETE /feriado/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com os do Pedagógico). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidos = await feriados.excluir(req.params.id, req);
		for (const feriado of excluidos) {
			await auditoria.registrar(req, { ...LOG, registroId: feriado.codigo, acao: 'E', antes: paraLog(feriado), descricao: feriado.descricao });
		}
		await registrarRecalculo(req, excluidos.recalculo);
		res.json({ message: excluidos.length === 1 ? `Feriado ${excluidos[0].descricao} excluído.` : `${excluidos.length} feriados excluídos.`, recalculo: excluidos.recalculo });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) feriado(s)');
	}
};
