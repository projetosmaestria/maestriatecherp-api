const SerieService = require('../../services/vendas/serie');
const series = require('../../services/vendas/serie_cadastro');
const inutilizacao = require('../../services/vendas/serie_inutilizacao');
const { ErroDocumento } = require('../../services/fiscal/sysnf/erros');
const { ErroParametros } = require('../../services/fiscal/sysnf/parametros');
const filtrosSerie = require('./serie_filtros');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');

/*
 * Séries fiscais.
 *   GET /serie e GET /serie/:id: lista simples usada pelas telas de faturamento, recebimentos, transações e
 *   vendas (formato mantido).
 *   Cadastros > Séries (SAX desktop: VENDAS/SeriesFatur.pas e CadSerie.pas): só a parte HTTP (permissão,
 *   empresas do usuário, resposta e auditoria); as regras ficam em services/vendas/serie_cadastro.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Cadastros > 037 - Séries
const PERMISSAO = {
	novo: { codigo: '037.02', funcao: 'Novo (037.02)', acao: 'cadastrar' },
	alterar: { codigo: '037.03', funcao: 'Alterar (037.03)', acao: 'alterar' },
	excluir: { codigo: '037.04', funcao: 'Excluir (037.04)', acao: 'excluir' },
	inutilizar: { codigo: '037.07', funcao: 'Inutilizar numeração (037.07)', acao: 'inutilizar a numeração de' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 037 - Séries';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, conflito: 409, sem_acesso: 403, sem_estrutura: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'series',
	entidade: 'Série',
	rotulos: {
		filial: 'Empresa', nome: 'Nome', serie: 'Série', mod_sintegra: 'Modelo do documento', modelo: 'Modelo',
		emissao_nfe: 'Transmissão', gerar: 'Gerar', prim_nf: 'Primeiro número', ult_nf: 'Último número',
		repetir: 'Número repetido', num_auto: 'Tipo de numeração', origem: 'Origem', num_ecf: 'N.º da ECF',
		max_vend: 'Máximo de vendedores', max_prod: 'Máximo de produtos', max_serv: 'Máximo de serviços', max_parc: 'Máximo de parcelas',
		serie_impr: 'Série da impressora', modelo_impr: 'Modelo da impressora',
		dados_adicionais1: 'Dados adicionais (1)', dados_adicionais2: 'Dados adicionais (2)', dados_adicionais3: 'Dados adicionais (3)',
		dados_adicionais4: 'Dados adicionais (4)', dados_adicionais5: 'Dados adicionais (5)',
		dados_adicionais_servico: 'Dados do referenciamento', imprimir_nota_manual: 'Imprimir no faturamento manual',
		imprimir_convenio: 'Imprimir Convênio 93/2015', item_lista_obrigatorio: 'Item da lista de tributação obrigatório',
		cfops_convenio: 'CFOPs do Convênio 93/2015', tipo_impr: 'Tipo de impressão',
	},
};
const SEM_LOG = ['empresa', 'modelo_nome', 'impressora', 'usada_em_faturamento', 'form_danfe'];
const paraLog = (s) => {
	const copia = { ...s, cfops_convenio: (s.cfops_convenio || []).join(', ') };
	SEM_LOG.forEach((c) => delete copia[c]);
	return copia;
};
const rotuloLog = (s) => `${s.nome} - série ${s.serie}`;

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} séries.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof series.ErroSerie) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	if (erro instanceof ErroDocumento || erro instanceof ErroParametros) {
		const { status, codigo, cStat, protocolo } = erro;
		return res.status(status).json({ message: erro.message, codigo, cStat, protocolo });
	}
	console.error(`Séries: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

const opcoesDoUsuario = (req) => ({ filialLiberada: (filial) => filiais.liberada(req, filial) });

/** Empresas que o usuário pode ver, para o filtro da tela. */
async function empresasDoUsuario(req) {
	const linhas = await principal.query(`SELECT FILIAL valor, CONCAT(LPAD(FILIAL, 3, '0'), ' - ', COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL), '')) texto
		FROM empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`, { type: QueryTypes.SELECT });
	return linhas.map((l) => ({ valor: String(l.valor), texto: l.texto }));
}

/* ---------- Lista simples (formato mantido para as telas que já a usam) ---------- */

module.exports.index = async function (req, res) {
	try {
		const params = req.query;
		params.token_api = req.token_api;
		const lista = await SerieService.list(params);
		for (let i = 0; i < lista.length; i++) {
			lista[i].codigo = helper.verificarCodificarPk(lista[i].codigo);
		}
		res.json({ total: lista.length, data: lista });
	} catch (erro) {
		console.log(erro);
		res.status(500).send(erro);
	}
};

