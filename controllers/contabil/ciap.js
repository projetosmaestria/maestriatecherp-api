const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const ciap = require('../../services/contabil/ciap');
const filtrosCiap = require('./ciap_filtros');
const { empresas } = require('./competencia_filtros');

/*
 * Contábil e Escrita > SPED > CIAP: só a parte HTTP (permissão, resposta e auditoria). As regras ficam em
 * services/contabil/ciap.js. Permissões do desktop (CONTABIL/u_consultaCiap.pas): 398 para os bens (.01 Consultar,
 * .02 Nova, .03 Alterar, .04 Excluir, .05 Relatórios) e 399 para as parcelas (.01 Consultar, .02 Nova, .03 Alterar,
 * .04 Excluir, .05 Gerar parcelas de um produto, .06 Gerar parcelas de todos os produtos).
 * Empresas: só as liberadas ao usuário; bem de empresa não liberada responde 404.
 */

const GRUPO = 'Módulo Parâmetros e Configurações &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Contábil e Escrita &gt; Escrita Fiscal &gt; Sped Fiscal/Pis e Cofins';
const permissao = (codigo, funcao, acao) => ({ codigo, acao, caminho: `${GRUPO} &gt; ${codigo.startsWith('398') ? '398 - CIAP' : '399 - CIAP movimentacao'} &gt; Marcar ${funcao} (${codigo})` });
const PERMISSAO = {
	consultar: permissao('398.01', 'Consultar', 'consultar o CIAP'),
	incluir: permissao('398.02', 'Nova', 'incluir bens no CIAP'),
	alterar: permissao('398.03', 'Alterar', 'alterar bens do CIAP'),
	excluir: permissao('398.04', 'Excluir', 'excluir bens do CIAP'),
	parcelas: permissao('399.01', 'Consultar', 'consultar as parcelas do CIAP'),
	parcelaNova: permissao('399.02', 'Nova', 'incluir movimentos do CIAP'),
	parcelaAlterar: permissao('399.03', 'Alterar', 'alterar as parcelas do CIAP'),
	parcelaExcluir: permissao('399.04', 'Excluir', 'excluir movimentos do CIAP'),
	gerarUm: permissao('399.05', 'Gerar parcelas de um produto', 'gerar as parcelas do CIAP'),
	gerarTodos: permissao('399.06', 'Gerar parcelas de TODOS os produtos', 'gerar as parcelas de vários bens do CIAP'),
	sped: { codigo: '383.01', acao: '', caminho: '' },
};
const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404, repetido: 409, em_uso: 409 };

// Auditoria (xlog.log_alteracao): nomes dos campos como aparecem na tela
const LOG = {
	tabela: 'prod_ciap',
	entidade: 'Bem do CIAP',
	rotulos: {
		empresa: 'Empresa', produto: 'Produto', numero_nf: 'Número da nota', chave: 'Chave de acesso', serie: 'Série', fornecedor: 'Fornecedor', data_emissao: 'Data de emissão', data_entrada: 'Data de entrada', item: 'Item da nota',
		quantidade: 'Quantidade', unidade: 'Unidade', valor_icms: 'ICMS da nota', valor_difal: 'Diferencial de alíquota', total_parcelas: 'Número de parcelas', creditar: 'Creditar o ICMS', plano: 'Plano financeiro', centro: 'Centro de custo',
		parcelas: 'Parcelas', parcela: 'Parcela', baixa: 'Baixa', valor_parcela: 'Parcela do ICMS', difal_parcela: 'Parcela do DIFAL', tipo: 'Tipo de movimento',
	},
};
const comNome = (codigo, nome) => (codigo ? `${codigo} - ${nome}` : '');
const paraLog = (b) => ({
	empresa: b.empresa, produto: comNome(b.produto, b.produto_nome), numero_nf: b.numero_nf, chave: b.chave, serie: b.serie_nome, fornecedor: comNome(b.fornecedor, b.fornecedor_nome), data_emissao: b.data_emissao, data_entrada: b.data_entrada,
	item: b.item, quantidade: b.quantidade, unidade: b.unidade, valor_icms: b.valor_icms, valor_difal: b.valor_difal, total_parcelas: b.total_parcelas, creditar: b.creditar, plano: comNome(b.plano, b.plano_nome), centro: comNome(b.centro, b.centro_nome),
});
const registrar = (req, bem, dados) => auditoria.registrar(req, { ...LOG, registroId: bem.numero, descricao: ciap.nomeBem(bem), ...dados });

