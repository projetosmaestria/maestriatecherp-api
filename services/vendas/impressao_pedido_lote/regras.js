const { ErroBaixa } = require('../../financeiro/baixa/banco');
const t = require('./tabelas');

/*
 * Regras puras da impressão de pedidos em lote: leitura dos filtros da tela (os do desktop) e da lista de pedidos a
 * imprimir. Sem banco: testadas em test/vendas/impressao_pedido_lote.test.js.
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const lista = (v) => (Array.isArray(v) ? v : String(v ?? '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const inteiro = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : 0);
const dataIso = (v) => {
	const s = String(v || '').trim();
	if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
	const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	return br ? `${br[3]}-${br[2]}-${br[1]}` : '';
};

/**
 * Filtros da tela, normalizados. Sem situação marcada valem as da busca simples do desktop (em aberto e faturados
 * parcialmente); "impresso" começa em "não impressos", como o desktop.
 */
function filtros(q = {}) {
	const situacoes = lista(q.situacoes).map((s) => s.toUpperCase()).filter((s) => t.SITUACOES[s]);
	const tipo = t.TIPOS[q.tipo] ? q.tipo : 'todos';
	const impresso = t.IMPRESSOS[q.impresso] ? q.impresso : 'N';
	const empresa = String(q.empresa ?? '').trim();
	return {
		texto: String(q.texto || '').trim().slice(0, 100),
		situacoes: situacoes.length ? [...new Set(situacoes)] : [...t.SITUACOES_PADRAO],
		tipo,
		impresso,
		// '' = todas as liberadas ao usuário; 'nenhuma' = pedidos sem empresa (FILIAL 0, o "(QUALQUER)" do desktop)
		empresa: empresa === 'nenhuma' ? 'nenhuma' : inteiro(empresa) || '',
		data: t.DATAS[q.data] ? q.data : 'pedido',
		de: dataIso(q.de),
		ate: dataIso(q.ate),
		lote: inteiro(q.lote),
		tipo_pedido: inteiro(q.tipo_pedido),
		status: inteiro(q.status),
		vendedor: inteiro(q.vendedor),
		canal: t.CANAIS[q.canal] ? q.canal : '',
		pronta_entrega: q.pronta_entrega === 'S',
		destacados: q.destacados === 'S',
		com_contrato: q.com_contrato === 'S',
	};
}

/** Pedidos a imprimir (códigos distintos, na ordem pedida). 422 sem nenhum ou acima do limite. */
function pedidos(valor) {
	const codigos = [...new Set(lista(valor).map(inteiro).filter((n) => n > 0))];
	if (!codigos.length) throw erro(422, 'Escolha ao menos um pedido para imprimir.');
	if (codigos.length > t.LIMITE_IMPRESSAO) throw erro(422, `Escolha no máximo ${t.LIMITE_IMPRESSAO} pedidos por impressão (foram ${codigos.length}).`);
	return codigos;
}

/** Opções da impressão: modelo, configuração (no modelo HTML), totais e se marca os pedidos como impressos. */
function opcoesImpressao(b = {}) {
	const modelo = t.MODELOS[b.modelo] ? b.modelo : 'completo';
	const configuracao = inteiro(b.configuracao);
	if (modelo === 'configuracao' && !configuracao) throw erro(422, 'Escolha a configuração de impressão.');
	return {
		modelo, configuracao,
		totais: b.totais === undefined ? true : b.totais === true || b.totais === 'S',
		valores: b.valores === undefined ? true : b.valores === true || b.valores === 'S',
		marcar: b.marcar === undefined ? true : b.marcar === true || b.marcar === 'S',
	};
}

module.exports = { erro, filtros, pedidos, opcoesImpressao, dataIso };