module.exports.read = async function (req, res) {
	try {
		const serie = await SerieService.details({ codigo: helper.verificarDecodificarPk(req.params.id) });
		if (serie != null) serie.codigo = helper.verificarCodificarPk(serie.codigo);
		res.json(serie);
	} catch (erro) {
		console.log(erro);
		res.status(500).send({ erro });
	}
};

/* ---------- Cadastros > Séries ---------- */

/** GET /serie/cadastro — listagem da tela (filial, texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.cadastro = async function (req, res) {
	try {
		res.json(await series.listar(req.query, {
			permitido: await filtrosSerie.permitido(req),
			condicaoFiliais: await filiais.condicao(req, 's.FILIAL'),
		}));
	} catch (erro) {
		responderErro(res, erro, 'carregar as séries');
	}
};

/** GET /serie/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = async function (req, res) {
	try {
		await filtrosSerie.catalogo(req, res, await empresasDoUsuario(req));
	} catch (erro) {
		responderErro(res, erro, 'carregar os filtros');
	}
};

/** GET /serie/opcoes — empresas do usuário, modelos aceitos pelo banco e listas fixas do formulário. */
module.exports.opcoes = async function (req, res) {
	try {
		res.json({ empresas: await empresasDoUsuario(req), ...(await series.opcoesDaTela()) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções');
	}
};

/** GET /serie/:id/completo — série com todos os campos do cadastro e os CFOPs do Convênio 93/2015. */
module.exports.completo = async function (req, res) {
	try {
		res.json(await series.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0, opcoesDoUsuario(req).filialLiberada));
	} catch (erro) {
		responderErro(res, erro, 'carregar a série');
	}
};

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const serie = await series.incluir(req.body, opcoesDoUsuario(req));
		await auditoria.registrar(req, { ...LOG, registroId: serie.codigo, acao: 'I', depois: paraLog(serie), descricao: rotuloLog(serie) });
		res.status(201).json(serie);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a série');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await series.alterar(req.params.id, req.body, opcoesDoUsuario(req));
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: rotuloLog(depois) });
		res.json(depois);
	} catch (erro) {
		responderErro(res, erro, 'alterar a série');
	}
};

/** DELETE /serie/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await series.excluir(req.params.id, opcoesDoUsuario(req));
		for (const serie of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: serie.codigo, acao: 'E', antes: paraLog(serie), descricao: rotuloLog(serie) });
		}
		res.json({ message: excluidas.length === 1 ? `Série ${excluidas[0].nome} excluída.` : `${excluidas.length} séries excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) série(s)');
	}
};

/* ---------- Inutilizar numeração ---------- */

const LOG_INUTILIZACAO = {
	tabela: 'series',
	entidade: 'Série',
	rotulos: {
		numeracao_inutilizada: 'Numeração inutilizada', ambiente: 'Ambiente', protocolo: 'Protocolo', justificativa: 'Justificativa',
	},
};

/** GET /serie/:id/numeracao — números sem nota e faixas inutilizadas da série. */
module.exports.numeracao = async function (req, res) {
	try {
		res.json(await inutilizacao.numeracao(req.params.id, opcoesDoUsuario(req)));
	} catch (erro) {
		responderErro(res, erro, 'carregar a numeração da série');
	}
};

/** POST /serie/:id/inutilizar — inutiliza a faixa na SEFAZ pelo SysNF. Não pode ser desfeito. */
module.exports.inutilizar = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.inutilizar)) return;
		const { serie, registro, message } = await inutilizacao.inutilizar(req.params.id, req.body, opcoesDoUsuario(req));
		await auditoria.registrar(req, {
			...LOG_INUTILIZACAO, registroId: serie.codigo, acao: 'A', antes: {},
			depois: {
				numeracao_inutilizada: registro.inicio === registro.fim ? String(registro.inicio) : `${registro.inicio} a ${registro.fim}`,
				ambiente: registro.ambiente === 1 ? 'Produção' : 'Homologação', protocolo: registro.protocolo, justificativa: registro.justificativa,
			},
			descricao: `${rotuloLog(serie)}: inutilização de numeração`,
		});
		res.status(201).json({ message, codigo: registro.codigo, protocolo: registro.protocolo, tem_xml: !!registro.xml });
	} catch (erro) {
		responderErro(res, erro, 'inutilizar a numeração');
	}
};

/** GET /serie/inutilizacao/:codigo/xml — XML da inutilização, em { nome, xml }. */
module.exports.xmlInutilizacao = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.inutilizar)) return;
		res.json(await inutilizacao.xml(req.params.codigo, opcoesDoUsuario(req)));
	} catch (erro) {
		responderErro(res, erro, 'baixar o XML da inutilização');
	}
};
