const helper = require('../../utils/helper.util');
const painelServico = require('../../services/bi/planejamento/painel');
const configuracao = require('../../services/bi/planejamento/configuracao');

/*
 * BI > Planejamento estratégico (rotas /bi/planejamento). A regra fica em services/bi/planejamento/ (painel.js,
 * configuracao.js e foto.js); aqui só a permissão de cada rota e a resposta.
 *
 * Permissões (script_planejamento_estrategico.sql): 1078 - Planejamento estratégico (01 Consultar) e 1080 - Metas e
 * indicadores (01 Consultar, 02 Alterar indicadores e responsáveis, 03 Alterar metas, 04 Alterar pesos de influência).
 * Empresa não liberada ao usuário (Colaboradores > Liberação de filial) responde 404.
 */

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba CRM e BI &gt; Cadastro &gt; ';
const PERMISSOES = {
	'1078.01': ['consultar o painel do planejamento estratégico', '1078 - Planejamento estratégico', 'Consultar'],
	'1080.01': ['consultar as metas e os indicadores', '1080 - Metas e indicadores', 'Consultar'],
	'1080.02': ['escolher os indicadores e os responsáveis', '1080 - Metas e indicadores', 'Alterar indicadores e responsáveis'],
	'1080.03': ['alterar as metas dos indicadores', '1080 - Metas e indicadores', 'Alterar metas'],
	'1080.04': ['alterar os pesos de influência entre os indicadores', '1080 - Metas e indicadores', 'Alterar pesos de influência'],
};

