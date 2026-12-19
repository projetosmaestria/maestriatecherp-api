/*
 * Tokens de integração (Parâmetros > Parâmetros da API, tipo INTEGRACAO; services/geral/token_integracao.js):
 *
 *   ROTAS        o que uma integração pode chamar na API e a permissão de usuário exigida por método. A permissão é
 *                conferida no colaborador de integração (helper.verificarPermissao, com supervisor liberando tudo),
 *                além das conferências que cada controller já faz. Rota fora da lista, ou método sem entrada,
 *                responde 403 para o token de integração (o SAX Web, o aplicativo e o SAX Separação não passam por
 *                aqui: vão com o login do usuário). LIVRE = basta o token estar válido (consultas de tabelas auxiliares
 *                que não têm permissão própria no catálogo do desktop).
 *   EQUIVALENCIA as colunas recurso×método do desktop (parametro_api_sax.<RECURSO>_<MÉTODO>, uFrmParametrosAPISAX)
 *                → códigos de permissão, usados ao converter um token em token de integração: o colaborador criado
 *                recebe os códigos das colunas marcadas.
 *
 * Ao liberar uma rota nova para as integrações, acrescente-a aqui com as permissões da tela correspondente.
 */

const LIVRE = true;

const crud = (c) => ({ GET: `${c}.01`, POST: `${c}.02`, PUT: `${c}.03`, DELETE: `${c}.04` });
const consulta = (codigo) => ({ GET: codigo });

/** [prefixo, recurso, métodos] — o prefixo vale para ele mesmo e para tudo abaixo dele (/produto e /produto/10). */
const ROTAS = [
	// Produtos
	['/produto', 'Produtos', crud('009')],
	['/uploadsFotos', 'Fotos de produtos', { POST: '009.09' }],
	['/searchFotos', 'Fotos de produtos', consulta('009.01')],
	['/categoria', 'Categorias', crud('1002')],
	['/grupo', 'Grupos de produtos', crud('011')],
	['/subgrupo', 'Subgrupos de produtos', crud('012')],
	['/marca', 'Marcas de produtos', crud('010')],
	['/caracteristica', 'Características de grade', crud('057')],
	['/carac_grade', 'Características de grade', crud('057')],
	['/grade', 'Grades', crud('300')],
	['/padronizado', 'Padronizados', crud('015')],
	['/unidade_medida', 'Unidades de medida', consulta('1003.01')],
	['/class_fiscal', 'Classificações fiscais (NCM)', crud('087')],
	['/fiscal/impostos', 'Cálculo de impostos', { GET: '009.01', POST: '009.01' }],
	['/tabela_precos', 'Tabelas de preços', crud('024')],
	['/tab_precos', 'Tabelas de preços', crud('024')],
	['/acerto_estoque', 'Acertos de estoque', { GET: '049.01', POST: '049.02' }],
	['/movimentacao_estoque', 'Movimentação de estoque', consulta('051.01')],
	['/lotes_series', 'Lotes e séries', consulta('009.01')],
	['/setor', 'Setores de estoque', consulta('050.01')],
	['/balanca_carga', 'Carga das balanças', { GET: '433.91', POST: '433.91' }],
	// Pedidos e notas
	['/pedido', 'Pedidos de venda', { GET: '019.03', POST: '017.05', PUT: '019.05', DELETE: '019.25' }],
	['/pedidos_venda', 'Pedidos de venda', consulta('019.03')],
	['/orcamentos_compra', 'Pedidos de compra', { GET: '028.01', POST: '027.02', PUT: '028.14', DELETE: '028.02' }],
	['/tipo_pedido', 'Tipos de pedido', { GET: LIVRE }],
	['/status', 'Status', crud('1004')],
	['/forma_pagamento', 'Formas de pagamento', crud('004')],
	['/serie', 'Séries', consulta('037.01')],
	['/transacoes', 'Transações', { GET: LIVRE }],
	['/nfe', 'Notas fiscais', consulta('031.01')],
	['/sysnf', 'Notas fiscais', consulta('031.01')],
	// Cadastros e financeiro
	['/cliente', 'Clientes', crud('001')],
	['/cliente_contato', 'Contatos de clientes', crud('001')],
	['/fornecedor', 'Fornecedores', crud('002')],
	['/transportadora_mercos', 'Transportadoras', consulta('002.01')],
	['/fornecedor_marketplaces_ids', 'Fornecedores nos marketplaces', consulta('002.01')],
	['/empresa', 'Empresas', crud('315')],
	['/colaborador', 'Colaboradores', crud('003')],
	['/contas_receber', 'Contas a receber', crud('102')],
	['/contas_pagar', 'Contas a pagar', crud('115')],
	['/tipo_recebimento', 'Tipos de recebimento', consulta('101.01')],
	['/plano_financeiro', 'Plano financeiro', consulta('160.01')],
	['/centro_custo', 'Centros de custo', consulta('146.01')],
	['/microrregiao', 'Microrregiões', { GET: LIVRE }],
	// Acesso do próprio token
	['/auth/acesso', 'Permissões do usuário da integração', { GET: LIVRE }],
].map(([prefixo, recurso, metodos]) => ({ prefixo, recurso, metodos }));

