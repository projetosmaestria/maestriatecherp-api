const b = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Lotes de orçamentos/pedidos de venda ("Formar lote", SAX desktop: VENDAS/LotesPedVenda.pas e CadLotePedVenda.pas,
 * permissão 331). Funções puras: conferência dos dados do lote, dos filtros da busca de pedidos, das confirmações e
 * das mudanças de situação. Quem lê e grava é consulta.js / gravacao.js.
 *
 * O lote fica em principal.lotes_ped (descrição, entregador = fornecedor, motorista e responsável = colaboradores,
 * veículo, situação e os filtros usados para formar). Os pedidos ficam ligados por cad_orca.LOTE_PED; a confirmação
 * de cada pedido em confirmacao_lote_pedido.
 */

const TAMANHOS = { DESCRICAO: 100, MARCA_VEIC: 20, MODELO_VEIC: 20, TIPO_VEIC: 20, PLACA_VEIC: 8, DESCRICAO_CONFIRMACAO: 255 };
const MAX_PEDIDOS = 5000;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const data = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(texto(v)) ? texto(v) : '');
const MAX_SUBREGIOES = 150; // FILTRO_SUBREGIOES é VARCHAR(1000)

/**
 * Região e sub-regiões escolhidas para formar o lote: { regiao, subregioes: [códigos] }. Aceita também o formato
 * antigo da tela (tipo_regiao 'R' | 'S' + um código em regiao).
 */
function regiaoDe(f = {}) {
	const lista = (Array.isArray(f.subregioes) ? f.subregioes : texto(f.subregioes).split(','))
		.map(inteiro).filter((n) => n > 0);
	if (f.tipo_regiao === 'S' && inteiro(f.regiao)) return { regiao: 0, subregioes: [inteiro(f.regiao)] };
	return { regiao: inteiro(f.regiao), subregioes: [...new Set(lista)].slice(0, MAX_SUBREGIOES) };
}

/**
 * Colunas do filtro de região como o desktop entende (um código só: FILTRO_SUBREGIAO quando é uma sub-região, senão
 * FILTRO_REGIAO) mais a lista completa em FILTRO_SUBREGIOES (script_lote_pedido_subregioes.sql).
 */
function colunasRegiao({ regiao, subregioes }) {
	const uma = subregioes.length === 1;
	return { FILTRO_REGIAO: uma ? 0 : regiao, FILTRO_SUBREGIAO: uma ? subregioes[0] : 0, FILTRO_SUBREGIOES: subregioes.length ? subregioes.join(',') : null };
}

/** Situação do lote permite a ação? (tabelas.ACOES) */
const permite = (acao, situacao) => (t.ACOES[acao] || []).includes(situacao);

/** Lança 409 quando a situação do lote não permite a ação, com o texto do desktop. */
function exigir(acao, lote) {
	if (permite(acao, lote.SITUACAO)) return;
	const nome = t.SITUACOES[lote.SITUACAO] || lote.SITUACAO;
	const mensagens = {
		alterar: `Não é possível alterar um lote ${nome.toLowerCase()}.`,
		pedidos: `Os pedidos só mudam com o lote aberto (o lote ${lote.CODIGO} está ${nome.toLowerCase()}). Estorne a confirmação ou reabra o lote antes.`,
		confirmar: 'Só é possível confirmar os pedidos de um lote aberto.',
		estornar: 'Só é possível estornar a confirmação de um lote confirmado.',
		fechar: 'O lote já está fechado.',
		reabrir: 'O lote já está aberto.',
		excluir: 'Não é possível excluir um lote fechado.',
	};
	throw erro(409, mensagens[acao] || `Ação não permitida com o lote ${nome.toLowerCase()}.`);
}

/** Placa no formato gravado pelo desktop ("ABC-1234" ou Mercosul "ABC1D23"), em maiúsculas. */
function placa(v) {
	const s = texto(v).toUpperCase().replace(/\s+/g, '');
	return s.replace(/^([A-Z]{3})-?(\d[A-Z0-9]\d{2})$/, (m, l, n) => (/^\d{4}$/.test(n) ? `${l}-${n}` : `${l}${n}`));
}

/**
 * Dados do lote conferidos e normalizados a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas.
 * Devolve { colunas (lotes_ped, sem CODIGO/CADASTRO/SITUACAO), pedidos: [códigos] | null (null = não mexer) }.
 */
