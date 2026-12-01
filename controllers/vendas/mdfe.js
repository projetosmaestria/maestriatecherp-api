const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const mdfes = require('../../services/vendas/mdfe');
const filtrosMdfe = require('./mdfe_filtros');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Consulta de MDF-e (SAX desktop: _Shared/uConsMDFe.pas): só a parte HTTP (permissões, empresas do usuário,
 * resposta e auditoria). As regras ficam em services/vendas/mdfe.js.
 * Permissões do desktop (033 - Gerenciador de faturamentos): baixar o XML exige a 033.20 e excluir exige a
 * 033.04 e a 033.09, como no desktop.
 */

const CAMINHO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos';
const PERMISSOES = {
	xml: [{ codigo: '033.20', funcao: 'Nota Fiscal Eletrônica (NF-e) (033.20)' }],
	excluir: [{ codigo: '033.04', funcao: 'Excluir (Saída) (033.04)' }, { codigo: '033.09', funcao: 'Excluir (Entrada) (033.09)' }],
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, nao_permitido: 409, sem_xml: 422, sem_acesso: 403, sem_tabela: 409 };

const opcoesDoUsuario = (req) => ({ filialLiberada: (filial) => filiais.liberada(req, filial) });

/** 403 com o caminho das permissões que faltam; null quando o usuário tem todas. */
async function barrarSemPermissao(req, res, lista, acao) {
	const faltando = [];
	for (const p of lista) {
		if (!(await helper.verificarPermissao(p.codigo, req.userId))) faltando.push(p);
	}
	if (!faltando.length) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${faltando.map((p) => p.funcao).join(' e ')}</small>`,
		permissao: faltando.map((p) => p.codigo).join(','),
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof mdfes.ErroMdfe) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`MDF-e: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Empresas que o usuário pode ver, para o filtro da tela. */
async function empresasDoUsuario(req) {
	const linhas = await principal.query(`SELECT FILIAL valor, CONCAT(LPAD(FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL), '')) texto
		FROM empresas WHERE SITUACAO = 'A'${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ valor: String(l.valor), texto: l.texto }));
}

/** GET /mdfe — listagem (filial, data_inicial, data_final, transacao, serie, cancelada, situacoes, texto, avancado, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await mdfes.listar(req.query, {
			permitido: await filtrosMdfe.permitido(req),
			condicaoFiliais: await filiais.condicao(req, 'm.filial'),
		}));
	} catch (erro) {
		responderErro(res, erro, 'carregar os MDF-e');
	}
};

/** GET /mdfe/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosMdfe.catalogo(req, res);

/** GET /mdfe/opcoes — empresas do usuário, séries de MDF-e, transações usadas e situações. */
module.exports.opcoes = async function (req, res) {
	try {
		const lista = await filiais.permitidas(req);
		const condicaoFiliais = (coluna) => (lista === null ? '' : lista.length ? ` AND ${coluna} IN (${lista.join(',')})` : ' AND 1 = 0');
		res.json({ empresas: await empresasDoUsuario(req), ...(await mdfes.opcoesDaTela(condicaoFiliais)) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções');
	}
};

/** GET /mdfe/:id — MDF-e completo com condutores, CIOT, notas, trajeto e seguros. */
module.exports.read = async function (req, res) {
	try {
		res.json(await mdfes.ler(req.params.id, opcoesDoUsuario(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar o MDF-e');
	}
};

/** GET /mdfe/:id/xml?tipo=cancelamento — arquivo XML guardado (exige 033.20). */
module.exports.xml = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.xml, 'baixar o XML do MDF-e')) return;
		const { nome, conteudo } = await mdfes.xml(req.params.id, req.query.tipo, opcoesDoUsuario(req));
		res.setHeader('Content-Type', 'application/xml; charset=utf-8');
		res.setHeader('Content-Disposition', `attachment; filename="${nome}"`);
		res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
		res.send(conteudo);
	} catch (erro) {
		responderErro(res, erro, 'baixar o XML do MDF-e');
	}
};

/** DELETE /mdfe/:id — um ou vários códigos separados por vírgula, tudo ou nada (exige 033.04 e 033.09). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSOES.excluir, 'excluir MDF-e')) return;
		const excluidos = await mdfes.excluir(req.params.id, opcoesDoUsuario(req));
		for (const m of excluidos) {
			await auditoria.registrar(req, {
				tabela: 'cad_mdfe', entidade: 'MDF-e', registroId: m.codigo, acao: 'E', descricao: `${m.serie_nome || m.serie}-${m.numero}`,
				antes: { empresa: m.empresa, numero: m.numero, situacao: m.situacao_nome, placa: m.veiculo.placa, emissao: m.transmissao.data_emissao },
				rotulos: { empresa: 'Empresa', numero: 'Número', situacao: 'Situação', placa: 'Placa', emissao: 'Emissão' },
			});
		}
		res.json({ message: excluidos.length === 1 ? `MDF-e ${excluidos[0].numero} excluído.` : `${excluidos.length} MDF-e excluídos.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir o(s) MDF-e');
	}
};