// Mais longos primeiro: /auth/acesso antes de /auth, /cliente_contato antes de /cliente
const ORDENADAS = [...ROTAS].sort((a, b) => b.prefixo.length - a.prefixo.length);

const METODO = { HEAD: 'GET', OPTIONS: 'GET', PATCH: 'PUT' };

/**
 * Permissão de uma chamada: { permitido, codigo (null = livre), recurso }. caminho = req.originalUrl (sem o /cnpj/...).
 */
function permissaoDaRota(metodo, caminho) {
	const m = METODO[String(metodo).toUpperCase()] || String(metodo).toUpperCase();
	const p = String(caminho || '').split('?')[0].replace(/\/+$/, '') || '/';
	const rota = ORDENADAS.find((r) => p === r.prefixo || p.startsWith(`${r.prefixo}/`));
	if (!rota || rota.metodos[m] === undefined) return { permitido: false, codigo: null, recurso: rota ? rota.recurso : null };
	const valor = rota.metodos[m];
	return { permitido: true, codigo: valor === LIVRE ? null : valor, recurso: rota.recurso };
}

/** Lista para a tela e o manual: [{ prefixo, recurso, metodos: { GET: '009.01' | 'livre' } }]. */
const listar = () => ROTAS.map((r) => ({
	prefixo: r.prefixo, recurso: r.recurso,
	metodos: Object.fromEntries(Object.entries(r.metodos).map(([m, v]) => [m, v === LIVRE ? 'livre' : v])),
}));

/** Colunas <RECURSO>_<MÉTODO> do desktop → códigos de permissão (recurso sem equivalente fica de fora). */
const EQUIVALENCIA = {
	PRODUTO: crud('009'),
	CATEGORIA: crud('1002'),
	GRUPO: crud('011'),
	SUBGRUPO: crud('012'),
	MARCAS: crud('010'),
	REFERENCIAS: crud('376'),
	GRADE: crud('300'),
	CARACTERISTICA_GRADE: crud('057'),
	FOTO: { GET: '009.01', POST: '009.09', PUT: '009.09', DELETE: '009.09' },
	PRECO: { GET: '009.01', POST: '009.22', PUT: '009.22' },
	TABELA_PRECO: crud('024'),
	ESTOQUE: { GET: '051.01', POST: '049.02', PUT: '049.02' },
	ACERTO_ESTOQUE: { GET: '049.01', POST: '049.02', PUT: '049.02' },
	SOLICITACAO_ALTERA_CUSTO: { GET: '009.01', POST: '009.18', PUT: '009.18' },
	NCM: crud('087'),
	IMPOSTOS: { GET: '009.20' },
	PADRONIZADO: crud('015'),
	PEDIDO: { GET: '019.03', POST: '017.05', PUT: '019.05', DELETE: '019.25' },
	PEDIDO_COMPRA: { GET: '028.01', POST: '027.02', PUT: '028.14', DELETE: '028.02' },
	STATUS: crud('1004'),
	FORMA_PAGAMENTO: crud('004'),
	NOTA_FISCAL: { GET: '031.01' },
	RASTREIO_NOTA_FISCAL: { GET: '031.01' },
	CLIENTE: crud('001'),
	FORNECEDOR: crud('002'),
	EMPRESA: crud('315'),
	USUARIO: crud('003'),
	CONTA_RECEBER: crud('102'),
	CONTA_PAGAR: crud('115'),
	TURMA: crud('434'),
	// TIPO_PEDIDO e FILA: consultas livres para o token; CURSO e DISCIPLINA: sem permissão no catálogo
};

/** Linha de parametro_api_sax → { codigos, todas } (todas = as 136 colunas marcadas, vira supervisor). */
function codigosDaLinha(linha, prefixos, metodos) {
	const codigos = new Set();
	let marcadas = 0;
	let total = 0;
	for (const pref of prefixos) {
		for (const m of metodos) {
			total += 1;
			if (linha[`${pref}_${m}`] !== 'S') continue;
			marcadas += 1;
			const c = (EQUIVALENCIA[pref] || {})[m];
			if (c) codigos.add(c);
		}
	}
	return { codigos: [...codigos].sort(), todas: total > 0 && marcadas === total };
}

module.exports = { ROTAS, LIVRE, permissaoDaRota, listar, EQUIVALENCIA, codigosDaLinha };