/** 403 com o caminho da permissão; null quando o usuário pode fazer a ação. Várias permissões: basta uma. */
async function barrar(req, res, ...permissoes) {
	for (const p of permissoes) if (await helper.verificarPermissao(p.codigo, req.userId)) return null;
	const p = permissoes[0];
	return res.status(403).json({
		message: `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${p.caminho}</small>`,
		permissao: p.codigo,
	});
}

/** Rota com permissão e tratamento de erro. */
const rota = (contexto, permissoes, executar) => async function (req, res) {
	try {
		const exigidas = typeof permissoes === 'function' ? permissoes(req) : permissoes;
		if (await barrar(req, res, ...exigidas)) return;
		await executar(req, res);
	} catch (erro) {
		if (erro instanceof ciap.ErroCiap) return void res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
		console.error(`CIAP: erro ao ${contexto}:`, erro);
		res.status(500).json({ message: `Erro ao ${contexto}.` });
	}
};
const plural = (q, um, varios) => `${q} ${q === 1 ? um : varios}`;

module.exports.index = rota('carregar o CIAP', [PERMISSAO.consultar], async (req, res) => res.json(await ciap.listar(req, req.query, { permitido: await filtrosCiap.permitido(req) })));
module.exports.filtros = rota('carregar os filtros do CIAP', [PERMISSAO.consultar], (req, res) => filtrosCiap.catalogo(req, res));
// Empresas liberadas, para os filtros e o cadastro
module.exports.opcoes = rota('carregar as opções do CIAP', [PERMISSAO.consultar, PERMISSAO.incluir, PERMISSAO.alterar], async (req, res) => res.json({ empresas: await empresas(req) }));
module.exports.periodo = rota('calcular o CIAP do período', [PERMISSAO.parcelas, PERMISSAO.sped], async (req, res) => res.json(await ciap.periodo(req, req.query)));
module.exports.pendentes = rota('procurar os bens no espelho fiscal', [PERMISSAO.incluir], async (req, res) => res.json(await ciap.pendentes(req, req.query)));
module.exports.nota = rota('carregar os itens da nota', [PERMISSAO.incluir, PERMISSAO.alterar], async (req, res) => res.json(await ciap.itensDaNota(req, req.params.id)));
module.exports.read = rota('carregar o bem do CIAP', [PERMISSAO.consultar], async (req, res) => res.json(await ciap.ler(req, req.params.id)));

module.exports.create = rota('incluir o bem no CIAP', [PERMISSAO.incluir], async (req, res) => {
	const bem = await ciap.incluir(req, req.body);
	await registrar(req, bem, { acao: 'I', depois: paraLog(bem) });
	res.status(201).json(bem);
});

module.exports.update = rota('alterar o bem do CIAP', [PERMISSAO.alterar], async (req, res) => {
	const { antes, depois } = await ciap.alterar(req, req.params.id, req.body);
	await registrar(req, depois, { acao: 'A', antes: paraLog(antes), depois: paraLog(depois) });
	res.json(depois);
});

module.exports.delete = rota('excluir o(s) bem(ns) do CIAP', [PERMISSAO.excluir], async (req, res) => {
	const bens = await ciap.excluir(req, req.params.id);
	for (const b of bens) await registrar(req, b, { acao: 'E', antes: paraLog(b) });
	res.json({ message: bens.length === 1 ? 'Bem excluído do CIAP.' : `${bens.length} bens excluídos do CIAP.` });
});

module.exports.sincronizar = rota('incluir os bens do espelho fiscal', [PERMISSAO.incluir], async (req, res) => {
	const r = await ciap.sincronizar(req, req.body);
	for (const b of r.bens) await auditoria.registrar(req, { ...LOG, registroId: b.id, acao: 'I', descricao: b.descricao, depois: { produto: b.descricao } });
	const { ids, bens, ...resposta } = r;
	res.json({ ...resposta, message: r.incluidos ? `${plural(r.incluidos, 'bem incluído', 'bens incluídos')}, sem crédito. Confira o cadastro e ative o crédito.` : 'Não há bens novos no espelho fiscal do período.' });
});

module.exports.creditar = rota('mudar o crédito dos bens', [PERMISSAO.alterar], async (req, res) => {
	const { codigos, creditar } = req.body || {};
	const r = await ciap.creditar(req, codigos, creditar);
	for (const b of r.alterados) await registrar(req, b, { acao: 'A', antes: { creditar: b.creditar }, depois: { creditar: r.novo } });
	const q = r.alterados.length;
	res.json({ alterados: q, parcelas: r.parcelas, message: q ? `Crédito ${r.novo === 'S' ? 'ativado' : 'desativado'} em ${plural(q, 'bem', 'bens')}.${r.parcelas ? ` ${plural(r.parcelas, 'parcela gerada', 'parcelas geradas')}.` : ''}` : 'Os bens já estavam nessa situação.' });
});