async function semPermissao(req, res, codigo) {
	if (await helper.verificarPermissao(codigo, req.userId)) return false;
	const [acao, item, funcao] = PERMISSOES[codigo];
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO}${item} &gt; Marcar ${funcao} (${codigo})</small>` });
	return true;
}

/** Erros dos serviços com `status` (404 da empresa, 422 da validação) viram a resposta; o resto é 500. */
function responderErro(res, erro, onde) {
	if (erro && (erro.status === 422 || erro.status === 404)) {
		return res.status(erro.status).json(erro.erros ? { message: erro.message, erros: erro.erros } : { message: erro.message });
	}
	console.error(`Planejamento estratégico (${onde}):`, erro);
	return res.status(500).json({ message: 'Não foi possível concluir a operação do planejamento estratégico.' });
}

/** GET /bi/planejamento/painel */
async function painel(req, res) {
	/*
	#swagger.tags = ['BI - Planejamento estratégico']
	#swagger.summary = 'Painel dos indicadores do planejamento estratégico'
	#swagger.description = 'Indicadores que a empresa acompanha, do modelo do seu tipo de sistema (perfil de negócio), por nível de gestão: valor da competência, meta, atingimento em % (maior é melhor: valor ÷ meta; menor é melhor: meta ÷ valor), situação (NA_META a partir de 100%, ATENCAO a partir de 90%, FORA_DA_META, SEM_META, SEM_DADOS ou PENDENTE quando o indicador ainda não tem cálculo), responsável, pesos de influência (o da empresa ou o padrão do modelo) e o histórico de 12 meses. O mês atual é calculado na hora, do dia 1 até hoje; os meses anteriores vêm da última foto diária do mês, e o mês anterior sem foto é calculado uma vez e gravado. Empresa sem tipo de sistema, ou com um tipo que ainda não tem modelo de indicadores, responde 200 com perfil nulo ou perfil_disponivel falso e sem indicadores. Respostas: 403 sem a permissão, 404 empresa não encontrada ou não liberada para o usuário, 422 empresa ou competência inválida. Exige a permissão 1078.01.'
	#swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, description: 'Código da empresa' }
	#swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Mês no formato AAAA-MM (padrão: o mês atual)' }
	*/
	try {
		if (await semPermissao(req, res, '1078.01')) return undefined;
		return res.json(await painelServico.painel(req, { filial: req.query.filial, competencia: req.query.competencia }));
	} catch (erro) {
		return responderErro(res, erro, 'painel');
	}
}

/** GET /bi/planejamento/configuracao */
async function lerConfiguracao(req, res) {
	/*
	#swagger.tags = ['BI - Planejamento estratégico']
	#swagger.summary = 'Metas e indicadores: configuração da empresa'
	#swagger.description = 'Todos os indicadores do modelo do tipo de sistema da empresa, inclusive os que ela não acompanha: ativo (S ou N), responsável, metas de cada mês do ano e os pesos de influência (o atual e o padrão do modelo). Empresa sem tipo de sistema, ou com um tipo ainda sem modelo, responde 200 sem indicadores. Respostas: 403 sem a permissão, 404 empresa não encontrada ou não liberada para o usuário, 422 empresa ou ano inválido. Exige a permissão 1080.01.'
	#swagger.parameters['filial'] = { in: 'query', type: 'integer', required: true, description: 'Código da empresa' }
	#swagger.parameters['ano'] = { in: 'query', type: 'integer', description: 'Ano das metas (padrão: o ano atual)' }
	*/
	try {
		if (await semPermissao(req, res, '1080.01')) return undefined;
		return res.json(await configuracao.ler(req, { filial: req.query.filial, ano: req.query.ano }));
	} catch (erro) {
		return responderErro(res, erro, 'configuração');
	}
}

/** PUT /bi/planejamento/configuracao/indicadores */
async function gravarIndicadores(req, res) {
	/*
	#swagger.tags = ['BI - Planejamento estratégico']
	#swagger.summary = 'Metas e indicadores: indicadores acompanhados e responsáveis'
	#swagger.description = 'Grava quais indicadores a empresa acompanha e quem responde por cada um. Só os indicadores enviados mudam; campo omitido fica como está e responsavel_id nulo tira o responsável. Tudo é conferido antes de gravar: indicador fora do modelo do tipo de sistema da empresa, valor de ativo diferente de S ou N e responsável que não existe ou está inativo no cadastro de colaboradores respondem 422 com a lista completa em erros, e nada é gravado. Grava numa transação, registra o log de alterações por indicador e devolve a configuração atualizada (a mesma resposta da consulta; ano opcional no corpo). Respostas: 403 sem a permissão, 404 empresa não encontrada ou não liberada para o usuário, 422. Exige a permissão 1080.02.'
	#swagger.parameters['body'] = { in: 'body', schema: { filial: 1, indicadores: [{ chave: 'receita_liquida', ativo: 'S', responsavel_id: 2 }] } }
	*/
	try {
		if (await semPermissao(req, res, '1080.02')) return undefined;
		return res.json(await configuracao.gravarIndicadores(req, req.body));
	} catch (erro) {
		return responderErro(res, erro, 'indicadores');
	}
}

/** PUT /bi/planejamento/configuracao/metas */
async function gravarMetas(req, res) {
	/*
	#swagger.tags = ['BI - Planejamento estratégico']
	#swagger.summary = 'Metas e indicadores: metas por mês'
	#swagger.description = 'Grava a meta de cada indicador por mês (competencia no formato AAAA-MM); valor nulo apaga a meta. Tudo é conferido antes de gravar: indicador fora do modelo do tipo de sistema da empresa, competência inválida, meta repetida na lista e valor que não é número respondem 422 com a lista completa em erros, e nada é gravado. Grava numa transação, registra o log de alterações por indicador e devolve a configuração atualizada do ano da primeira meta enviada (ou do ano informado no corpo). Respostas: 403 sem a permissão, 404 empresa não encontrada ou não liberada para o usuário, 422. Exige a permissão 1080.03.'
	#swagger.parameters['body'] = { in: 'body', schema: { filial: 1, metas: [{ chave: 'receita_liquida', competencia: '2026-12', valor: 250000 }] } }
	*/
	try {
		if (await semPermissao(req, res, '1080.03')) return undefined;
		return res.json(await configuracao.gravarMetas(req, req.body));
	} catch (erro) {
		return responderErro(res, erro, 'metas');
	}
}

/** PUT /bi/planejamento/configuracao/pesos */
async function gravarPesos(req, res) {
	/*
	#swagger.tags = ['BI - Planejamento estratégico']
	#swagger.summary = 'Metas e indicadores: pesos de influência'
	#swagger.description = 'Grava o peso (de 0 a 100) com que um indicador influencia outro, só para as ligações que existem no modelo do tipo de sistema da empresa; peso nulo, ou igual ao do modelo, volta ao padrão. Tudo é conferido antes de gravar: indicador fora do modelo, ligação que não existe, ligação repetida na lista e peso fora de 0 a 100 respondem 422 com a lista completa em erros, e nada é gravado. Grava numa transação, registra o log de alterações por indicador de origem e devolve a configuração atualizada (ano opcional no corpo). Respostas: 403 sem a permissão, 404 empresa não encontrada ou não liberada para o usuário, 422. Exige a permissão 1080.04.'
	#swagger.parameters['body'] = { in: 'body', schema: { filial: 1, pesos: [{ origem: 'entrada_pedidos', destino: 'receita_liquida', peso: 60 }] } }
	*/
	try {
		if (await semPermissao(req, res, '1080.04')) return undefined;
		return res.json(await configuracao.gravarPesos(req, req.body));
	} catch (erro) {
		return responderErro(res, erro, 'pesos');
	}
}

module.exports = { painel, lerConfiguracao, gravarIndicadores, gravarMetas, gravarPesos };
