const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const publico = require('../../databases/sq_publico');
const filiais = require('../../utils/filiais_usuario');
const helper = require('../../utils/helper.util');
const { ROTAS } = require('../../mcp/rotas');
const { FILIAIS, COLABORADOR, falta, comoLiberar } = require('../../mcp/permissoes');

/*
 * O que o usuário deixa de ver em cada consulta do assistente de IA, para ele nunca tratar um resultado parcial como total.
 * As regras são as das próprias telas (acessoRecebimentos, origemVisivel, filiais...); aqui só viram texto.
 *
 *   restricoes(req, area, q)   [{ dado, motivo, permissao, como_liberar, nada_aparece }] (mcp/permissoes.js). O verificarjwt
 *                              acrescenta à resposta da rota (area em mcp/rotas.js); q = filtros da consulta
 *   meuAcesso(req)             quem está conectado, as empresas liberadas e a situação de cada consulta
 *
 * Supervisor não tem restrição. Os controllers são carregados só no uso: o verificarjwt é carregado antes deles.
 */
const consultar = (sql, replacements, banco = principal) => banco.query(sql, { replacements, type: QueryTypes.SELECT });
const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);
const EMPRESAS_NO_TEXTO = 10;

const empresas = () => consultar(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM empresas
	WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY FILIAL`);
/** Setores de estoque do cadastro do colaborador ([] = sem limite no estoque). */
const setores = async (req) => (await consultar('SELECT COD_SETOR setor FROM setores_vendedor WHERE VENDEDOR = :u', { u: Number(req.userId) || 0 }, publico).catch(() => [])).filter((l) => Number(l.setor) > 0);

/** Empresas liberadas. Pedida uma empresa (já conferida pela tela), nada fica de fora por isso. */
async function daEmpresa(req, q, dado = 'empresas') {
	const lista = await filiais.permitidas(req);
	if (lista === null) return [];
	if (!lista.length) return [{ dado, motivo: 'O usuário não tem nenhuma empresa liberada.', como_liberar: FILIAIS, nada_aparece: true }];
	if (Number(q.filial) > 0) return [];
	const todas = await empresas();
	const vistas = todas.filter((e) => lista.includes(Number(e.codigo)));
	if (vistas.length === todas.length) return [];
	const nomes = vistas.length > EMPRESAS_NO_TEXTO ? `${vistas.length} empresas` : vistas.map((e) => `${e.codigo} - ${e.nome}`).join(', ');
	return [{ dado, motivo: `Só entram as empresas liberadas para o usuário: ${nomes}.`, como_liberar: FILIAIS }];
}

/** Lista de fornecedores do colaborador (parâmetro FORNECEDOR_COLABORADOR). */
async function doFornecedor(req) {
	const r = await require('../../utils/fornecedor_colaborador').regra(req);
	if (!r) return [];
	const nada = r.modo === 'L' && !r.lista.length;
	return [{
		dado: 'fornecedores', motivo: r.modo === 'L' ? (nada ? 'O usuário só vê os fornecedores da lista dele, e ela está vazia.' : 'Só aparecem os fornecedores da lista do usuário.') : 'Os fornecedores bloqueados para o usuário não aparecem.',
		como_liberar: `Peça a um supervisor para ajustar em ${COLABORADOR} > Lista de fornecedores, no MaestriaTech desktop.`, ...(nada ? { nada_aparece: true } : {}),
	}];
}

/** Títulos de faturamento e lançados à mão, com uma permissão para cada. */
function daOrigem(origem, [notas, manuais]) {
	if (origem === 'nenhum') return [falta('origem dos títulos', 'O usuário não pode ver nem os títulos gerados por faturamento nem os lançados manualmente.', [notas, manuais], { nada: true, juncao: ' e ' })];
	if (origem === 'faturamento') return [falta('títulos lançados manualmente', 'Só aparecem os títulos gerados por faturamento.', [manuais])];
	if (origem === 'manuais') return [falta('títulos de faturamento', 'Só aparecem os títulos lançados manualmente.', [notas])];
	return [];
}

async function contasReceber(req, q) {
	const acesso = await require('../../controllers/financeiro/contas_receber').acessoRecebimentos(req);
	if (acesso.todos) return [];
	const r = [...(await daEmpresa(req, q)), ...daOrigem(acesso.origem, ['141.07', '154.01'])];
	if (acesso.restritoAoProprio) r.push(falta('títulos de outros vendedores', 'Só aparecem os títulos em que o usuário é o vendedor.', ['102.14', '102.39'], { juncao: ' e ' }));
	else if (acesso.vendedores) r.push(falta('títulos de outros departamentos', 'Só aparecem os títulos dos vendedores do departamento do usuário.', ['102.39']));
	if (acesso.ocultarBaixados && q.situacao !== 'pendentes') {
		r.push({
			dado: 'títulos recebidos', motivo: 'Os títulos já recebidos não aparecem para o usuário.', permissao: '142.04',
			como_liberar: comoLiberar(['142.04']).replace('a liberação em', 'para desmarcar'), ...(q.situacao === 'recebidos' ? { nada_aparece: true } : {}),
		});
	}
	return r;
}

async function contasPagar(req, q) {
	const origem = await require('../../controllers/financeiro/contas_pagar').origemVisivel(req);
	const r = [...(await daEmpresa(req, q)), ...daOrigem(origem, ['143.07', '162.01']), ...(await doFornecedor(req))];
	if (await require('../../utils/aprovacao_pagar').restricao(req)) r.push(falta('títulos não aprovados', 'Nas empresas que usam aprovação, só aparecem os títulos aprovados e os que o usuário aprova.', ['115.23']));
	return r;
}

async function clientes(req, q) {
	if (String(req.tipo || '').trim().toUpperCase() !== 'V' || String(q.meus) === '1' || (await pode(req, '001.18'))) return [];
	return [falta('clientes de outros vendedores', 'Só aparecem os clientes em que o usuário é o vendedor.', ['001.18'])];
}

async function vendas(req, q) {
	const r = await daEmpresa(req, q);
	const pedidos = q.tela === 'pedidos';
	const outros = pedidos ? '019.09' : '017.13';
	if (!(await pode(req, outros))) r.push(falta('vendas de outros vendedores', 'Só aparecem as vendas em que o usuário é o vendedor ou o técnico.', [outros]));
	if (pedidos) {
		const [deOrcamento, deOs] = [await pode(req, '019.03'), await pode(req, '019.04')];
		if (deOrcamento && !deOs) r.push(falta('pedidos de ordens de serviço', 'Só aparecem os pedidos originados de orçamentos.', ['019.04']));
		if (!deOrcamento && deOs) r.push(falta('pedidos de orçamentos', 'Só aparecem os pedidos originados de ordens de serviço.', ['019.03']));
	}
	if (['SETOR', 'FILIAL_E_SETOR'].includes(await require('../../controllers/vendas/pedido_venda_parametros').modo(req))) {
		r.push({ dado: 'setores', motivo: 'Só aparecem as vendas sem setor ou dos setores liberados para o usuário.', como_liberar: `Peça a um supervisor para ajustar os setores em ${COLABORADOR}.` });
	}
	return r;
}

/** O produto aparece sempre; a empresa e o setor limitam só o saldo. */
async function produtos(req, q) {
	const r = (await daEmpresa(req, q, 'estoque')).map(({ nada_aparece: nada, ...x }) => (nada ? { ...x, motivo: `${x.motivo} O estoque aparece zerado por isso.` } : x));
	if ((await setores(req)).length) r.push({ dado: 'estoque', motivo: 'O estoque soma só os setores do cadastro do usuário.', como_liberar: `Peça a um supervisor para ajustar os setores em ${COLABORADOR}.` });
	return r;
}

async function producao(req, q) {
	const r = await daEmpresa(req, q);
	if (!(await pode(req, '400.12'))) r.push(falta('ordens de outros usuários', 'Só aparecem as ordens de produção criadas pelo usuário.', ['400.12']));
	return r;
}

/** Detalhe do cliente: o financeiro e as compras seguem as regras do contas a receber e das empresas. */
async function detalheCliente(req) {
	const acesso = await require('../../controllers/financeiro/contas_receber').acessoRecebimentos(req);
	if (acesso.todos) return [];
	const r = acesso.permitido ? await contasReceber(req, { situacao: 'pendentes' }) : await daEmpresa(req, {});
	return r.map(({ nada_aparece: nada, ...x }) => ({ ...x, dado: `financeiro e compras: ${x.dado}`, motivo: nada ? `${x.motivo} Os valores aparecem zerados por isso.` : x.motivo }));
}

const AREAS = {
	clientes, detalheCliente, produtos, contasReceber, contasPagar, vendas, producao,
	fornecedores: doFornecedor,
	compras: async (req, q) => [...(await daEmpresa(req, q)), ...(await doFornecedor(req))],
	empresas: (req, q) => daEmpresa(req, q),
};

async function restricoes(req, area, q = {}) {
	if (!area || req.restrito || helper.ehSupervisor(req.supervisor)) return [];
	return AREAS[area](req, q);
}

// Consulta (nome da ferramenta) -> rota e os filtros que mudam a permissão ou o que aparece
const CONSULTAS = [
	['buscar_clientes', '/cliente'], ['buscar_fornecedores', '/fornecedor'], ['buscar_produtos', '/produto/cadastro'],
	['contas_a_receber', '/contas_receber'], ['contas_a_pagar', '/contas_pagar'],
	['vendas', '/pedidos_venda', { tipo: 'orcamentos', codigos: ['017.03'], q: { tela: 'orcamentos' } }],
	['vendas', '/pedidos_venda', { tipo: 'os', codigos: ['017.04'], q: { tela: 'os' } }],
	['vendas', '/pedidos_venda', { tipo: 'pedidos', codigos: ['019.03', '019.04'], q: { tela: 'pedidos' } }],
	['compras', '/orcamentos_compra', { tipo: 'orcamento', codigos: ['027.01'] }],
	['compras', '/orcamentos_compra', { tipo: 'pedido', codigos: ['028.01'] }],
	['solicitacoes_de_compra', '/solicitacoes_compra'], ['ordens_de_producao', '/ordens_producao/lista'],
	['dre_do_periodo', '/dre_modelo/:id/apurar'], ['faturamento_do_periodo', '/resumo_faturamentos'],
];

async function situacaoDaConsulta(req, [consulta, caminho, { tipo, codigos, q = {} } = {}]) {
	const rota = ROTAS.find((r) => r.caminho === caminho);
	const exigidas = codigos || rota.codigos;
	const item = { consulta, ...(tipo ? { tipo } : {}), permissao: exigidas.join(' ou ') };
	let liberada = false;
	for (const codigo of exigidas) if (!liberada) liberada = await pode(req, codigo);
	if (!liberada) return { ...item, liberada: false, como_liberar: comoLiberar(exigidas) };
	return { ...item, liberada: true, restricoes: await restricoes(req, rota.area, q) };
}

async function meuAcesso(req) {
	const [c] = await consultar("SELECT COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome FROM cad_vend WHERE CODIGO = :u", { u: Number(req.userId) || 0 }, publico);
	const lista = await filiais.permitidas(req);
	const consultas = [];
	for (const x of CONSULTAS) consultas.push(await situacaoDaConsulta(req, x));
	const centro = await pode(req, '146.01');
	consultas.push({ consulta: 'centro_de_custo (faturamento agrupado e detalhe dos títulos)', permissao: '146.01', liberada: !!centro, ...(centro ? {} : { como_liberar: comoLiberar(['146.01']) }) });
	return {
		colaborador: { codigo: Number(req.userId), nome: (c && c.nome) || '', supervisor: !!req.restrito || helper.ehSupervisor(req.supervisor) },
		empresas: (await empresas()).filter((e) => lista === null || lista.includes(Number(e.codigo))).map((e) => ({ codigo: Number(e.codigo), nome: e.nome })),
		consultas,
	};
}

module.exports = { restricoes, meuAcesso, CONSULTAS, AREAS };
