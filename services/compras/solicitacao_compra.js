/*
 * Regras de Compras > Solicitações de compra (SAX Web), sem acesso ao banco — usadas por
 * controllers/compra/solicitacao_compra*.js e testadas em test/compra/solicitacao_compra.test.js.
 *
 * Tabela principal.solic_compra do SAX desktop (VENDAS/SolicCompra.pas e CadSolicCompra.pas): um produto por registro,
 * SITUACAO W (aguardando) / A (atendida) / R (rejeitada), GERACAO M (manual) / A (automática, gerada no faturamento do
 * desktop quando o estoque fica abaixo do mínimo), LIG_ID_COTACAO = cotação em que a solicitação entrou
 * (pro_cota.LIG_ID_SOLICITACAO guarda o caminho inverso).
 *
 * Fluxo: Aguardando → entra numa cotação → Atendida quando a cotação gera o orçamento; ou Atendida/Rejeitada (com
 * motivo) à mão. "Voltar para aguardando", alteração e exclusão só sem cotação ligada.
 */

const SITUACOES = { W: 'Aguardando', A: 'Atendida', R: 'Rejeitada' };
const GERACOES = { M: 'Manual', A: 'Automática' };

const LIMITE_ITENS = 100;
const MAX_OBSERVACAO = 2000;
const MAX_MOTIVO = 500;
const MAX_QUANTIDADE = 9999999999; // decimal(15,5)

const numero = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	const t = String(v ?? '').trim();
	if (!t) return NaN;
	// Aceita "1.234,5" e "1234.5"
	const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
	return /^-?\d+(\.\d+)?$/.test(n) ? Number(n) : NaN;
};
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? parseInt(v, 10) : 0);
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const texto = (v) => String(v ?? '').replace(/\r\n/g, '\n').trim();
const dataBr = (d) => (dataValida(String(d || '').slice(0, 10)) ? String(d).slice(0, 10).split('-').reverse().join('/') : '');

/**
 * Valida um item (produto + quantidade + data esperada + observação). `produto` é o cadastro do produto já lido
 * ({ codigo, descricao, ativo, grade, fracionavel }) ou null. `hoje` em AAAA-MM-DD. Devolve { erros, item }.
 */
function validarItem(bruto, produto, { rotulo = 'Produto', hoje = '' } = {}) {
	const erros = [];
	const b = bruto || {};
	const codigo = inteiro(b.produto);
	const quantidade = numero(b.quantidade);
	const dataEsperada = String(b.data_expec_receb || '').trim();
	const observacao = texto(b.observacao);

	if (!codigo) erros.push(`${rotulo}: escolha o produto.`);
	else if (!produto) erros.push(`${rotulo}: produto ${codigo} não encontrado.`);
	else {
		if (produto.ativo === 'N') erros.push(`${rotulo}: o produto ${codigo} está inativo.`);
		if (Number(produto.grade) > 0) erros.push(`${rotulo}: produtos com grade (tamanho, cor...) ainda são solicitados pelo MaestriaTech desktop.`);
	}
	if (!Number.isFinite(quantidade) || quantidade <= 0) erros.push(`${rotulo}: informe a quantidade (maior que zero).`);
	else if (quantidade > MAX_QUANTIDADE) erros.push(`${rotulo}: quantidade acima do limite.`);
	else if (produto && produto.fracionavel === 'N' && Math.abs(quantidade - Math.round(quantidade)) > 1e-9) {
		erros.push(`${rotulo}: a unidade do produto não é fracionável; informe uma quantidade inteira.`);
	}
	if (dataEsperada && !dataValida(dataEsperada)) erros.push(`${rotulo}: data esperada inválida.`);
	else if (dataEsperada && hoje && dataEsperada < hoje) erros.push(`${rotulo}: a data esperada não pode ser anterior a hoje.`);
	if (!observacao) erros.push(`${rotulo}: informe a observação (para que é a compra).`);
	else if (observacao.length > MAX_OBSERVACAO) erros.push(`${rotulo}: observação com até ${MAX_OBSERVACAO} caracteres.`);

	return {
		erros,
		item: {
			produto: codigo,
			quantidade: Number.isFinite(quantidade) ? Math.round(quantidade * 1e5) / 1e5 : 0,
			data_expec_receb: dataValida(dataEsperada) || null,
			observacao,
		},
	};
}