const variosBens = (corpo) => { const c = corpo || {}; return c.todos || (Array.isArray(c.codigos) ? c.codigos : String(c.codigos || '').split(',')).length > 1; };
module.exports.gerar = rota('gerar as parcelas', (req) => [variosBens(req.body) ? PERMISSAO.gerarTodos : PERMISSAO.gerarUm], async (req, res) => {
	const r = await ciap.gerarParcelas(req, req.body);
	for (const b of r.bens) await registrar(req, b, { acao: 'A', antes: { parcelas: b.geradas ? `${b.geradas} geradas` : 'Nenhuma' }, depois: { parcelas: `Geradas de novo (${b.total_parcelas} no total, ${b.usadas} já usadas em SPED)` } });
	res.json({ bens: r.bens.length, parcelas: r.parcelas, message: `${plural(r.parcelas, 'parcela gerada', 'parcelas geradas')} em ${plural(r.bens.length, 'bem', 'bens')}.` });
});

const parcelaLog = (p) => (p ? { parcela: p.numero, valor_parcela: p.valor_icms, difal_parcela: p.valor_difal, tipo: p.tipo_nome } : { });
module.exports.parcelaUpdate = rota('alterar a parcela', [PERMISSAO.parcelaAlterar], async (req, res) => {
	const { bem, antes, depois } = await ciap.alterarParcela(req, req.params.id, req.body);
	await registrar(req, bem, { acao: 'A', antes: parcelaLog(antes), depois: parcelaLog(depois), descricao: `${ciap.nomeBem(bem)}, parcela ${depois.numero}` });
	res.json(depois);
});
module.exports.parcelaDuplicar = rota('copiar a parcela', [PERMISSAO.parcelaNova], async (req, res) => {
	const { bem, antes, depois } = await ciap.duplicarParcela(req, req.params.id);
	await registrar(req, bem, { acao: 'A', antes: parcelaLog(antes), depois: parcelaLog(depois), descricao: `${ciap.nomeBem(bem)}, parcela ${depois.numero}` });
	res.json({ ...depois, message: `Valores copiados para a parcela ${depois.numero}.` });
});
module.exports.parcelaDelete = rota('excluir a parcela', [PERMISSAO.parcelaExcluir], async (req, res) => {
	const { bem, parcela } = await ciap.excluirParcela(req, req.params.id);
	await registrar(req, bem, { acao: 'A', antes: parcelaLog(parcela), depois: { parcela: 'Excluída' }, descricao: `${ciap.nomeBem(bem)}, parcela ${parcela.numero}` });
	res.json({ message: `Parcela ${parcela.numero} excluída.` });
});

const textoBaixa = (b) => `${b.tipo_nome} em ${b.data.split('-').reverse().join('/')}${b.numero_nf ? `, nota ${b.numero_nf}` : ''}`;
module.exports.baixar = rota('baixar o bem', [PERMISSAO.parcelaNova], async (req, res) => {
	const { bem, baixa, depois } = await ciap.baixar(req, req.params.id, req.body);
	await registrar(req, bem, { acao: 'A', antes: { baixa: '' }, depois: { baixa: textoBaixa(baixa) } });
	res.json({ ...depois, message: 'Bem baixado no CIAP.' });
});
module.exports.desfazerBaixa = rota('desfazer a baixa', [PERMISSAO.parcelaExcluir], async (req, res) => {
	const { bem, baixa, depois } = await ciap.desfazerBaixa(req, req.params.id);
	await registrar(req, bem, { acao: 'A', antes: { baixa: textoBaixa(baixa) }, depois: { baixa: 'Desfeita' } });
	res.json({ ...depois, message: 'Baixa desfeita.' });
});

module.exports.indice = rota('gravar o índice do mês', [PERMISSAO.parcelaAlterar], async (req, res) => {
	const r = await ciap.atualizarIndice(req, req.body);
	await auditoria.registrar(req, { ...LOG, registroId: 0, acao: 'A', descricao: `Índice do CIAP de ${String(r.mes).padStart(2, '0')}/${r.ano}, empresa ${r.filial}`, antes: { indice: '' }, depois: { indice: `${r.indice.indice} em ${r.parcelas} parcela(s)` }, rotulos: { indice: 'Índice de participação' } });
	res.json({ ...r, message: r.parcelas ? `Índice gravado em ${plural(r.parcelas, 'parcela', 'parcelas')} do mês.` : 'Nenhuma parcela do mês para atualizar.' });
});

module.exports.PERMISSAO = PERMISSAO;
module.exports.LOG = LOG;
