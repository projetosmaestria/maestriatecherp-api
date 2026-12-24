const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const regras = require('../../services/geral/regra_iss');
const filtrosRegra = require('./regra_iss_filtros');

/*
 * Tributações > Regras de ISS: só a parte HTTP (permissão, leitura da requisição, resposta e auditoria).
 * As regras ficam em services/geral/regra_iss.js.
 */

// Parâmetros > Colaboradores > Configurar Permissões > Aba Venda e Faturamento > Legislações > Municipais > 1020 - Regras de tributação do ISS
const PERMISSAO = {
	consultar: { codigo: '1020.01', funcao: 'Consultar (1020.01)', acao: 'consultar' },
	novo: { codigo: '1020.02', funcao: 'Novo (1020.02)', acao: 'cadastrar' },
	alterar: { codigo: '1020.03', funcao: 'Alterar (1020.03)', acao: 'alterar' },
	excluir: { codigo: '1020.04', funcao: 'Excluir (1020.04)', acao: 'excluir' },
};
const CAMINHO_PERMISSAO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Legislações &gt; Municipais &gt; 1020 - Regras de tributação do ISS';
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, em_uso: 409, sem_tabela: 409, sem_acesso: 403 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = { tabela: 'regras_issqn', entidade: 'Regra de ISS', rotulos: {
	descricao: 'Descrição', tipo_trans: 'Tipo de transação', uf_emit: 'UF do emitente', regime_emit: 'Regime do emitente', sufr_emit: 'Suframa do emitente',
	ativ_emit: 'Atividade do emitente', uf_dest: 'UF do destinatário', consum_final: 'Consumidor final', contrib: 'Contribuinte',
	sufr_dest: 'Suframa do destinatário', ativ_dest: 'Atividade do destinatário', aplic_serv: 'Aplicação nos serviços', subaplic_serv: 'Tipo de aplicação',
	itens: 'Itens da aplicação', aplicacao_cidade: 'Aplicação nas cidades', cidades: 'Cidades', aliq_issqn: 'Alíquota do ISS',
	reter_issqn: 'Reter ISS', resp_retencao_iss: 'Responsável pelo recolhimento', item_lista_servico: 'Item da lista de serviços',
	tributacao_municipio: 'Tributação do município', situacao_iss_londrina: 'Situação do ISS (Londrina)',
} };
/** Campos que vão para o log: listas viram texto para a comparação antes/depois ficar legível. */
const paraLog = ({ codigo, data_regra, item_lista_codigo, item_lista_descricao, tributacao_municipio_id, itens, cidades, ...campos }) => ({
	...campos,
	item_lista_servico: campos.item_lista_servico ? `${item_lista_codigo || campos.item_lista_servico} - ${item_lista_descricao || ''}`.trim() : '',
	itens: (itens || []).map((i) => `${i.codigo} - ${i.nome}`).join('; '),
	cidades: (cidades || []).map((c) => `${c.codigo_ibge} - ${c.nome}/${c.uf}${c.codigo_servico_municipio ? ` serv. ${c.codigo_servico_municipio}` : ''}${c.codigo_beneficio_municipio ? ` benef. ${c.codigo_beneficio_municipio}` : ''}`).join('; '),
});

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. */
async function barrarSemPermissao(req, res, permissao) {
	if (await helper.verificarPermissao(permissao.codigo, req.userId)) return null;
	return res.status(403).json({
		message: `Você não tem permissão para ${permissao.acao} regras de ISS.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; Marcar ${permissao.funcao}</small>`,
		permissao: permissao.codigo,
	});
}

function responderErro(res, erro, contexto) {
	if (erro instanceof regras.ErroRegraIss) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Regras de ISS: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** Executa uma consulta simples já com a permissão de consulta e o tratamento de erro. */
const consulta = (contexto, executar) => async (req, res) => {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.consultar)) return;
		res.json(await executar(req));
	} catch (erro) {
		responderErro(res, erro, contexto);
	}
};

/** GET /regra_iss — listagem (texto, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = consulta('carregar as regras de ISS', async (req) => regras.listar(req.query, { permitido: await filtrosRegra.permitido(req), req }));

/** GET /regra_iss/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosRegra.catalogo(req, res);

module.exports.opcoes = consulta('carregar as opções da regra de ISS', () => regras.opcoes());
module.exports.listaServicos = consulta('buscar a lista de serviços', (req) => regras.buscarListaServicos(req.query));
module.exports.tributacoes = consulta('buscar as tributações do município', (req) => regras.tributacoes(req.query.item));
module.exports.municipios = consulta('buscar os municípios', (req) => regras.buscarMunicipios(req.query));
module.exports.servicos = consulta('buscar os serviços', (req) => regras.buscarServicos(req.query));
module.exports.grupos = consulta('buscar os grupos de serviços', (req) => regras.buscarGrupos(req.query));
module.exports.filiais = consulta('buscar as filiais', (req) => regras.filiais(req));

module.exports.read = consulta('carregar a regra de ISS', (req) => regras.ler(Number(helper.verificarDecodificarPk(req.params.id)) || 0, req));

module.exports.create = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.novo)) return;
		const regra = await regras.incluir(req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: regra.codigo, acao: 'I', depois: paraLog(regra), descricao: regra.descricao });
		res.status(201).json(regra);
	} catch (erro) {
		responderErro(res, erro, 'cadastrar a regra de ISS');
	}
};

module.exports.update = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.alterar)) return;
		const { antes, depois } = await regras.alterar(req.params.id, req.body, req);
		await auditoria.registrar(req, { ...LOG, registroId: depois.codigo, acao: 'A', antes: paraLog(antes), depois: paraLog(depois), descricao: depois.descricao });
		res.json(await regras.ler(Number(helper.verificarDecodificarPk(depois.codigo)) || 0, req));
	} catch (erro) {
		responderErro(res, erro, 'alterar a regra de ISS');
	}
};

/** DELETE /regra_iss/:id — um ou vários códigos separados por vírgula, tudo ou nada (409 com as que estão em uso). */
module.exports.delete = async function (req, res) {
	try {
		if (await barrarSemPermissao(req, res, PERMISSAO.excluir)) return;
		const excluidas = await regras.excluir(req.params.id, req);
		for (const regra of excluidas) {
			await auditoria.registrar(req, { ...LOG, registroId: regra.codigo, acao: 'E', antes: paraLog(regra), descricao: regra.descricao });
		}
		res.json({ message: excluidas.length === 1 ? `Regra de ISS ${excluidas[0].descricao} excluída.` : `${excluidas.length} regras de ISS excluídas.` });
	} catch (erro) {
		responderErro(res, erro, 'excluir a(s) regra(s) de ISS');
	}
};

module.exports.PERMISSAO = PERMISSAO;