/** Produtos repetidos na mesma inclusão (o desktop também recusa o mesmo produto duas vezes na grade). */
function repetidos(itens) {
	const vistos = new Map();
	const erros = [];
	(itens || []).forEach((i, n) => {
		const codigo = inteiro(i && i.produto);
		if (!codigo) return;
		if (vistos.has(codigo)) erros.push(`Produto ${n + 1}: o produto ${codigo} já está na linha ${vistos.get(codigo) + 1}. Some as quantidades numa linha só.`);
		else vistos.set(codigo, n);
	});
	return erros;
}

/** Solicitação ligada a uma cotação (LIG_ID_COTACAO, ou item de cotação não cancelada que aponta para ela). */
const emCotacao = (s) => Number(s && s.cotacao) > 0 || Number(s && s.cotacao_item) > 0;
const numeroCotacao = (s) => Number(s && s.cotacao) || Number(s && s.cotacao_item) || 0;

/** Pode alterar (dados): só aguardando e sem cotação. Devolve o motivo do bloqueio ou ''. */
function bloqueioAlteracao(s) {
	if (!s) return 'Solicitação não encontrada.';
	if (s.situacao !== 'W') return `A solicitação ${s.codigo} está ${String(SITUACOES[s.situacao] || s.situacao).toLowerCase()} e não pode mais ser alterada.`;
	if (emCotacao(s)) return `A solicitação ${s.codigo} já está na cotação ${numeroCotacao(s)} e não pode ser alterada. Para mudar a quantidade, ajuste o item na cotação.`;
	return '';
}

/** Pode excluir: só sem cotação ligada (o caminho é rejeitar). */
function bloqueioExclusao(s) {
	if (!s) return 'Solicitação não encontrada.';
	if (emCotacao(s)) return `está na cotação ${numeroCotacao(s)}; rejeite a solicitação em vez de excluir`;
	return '';
}

/**
 * Pode mudar para `nova` (A, R ou W)? Atender e rejeitar só a partir de Aguardando (como o desktop);
 * voltar para aguardando só de Atendida/Rejeitada e sem cotação ligada.
 */
function bloqueioSituacao(s, nova) {
	if (!s) return 'Solicitação não encontrada.';
	if (!SITUACOES[nova]) return 'Situação inválida.';
	if (nova === 'W') {
		if (s.situacao === 'W') return 'já está aguardando';
		if (emCotacao(s)) return `está ligada à cotação ${numeroCotacao(s)}; para desfazer, cancele ou exclua a cotação (ou o orçamento gerado)`;
		return '';
	}
	if (s.situacao !== 'W') return `está ${String(SITUACOES[s.situacao]).toLowerCase()}; só solicitações aguardando podem ser ${nova === 'A' ? 'atendidas' : 'rejeitadas'}`;
	return '';
}

/** Valida o motivo da rejeição (obrigatório, como o desktop). */
function validarMotivo(motivo) {
	const m = texto(motivo);
	if (!m) return { erro: 'Informe o motivo da rejeição.', motivo: '' };
	if (m.length > MAX_MOTIVO) return { erro: `Motivo da rejeição: até ${MAX_MOTIVO} caracteres.`, motivo: '' };
	return { erro: '', motivo: m };
}

/**
 * Notificações ao solicitante quando a solicitação é atendida ou rejeitada: uma por solicitante (agrupando as
 * várias da mesma ação), sem avisar quem fez a ação. `lista` = [{ codigo, solicitante, produto, descricao, motivo }].
 * `origem` (opcional) = texto como "pela cotação 12 (orçamento 345)". Devolve [{ usuario, dados }] para notificacao.criar.
 */
