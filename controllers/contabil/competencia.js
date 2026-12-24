const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const competencias = require('../../services/contabil/competencia');
const encerramento = require('../../services/contabil/encerramento');
const filtrosCompetencia = require('./competencia_filtros');

/*
 * Contábil > Competências: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria). As regras ficam
 * em services/contabil/competencia.js e services/contabil/encerramento.js. Permissões como no desktop: a 163.01 (Competências > Consultar) abre a tela e
 * libera incluir, alterar e excluir (o desktop não confere outra função no cadastro); o encerramento, a prévia
 * dele e o estorno usam a 176.01 (Apuração de Resultados), a mesma da apuração do desktop. A consulta (GET) não é barrada: a lista também serve de busca.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Contábil';
const PERMISSAO = {
	gravar: { codigo: '163.01', caminho: `${CAMINHO} &gt; 163 - Competências &gt; Marcar Consultar (163.01)`, acao: 'cadastrar, alterar ou excluir competências' },
	encerrar: { codigo: '176.01', caminho: `${CAMINHO} &gt; 176 - Apuração de Resultados &gt; Marcar Acessar (176.01)`, acao: 'encerrar competências' },
	estornar: { codigo: '176.01', caminho: `${CAMINHO} &gt; 176 - Apuração de Resultados &gt; Marcar Acessar (176.01)`, acao: 'estornar o encerramento de competências' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, encerrada: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'contabil_competencia',
	entidade: 'Competência contábil',
	rotulos: { competencia: 'Competência (mês/ano)', filial: 'Empresa', situacao: 'Situação', data_encerramento: 'Data do encerramento' },
};
const paraLog = (r) => ({ competencia: r.competencia, filial: r.filial, situacao: r.situacao_nome, data_encerramento: r.data_encerramento });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof competencias.ErroCompetencia) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Competências: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /competencia — listagem (texto, filial, situacao, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await competencias.listar(req, req.query, { permitido: await filtrosCompetencia.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar as competências');
	}
};

/** GET /competencia/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosCompetencia.catalogo(req, res);

/** GET /competencia/empresas — empresas liberadas ao usuário (filtro da listagem e cadastro). */
module.exports.empresas = async function (req, res) {
	try {
		res.json({ data: await filtrosCompetencia.empresas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as empresas');
	}
};

module.exports.read = async function (req, res) {
	try {
		res.json(await competencias.ler(req, Number(helper.verificarDecodificarPk(req.params.id)) || 0));
	} catch (erro) {
		responderErro(res, erro, 'carregar a competência');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.gravar)) return;
		const competencia = await competencias.incluir(req, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: competencia.codigo, acao: 'I', depois: paraLog(competencia), descricao: competencias.descrever(competencia) });
		res.status(201).json(competencia);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a competência');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.gravar)) return;
		const { antes, depois } = await competencias.alterar(req, req.params.id, req.body);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: competencias.descrever(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a competência');
	}
};

/** DELETE /competencia/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que têm movimento). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.gravar)) return;
		const excluidas = await competencias.excluir(req, req.params.id);
		for (const competencia of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: competencia.codigo, acao: 'E', antes: paraLog(competencia), descricao: competencias.descrever(competencia) });
		}
		res.json({ message: excluidas.length === 1 ? `Competência ${excluidas[0].competencia} excluída.` : `${excluidas.length} competências excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) competência(s)');
	}
};

/** POST /competencia/:id/estornar — estorna o encerramento (reabre a competência e exclui os lotes de encerramento). */
module.exports.estornar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.estornar)) return;
		const { antes, depois, lotes, lancamentos, meses } = await competencias.estornar(req, req.params.id);
		const detalhe = lotes.length
			? `${lotes.length} lote(s) de encerramento excluído(s) (${lotes.join(', ')}), com ${lancamentos.toLocaleString('pt-BR')} lançamento(s)`
			: 'nenhum lote de encerramento encontrado no período';
		await auditoria.registrar(req, {
			...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `${competencias.descrever(depois)} - estorno do encerramento${meses.length > 1 ? ` do ano (${meses[0]} a ${meses[meses.length - 1]})` : ''}: ${detalhe}`,
		});
		const alvo = meses.length > 1 ? `das competências ${meses[0]} a ${meses[meses.length - 1]}` : `da competência ${depois.competencia}`;
		res.json({ message: `Encerramento ${alvo} estornado: ${detalhe}.`, competencia: depois, lotes, lancamentos, meses });
	} catch (erro) {
		responderErro(res, erro, 'estornar o encerramento');
	}
};

/** GET /competencia/:id/encerramento — prévia do encerramento (nada é gravado). */
module.exports.previaEncerramento = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.encerrar)) return;
		res.json(await encerramento.previa(req, req.params.id));
	} catch (erro) {
		responderErro(res, erro, 'preparar o encerramento');
	}
};

/** POST /competencia/:id/encerrar { conferencia } — apura o resultado e encerra o mês (ou o ano), tudo ou nada. */
module.exports.encerrar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.encerrar)) return;
		const { antes, depois, lote, meses, resultado, proxima, periodo_texto: periodo } = await encerramento.encerrar(req, req.params.id, req.body);
		const valor = Math.abs(resultado).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
		const detalhe = `${resultado > 0 ? `lucro de ${valor}` : resultado < 0 ? `prejuízo de ${valor}` : 'sem resultado'}, ${lote ? `lote ${lote}` : 'sem lote de encerramento'}`;
		await auditoria.registrar(req, {
			...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois),
			descricao: `${competencias.descrever(depois)} - encerramento${meses.length > 1 ? ` do ano (${meses[0]} a ${meses[meses.length - 1]})` : ''}: ${detalhe}`,
		});
		res.json({ message: `Encerramento concluído (${periodo}): ${detalhe}. Próxima competência: ${proxima}.`, competencia: depois, lote, meses, resultado, proxima });
	} catch (erro) {
		responderErro(res, erro, 'encerrar a competência');
	}
};