function normalizar(d) {
	const p = [];
	const veiculo = d.veiculo || {};
	const filtros = d.filtros || {};
	const colunas = {
		DESCRICAO: texto(d.descricao), ENTREGADOR: inteiro(d.entregador), MOTORISTA: inteiro(d.motorista), RESPONSAVEL: inteiro(d.responsavel),
		TIPO_VEIC: texto(veiculo.tipo), MARCA_VEIC: texto(veiculo.marca), MODELO_VEIC: texto(veiculo.modelo), PLACA_VEIC: placa(veiculo.placa),
		// Os filtros usados para formar o lote ficam gravados (o desktop os traz de volta ao alterar)
		FILTRO_VENDEDOR: inteiro(filtros.vendedor), FILTRO_SETOR: inteiro(filtros.setor),
		...colunasRegiao(regiaoDe(filtros)),
		FILTRO_ORCAPED: filtros.documentos === 'O' ? 'O' : 'P',
	};
	if (!colunas.DESCRICAO) p.push('Informe a descrição do lote.');
	for (const [k, max] of Object.entries(TAMANHOS)) {
		if (k in colunas && String(colunas[k]).length > max) p.push(`${{ DESCRICAO: 'A descrição', MARCA_VEIC: 'A marca do veículo', MODELO_VEIC: 'O modelo do veículo', TIPO_VEIC: 'O tipo do veículo', PLACA_VEIC: 'A placa' }[k]} vai até ${max} caracteres.`);
	}
	let pedidos = null;
	if (Array.isArray(d.pedidos)) {
		if (d.pedidos.length > MAX_PEDIDOS) p.push(`O lote vai até ${MAX_PEDIDOS.toLocaleString('pt-BR')} pedidos.`);
		pedidos = [...new Set(d.pedidos.slice(0, MAX_PEDIDOS).map(inteiro).filter((n) => n > 0))];
	}
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return { colunas, pedidos, regiao: regiaoDe(filtros) };
}

/**
 * Filtros da busca de pedidos para o lote (ExibirDados do TCad_LotePedVenda), conferidos. Datas em AAAA-MM-DD.
 * situacoes: as que entram além dos aprovados (AI, AP): EA (em aberto), FP e FI (faturados parcial e integral).
 */
function filtrosPedidos(q = {}) {
	const lista = (v) => (Array.isArray(v) ? v : texto(v).split(',')).map((x) => texto(x).toUpperCase()).filter(Boolean);
	const situacoes = lista(q.situacoes).filter((s) => ['EA', 'FP', 'FI'].includes(s));
	const uf = texto(q.uf).toUpperCase();
	return {
		documentos: q.documentos === 'O' ? 'O' : 'P',
		cadastro_de: data(q.cadastro_de), cadastro_ate: data(q.cadastro_ate), faturamento_de: data(q.faturamento_de), faturamento_ate: data(q.faturamento_ate),
		vendedor: inteiro(q.vendedor), setor: inteiro(q.setor), ...regiaoDe(q),
		uf: /^[A-Z]{2}$/.test(uf) ? uf : '', situacoes, pronta_entrega: q.pronta_entrega === 'S' || q.pronta_entrega === true,
		destacados: q.destacados === 'S' || q.destacados === true, texto: texto(q.texto).slice(0, 100), lote: inteiro(q.lote),
	};
}

/**
 * Confirmações vindas da tela: [{ pedido, confirmado, descricao }]. A descrição é obrigatória ao confirmar (o desktop
 * pedia ao marcar). Lança ErroBaixa(422).
 */
function confirmacoes(lista) {
	const p = [];
	const saida = [];
	const vistos = new Set();
	for (const x of Array.isArray(lista) ? lista.slice(0, MAX_PEDIDOS) : []) {
		const pedido = inteiro(x && x.pedido);
		if (!pedido || vistos.has(pedido)) continue;
		vistos.add(pedido);
		const confirmado = x.confirmado === true || x.confirmado === 'S';
		const descricao = texto(x.descricao);
		if (confirmado && !descricao) p.push(`Pedido ${pedido}: informe a descrição da confirmação.`);
		if (descricao.length > TAMANHOS.DESCRICAO_CONFIRMACAO) p.push(`Pedido ${pedido}: a descrição vai até ${TAMANHOS.DESCRICAO_CONFIRMACAO} caracteres.`);
		saida.push({ pedido, confirmado, descricao: confirmado ? descricao : '' });
	}
	if (!saida.length) p.push('Escolha ao menos um pedido.');
	if (p.length) throw erro(422, p.join(' '), [...new Set(p)]);
	return saida;
}

module.exports = { TAMANHOS, MAX_PEDIDOS, MAX_SUBREGIOES, erro, inteiro, texto, permite, exigir, placa, normalizar, regiaoDe, colunasRegiao, filtrosPedidos, confirmacoes };