function notificacoes(lista, situacao, { usuario = 0, origem = '' } = {}) {
	if (!['A', 'R'].includes(situacao)) return [];
	const porSolicitante = new Map();
	for (const s of lista || []) {
		const solicitante = Number(s && s.solicitante) || 0;
		if (!solicitante || solicitante === Number(usuario)) continue;
		if (!porSolicitante.has(solicitante)) porSolicitante.set(solicitante, []);
		porSolicitante.get(solicitante).push(s);
	}
	const verbo = situacao === 'A' ? 'atendida' : 'rejeitada';
	const sufixo = origem ? ` ${origem}` : '';
	return [...porSolicitante.entries()].map(([solicitante, itens]) => {
		const um = itens.length === 1;
		const produtos = itens.slice(0, 5).map((i) => `${i.produto}${i.descricao ? ` - ${String(i.descricao).trim()}` : ''}`).join('; ')
			+ (itens.length > 5 ? ` e mais ${itens.length - 5}` : '');
		const motivos = situacao === 'R' ? [...new Set(itens.map((i) => texto(i.motivo)).filter(Boolean))] : [];
		const titulo = um ? `Solicitação de compra ${itens[0].codigo} ${verbo}` : `${itens.length} solicitações de compra ${verbo}s`;
		const mensagem = `${um ? `Sua solicitação de compra ${itens[0].codigo} foi ${verbo}` : `${itens.length} solicitações de compra suas foram ${verbo}s`}${sufixo}: ${produtos}.`
			+ (motivos.length ? ` Motivo: ${motivos.join(' / ')}` : '');
		return {
			usuario: solicitante,
			dados: {
				tipo: 'COMPRA',
				titulo,
				mensagem,
				link: um ? `purchase/purchase_requests/view/${itens[0].codigo}` : 'purchase/purchase_requests',
				registroTabela: 'solic_compra',
				registroId: um ? itens[0].codigo : '',
			},
		};
	});
}

/** Texto do log de auditoria de uma solicitação (rótulos iguais aos da tela). */
function paraLog(s) {
	if (!s) return null;
	return {
		empresa: s.empresa ? `${s.filial} - ${s.empresa}` : (s.filial ? String(s.filial) : ''),
		solicitante: s.solicitante_nome ? `${s.solicitante} - ${s.solicitante_nome}` : (s.solicitante ? String(s.solicitante) : ''),
		produto: s.descricao ? `${s.produto} - ${String(s.descricao).trim()}` : (s.produto ? String(s.produto) : ''),
		quantidade: s.quantidade !== undefined && s.quantidade !== null ? Number(s.quantidade).toLocaleString('pt-BR', { maximumFractionDigits: 5 }) : '',
		data_expec_receb: dataBr(s.data_expec_receb),
		data_prevista: dataBr(s.data_prevista),
		justificativa_urgencia: texto(s.justificativa_urgencia),
		observacao: texto(s.observacao),
		situacao: SITUACOES[s.situacao] || s.situacao || '',
		motivo_rejeicao: texto(s.motivo_rejeicao),
		retrabalho: s.retrabalho_texto || '',
	};
}

const ROTULOS_LOG = {
	empresa: 'Empresa', solicitante: 'Solicitante', produto: 'Produto', quantidade: 'Quantidade',
	data_expec_receb: 'Data esperada', data_prevista: 'Data prevista (prazo normal de compra)', justificativa_urgencia: 'Justificativa da urgência',
	observacao: 'Observação', situacao: 'Situação', motivo_rejeicao: 'Motivo da rejeição',
	retrabalho: 'Retrabalho',
};

module.exports = {
	SITUACOES, GERACOES, LIMITE_ITENS, MAX_OBSERVACAO, MAX_MOTIVO, ROTULOS_LOG,
	numero, inteiro, dataValida, dataBr,
	validarItem, repetidos, emCotacao, numeroCotacao, bloqueioAlteracao, bloqueioExclusao, bloqueioSituacao, validarMotivo,
	notificacoes, paraLog,
};
